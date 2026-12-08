import { useEffect, useState } from "react";
import { askGeofencePermissions, geofenceSupported } from "./lib/geofence";

type State = "checking" | "ok" | "prompt" | "denied" | "unavailable";

/** Asks staff to turn on location every time the app opens, and keeps a banner up until it is on. */
export default function LocationGate() {
  const [state, setState] = useState<State>("checking");

  async function request() {
    if (geofenceSupported()) {
      const p = await askGeofencePermissions().catch(() => null);
      if (p && p.location === "granted") { setState(p.background === "granted" ? "ok" : "prompt"); return; }
    }
    if (!("geolocation" in navigator)) return setState("unavailable");
    navigator.geolocation.getCurrentPosition(
      () => setState((s) => (s === "prompt" && geofenceSupported() ? s : "ok")),
      (e) => setState(e.code === e.PERMISSION_DENIED ? "denied" : "unavailable"),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  }

  useEffect(() => {
    void request();
    const onVis = () => { if (document.visibilityState === "visible") void request(); };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  if (state === "ok" || state === "checking") return null;
  return (
    <div className="alert warn" style={{ margin: 12, position: "sticky", top: 0, zIndex: 5 }}>
      <b>Please turn on your location.</b>{" "}
      {state === "denied" ? <>Location is blocked for this app. Open your phone's settings, allow location for {geofenceSupported() ? "Leo-Ahema" : "this website in your browser"}, then come back.</>
        : state === "prompt" ? <>For automatic clock-out, set location to <b>"Allow all the time"</b> for Leo-Ahema in your phone's settings.</>
        : <>Your phone's location (GPS) seems to be off. Switch it on in quick settings.</>}{" "}
      <button className="btn small secondary" onClick={() => void request()}>Try again</button>
      <div className="muted" style={{ marginTop: 4 }}>Location is only recorded when you clock in or out, record a transaction, or leave the premises while clocked in.</div>
    </div>
  );
}
