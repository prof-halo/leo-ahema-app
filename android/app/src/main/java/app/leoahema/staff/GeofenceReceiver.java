package app.leoahema.staff;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingEvent;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import org.json.JSONObject;

/** Called by Google Play services when the phone crosses the shop boundary. Only boundary crossings are reported; the phone is not tracked in between. */
public class GeofenceReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        GeofencingEvent ev = GeofencingEvent.fromIntent(intent);
        if (ev == null || ev.hasError()) return;
        JSONObject cfg = GeoStore.config(c);
        if (cfg == null) return; // employee already clocked out
        int t = ev.getGeofenceTransition();
        String kind = t == Geofence.GEOFENCE_TRANSITION_EXIT ? "exit" : t == Geofence.GEOFENCE_TRANSITION_ENTER ? "enter" : null;
        if (kind == null) return;
        Location loc = ev.getTriggeringLocation();
        try {
            JSONObject o = new JSONObject();
            o.put("token", cfg.getString("token"));
            o.put("supabase_url", cfg.getString("supabaseUrl"));
            o.put("anon_key", cfg.getString("anonKey"));
            o.put("client_key", UUID.randomUUID().toString());
            o.put("event", kind);
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            o.put("device_at", f.format(new Date(loc != null ? loc.getTime() : System.currentTimeMillis())));
            o.put("lat", loc != null ? loc.getLatitude() : JSONObject.NULL);
            o.put("lng", loc != null ? loc.getLongitude() : JSONObject.NULL);
            o.put("accuracy", loc != null && loc.hasAccuracy() ? (double) loc.getAccuracy() : JSONObject.NULL);
            GeoStore.enqueue(c, o);
        } catch (Exception e) { return; }
        GeoSender.schedule(c);
        String biz = cfg.optString("businessName", "the shop");
        int grace = cfg.optInt("graceMinutes", 15);
        if ("exit".equals(kind)) {
            GeoNotify.show(c, 4101, "You have left the business premises",
                "You will be clocked out automatically in " + grace + " minutes unless you return. If you have finished work, open the app and clock out.");
        } else {
            GeoNotify.show(c, 4101, "Back at work", "Welcome back. Your automatic clock-out has been cancelled.");
        }
    }
}
