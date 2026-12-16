package com.wezty.media;

import android.content.Intent;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Capacitor bridge to {@link PlaybackService}. The web player calls these
 * methods when the native plugin is present (new APK) and falls back to
 * HTML audio otherwise (old APK / browser).
 *
 * Plugin methods run on Capacitor's bridge thread, NOT the main thread.
 * PlaybackService re-posts every player call to the main looper itself;
 * this class additionally wraps everything so a native failure rejects
 * the call (web then falls back to HTML audio) instead of crashing.
 */
@CapacitorPlugin(name = "WeztyMedia")
public class WeztyMediaPlugin extends Plugin {

    private static final String TAG = "WeztyMedia";

    @Override
    public void load() {
        PlaybackService.setStateListener(state -> {
            try {
                notifyListeners("stateChanged", state);
            } catch (Throwable t) {
                Log.e(TAG, "notifyListeners failed", t);
            }
        });
    }

    @PluginMethod
    public void playQueue(PluginCall call) {
        try {
            JSArray tracks = call.getArray("tracks");
            int startIndex = call.getInt("startIndex", 0);
            int repeatMode = call.getInt("repeatMode", 0);
            boolean shuffle = Boolean.TRUE.equals(call.getBoolean("shuffle", false));
            String tracksJson = tracks != null ? tracks.toString() : "[]";

            PlaybackService service = PlaybackService.getInstance();
            if (service != null) {
                service.playQueue(tracksJson, startIndex, repeatMode, shuffle);
            } else {
                Intent intent = new Intent(getContext(), PlaybackService.class);
                intent.setAction("PLAY_QUEUE");
                intent.putExtra("tracksJson", tracksJson);
                intent.putExtra("startIndex", startIndex);
                intent.putExtra("repeatMode", repeatMode);
                intent.putExtra("shuffle", shuffle);
                // Foreground-service start: the service promotes itself
                // synchronously in onStartCommand. Plain startService +
                // lazy Media3 promotion got the app killed on play.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    getContext().startForegroundService(intent);
                } else {
                    getContext().startService(intent);
                }
            }
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "playQueue failed", t);
            call.reject("Native playback unavailable", String.valueOf(t));
        }
    }

    @PluginMethod
    public void play(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) service.play();
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "play failed", t);
            call.reject("Native playback unavailable", String.valueOf(t));
        }
    }

    @PluginMethod
    public void pause(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) service.pause();
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "pause failed", t);
            call.resolve();
        }
    }

    @PluginMethod
    public void next(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) service.next();
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "next failed", t);
            call.reject("Native playback unavailable", String.valueOf(t));
        }
    }

    @PluginMethod
    public void previous(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) service.previous();
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "previous failed", t);
            call.reject("Native playback unavailable", String.valueOf(t));
        }
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) {
                // Capacitor's PluginCall.getLong() only returns a value when
                // the JSON number was parsed as java.lang.Long. Numbers from
                // JS arrive as Integer, so getLong() silently returned the
                // 0 default and EVERY seek restarted the song from 0.
                // Parse any Number instead.
                Object raw = call.getData().opt("positionMs");
                long positionMs = raw instanceof Number
                        ? ((Number) raw).longValue() : 0L;
                Log.i(TAG, "seekTo positionMs=" + positionMs);
                service.seekTo(positionMs);
            }
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "seekTo failed", t);
            call.resolve();
        }
    }

    @PluginMethod
    public void setRepeatMode(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) service.setRepeatMode(call.getInt("mode", 0));
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "setRepeatMode failed", t);
            call.resolve();
        }
    }

    @PluginMethod
    public void setShuffle(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) {
                service.setShuffle(Boolean.TRUE.equals(call.getBoolean("enabled", false)));
            }
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "setShuffle failed", t);
            call.resolve();
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            if (service != null) service.stopPlayback();
            call.resolve();
        } catch (Throwable t) {
            Log.e(TAG, "stop failed", t);
            call.resolve();
        }
    }

    @PluginMethod
    public void getState(PluginCall call) {
        try {
            PlaybackService service = PlaybackService.getInstance();
            JSObject state = service != null ? service.currentState() : new JSObject();
            if (service == null) {
                state.put("playing", false);
                state.put("index", -1);
                state.put("positionMs", 0);
                state.put("durationMs", 0);
            }
            call.resolve(state);
        } catch (Throwable t) {
            Log.e(TAG, "getState failed", t);
            JSObject state = new JSObject();
            state.put("playing", false);
            state.put("index", -1);
            state.put("positionMs", 0);
            state.put("durationMs", 0);
            call.resolve(state);
        }
    }
}
