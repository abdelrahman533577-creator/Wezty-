package com.wezty.widgets;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;
public class DaysWidget extends AppWidgetProvider {
    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WeztySnapshot snap = new WeztySnapshot(ctx);
        String next = snap.nextTimelineLabel();
        for (int id : ids) {
            RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_days);
            views.setTextViewText(R.id.widget_days_count,
                String.valueOf(snap.daysTogether()));
            views.setTextViewText(R.id.widget_days_next, next);
            views.setViewVisibility(R.id.widget_days_next,
                next.isEmpty() ? View.GONE : View.VISIBLE);
            views.setOnClickPendingIntent(R.id.widget_days_root,
                WidgetUpdater.openAppIntent(ctx, 4930));
            mgr.updateAppWidget(id, views);
        }
        WidgetUpdater.scheduleMidnight(ctx);
    }
}
