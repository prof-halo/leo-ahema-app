package app.leoahema.staff;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Stores the active geofence settings and the queue of events not yet delivered to the server. */
final class GeoStore {
    private static final String PREFS = "leo_geofence";
    private GeoStore() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static void saveConfig(Context c, JSONObject cfg) { prefs(c).edit().putString("config", cfg.toString()).apply(); }

    static JSONObject config(Context c) {
        String s = prefs(c).getString("config", null);
        if (s == null) return null;
        try { return new JSONObject(s); } catch (JSONException e) { return null; }
    }

    static void clearConfig(Context c) { prefs(c).edit().remove("config").apply(); }

    static synchronized void enqueue(Context c, JSONObject ev) {
        JSONArray q = queue(c);
        q.put(ev);
        prefs(c).edit().putString("queue", q.toString()).apply();
    }

    static synchronized JSONArray queue(Context c) {
        try { return new JSONArray(prefs(c).getString("queue", "[]")); } catch (JSONException e) { return new JSONArray(); }
    }

    static synchronized void removeKey(Context c, String clientKey) {
        JSONArray q = queue(c), keep = new JSONArray();
        for (int i = 0; i < q.length(); i++) {
            JSONObject o = q.optJSONObject(i);
            if (o != null && !clientKey.equals(o.optString("client_key"))) keep.put(o);
        }
        prefs(c).edit().putString("queue", keep.toString()).apply();
    }

    static void saveLast(Context c, String json) { prefs(c).edit().putString("last_result", json).apply(); }
    static String last(Context c) { return prefs(c).getString("last_result", null); }
}
