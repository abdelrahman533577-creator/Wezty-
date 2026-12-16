package com.wezty.media;

import android.content.Intent;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.Player;
import androidx.media3.database.StandaloneDatabaseProvider;
import androidx.media3.datasource.DataSource;
import androidx.media3.datasource.DefaultHttpDataSource;
import androidx.media3.datasource.cache.CacheDataSource;
import androidx.media3.datasource.cache.LeastRecentlyUsedCacheEvictor;
import androidx.media3.datasource.cache.SimpleCache;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.session.DefaultMediaNotificationProvider;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * Native music playback for WEZTY.
 *
 * The queue lives entirely in ExoPlayer inside this foreground
 * MediaSessionService, so auto-advance, the notification and lock-screen
 * controls all keep working while the app is backgrounded or the screen
 * is locked — no JavaScript needs to run for the next song to start.
 * Tracks are cached on disk (SimpleCache) so a song played once keeps
 * working offline, matching the web player's behaviour.
 */
public class PlaybackService extends MediaSessionService {

    public interface StateListener {
        void onState(JSObject state);
    }

    private static PlaybackService instance;
    private static StateListener stateListener;

    public static PlaybackService getInstance() {
        return instance;
    }

    public static void setStateListener(StateListener listener) {
        stateListener = listener;
    }

    private ExoPlayer player;
    private MediaSession mediaSession;
    private SimpleCache cache;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            emitState();
            if (player != null && player.isPlaying()) {
                handler.postDelayed(this, 500);
            }
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;

        // Disk cache: first play streams + stores, later plays work offline.
        cache = new SimpleCache(
                new File(getCacheDir(), "wezty-music"),
                new LeastRecentlyUsedCacheEvictor(600L * 1024L * 1024L),
                new StandaloneDatabaseProvider(this));
        DataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setUserAgent("WEZTY-Android")
                .setAllowCrossProtocolRedirects(true);
        CacheDataSource.Factory cacheFactory = new CacheDataSource.Factory()
                .setCache(cache)
                .setUpstreamDataSourceFactory(httpFactory)
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);

        player = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(cacheFactory))
                .setHandleAudioBecomingNoisy(true)
                .setWakeMode(C.WAKE_MODE_NETWORK)
                .build();

        player.addListener(new Player.Listener() {
            @Override
            public void onEvents(Player p, Player.Events events) {
                emitState();
            }

            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                handler.removeCallbacks(ticker);
                if (isPlaying) {
                    handler.post(ticker);
                }
                emitState();
            }
        });

        mediaSession = new MediaSession.Builder(this, player)
                .setId("wezty-music")
                .build();
        addSession(mediaSession);
        setMediaNotificationProvider(
                new DefaultMediaNotificationProvider.Builder(this)
                        .setChannelId("wezty_music")
                        .setNotificationId(4701)
                        .build());
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        super.onStartCommand(intent, flags, startId);
        if (intent != null && "PLAY_QUEUE".equals(intent.getAction())) {
            playQueue(
                    intent.getStringExtra("tracksJson"),
                    intent.getIntExtra("startIndex", 0),
                    intent.getIntExtra("repeatMode", 0),
                    intent.getBooleanExtra("shuffle", false));
        }
        return START_STICKY;
    }

    /** tracksJson: [{url,title,artist,album}, ...] */
    public void playQueue(String tracksJson, int startIndex, int repeatMode, boolean shuffle) {
        if (player == null || tracksJson == null) return;
        try {
            JSONArray tracks = new JSONArray(tracksJson);
            List<MediaItem> items = new ArrayList<>();
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject t = tracks.getJSONObject(i);
                String url = t.optString("url", "");
                if (url.isEmpty()) continue;
                MediaMetadata metadata = new MediaMetadata.Builder()
                        .setTitle(t.optString("title", "WEZTY"))
                        .setArtist(t.optString("artist", ""))
                        .setAlbumTitle(t.optString("album", "WEZTY Music"))
                        .build();
                items.add(new MediaItem.Builder()
                        .setUri(url)
                        .setMediaId(url)
                        .setMediaMetadata(metadata)
                        .build());
            }
            if (items.isEmpty()) return;
            int start = Math.max(0, Math.min(startIndex, items.size() - 1));
            player.setShuffleModeEnabled(shuffle);
            player.setRepeatMode(toPlayerRepeatMode(repeatMode));
            player.setMediaItems(items, start, 0L);
            player.prepare();
            player.play();
            emitState();
        } catch (Exception ignored) {
            // Bad queue payload: leave current playback untouched.
        }
    }

    public void play() {
        if (player != null) player.play();
    }

    public void pause() {
        if (player != null) player.pause();
    }

    public void next() {
        if (player == null) return;
        player.seekToNextMediaItem();
        player.play();
    }

    public void previous() {
        if (player == null) return;
        if (player.getCurrentPosition() > 3000) {
            player.seekTo(0);
        } else {
            player.seekToPreviousMediaItem();
        }
        player.play();
    }

    public void seekTo(long positionMs) {
        if (player != null) player.seekTo(Math.max(0, positionMs));
    }

    public void setRepeatMode(int mode) {
        if (player != null) player.setRepeatMode(toPlayerRepeatMode(mode));
    }

    public void setShuffle(boolean enabled) {
        if (player != null) player.setShuffleModeEnabled(enabled);
    }

    public void stopPlayback() {
        if (player != null) {
            player.stop();
            player.clearMediaItems();
        }
        emitState();
        stopSelf();
    }

    private int toPlayerRepeatMode(int mode) {
        if (mode == 1) return Player.REPEAT_MODE_ALL;
        if (mode == 2) return Player.REPEAT_MODE_ONE;
        return Player.REPEAT_MODE_OFF;
    }

    public JSObject currentState() {
        JSObject state = new JSObject();
        if (player == null) {
            state.put("playing", false);
            state.put("index", -1);
            state.put("positionMs", 0);
            state.put("durationMs", 0);
            return state;
        }
        long duration = player.getDuration();
        state.put("playing", player.isPlaying());
        state.put("index", player.getCurrentMediaItemIndex());
        state.put("positionMs", Math.max(0, player.getCurrentPosition()));
        state.put("durationMs", duration == C.TIME_UNSET ? 0 : Math.max(0, duration));
        state.put("ended", player.getPlaybackState() == Player.STATE_ENDED);
        return state;
    }

    private void emitState() {
        StateListener listener = stateListener;
        if (listener != null) {
            listener.onState(currentState());
        }
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(ticker);
        if (mediaSession != null) {
            mediaSession.release();
            mediaSession = null;
        }
        if (player != null) {
            player.release();
            player = null;
        }
        if (cache != null) {
            try {
                cache.release();
            } catch (Exception ignored) {
            }
            cache = null;
        }
        if (instance == this) instance = null;
        super.onDestroy();
    }
}
