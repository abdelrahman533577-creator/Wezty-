package com.wezty.widgets;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.widget.RemoteViews;
abstract class CounterWidgetBase extends AppWidgetProvider {
    abstract long startMs(WeztySnapshot snap);
    abstract String title();
    abstract int requestCode();
    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        WeztySnapshot snap = new WeztySnapshot(ctx);
        long diff = System.currentTimeMillis() - startMs(snap);
        if (diff < 0) diff = 0;
        long days = diff / 86400000L;
        long hours = (diff / 3600000L) % 24;
        long mins = (diff / 60000L) % 60;
        for (int id : ids) {
            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_counter);
            v.setTextViewText(R.id.widget_counter_title, title());
            v.setTextViewText(R.id.widget_counter_days, String.valueOf(days));
            v.setTextViewText(R.id.widget_counter_sub,
                "يوم و" + hours + " ساعة و" + mins + " دقيقة 💗");
            v.setOnClickPendingIntent(R.id.widget_counter_root,
                WidgetUpdater.openAppIntent(ctx, requestCode()));
            mgr.updateAppWidget(id, v);
        }
        WidgetUpdater.scheduleMidnight(ctx);
    }
}
