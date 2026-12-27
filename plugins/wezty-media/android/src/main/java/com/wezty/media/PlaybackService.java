package com.wezty.media;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.os.Bundle;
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
import androidx.media3.session.CommandButton;
import androidx.media3.session.MediaNotification;
import androidx.media3.session.MediaSession;
import androidx.media3.session.MediaSessionService;

import com.getcapacitor.JSObject;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

import com.google.common.collect.ImmutableList;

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
    private PendingIntent lastPrevIntent;
    private PendingIntent lastPlayPauseIntent;
    private PendingIntent lastNextIntent;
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
            ensureChannel();
            // Our own Soft Glass media notification is the ONLY poster.
            // Must be set BEFORE addSession(): addSession() builds the
            // notification manager with the provider set at that moment.
            setMediaNotificationProvider(new SoftGlassNotificationProvider());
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

    /**
     * Satisfy the startForegroundService() contract. CRITICAL: Media3's
     * MediaNotificationManager.startForeground() first calls
     * startForegroundService(startSelfIntent) and only then posts the
     * media notification -- so this onStartCommand arrives AFTER the
     * good notification and a placeholder here overwrites it, leaving
     * only "WEZTY Music" with no title/controls (the user's screenshot).
     * Therefore: if a track is loaded, re-post the SAME Soft Glass media
     * notification; the placeholder is only for the very first start
     * before any track exists.
     */
    private void promoteToForeground() {
        try {
            ensureChannel();
            Notification notification;
            if (player != null && player.getCurrentMediaItem() != null) {
                notification = buildMediaNotification(
                        lastPrevIntent != null ? lastPrevIntent
                                : actionIntent("WEZTY_PREV", 4702),
                        lastPlayPauseIntent != null ? lastPlayPauseIntent
                                : actionIntent(player.isPlaying()
                                        ? "WEZTY_PAUSE" : "WEZTY_PLAY", 4703),
                        lastNextIntent != null ? lastNextIntent
                                : actionIntent("WEZTY_NEXT", 4704));
            } else {
                Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? new Notification.Builder(this, CHANNEL_ID)
                        : new Notification.Builder(this);
                notification = builder
                        .setContentTitle("WEZTY Music")
                        .setContentText("\uD83C\uDFB5")
                        .setSmallIcon(appIconRes())
                        .setOngoing(true)
                        .build();
            }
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
        // getForegroundService: a plain getService PendingIntent cannot
        // start the service from the background on modern Android.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return PendingIntent.getForegroundService(this, requestCode, intent, flags);
        }
        return PendingIntent.getService(this, requestCode, intent, flags);
    }

    private int appIconRes() {
        int icon = getApplicationInfo().icon;
        return icon != 0 ? icon : android.R.drawable.ic_media_play;
    }

    private int actionIconRes(String name, int fallback) {
        int id = getResources().getIdentifier(name, "drawable", getPackageName());
        return id != 0 ? id : fallback;
    }

    private Bitmap appIconBitmap() {
        try {
            Drawable drawable = getPackageManager()
                    .getApplicationIcon(getPackageName());
            int size = 192;
            Bitmap bitmap = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(bitmap);
            drawable.setBounds(0, 0, size, size);
            drawable.draw(canvas);
            return bitmap;
        } catch (Throwable t) {
            Log.e(TAG, "app icon bitmap failed", t);
            return null;
        }
    }

    /**
     * Soft Glass media notification (user's style 1): song title,
     * "Abdelrhman/Wezty \u2022 WEZTY Music", WEZTY app icon as large +
     * small icon, dusty-rose colour, round rose prev / play-pause / next
     * actions. Android's MediaStyle renders the actions and the system
     * seek bar (from the media session) in the shade and on the lock
     * screen; fully custom glass buttons are not possible there, this is
     * as close as the platform allows.
     */
    private Notification buildMediaNotification(PendingIntent prevIntent,
                                                PendingIntent playPauseIntent,
                                                PendingIntent nextIntent) {
        MediaMetadata metadata = player != null && player.getCurrentMediaItem() != null
                ? player.getCurrentMediaItem().mediaMetadata : null;
        CharSequence title = metadata != null && metadata.title != null
                ? metadata.title : "WEZTY Music";
        CharSequence text = metadata != null && metadata.albumTitle != null
                ? metadata.albumTitle
                : (metadata != null && metadata.artist != null
                        ? metadata.artist : "WEZTY Music");
        boolean playing = player != null && player.isPlaying();
        ensureChannel();
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        builder.setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(appIconRes())
                .setCategory(Notification.CATEGORY_TRANSPORT)
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setOngoing(playing)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setColor(0xFFC0698C);
        Bitmap largeIcon = appIconBitmap();
        if (largeIcon != null) {
            builder.setLargeIcon(largeIcon);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            builder.setColorized(true);
        }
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
                actionIconRes("ic_wezty_prev", android.R.drawable.ic_media_previous),
                "Previous", prevIntent).build());
        builder.addAction(new Notification.Action.Builder(
                playing
                        ? actionIconRes("ic_wezty_pause", android.R.drawable.ic_media_pause)
                        : actionIconRes("ic_wezty_play", android.R.drawable.ic_media_play),
                playing ? "Pause" : "Play", playPauseIntent).build());
        builder.addAction(new Notification.Action.Builder(
                actionIconRes("ic_wezty_next", android.R.drawable.ic_media_next),
                "Next", nextIntent).build());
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
        Log.i(TAG, "media notification: " + title + " / " + text
                + " playing=" + playing);
        return builder.build();
    }

    /** Media3 provider: the single source of the media notification. */
    private class SoftGlassNotificationProvider implements MediaNotification.Provider {
        @Override
        public MediaNotification createNotification(
                MediaSession session,
                ImmutableList<CommandButton> mediaButtonPreferences,
                MediaNotification.ActionFactory actionFactory,
                MediaNotification.Provider.Callback onNotificationChangedCallback) {
            lastPrevIntent = actionFactory.createMediaActionPendingIntent(
                    session, Player.COMMAND_SEEK_TO_PREVIOUS);
            lastPlayPauseIntent = actionFactory.createMediaActionPendingIntent(
                    session, Player.COMMAND_PLAY_PAUSE);
            lastNextIntent = actionFactory.createMediaActionPendingIntent(
                    session, Player.COMMAND_SEEK_TO_NEXT);
            return new MediaNotification(NOTIFICATION_ID,
                    buildMediaNotification(lastPrevIntent, lastPlayPauseIntent,
                            lastNextIntent));
        }

        @Override
        public boolean handleCustomCommand(MediaSession session, String action,
                                           Bundle extras) {
            return false;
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

    private String lastWidgetTitle = null;
    private Boolean lastWidgetPlaying = null;

    /** Mirror title/playing into the widget snapshot prefs and refresh the
        music widget, only when something actually changed. */
    private void syncMusicWidget() {
        try {
            String title = "";
            boolean playing = false;
            if (player != null) {
                playing = player.isPlaying();
                if (player.getCurrentMediaItem() != null
                        && player.getCurrentMediaItem().mediaMetadata.title != null) {
                    title = String.valueOf(player.getCurrentMediaItem().mediaMetadata.title);
                }
            }
            if (title.equals(lastWidgetTitle)
                    && lastWidgetPlaying != null && playing == lastWidgetPlaying) return;
            lastWidgetTitle = title;
            lastWidgetPlaying = playing;
            getSharedPreferences("wezty_snapshot", MODE_PRIVATE).edit()
                    .putString("musicTitle", title)
                    .putBoolean("musicPlaying", playing)
                    .apply();
            Intent update = new Intent();
            update.setClassName(getPackageName(), "com.wezty.widgets.MusicWidget");
            update.setAction("android.appwidget.action.APPWIDGET_UPDATE");
            sendBroadcast(update);
        } catch (Throwable t) {
            Log.e(TAG, "music widget sync failed", t);
        }
    }

    private void emitState() {
        try {
            JSObject state = currentState();
            StateListener listener = stateListener;
            if (listener != null) {
                listener.onState(state);
            }
            syncMusicWidget();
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
