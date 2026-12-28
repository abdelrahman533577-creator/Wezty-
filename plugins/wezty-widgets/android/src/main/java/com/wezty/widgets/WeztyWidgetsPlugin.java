package com.wezty.widgets;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.Manifest;
import android.content.pm.PackageManager;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * WEZTY native bridge (widgets removed 2026-12-27 at the owner's order).
 * Keeps: offline snapshot storage, one-time claim of any hearts queued by
 * the old widget, launcher badge count, app-shortcut / share-target launch
 * intents, and the distinct vibration channel for her chat messages.
 */
@CapacitorPlugin(name = "WeztyWidgets")
public class WeztyWidgetsPlugin extends Plugin {
    static final String PREFS = "wezty_snapshot";
    static final String HER_CHANNEL_ID = "wezty_her_chat";
    static final String LISTEN_RING_CHANNEL_ID = "wezty_listen_ring";
    private static final int MAX_SHARE_AUDIO_BYTES = 9 * 1024 * 1024;
    private static final Object HEART_LOCK = new Object();

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    @Override
    public void load() {
        createHerChatChannel();
        createListenRingChannel();
        if (getActivity() != null) captureLaunchIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        captureLaunchIntent(intent);
        notifyListeners("launchIntent", new JSObject());
    }

    /** Distinct vibration for her chat messages. A dedicated channel is the
        only way FCM notifications get a custom pattern; the system still
        honours silent mode, DND and the user's channel settings. */
    private void createHerChatChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getContext()
            .getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(HER_CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
            HER_CHANNEL_ID, "رسائل وزتي 💌", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("رسائل الشات من وزتي — اهتزاز مميز");
        ch.enableVibration(true);
        ch.setVibrationPattern(new long[]{0, 140, 90, 140, 90, 380});
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
        ch.setShowBadge(true);
        nm.createNotificationChannel(ch);
    }

    /** Listen-together invite ring: phone ringtone + long vibration,
        like an incoming call. Tap opens the app to accept/decline. */
    private void createListenRingChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getContext()
            .getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(LISTEN_RING_CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(
            LISTEN_RING_CHANNEL_ID, "رنين نسمع سوا 🎧", NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription("دعوة نسمع سوا — نغمة واهتزاز زي المكالمة");
        ch.enableVibration(true);
        long[] pattern = new long[61];
        for (int i = 0; i < pattern.length; i++) pattern[i] = (i % 2 == 0) ? 250 : 750;
        pattern[0] = 0;
        ch.setVibrationPattern(pattern);
        ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build());
        ch.setShowBadge(true);
        nm.createNotificationChannel(ch);
    }

    /** Store a shortcut/share intent for the web layer to consume once.
        Only our own shortcut action and ACTION_SEND are accepted. */
    private void captureLaunchIntent(Intent intent) {
        if (intent == null) return;
        try {
            String action = intent.getAction();
            JSObject pending = null;
            if ("com.wezty.action.SHORTCUT".equals(action)) {
                String target = intent.getStringExtra("target");
                if (target != null && target.matches("[a-z]+")) {
                    pending = new JSObject();
                    pending.put("kind", "shortcut");
                    pending.put("target", target);
                }
            } else if (Intent.ACTION_SEND.equals(action)) {
                String type = intent.getType() == null ? "" : intent.getType();
                pending = new JSObject();
                pending.put("kind", "share");
                pending.put("mime", type);
                CharSequence text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
                if (text != null) pending.put("text", text.toString());
                Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (stream != null) {
                    pending.put("uri", stream.toString());
                    pending.put("name", displayName(stream));
                }
            }
            if (pending != null) {
                prefs().edit().putString("pendingLaunch", pending.toString()).commit();
            }
        } catch (Exception ignored) {
        }
    }

    private String displayName(Uri uri) {
        try (Cursor c = getContext().getContentResolver()
                .query(uri, null, null, null, null)) {
            if (c != null && c.moveToFirst()) {
                int i = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (i >= 0 && c.getString(i) != null) return c.getString(i);
            }
        } catch (Exception ignored) {
        }
        return "";
    }

    /** Web layer polls this after login; returns and clears the pending
        shortcut/share action. Shared files are read here (the URI grant
        belongs to this app) and handed over as base64: photos downscaled
        to the same 1080px JPEG the Photos upload uses, audio capped 9MB. */
    @PluginMethod
    public void getPendingLaunch(PluginCall call) {
        String raw = prefs().getString("pendingLaunch", "");
        prefs().edit().remove("pendingLaunch").commit();
        JSObject r = new JSObject();
        if (raw == null || raw.isEmpty()) { call.resolve(r); return; }
        try {
            org.json.JSONObject p = new org.json.JSONObject(raw);
            r.put("kind", p.optString("kind", ""));
            r.put("target", p.optString("target", ""));
            r.put("mime", p.optString("mime", ""));
            r.put("text", p.optString("text", ""));
            r.put("name", p.optString("name", ""));
            String uriStr = p.optString("uri", "");
            if (!uriStr.isEmpty()) {
                Uri uri = Uri.parse(uriStr);
                String mime = p.optString("mime", "");
                if (mime.startsWith("image/")) {
                    String b64 = readImageBase64(uri);
                    if (b64 == null) r.put("error", "image_read_failed");
                    else r.put("dataBase64", b64);
                } else if (mime.startsWith("audio/")) {
                    String b64 = readAudioBase64(uri);
                    if (b64 == null) r.put("error", "audio_too_big_or_unreadable");
                    else r.put("dataBase64", b64);
                }
            }
        } catch (Exception e) {
            r.put("error", "pending_parse_failed");
        }
        call.resolve(r);
    }

    private String readImageBase64(Uri uri) {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            Bitmap bmp = BitmapFactory.decodeStream(in);
            if (bmp == null) return null;
            int w = bmp.getWidth(), h = bmp.getHeight();
            float scale = Math.min(1f, 1080f / Math.max(w, h));
            if (scale < 1f) {
                bmp = Bitmap.createScaledBitmap(bmp,
                    Math.max(1, Math.round(w * scale)),
                    Math.max(1, Math.round(h * scale)), true);
            }
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            bmp.compress(Bitmap.CompressFormat.JPEG, 80, out);
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    private String readAudioBase64(Uri uri) {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > MAX_SHARE_AUDIO_BYTES) return null;
            }
            if (out.size() == 0) return null;
            return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP);
        } catch (Exception e) {
            return null;
        }
    }

    /** Launcher badge count. HyperOS/MIUI launcher reads the
        APPLICATION_MESSAGE_UPDATE broadcast; stock Android shows the
        active-notification count instead, which FCM already drives. */
    @PluginMethod
    public void setBadge(PluginCall call) {
        int count = Math.max(0, call.getInt("count", 0));
        try {
            Intent intent = new Intent("android.intent.action.APPLICATION_MESSAGE_UPDATE");
            ComponentName cn = new ComponentName(getContext().getPackageName(),
                getContext().getPackageName() + ".MainActivity");
            intent.putExtra("android.intent.extra.update_application_component_name",
                cn.flattenToString());
            intent.putExtra("android.intent.extra.update_application_message_text",
                count > 0 ? String.valueOf(count) : "");
            getContext().sendBroadcast(intent);
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    /** Speaker toggle for voice calls. */
    @PluginMethod
    public void setSpeaker(PluginCall call) {
        boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        // WebRTC getUserMedia in the WebView needs the runtime mic
        // permission actually granted, not just declared.
        try {
            if (on && getActivity() != null && ContextCompat.checkSelfPermission(
                    getContext(), Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                ActivityCompat.requestPermissions(getActivity(),
                    new String[]{Manifest.permission.RECORD_AUDIO}, 7701);
            }
        } catch (Exception ignored) {
        }
        try {
            AudioManager am = (AudioManager) getContext()
                .getSystemService(Context.AUDIO_SERVICE);
            if (am != null) {
                am.setMode(on ? AudioManager.MODE_IN_COMMUNICATION
                              : AudioManager.MODE_NORMAL);
                am.setSpeakerphoneOn(on);
            }
        } catch (Exception ignored) {
        }
        call.resolve();
    }

    @PluginMethod
    public void setSnapshot(PluginCall call) {
        String json = call.getString("json", "");
        prefs().edit().putString("snapshot", json)
            .putLong("snapshotAt", System.currentTimeMillis()).commit();
        call.resolve();
    }

    @PluginMethod
    public void getSnapshot(PluginCall call) {
        JSObject r = new JSObject();
        r.put("json", prefs().getString("snapshot", ""));
        r.put("pendingHearts", prefs().getInt("pendingHearts", 0));
        r.put("pendingRole", prefs().getString("pendingRole", ""));
        call.resolve(r);
    }

    /** One-time claim of hearts queued by the removed widget. */
    @PluginMethod
    public void claimPendingHearts(PluginCall call) {
        JSObject r = new JSObject();
        synchronized (HEART_LOCK) {
            r.put("pendingHearts", prefs().getInt("pendingHearts", 0));
            r.put("pendingRole", prefs().getString("pendingRole", ""));
            prefs().edit().remove("pendingHearts").remove("pendingRole").commit();
        }
        call.resolve(r);
    }

    @PluginMethod
    public void addPendingHearts(PluginCall call) {
        int count = call.getInt("count", 0);
        String role = call.getString("role", "");
        if (count > 0) {
            synchronized (HEART_LOCK) {
                int pending = prefs().getInt("pendingHearts", 0);
                prefs().edit().putInt("pendingHearts", pending + count)
                    .putString("pendingRole", role).commit();
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void clearPendingHearts(PluginCall call) {
        prefs().edit().remove("pendingHearts").remove("pendingRole").commit();
        call.resolve();
    }

    @PluginMethod
    public void clearSnapshot(PluginCall call) {
        prefs().edit().clear().commit();
        call.resolve();
    }
}
