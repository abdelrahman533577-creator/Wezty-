package com.wezty.widgets;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import java.util.Calendar;
import java.util.TimeZone;
/** Refresh helpers: explicit updates + one midnight alarm (no polling). */
final class WidgetUpdater {
    static final String ACTION_MIDNIGHT = "com.wezty.widgets.MIDNIGHT_REFRESH";
    static final String ACTION_HEART = "com.wezty.widgets.HEART_TAP";
    private WidgetUpdater() {}
    static void updateAll(Context ctx) {
        update(ctx, DailyMessageWidget.class);
        update(ctx, MissHeartWidget.class);
        update(ctx, DaysWidget.class);
        update(ctx, MusicWidget.class);
        update(ctx, CounterYouWidget.class);
        update(ctx, CounterIWidget.class);
    }
    static void update(Context ctx, Class<?> provider) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, provider));
        if (ids.length == 0) return;
        Intent intent = new Intent(ctx, provider);
        intent.setAction(AppWidgetManager.ACTION_APPWIDGET_UPDATE);
        intent.putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids);
        ctx.sendBroadcast(intent);
    }
    static PendingIntent openAppIntent(Context ctx, int requestCode) {
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) launch = new Intent();
        launch.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(ctx, requestCode, launch, flags);
    }
    static PendingIntent broadcastIntent(Context ctx, Class<?> provider, String action, int requestCode) {
        Intent intent = new Intent(ctx, provider);
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(ctx, requestCode, intent, flags);
    }
    /** One alarm at next Cairo midnight so days/daily roll over; rescheduled each fire. */
    static void scheduleMidnight(Context ctx) {
        try {
            Calendar c = Calendar.getInstance(TimeZone.getTimeZone("Africa/Cairo"));
            c.add(Calendar.DAY_OF_YEAR, 1);
            c.set(Calendar.HOUR_OF_DAY, 0); c.set(Calendar.MINUTE, 0);
            c.set(Calendar.SECOND, 5); c.set(Calendar.MILLISECOND, 0);
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = broadcastIntent(ctx, MidnightReceiver.class, ACTION_MIDNIGHT, 4901);
            am.setAndAllowWhileIdle(AlarmManager.RTC, c.getTimeInMillis(), pi);
        } catch (Throwable ignored) {}
    }
}
