package com.wezty.widgets;
import android.content.Context;
import android.content.SharedPreferences;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
@CapacitorPlugin(name = "WeztyWidgets")
public class WeztyWidgetsPlugin extends Plugin {
    static final String PREFS = "wezty_snapshot";
    private SharedPreferences prefs() { return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    @PluginMethod public void setSnapshot(PluginCall call) {
        String json = call.getString("json", "");
        prefs().edit().putString("snapshot", json).putLong("snapshotAt", System.currentTimeMillis()).commit();
        WidgetUpdater.updateAll(getContext());
        WidgetUpdater.scheduleMidnight(getContext());
        call.resolve();
    }
    @PluginMethod public void getSnapshot(PluginCall call) {
        JSObject r = new JSObject();
        r.put("json", prefs().getString("snapshot", ""));
        r.put("pendingHearts", prefs().getInt("pendingHearts", 0));
        r.put("pendingRole", prefs().getString("pendingRole", ""));
        call.resolve(r);
    }
    /** Atomically take queued widget hearts so the web layer can flush
        them to Firestore exactly once; on failure it re-queues via
        addPendingHearts. */
    @PluginMethod public void claimPendingHearts(PluginCall call) {
        JSObject r = new JSObject();
        synchronized (MissHeartWidget.class) {
            r.put("pendingHearts", prefs().getInt("pendingHearts", 0));
            r.put("pendingRole", prefs().getString("pendingRole", ""));
            prefs().edit().remove("pendingHearts").remove("pendingRole").commit();
        }
        WidgetUpdater.update(getContext(), MissHeartWidget.class);
        call.resolve(r);
    }
    @PluginMethod public void addPendingHearts(PluginCall call) {
        int count = call.getInt("count", 0);
        String role = call.getString("role", "");
        if (count > 0) {
            synchronized (MissHeartWidget.class) {
                int pending = prefs().getInt("pendingHearts", 0);
                prefs().edit().putInt("pendingHearts", pending + count)
                    .putString("pendingRole", role).commit();
            }
            WidgetUpdater.update(getContext(), MissHeartWidget.class);
        }
        call.resolve();
    }
    @PluginMethod public void clearPendingHearts(PluginCall call) {
        prefs().edit().remove("pendingHearts").remove("pendingRole").commit();
        call.resolve();
    }
    @PluginMethod public void clearSnapshot(PluginCall call) {
        prefs().edit().clear().commit();
        call.resolve();
    }
}
