package com.wezty.media;

import android.content.Intent;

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
 */
@CapacitorPlugin(name = "WeztyMedia")
public class WeztyMediaPlugin extends Plugin {

    @Override
    public void load() {
        PlaybackService.setStateListener(state -> notifyListeners("stateChanged", state));
    }

    @PluginMethod
    public void playQueue(PluginCall call) {
        JSArray tracks = call.getArray("tracks");
        int startIndex = call.getInt("startIndex", 0);
        int repeatMode = call.getInt("repeatMode", 0);
        boolean shuffle = Boolean.TRUE.equals(call.getBoolean("shuffle", false));
        String tracksJson = tracks != null ? tracks.toString() : "[]";

        PlaybackService service = PlaybackService.getInstance();
        if (service != null) {
            service.playQueue(tracksJson, startIndex, repeatMode, shuffle);
        } else {
            // First play: start the service from the foreground app; it
            // promotes itself to a mediaPlayback foreground service with
            // the MediaStyle notification once playback begins.
            Intent intent = new Intent(getContext(), PlaybackService.class);
            intent.setAction("PLAY_QUEUE");
            intent.putExtra("tracksJson", tracksJson);
            intent.putExtra("startIndex", startIndex);
            intent.putExtra("repeatMode", repeatMode);
            intent.putExtra("shuffle", shuffle);
            getContext().startService(intent);
        }
        call.resolve();
    }

    @PluginMethod
    public void play(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) service.play();
        call.resolve();
    }

    @PluginMethod
    public void pause(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) service.pause();
        call.resolve();
    }

    @PluginMethod
    public void next(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) service.next();
        call.resolve();
    }

    @PluginMethod
    public void previous(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) service.previous();
        call.resolve();
    }

    @PluginMethod
    public void seekTo(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) {
            service.seekTo(call.getLong("positionMs", 0L));
        }
        call.resolve();
    }

    @PluginMethod
    public void setRepeatMode(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) service.setRepeatMode(call.getInt("mode", 0));
        call.resolve();
    }

    @PluginMethod
    public void setShuffle(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) {
            service.setShuffle(Boolean.TRUE.equals(call.getBoolean("enabled", false)));
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        if (service != null) service.stopPlayback();
        call.resolve();
    }

    @PluginMethod
    public void getState(PluginCall call) {
        PlaybackService service = PlaybackService.getInstance();
        JSObject state = service != null ? service.currentState() : new JSObject();
        if (service == null) {
            state.put("playing", false);
            state.put("index", -1);
            state.put("positionMs", 0);
            state.put("durationMs", 0);
        }
        call.resolve(state);
    }
}
