package com.wezty.widgets;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
public class MidnightReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context ctx, Intent intent) {
        WidgetUpdater.updateAll(ctx);
        WidgetUpdater.scheduleMidnight(ctx);
    }
}
