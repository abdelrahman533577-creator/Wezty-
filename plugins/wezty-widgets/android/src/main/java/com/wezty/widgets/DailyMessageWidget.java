package com.wezty.widgets;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;
public class DailyMessageWidget extends AppWidgetProvider {
    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WeztySnapshot snap = new WeztySnapshot(ctx);
        for (int id : ids) {
            RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_daily);
            views.setTextViewText(R.id.widget_daily_teaser, snap.dailyTeaser());
            views.setOnClickPendingIntent(R.id.widget_daily_root,
                WidgetUpdater.openAppIntent(ctx, 4910));
            mgr.updateAppWidget(id, views);
        }
        WidgetUpdater.scheduleMidnight(ctx);
    }
}
