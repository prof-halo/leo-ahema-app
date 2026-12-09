import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

/** Id of the build this page is running (set at build time). */
export const BUILD_ID: string = import.meta.env.VITE_BUILD_ID ?? "dev";

const noServiceWorker = () => /LeoAhemaDesktop|Electron\//.test(navigator.userAgent) || Capacitor.isNativePlatform();

/** Wait until a service worker that is installing/waiting has taken over (or give up after a few seconds). */
function settled(reg: ServiceWorkerRegistration, ms = 8000) {
  const w = reg.installing ?? reg.waiting;
  if (!w) return Promise.resolve();
  return new Promise<void>((res) => {
    const t = setTimeout(res, ms);
    w.addEventListener("statechange", () => { if (w.state === "activated" || w.state === "redundant") { clearTimeout(t); res(); } });
  });
}

/**
 * Get the newest version and reload.
 * Windows/Android apps: remove any service worker and its copies, then load fresh from the internet.
 * Browsers/phone home-screen: let the service worker fetch the new version and finish switching over BEFORE reloading
 * (deleting its files mid-switch is what caused the "no internet" page). Push alerts keep working.
 */
export async function refreshApp() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    if (noServiceWorker()) {
      await Promise.all(regs.map((r) => r.unregister().catch(() => false)));
      if (typeof caches !== "undefined") for (const k of await caches.keys()) await caches.delete(k);
    } else {
      for (const r of regs) { await r.update().catch(() => undefined); await settled(r); }
      // Old runtime copies only; the service worker's own files stay so the page can always open.
      if (typeof caches !== "undefined") for (const k of await caches.keys()) if (!k.startsWith("workbox-precache")) await caches.delete(k);
    }
  } catch { /* reload anyway */ }
  location.replace(location.href);
}

async function latestBuild(): Promise<string | null> {
  try {
    const r = await fetch(`/build.json?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) return null;
    return String((await r.json()).id ?? "") || null;
  } catch { return null; }
}

/** Bar that appears when a newer version has been published, with an "Update now" button. Checks on open, every 3 minutes and when the app comes back to the screen. */
export function UpdateBanner() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (BUILD_ID === "dev") return;
    let alive = true;
    const check = async () => { const id = await latestBuild(); if (alive && id && id !== BUILD_ID) setReady(true); };
    void check();
    const t = setInterval(check, 3 * 60_000);
    const vis = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", vis); window.addEventListener("focus", vis);
    return () => { alive = false; clearInterval(t); document.removeEventListener("visibilitychange", vis); window.removeEventListener("focus", vis); };
  }, []);
  if (!ready) return null;
  return (
    <div className="update-bar" role="status">
      <span>A new version of the app is ready.</span>
      <button className="btn small" onClick={() => void refreshApp()}>Update now</button>
    </div>
  );
}

/** Always-available "Refresh app" button (sidebar / menu). */
export function RefreshAppButton() {
  const [busy, setBusy] = useState(false);
  return <button className="btn small secondary block refresh-app" title="Get the latest version" disabled={busy} onClick={() => { setBusy(true); void refreshApp(); }}>{busy ? "Refreshing…" : "⟳ Refresh app"}</button>;
}
