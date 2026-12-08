package app.leoahema.staff;

import android.Manifest;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONObject;

/**
 * JS bridge: LeoGeofence.start / stop / status / permission helpers.
 * Registers ONE circular geofence around the shop while the employee is clocked in,
 * removed again at clock-out. No continuous location tracking.
 */
@CapacitorPlugin(
    name = "LeoGeofence",
    permissions = {
        @Permission(alias = "location", strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }),
        @Permission(alias = "background", strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION }),
        @Permission(alias = "notifications", strings = { Manifest.permission.POST_NOTIFICATIONS })
    }
)
public class LeoGeofencePlugin extends Plugin {

    @Override
    public void load() { GeoSender.schedule(getContext()); } // flush anything left from offline time

    private JSObject permState() {
        JSObject r = new JSObject();
        r.put("location", getPermissionState("location").toString());
        r.put("background", Build.VERSION.SDK_INT >= 29 ? getPermissionState("background").toString() : getPermissionState("location").toString());
        r.put("notifications", Build.VERSION.SDK_INT >= 33 ? getPermissionState("notifications").toString() : "granted");
        return r;
    }

    @PluginMethod
    public void permissions(PluginCall call) { call.resolve(permState()); }

    @PluginMethod
    public void requestForeground(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 33) requestPermissionForAliases(new String[] { "location", "notifications" }, call, "permsDone");
        else requestPermissionForAlias("location", call, "permsDone");
    }

    /** Android 11+ sends the user to Settings > Location > "Allow all the time". Must be asked after foreground location. */
    @PluginMethod
    public void requestBackground(PluginCall call) {
        if (Build.VERSION.SDK_INT < 29) { call.resolve(permState()); return; }
        if (getPermissionState("location") != PermissionState.GRANTED) { call.reject("Allow location first"); return; }
        requestPermissionForAlias("background", call, "permsDone");
    }

    @PermissionCallback
    private void permsDone(PluginCall call) { call.resolve(permState()); }

    @PluginMethod
    public void start(PluginCall call) {
        String token = call.getString("token");
        Double lat = call.getDouble("lat"), lng = call.getDouble("lng");
        if (token == null || lat == null || lng == null) { call.reject("token, lat and lng are required"); return; }
        boolean bg = Build.VERSION.SDK_INT < 29 || getPermissionState("background") == PermissionState.GRANTED;
        if (getPermissionState("location") != PermissionState.GRANTED || !bg) { call.reject("NO_BACKGROUND_PERMISSION"); return; }
        try {
            JSONObject cfg = new JSONObject();
            cfg.put("token", token);
            cfg.put("lat", lat);
            cfg.put("lng", lng);
            cfg.put("radius", call.getDouble("radius", 100.0));
            cfg.put("graceMinutes", call.getInt("graceMinutes", 10));
            cfg.put("businessName", call.getString("businessName", "the shop"));
            cfg.put("supabaseUrl", call.getString("supabaseUrl"));
            cfg.put("anonKey", call.getString("anonKey"));
            GeoStore.saveConfig(getContext(), cfg);
            GeoRegistrar.register(getContext(), cfg)
                .addOnSuccessListener(v -> { JSObject r = new JSObject(); r.put("active", true); call.resolve(r); })
                .addOnFailureListener(e -> { GeoStore.clearConfig(getContext()); call.reject("Could not start geofence: " + e.getMessage()); });
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        GeoStore.clearConfig(getContext());
        GeoRegistrar.unregister(getContext())
            .addOnCompleteListener(t -> { JSObject r = new JSObject(); r.put("active", false); call.resolve(r); });
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject r = new JSObject();
        JSONObject cfg = GeoStore.config(getContext());
        r.put("active", cfg != null);
        r.put("pending", GeoStore.queue(getContext()).length());
        r.put("last", GeoStore.last(getContext()));
        if (cfg != null) r.put("businessName", cfg.optString("businessName"));
        call.resolve(r);
    }
}
