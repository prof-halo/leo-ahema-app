import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { supabase } from "./supabase";

const FN_URL = (import.meta.env.VITE_SUPABASE_URL as string) + "/functions/v1/push-dispatch";

export type PushState = "desktop-app" | "unsupported" | "ios-needs-install" | "native-app" | "denied" | "off" | "on" | "busy";

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const isStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;

function b64urlToBytes(s: string) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentState(): Promise<PushState> {
  if (Capacitor.isNativePlatform()) return "native-app";
  if (/LeoAhemaDesktop|Electron\//.test(navigator.userAgent)) return "desktop-app";
  if (localStorage.getItem("la_poll_notify") === "1" && "Notification" in window && Notification.permission === "granted") return "desktop-app";
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return isIos() && !isStandalone() ? "ios-needs-install" : "unsupported";
  if (Notification.permission === "denied") return "denied";
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  return sub && Notification.permission === "granted" ? "on" : "off";
}

/** Asks permission (must be called from a tap), subscribes this phone/browser and saves it for the signed-in user. */
export async function enablePush(): Promise<void> {
  const perm = await Notification.requestPermission();
  if (perm !== "granted") throw new Error(perm === "denied" ? "Notifications are blocked for this site in your browser settings." : "Notifications were not allowed.");
  const reg = await navigator.serviceWorker.ready;
  const res = await fetch(FN_URL + "?vapid=1");
  if (!res.ok) throw new Error("The notification service is not ready yet. Try again later.");
  const { publicKey } = await res.json();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) }); }
    catch (e) {
      // No push service here (e.g. the Windows app or a browser without one): show alerts while the app is open instead.
      if (/push service|registration failed|AbortError/i.test(String((e as Error)?.message ?? e) + (e as Error)?.name)) {
        localStorage.setItem("la_poll_notify", "1"); location.reload(); return;
      }
      throw e;
    }
  }
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  const { error } = await supabase.rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: navigator.userAgent });
  if (error) throw new Error(error.message);
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) { await supabase.rpc("remove_push_subscription", { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
}

/** Re-saves an existing subscription for whoever is signed in now (keeps a shared phone pointed at the right person). */
export async function refreshPushOwner() {
  try {
    if ((await currentState()) !== "on") return;
    const reg = await navigator.serviceWorker.getRegistration();
    const j = (await reg!.pushManager.getSubscription())!.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
    await supabase.rpc("save_push_subscription", { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth, p_user_agent: navigator.userAgent });
  } catch { /* best effort */ }
}

/** Card/button that turns phone notifications on or off and explains where they cannot work. */
export function PushToggle({ compact = false, light = false, text }: { compact?: boolean; light?: boolean; text?: string }) {
  const [s, setS] = useState<PushState>("busy");
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { void currentState().then(setS); void refreshPushOwner(); }, []);
  const go = async (on: boolean) => {
    setErr(null); setS("busy");
    try { on ? await enablePush() : await disablePush(); } catch (e) { setErr((e as Error).message); }
    setS(await currentState());
  };
  const msg: Partial<Record<PushState, string>> = {
    "ios-needs-install": "On iPhone, first add this app to your Home Screen (Share › Add to Home Screen), open it from there, then turn on notifications.",
    unsupported: "This browser cannot receive notifications. Use Chrome on Android, or the app added to the Home Screen on iPhone.",
    "desktop-app": "🔔 On. Notifications pop up on this computer while the app is open or running in the tray (next to the clock).",
    "native-app": "Phone pop-up notifications work in the website version (Chrome). In this app, check the bell for messages.",
    denied: "Notifications are blocked for this site. Allow them in your browser's site settings, then come back here.",
  };
  if (compact && (s === "on" || s === "busy" || s === "desktop-app")) return null;
  return (
    <div className={compact ? "push-cta" + (light ? " light" : "") : "card"}>
      {!compact ? <h2 style={{ marginBottom: 6 }}>Phone notifications</h2> : null}
      {s === "on" ? <div className="row"><span>🔔 On for this device.</span><button className="btn small secondary" style={{ flex: "0 0 auto" }} onClick={() => go(false)}>Turn off</button></div>
        : s === "off" ? <div className="row"><span>{text ?? "Get a pop-up on this phone when your salary is paid and when staff clock in or out."}</span><button className="btn small" style={{ flex: "0 0 auto" }} onClick={() => go(true)}>Turn on</button></div>
        : s === "busy" ? <span className="muted">Checking…</span>
        : <span className="muted">{msg[s]}</span>}
      {err ? <div className="alert error">{err}</div> : null}
    </div>
  );
}
