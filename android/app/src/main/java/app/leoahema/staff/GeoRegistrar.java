package app.leoahema.staff;

import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingClient;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.tasks.Task;
import java.util.Collections;
import org.json.JSONObject;

final class GeoRegistrar {
    static final String FENCE_ID = "leo-shop";
    private GeoRegistrar() {}

    static PendingIntent pending(Context c) {
        Intent i = new Intent(c, GeofenceReceiver.class);
        return PendingIntent.getBroadcast(c, 0, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
    }

    @SuppressLint("MissingPermission")
    static Task<Void> register(Context c, JSONObject cfg) {
        Geofence fence = new Geofence.Builder()
            .setRequestId(FENCE_ID)
            .setCircularRegion(cfg.optDouble("lat"), cfg.optDouble("lng"), (float) cfg.optDouble("radius", 100))
            .setExpirationDuration(Geofence.NEVER_EXPIRE)
            .setTransitionTypes(Geofence.GEOFENCE_TRANSITION_ENTER | Geofence.GEOFENCE_TRANSITION_EXIT)
            .setNotificationResponsiveness(60_000)
            .build();
        GeofencingRequest req = new GeofencingRequest.Builder()
            .setInitialTrigger(0) // no event at registration; only real crossings
            .addGeofences(Collections.singletonList(fence))
            .build();
        GeofencingClient client = LocationServices.getGeofencingClient(c);
        return client.addGeofences(req, pending(c));
    }

    static Task<Void> unregister(Context c) {
        return LocationServices.getGeofencingClient(c).removeGeofences(Collections.singletonList(FENCE_ID));
    }
}
