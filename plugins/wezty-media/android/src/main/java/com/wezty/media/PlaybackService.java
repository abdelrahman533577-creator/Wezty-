package com.wezty.media;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MediaMetadata;
import androidx.media3.common.PlaybackException;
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
 * Crash-safety rules (the first build closed the whole app on play):
 *  - ExoPlayer is only ever touched on the main thread. Capacitor plugin
 *    methods run on a bridge thread, so every public method here re-posts
 *    to the main looper when called from elsewhere. Touching the player
 *    off-thread throws IllegalStateException and kills the process.
 *  - startForeground() is called synchronously in onStartCommand with a
 *    placeholder notification (same id Media3 uses, so the media-style
 *    notification replaces it in place) instead of waiting for Media3 to
 *    promote the service lazily, which can miss the 5-second window and
 *    get the app killed.
 *  - Every init/playback step is wrapped: a cache, notification or
 *    session failure must degrade playback, never crash the app.
 */
public class PlaybackService extends MediaSessionService {

    private static final String TAG = "WeztyMedia";
    private static final String CHANNEL_ID = "wezty_music";
    private static final int NOTIFICATION_ID = 4701;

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
    /** Last state computed on the main thread; safe to read from any thread. */
    private volatile JSObject lastState = emptyState();
    private String lastNotificationKey = "";
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            emitState();
            if (player != null && player.isPlaying()) {
                handler.postDelayed(this, 500);
            }
        }
    };

    private static JSObject emptyState() {
        JSObject state = new JSObject();
        state.put("playing", false);
        state.put("index", -1);
        state.put("positionMs", 0);
        state.put("durationMs", 0);
        state.put("ended", false);
        return state;
    }

    private boolean onMainThread() {
        return Looper.myLooper() == Looper.getMainLooper();
    }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        try {
            initPlayer();
        } catch (Throwable t) {
            Log.e(TAG, "Playback init failed", t);
            player = null;
            mediaSession = null;
        }
    }

    private void initPlayer() {
        DataSource.Factory httpFactory = new DefaultHttpDataSource.Factory()
                .setUserAgent("WEZTY-Android")
                .setAllowCrossProtocolRedirects(true);
        DataSource.Factory dataSourceFactory = httpFactory;
        try {
            cache = new SimpleCache(
                    new File(getCacheDir(), "wezty-music"),
                    new LeastRecentlyUsedCacheEvictor(600L * 1024L * 1024L),
                    new StandaloneDatabaseProvider(this));
            dataSourceFactory = new CacheDataSource.Factory()
                    .setCache(cache)
                    .setUpstreamDataSourceFactory(httpFactory)
                    .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR);
        } catch (Throwable t) {
            Log.e(TAG, "Music cache unavailable, streaming only", t);
            cache = null;
            dataSourceFactory = httpFactory;
        }

        player = new ExoPlayer.Builder(this)
                .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSourceFactory))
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

            @Override
            public void onPlayerError(PlaybackException error) {
                Log.e(TAG, "Playback error", error);
                emitState();
            }
        });

        try {
            mediaSession = new MediaSession.Builder(this, player)
                    .setId("wezty-music")
                    .build();
            DefaultMediaNotificationProvider provider =
                    new DefaultMediaNotificationProvider.Builder(this)
                            .setChannelId(CHANNEL_ID)
                            .setNotificationId(NOTIFICATION_ID)
                            .build();
            // Must be set BEFORE addSession(): addSession() builds the
            // notification manager with the provider set at that moment
            // (the default one if none), and a provider set afterwards
            // is silently never used -- only the placeholder foreground
            // notification showed, with no title or controls.
            setMediaNotificationProvider(provider);
            addSession(mediaSession);
        } catch (Throwable t) {
            Log.e(TAG, "Media session setup failed", t);
        }
    }

    @Nullable
    @Override
    public MediaSession onGetSession(MediaSession.ControllerInfo controllerInfo) {
        return mediaSession;
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        try {
            super.onStartCommand(intent, flags, startId);
        } catch (Throwable t) {
            Log.e(TAG, "super.onStartCommand failed", t);
        }
        promoteToForeground();
        if (intent != null && intent.getAction() != null
                && intent.getAction().startsWith("WEZTY_")) {
            switch (intent.getAction()) {
                case "WEZTY_PLAY": play(); break;
                case "WEZTY_PAUSE": pause(); break;
                case "WEZTY_NEXT": next(); break;
                case "WEZTY_PREV": previous(); break;
                default: break;
            }
            updateMediaNotification();
        }
        if (intent != null && "PLAY_QUEUE".equals(intent.getAction())) {
            playQueue(
                    intent.getStringExtra("tracksJson"),
                    intent.getIntExtra("startIndex", 0),
                    intent.getIntExtra("repeatMode", 0),
                    intent.getBooleanExtra("shuffle", false));
        }
        return START_STICKY;
    }

    private void promoteToForeground() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager manager =
                        (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
                if (manager != null
                        && manager.getNotificationChannel(CHANNEL_ID) == null) {
                    manager.createNotificationChannel(new NotificationChannel(
                            CHANNEL_ID,
                            "WEZTY Music",
                            NotificationManager.IMPORTANCE_LOW));
                }
            }
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, CHANNEL_ID)
                    : new Notification.Builder(this);
            Notification notification = builder
                    .setContentTitle("WEZTY Music")
                    .setContentText("🎵")
                    .setSmallIcon(android.R.drawable.ic_media_play)
                    .setOngoing(true)
                    .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable t) {
            Log.e(TAG, "startForeground failed", t);
        }
    }

    /** tracksJson: [{url,title,artist,album}, ...] */
    public void playQueue(final String tracksJson, final int startIndex,
                          final int repeatMode, final boolean shuffle) {
        if (!onMainThread()) {
            handler.post(() -> playQueue(tracksJson, startIndex, repeatMode, shuffle));
            return;
        }
        if (player == null || tracksJson == null) return;
        try {
            JSONArray tracks = new JSONArray(tracksJson);
            List<MediaItem> items = new ArrayList<>();
            for (int i = 0; i < tracks.length(); i++) {
                JSONObject t = tracks.optJSONObject(i);
                if (t == null) continue;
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
        } catch (Throwable t) {
            Log.e(TAG, "playQueue failed", t);
        }
    }

    public void play() {
        if (!onMainThread()) {
            handler.post(this::play);
            return;
        }
        try {
            if (player != null) player.play();
        } catch (Throwable t) {
            Log.e(TAG, "play failed", t);
        }
    }

    public void pause() {
        if (!onMainThread()) {
            handler.post(this::pause);
            return;
        }
        try {
            if (player != null) player.pause();
        } catch (Throwable t) {
            Log.e(TAG, "pause failed", t);
        }
    }

    public void next() {
        if (!onMainThread()) {
            handler.post(this::next);
            return;
        }
        try {
            if (player == null) return;
            player.seekToNextMediaItem();
            player.play();
        } catch (Throwable t) {
            Log.e(TAG, "next failed", t);
        }
    }

    public void previous() {
        if (!onMainThread()) {
            handler.post(this::previous);
            return;
        }
        try {
            if (player == null) return;
            if (player.getCurrentPosition() > 3000) {
                player.seekTo(0);
            } else {
                player.seekToPreviousMediaItem();
            }
            player.play();
        } catch (Throwable t) {
            Log.e(TAG, "previous failed", t);
        }
    }

    public void seekTo(final long positionMs) {
        if (!onMainThread()) {
            handler.post(() -> seekTo(positionMs));
            return;
        }
        try {
            if (player != null) {
                player.seekTo(Math.max(0, positionMs));
                emitState();
                updateMediaNotification();
            }
        } catch (Throwable t) {
            Log.e(TAG, "seekTo failed", t);
        }
    }

    public void setRepeatMode(final int mode) {
        if (!onMainThread()) {
            handler.post(() -> setRepeatMode(mode));
            return;
        }
        try {
            if (player != null) player.setRepeatMode(toPlayerRepeatMode(mode));
        } catch (Throwable t) {
            Log.e(TAG, "setRepeatMode failed", t);
        }
    }

    public void setShuffle(final boolean enabled) {
        if (!onMainThread()) {
            handler.post(() -> setShuffle(enabled));
            return;
        }
        try {
            if (player != null) player.setShuffleModeEnabled(enabled);
        } catch (Throwable t) {
            Log.e(TAG, "setShuffle failed", t);
        }
    }

    public void stopPlayback() {
        if (!onMainThread()) {
            handler.post(this::stopPlayback);
            return;
        }
        try {
            if (player != null) {
                player.stop();
                player.clearMediaItems();
            }
        } catch (Throwable t) {
            Log.e(TAG, "stop failed", t);
        }
        lastState = emptyState();
        emitState();
        try {
            stopForeground(true);
        } catch (Throwable ignored) {
        }
        stopSelf();
    }

    private int toPlayerRepeatMode(int mode) {
        if (mode == 1) return Player.REPEAT_MODE_ALL;
        if (mode == 2) return Player.REPEAT_MODE_ONE;
        return Player.REPEAT_MODE_OFF;
    }

    public JSObject currentState() {
        if (!onMainThread() || player == null) {
            return lastState;
        }
        try {
            JSObject state = new JSObject();
            long duration = player.getDuration();
            state.put("playing", player.isPlaying());
            state.put("index", player.getCurrentMediaItemIndex());
            state.put("positionMs", Math.max(0, player.getCurrentPosition()));
            state.put("durationMs", duration == C.TIME_UNSET ? 0 : Math.max(0, duration));
            state.put("ended", player.getPlaybackState() == Player.STATE_ENDED);
            lastState = state;
            return state;
        } catch (Throwable t) {
            Log.e(TAG, "currentState failed", t);
            return lastState;
        }
    }

    private PendingIntent actionIntent(String action, int requestCode) {
        Intent intent = new Intent(this, PlaybackService.class);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getService(this, requestCode, intent, flags);
    }

    /**
     * Our own media notification (title, artist, prev/play-pause/next,
     * system seek bar via the media session token), refreshed on every
     * state change. The Media3 provider alone left only the placeholder
     * "WEZTY Music" notification on the user's phone, so this guarantees
     * title + controls in the shade and on the lock screen.
     */
    public void updateMediaNotification() {
        if (!onMainThread()) {
            handler.post(this::updateMediaNotification);
            return;
        }
        try {
            if (player == null || player.getCurrentMediaItem() == null) return;
            MediaMetadata metadata = player.getCurrentMediaItem().mediaMetadata;
            CharSequence title = metadata.title != null ? metadata.title : "WEZTY Music";
            CharSequence artist = metadata.artist != null ? metadata.artist : "";
            boolean playing = player.isPlaying();
            // emitState() runs on a 500ms ticker; only re-post the
            // notification when track or play state actually changes.
            String key = player.getCurrentMediaItemIndex() + "|" + title
                    + "|" + artist + "|" + playing;
            if (key.equals(lastNotificationKey)) return;
            lastNotificationKey = key;
            ensureChannel();
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Notification.Builder(this, CHANNEL_ID)
                    : new Notification.Builder(this);
            builder.setContentTitle(title)
                    .setContentText(artist)
                    .setSubText("WEZTY Music")
                    .setSmallIcon(android.R.drawable.ic_media_play)
                    .setCategory(Notification.CATEGORY_TRANSPORT)
                    .setVisibility(Notification.VISIBILITY_PUBLIC)
                    .setOngoing(playing)
                    .setOnlyAlertOnce(true)
                    .setShowWhen(false);
            Intent launch = getPackageManager()
                    .getLaunchIntentForPackage(getPackageName());
            if (launch != null) {
                int flags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    flags |= PendingIntent.FLAG_IMMUTABLE;
                }
                builder.setContentIntent(
                        PendingIntent.getActivity(this, 4700, launch, flags));
            }
            builder.addAction(new Notification.Action.Builder(
                    android.R.drawable.ic_media_previous, "Previous",
                    actionIntent("WEZTY_PREV", 4702)).build());
            builder.addAction(new Notification.Action.Builder(
                    playing ? android.R.drawable.ic_media_pause
                            : android.R.drawable.ic_media_play,
                    playing ? "Pause" : "Play",
                    actionIntent(playing ? "WEZTY_PAUSE" : "WEZTY_PLAY", 4703)).build());
            builder.addAction(new Notification.Action.Builder(
                    android.R.drawable.ic_media_next, "Next",
                    actionIntent("WEZTY_NEXT", 4704)).build());
            Notification.MediaStyle style = new Notification.MediaStyle()
                    .setShowActionsInCompactView(0, 1, 2);
            if (mediaSession != null) {
                Object token = mediaSession.getPlatformToken();
                if (token instanceof android.media.session.MediaSession.Token) {
                    style.setMediaSession(
                            (android.media.session.MediaSession.Token) token);
                }
            }
            builder.setStyle(style);
            Notification notification = builder.build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Throwable t) {
            Log.e(TAG, "updateMediaNotification failed", t);
        }
    }

    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager =
                (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (manager != null && manager.getNotificationChannel(CHANNEL_ID) == null) {
            manager.createNotificationChannel(new NotificationChannel(
                    CHANNEL_ID, "WEZTY Music",
                    NotificationManager.IMPORTANCE_LOW));
        }
    }

    private void emitState() {
        try {
            JSObject state = currentState();
            StateListener listener = stateListener;
            if (listener != null) {
                listener.onState(state);
            }
            updateMediaNotification();
        } catch (Throwable t) {
            Log.e(TAG, "emitState failed", t);
        }
    }

    /**
     * User swiped the app away from recents: stop the music and clear
     * the notification. Normal backgrounding (home button, switching
     * apps, screen lock) does NOT call this, so playback keeps going
     * in the background as intended -- only removing the task stops it.
     */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        try {
            handler.removeCallbacks(ticker);
            if (player != null) {
                player.stop();
                player.clearMediaItems();
            }
        } catch (Throwable t) {
            Log.e(TAG, "onTaskRemoved stop failed", t);
        }
        lastState = emptyState();
        lastNotificationKey = "";
        try {
            stopForeground(true);
        } catch (Throwable ignored) {
        }
        try {
            NotificationManager manager =
                    (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (manager != null) {
                manager.cancel(NOTIFICATION_ID);
            }
        } catch (Throwable ignored) {
        }
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(ticker);
        try {
            if (mediaSession != null) {
                mediaSession.release();
            }
        } catch (Throwable ignored) {
        }
        mediaSession = null;
        try {
            if (player != null) {
                player.release();
            }
        } catch (Throwable ignored) {
        }
        player = null;
        try {
            if (cache != null) {
                cache.release();
            }
        } catch (Throwable ignored) {
        }
        cache = null;
        if (instance == this) instance = null;
        super.onDestroy();
    }
}
