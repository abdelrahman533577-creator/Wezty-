package com.wezty.widgets;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;
/**
 * Pressable miss-you heart. Taps queue optimistically in prefs; the web
 * layer flushes them to Firestore on next app open (no tokens stored,
 * no second login). Count shown includes queued taps as feedback.
 */
public class MissHeartWidget extends AppWidgetProvider {
    @Override public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (WidgetUpdater.ACTION_HEART.equals(intent.getAction())) {
            WeztySnapshot snap = new WeztySnapshot(ctx);
            String role = snap.role();
            if ("admin".equals(role) || "viewer".equals(role)) {
                SharedPreferences prefs = snap.prefs();
                synchronized (MissHeartWidget.class) {
                    int pending = prefs.getInt("pendingHearts", 0);
                    prefs.edit()
                        .putInt("pendingHearts", pending + 1)
                        .putString("pendingRole", role)
                        .commit();
                }
            }
            WidgetUpdater.update(ctx, MissHeartWidget.class);
        }
    }
    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WeztySnapshot snap = new WeztySnapshot(ctx);
        for (int id : ids) {
            RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_heart);
            views.setTextViewText(R.id.widget_heart_label,
                snap.isViewer() ? "وحشتني" : "وحشتيني");
            views.setTextViewText(R.id.widget_heart_count,
                String.valueOf(snap.ownHearts()));
            views.setOnClickPendingIntent(R.id.widget_heart_root,
                WidgetUpdater.broadcastIntent(ctx, MissHeartWidget.class,
                    WidgetUpdater.ACTION_HEART, 4920));
            mgr.updateAppWidget(id, views);
        }
    }
}
