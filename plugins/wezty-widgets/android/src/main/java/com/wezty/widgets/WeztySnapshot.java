package com.wezty.widgets;
import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONObject;
import java.util.Calendar;
import java.util.TimeZone;
/** Reads the snapshot the web layer writes (zero extra Firestore reads). */
final class WeztySnapshot {
    static final String PREFS = "wezty_snapshot";
    // June 23, 2026 2:14 PM Africa/Cairo — "she first said I love you".
    static final long DAYS_START_MS = 1782216840000L;
    private final SharedPreferences prefs;
    private final JSONObject snap;
    WeztySnapshot(Context ctx) {
        prefs = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        JSONObject parsed;
        try { parsed = new JSONObject(prefs.getString("snapshot", "{}")); }
        catch (Exception e) { parsed = new JSONObject(); }
        snap = parsed;
    }
    SharedPreferences prefs() { return prefs; }
    String str(String key, String fallback) {
        String v = snap.optString(key, "");
        return v == null || v.isEmpty() ? fallback : v;
    }
    long num(String key, long fallback) { return snap.optLong(key, fallback); }
    String role() { return str("role", ""); }
    boolean isViewer() { return "viewer".equals(role()); }
    /** Teaser only; stale (not today's Cairo date) shows a neutral line. */
    String dailyTeaser() {
        String date = str("dailyDate", "");
        if (!date.isEmpty() && !date.equals(cairoTodayKey())) {
            return "رسالة جديدة مستنياكي جوه 💌";
        }
        return str("dailyTeaser", "افتح WEZTY عشان تشوف رسالة اليوم 💌");
    }
    static String cairoTodayKey() {
        Calendar c = Calendar.getInstance(TimeZone.getTimeZone("Africa/Cairo"));
        return String.format(java.util.Locale.US, "%04d-%02d-%02d",
            c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH));
    }
    long daysTogether() {
        long start = num("daysStartMs", DAYS_START_MS);
        long diff = System.currentTimeMillis() - start;
        return diff < 0 ? 0 : diff / 86400000L;
    }
    /** Next timeline label; web layer already role-filtered future entries. */
    String nextTimelineLabel() {
        String date = str("nextTimelineDate", "");
        if (date.length() != 10) return "";
        // Defensive: a viewer must never see a future date, even if an old
        // snapshot somehow contains one.
        if (isViewer() && date.compareTo(cairoTodayKey()) > 0) return "";
        try {
            int d = Integer.parseInt(date.substring(8, 10));
            int m = Integer.parseInt(date.substring(5, 7));
            return "الجاي: " + d + "/" + m;
        } catch (Exception e) { return ""; }
    }
    int ownHearts() {
        long base = isViewer() ? num("heartsViewer", 0) : num("heartsAdmin", 0);
        return (int) base + prefs.getInt("pendingHearts", 0);
    }
}
