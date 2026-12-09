import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

/** Android app only: shows a banner when a newer app build is published as the GitHub release "latest-apk". */
export function AppUpdateBanner() {
  const [newer, setNewer] = useState<{ versionName: string; url: string } | null>(null);
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    void (async () => {
      try {
        const { App } = await import("@capacitor/app");
        const info = await App.getInfo();
        // Public GitHub release "latest-apk" is rebuilt on every change; its title carries the build number.
        const r = await fetch("https://api.github.com/repos/prof-halo/leo-ahema-app/releases/tags/latest-apk", { cache: "no-store" });
        if (!r.ok) return;
        const rel = (await r.json()) as { name?: string };
        const n = +((rel.name ?? "").match(/build (\d+)/)?.[1] ?? 0);
        if (n > +(info.build || 0)) setNewer({ versionName: "1.0." + n, url: "https://github.com/prof-halo/leo-ahema-app/releases/download/latest-apk/leo-ahema-staff.apk" });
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
