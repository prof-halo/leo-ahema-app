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
      graceMinutes: b.grace_minutes || 10, businessName: b.name,
      supabaseUrl: import.meta.env.VITE_SUPABASE_URL as string, anonKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string,
    });
    return "started";
  } catch (e) {
    return String((e as Error).message).includes("NO_BACKGROUND_PERMISSION") ? "no_permission" : "error";
  }
}

export async function stopGeofence() { if (geofenceSupported()) await Native.stop().catch(() => undefined); }
export async function geofenceStatus() { return geofenceSupported() ? Native.status().catch(() => null) : null; }
