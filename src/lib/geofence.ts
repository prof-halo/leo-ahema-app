import { Capacitor, registerPlugin } from "@capacitor/core";
import { supabase } from "./supabase";
import type { AttendanceSession, Business } from "./types";

type Perm = "granted" | "denied" | "prompt" | "prompt-with-rationale";
interface Perms { location: Perm; background: Perm; notifications: Perm }
interface LeoGeofencePlugin {
  permissions(): Promise<Perms>;
  requestForeground(): Promise<Perms>;
  requestBackground(): Promise<Perms>;
  start(o: { token: string; lat: number; lng: number; radius: number; graceMinutes: number; businessName: string; supabaseUrl: string; anonKey: string }): Promise<{ active: boolean }>;
  stop(): Promise<{ active: boolean }>;
  status(): Promise<{ active: boolean; pending: number; last?: string | null; businessName?: string }>;
  enableWifiClockIn(o: { token: string; ssid: string; supabaseUrl: string; anonKey: string }): Promise<{ enabled: boolean; ssid: string }>;
  disableWifiClockIn(): Promise<{ enabled: boolean; token?: string | null }>;
  wifiStatus(): Promise<{ enabled: boolean; ssid?: string | null; currentSsid?: string | null; lastStatus?: string | null }>;
}

const Native = registerPlugin<LeoGeofencePlugin>("LeoGeofence");

/** True only inside the Android app. A web browser/PWA cannot watch the shop boundary in the background. */
export const geofenceSupported = () => Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android";

export async function geofencePermissions(): Promise<Perms | null> {
  if (!geofenceSupported()) return null;
  return Native.permissions();
}

export async function askGeofencePermissions(): Promise<Perms | null> {
  if (!geofenceSupported()) return null;
  let p = await Native.permissions();
  if (p.location !== "granted" || p.notifications !== "granted") p = await Native.requestForeground();
  if (p.location === "granted" && p.background !== "granted") p = await Native.requestBackground();
  return p;
}

export type StartResult = "started" | "unsupported" | "no_shop_location" | "no_permission" | "error";

/** Called right after a successful clock-in: one geofence around the shop until clock-out. */
export async function startGeofence(s: AttendanceSession, b: Business | undefined): Promise<StartResult> {
  if (!geofenceSupported()) return "unsupported";
  if (!b || b.latitude == null || b.longitude == null) return "no_shop_location";
  const perms = await askGeofencePermissions();
  if (!perms || perms.location !== "granted" || perms.background !== "granted") return "no_permission";
  const { data: token, error } = await supabase.rpc("issue_geofence_token", { p_session_id: s.id });
  if (error || !token) return "error";
  try {
    await Native.start({
      token: token as string, lat: b.latitude, lng: b.longitude, radius: b.geofence_radius_m || 100,
      graceMinutes: b.grace_minutes || 15, businessName: b.name,
      supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string, anonKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
    });
    return "started";
  } catch (e) {
    return String((e as Error).message).includes("NO_BACKGROUND_PERMISSION") ? "no_permission" : "error";
  }
}

export async function stopGeofence() { if (geofenceSupported()) await Native.stop().catch(() => undefined); }
export async function geofenceStatus() { return geofenceSupported() ? Native.status().catch(() => null) : null; }

// ---- Automatic clock-in on the shop Wi-Fi (Android app only; the server also checks GPS) ----
export type WifiState = { enabled: boolean; ssid?: string | null; currentSsid?: string | null; lastStatus?: string | null };
export async function wifiClockInStatus(): Promise<WifiState | null> {
  if (!geofenceSupported()) return null;
  try { return await Native.wifiStatus(); } catch { return null; } // older app version without this feature
}
export async function enableWifiClockIn(): Promise<"enabled" | "unsupported" | "no_permission" | "update_app" | string> {
  if (!geofenceSupported()) return "unsupported";
  const perms = await askGeofencePermissions();
  if (!perms || perms.location !== "granted" || perms.background !== "granted") return "no_permission";
  const { data, error } = await supabase.rpc("issue_wifi_clockin_token", { p_device_label: navigator.userAgent.slice(0, 80) });
  if (error) return error.message;
  const d = data as { token: string; ssid: string };
  try {
    await Native.enableWifiClockIn({ token: d.token, ssid: d.ssid, supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string, anonKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string });
    return "enabled";
  } catch (e) {
    const m = String((e as Error).message);
    await supabase.rpc("revoke_wifi_clockin", { p_token: d.token });
    return m.includes("NO_BACKGROUND_PERMISSION") ? "no_permission" : m.includes("not implemented") ? "update_app" : m;
  }
}
export async function disableWifiClockIn() {
  if (!geofenceSupported()) return;
  try { const r = await Native.disableWifiClockIn(); if (r.token) await supabase.rpc("revoke_wifi_clockin", { p_token: r.token }); } catch { /* older app */ }
}
