import { useEffect, useState } from "react";

/** Id of the build this page is running (set at build time). */
export const BUILD_ID: string = import.meta.env.VITE_BUILD_ID ?? "dev";

/** Fetch the newest version from the server and reload. Keeps the service worker registered (so pop-up alerts keep working). */
export async function refreshApp() {
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) ?? [];
    const desktop = /LeoAhemaDesktop|Electron\//.test(navigator.userAgent);
    // Windows app: drop the service worker entirely; elsewhere just fetch the newest one.
    await Promise.all(regs.map((r) => (desktop ? r.unregister() : r.update()).catch(() => undefined)));
    if (typeof caches !== "undefined") for (const k of await caches.keys()) await caches.delete(k);
  } catch { /* reload anyway */ }
  location.reload();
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
