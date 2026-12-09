package app.leoahema.staff;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.location.Location;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.wifi.WifiInfo;
import android.net.wifi.WifiManager;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;
import com.google.android.gms.tasks.Tasks;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.Scanner;
import java.util.TimeZone;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;

/**
 * Automatic clock-in when the phone joins the shop Wi-Fi (e.g. "LeoNet Connect").
 * Android tells us about Wi-Fi connections through a PendingIntent network callback, which also
 * works when the app is closed. We then read the Wi-Fi name, take ONE location fix, and ask the
 * server (rpc wifi_clock_in) to clock in. The server checks the token, the Wi-Fi name, the time of
 * day and that the location is at a shop. No continuous tracking: one fix per Wi-Fi connection.
 */
final class WifiClockIn {
    private static final String PREFS = "leo_wifi_clockin";
    private WifiClockIn() {}

    static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    static JSONObject config(Context c) {
        String s = prefs(c).getString("config", null);
        if (s == null) return null;
        try { return new JSONObject(s); } catch (Exception e) { return null; }
    }
    static void saveConfig(Context c, JSONObject cfg) { prefs(c).edit().putString("config", cfg.toString()).apply(); }
    static void clear(Context c) { prefs(c).edit().clear().apply(); }

    static PendingIntent pending(Context c) {
        Intent i = new Intent(c, Receiver.class);
        // Must be mutable: Android adds the network details to the intent.
        return PendingIntent.getBroadcast(c, 7, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
    }

    static void register(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        NetworkRequest req = new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build();
        try { cm.unregisterNetworkCallback(pending(c)); } catch (Exception ignored) { }
        cm.registerNetworkCallback(req, pending(c));
    }

    static void unregister(Context c) {
        try { c.getSystemService(ConnectivityManager.class).unregisterNetworkCallback(pending(c)); } catch (Exception ignored) { }
    }

    /** Current Wi-Fi name without quotes, or null if Android will not tell us (location off / no permission). */
    @SuppressWarnings("deprecation")
    static String currentSsid(Context c) {
        WifiManager wm = (WifiManager) c.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        if (wm == null) return null;
        WifiInfo wi = wm.getConnectionInfo();
        if (wi == null) return null;
        String s = wi.getSSID();
        if (s == null || s.equals(WifiManager.UNKNOWN_SSID) || s.equals("<unknown ssid>")) return null;
        if (s.startsWith("\"") && s.endsWith("\"") && s.length() >= 2) s = s.substring(1, s.length() - 1);
        return s;
    }

    static void kick(Context c) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(Job.class)
            .setInitialDelay(5, TimeUnit.SECONDS) // let the Wi-Fi connection settle
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .build();
        WorkManager.getInstance(c).enqueueUniqueWork("leo-wifi-clockin", ExistingWorkPolicy.KEEP, req);
    }

    /** Receives "a Wi-Fi network is available" from Android. */
    public static class Receiver extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent intent) { if (config(c) != null) kick(c); }
    }

    public static class Job extends Worker {
        public Job(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

        @SuppressLint("MissingPermission")
        @NonNull @Override
        public Result doWork() {
            Context c = getApplicationContext();
            JSONObject cfg = config(c);
            if (cfg == null) return Result.success();
            String want = cfg.optString("ssid", "LeoNet Connect").trim();
            String ssid = currentSsid(c);
            if (ssid == null || !ssid.trim().equalsIgnoreCase(want)) return Result.success();

            long now = System.currentTimeMillis();
            if (now - prefs(c).getLong("last_try", 0) < 10 * 60_000L) return Result.success(); // at most once per 10 minutes
            prefs(c).edit().putLong("last_try", now).apply();

            Location loc = null;
            try {
                FusedLocationProviderClient f = LocationServices.getFusedLocationProviderClient(c);
                loc = Tasks.await(f.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, new CancellationTokenSource().getToken()), 40, TimeUnit.SECONDS);
                if (loc == null) loc = Tasks.await(f.getLastLocation(), 10, TimeUnit.SECONDS);
            } catch (Exception ignored) { }

            try {
                JSONObject body = new JSONObject();
                body.put("p_token", cfg.getString("token"));
                body.put("p_client_key", UUID.randomUUID().toString());
                body.put("p_ssid", ssid);
                SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
                fmt.setTimeZone(TimeZone.getTimeZone("UTC"));
                body.put("p_device_at", fmt.format(new Date()));
                body.put("p_lat", loc != null ? loc.getLatitude() : JSONObject.NULL);
                body.put("p_lng", loc != null ? loc.getLongitude() : JSONObject.NULL);
                body.put("p_accuracy_m", loc != null && loc.hasAccuracy() ? (double) loc.getAccuracy() : JSONObject.NULL);
                String[] res = post(cfg.getString("supabaseUrl") + "/rest/v1/rpc/wifi_clock_in", cfg.getString("anonKey"), body.toString());
                int code = Integer.parseInt(res[0]);
                if (code >= 500) { prefs(c).edit().putLong("last_try", 0).apply(); return Result.retry(); }
                if (code >= 400) return Result.success();
                JSONObject r = new JSONObject(res[1]);
                String status = r.optString("status");
                prefs(c).edit().putString("last_status", status + " " + fmt.format(new Date())).apply();
                switch (status) {
                    case "clocked_in": {
                        JSONObject g = new JSONObject();
                        g.put("token", r.getString("geofence_token"));
                        g.put("lat", r.getDouble("lat"));
                        g.put("lng", r.getDouble("lng"));
                        g.put("radius", r.optDouble("radius", 100));
                        g.put("graceMinutes", r.optInt("grace_minutes", 15));
                        g.put("businessName", r.optString("business_name", "the shop"));
                        g.put("supabaseUrl", cfg.getString("supabaseUrl"));
                        g.put("anonKey", cfg.getString("anonKey"));
                        GeoStore.saveConfig(c, g);
                        try { GeoRegistrar.register(c, g); } catch (SecurityException ignored) { }
                        GeoNotify.show(c, 4102, "Clocked in automatically",
                            "You joined " + ssid + " at " + r.optString("business_name", "the shop") + ". Have a good day at work.");
                        break;
                    }
                    case "invalid_token": case "inactive":
                        clear(c); unregister(c);
                        break;
                    case "not_at_shop": case "no_location": case "low_accuracy":
                        GeoNotify.show(c, 4102, "Could not clock you in automatically",
                            "You joined " + ssid + " but your location could not confirm you are at the shop. Open the app and clock in.");
                        break;
                    default: break; // already clocked in, outside hours, etc.
                }
            } catch (Exception e) {
                prefs(c).edit().putLong("last_try", 0).apply();
                return Result.retry();
            }
            return Result.success();
        }
    }

    private static String[] post(String url, String key, String json) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(15000);
        con.setRequestMethod("POST");
        con.setDoOutput(true);
        con.setRequestProperty("Content-Type", "application/json");
        con.setRequestProperty("apikey", key);
        try (OutputStream os = con.getOutputStream()) { os.write(json.getBytes(StandardCharsets.UTF_8)); }
        int code = con.getResponseCode();
        String text = "";
        try (InputStream in = code < 400 ? con.getInputStream() : con.getErrorStream(); Scanner s = new Scanner(in, "UTF-8").useDelimiter("\\A")) {
            if (s.hasNext()) text = s.next();
        } catch (Exception ignored) { }
        con.disconnect();
        return new String[] { String.valueOf(code), text };
    }
}
