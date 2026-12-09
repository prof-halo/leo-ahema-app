package app.leoahema.staff;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import org.json.JSONObject;

/** Android clears geofences on restart; put the shop boundary back if the employee is still clocked in. */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent intent) {
        String a = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        if (WifiClockIn.config(c) != null) { try { WifiClockIn.register(c); } catch (Exception ignored) { } }
        JSONObject cfg = GeoStore.config(c);
        if (cfg == null) return;
        try { GeoRegistrar.register(c, cfg); } catch (SecurityException ignored) { /* permission removed */ }
        GeoSender.schedule(c);
    }
}
