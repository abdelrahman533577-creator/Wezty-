package com.wezty.widgets;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.widget.RemoteViews;
/** Controls drive the existing native PlaybackService (wezty-media). */
public class MusicWidget extends AppWidgetProvider {
    private PendingIntent serviceIntent(Context ctx, String action, int requestCode) {
        Intent intent = new Intent();
        intent.setComponent(new ComponentName(ctx.getPackageName(),
            "com.wezty.media.PlaybackService"));
        intent.setAction(action);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return PendingIntent.getForegroundService(ctx, requestCode, intent, flags);
        }
        return PendingIntent.getService(ctx, requestCode, intent, flags);
    }
    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        SharedPreferences prefs = ctx.getSharedPreferences(
            WeztySnapshot.PREFS, Context.MODE_PRIVATE);
        String title = prefs.getString("musicTitle", "");
        boolean playing = prefs.getBoolean("musicPlaying", false);
        for (int id : ids) {
            RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_music);
            views.setTextViewText(R.id.widget_music_title,
                title == null || title.isEmpty() ? "WEZTY Music 🎵" : title);
            views.setImageViewResource(R.id.widget_music_play,
                playing ? R.drawable.ic_widget_pause : R.drawable.ic_widget_play);
            views.setOnClickPendingIntent(R.id.widget_music_title,
                WidgetUpdater.openAppIntent(ctx, 4940));
            views.setOnClickPendingIntent(R.id.widget_music_prev,
                serviceIntent(ctx, "WEZTY_PREV", 4941));
            views.setOnClickPendingIntent(R.id.widget_music_play,
                serviceIntent(ctx, playing ? "WEZTY_PAUSE" : "WEZTY_PLAY", 4942));
            views.setOnClickPendingIntent(R.id.widget_music_next,
                serviceIntent(ctx, "WEZTY_NEXT", 4943));
            mgr.updateAppWidget(id, views);
        }
    }
}
