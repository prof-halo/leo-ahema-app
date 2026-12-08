package app.leoahema.staff;

import android.content.Context;
import androidx.annotation.NonNull;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Scanner;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Delivers queued geofence events to Supabase (rpc geofence_event_by_token).
 * Runs through WorkManager with a network constraint, so events recorded while offline
 * are sent as soon as the phone is back online. Each event carries a client_key, so
 * a retry never creates a duplicate on the server.
 */
public class GeoSender extends Worker {
    public GeoSender(@NonNull Context c, @NonNull WorkerParameters p) { super(c, p); }

    static void schedule(Context c) {
        OneTimeWorkRequest req = new OneTimeWorkRequest.Builder(GeoSender.class)
            .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
            .setBackoffCriteria(androidx.work.BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build();
        WorkManager.getInstance(c).enqueueUniqueWork("leo-geofence-send", ExistingWorkPolicy.APPEND_OR_REPLACE, req);
    }

    @NonNull @Override
    public Result doWork() {
        Context c = getApplicationContext();
        JSONObject cfg = GeoStore.config(c);
        JSONArray q = GeoStore.queue(c);
        boolean retry = false;
        for (int i = 0; i < q.length(); i++) {
            JSONObject ev = q.optJSONObject(i);
            if (ev == null) continue;
            String url = ev.optString("supabase_url", cfg != null ? cfg.optString("supabaseUrl") : "");
            String key = ev.optString("anon_key", cfg != null ? cfg.optString("anonKey") : "");
            try {
                JSONObject body = new JSONObject();
                body.put("p_token", ev.getString("token"));
                body.put("p_client_key", ev.getString("client_key"));
                body.put("p_event", ev.getString("event"));
                body.put("p_device_at", ev.getString("device_at"));
                body.put("p_lat", ev.isNull("lat") ? JSONObject.NULL : ev.get("lat"));
                body.put("p_lng", ev.isNull("lng") ? JSONObject.NULL : ev.get("lng"));
                body.put("p_accuracy_m", ev.isNull("accuracy") ? JSONObject.NULL : ev.get("accuracy"));
                int code = post(url + "/rest/v1/rpc/geofence_event_by_token", key, body.toString(), c);
                if (code >= 200 && code < 300) GeoStore.removeKey(c, ev.getString("client_key"));
                else if (code >= 400 && code < 500) GeoStore.removeKey(c, ev.getString("client_key")); // token rejected: do not retry forever
                else retry = true;
            } catch (Exception e) {
                retry = true;
            }
        }
        return retry ? Result.retry() : Result.success();
    }

    private static int post(String url, String key, String json, Context c) throws Exception {
        HttpURLConnection con = (HttpURLConnection) new URL(url).openConnection();
        con.setConnectTimeout(15000);
        con.setReadTimeout(15000);
        con.setRequestMethod("POST");
        con.setDoOutput(true);
        con.setRequestProperty("Content-Type", "application/json");
        con.setRequestProperty("apikey", key);
        try (OutputStream os = con.getOutputStream()) { os.write(json.getBytes(StandardCharsets.UTF_8)); }
        int code = con.getResponseCode();
        if (code >= 200 && code < 300) {
            try (InputStream in = con.getInputStream(); Scanner s = new Scanner(in, "UTF-8").useDelimiter("\\A")) {
                if (s.hasNext()) GeoStore.saveLast(c, s.next());
            }
        }
        con.disconnect();
        return code;
    }
}
