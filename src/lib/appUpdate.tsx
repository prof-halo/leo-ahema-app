import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

/** Android app only: shows a banner when a newer app version is published at /downloads/version.json. */
export function AppUpdateBanner() {
  const [newer, setNewer] = useState<{ versionName: string; url: string } | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const info = await App.getInfo();
        const r = await fetch("/downloads/version.json", { cache: "no-store" });
        if (!r.ok) return;
        const v = (await r.json()) as { versionCode: number; versionName: string; url?: string };
        if (+v.versionCode > +(info.build || 0)) setNewer({ versionName: v.versionName, url: v.url ?? "/downloads/leo-ahema-staff.apk" });
      } catch { /* no update info */ }
    })();
  }, []);
  if (!newer) return null;
  return (
    <div className="alert warn" style={{ margin: "8px 12px" }}>
      <b>App update available</b> (version {newer.versionName}). <a href={newer.url} download>Download and install it</a>. If the phone says "App not installed", uninstall the old Leo-Ahema app first, then install.
    </div>
  );
}
