import { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";

export const WINDOWS_URL = "https://github.com/prof-halo/leo-ahema-app/releases/download/latest-windows/Leo-Ahema-Ventures-Setup.exe";
export const APK_URL = "https://github.com/prof-halo/leo-ahema-app/releases/download/latest-apk/leo-ahema-staff.apk";

/** "App & updates" page (staff and CEO): download or update the Android staff app. */
export default function AppDownload() {
  const native = Capacitor.isNativePlatform();
  const [latest, setLatest] = useState<{ build: number; date: string; size: number } | null>(null);
  const [mine, setMine] = useState<number | null>(null);
  const [err, setErr] = useState(false);
  useEffect(() => {
    void fetch("https://api.github.com/repos/prof-halo/leo-ahema-app/releases/tags/latest-apk", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((rel: { name?: string; published_at?: string; assets?: { name: string; size: number }[] }) => setLatest({
        build: +((rel.name ?? "").match(/build (\d+)/)?.[1] ?? 0), date: rel.published_at ?? "",
        size: rel.assets?.find((a) => a.name.endsWith(".apk"))?.size ?? 0,
      }))
      .catch(() => setErr(true));
    if (native) void import("@capacitor/app").then(({ App }) => App.getInfo()).then((i) => setMine(+(i.build || 0))).catch(() => undefined);
  }, []);
  const upToDate = native && latest && mine !== null && mine >= latest.build;
  const date = latest?.date ? new Date(latest.date).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  return (
    <div className="page">
      <h1>App &amp; updates</h1>
      <div className="sd-hero" style={{ marginBottom: 14 }}>
        <div className="sd-hero-top" style={{ alignItems: "center" }}>
          <img src="/logo-mark.png" alt="" style={{ width: 56, height: 56, borderRadius: 12 }} />
          <div><div className="sd-name">Leo-Ahema staff app</div><div className="sd-sub">For Android phones</div></div>
        </div>
        <div className="sd-due">
          <div className="sd-due-k">Latest version</div>
          <div className="sd-due-v" style={{ fontSize: 26 }}>{latest ? `1.0.${latest.build}` : err ? "Could not check" : "Checking…"}</div>
          <div className="sd-chips">{date ? <span>Published {date}</span> : null}{latest?.size ? <span>{(latest.size / 1048576).toFixed(1)} MB</span> : null}
            {native && mine !== null ? <span>On this phone: 1.0.{mine}</span> : null}</div>
        </div>
      </div>
      {upToDate ? <div className="alert ok">This phone has the latest version. Nothing to do.</div> : null}
      <a className="btn block" href={APK_URL} style={{ textAlign: "center", textDecoration: "none", display: "block", padding: 14, fontSize: 17 }}>
        {native ? (upToDate ? "Download again" : "Update the app now") : "Download the Android app"}
      </a>
      <div className="card" style={{ marginTop: 14 }}>
        <h2 style={{ fontSize: 16 }}>How to install or update</h2>
        <ol style={{ paddingLeft: 20, margin: 0, lineHeight: 1.6 }}>
          <li>Tap the button above on the Android phone. The file <b>leo-ahema-staff.apk</b> downloads.</li>
          <li>Open the downloaded file (from the notification or the Downloads folder).</li>
          <li>If asked, allow your browser to <b>install unknown apps</b>, then go back and tap Install (or Update).</li>
          <li>If Play Protect warns, tap <b>More details › Install anyway</b>. The app is not from the Play Store, which is why it warns.</li>
          <li>If it says <b>App not installed</b>, uninstall the old Leo-Ahema app first and try again. Your records are kept on the server, so nothing is lost; just sign in again.</li>
        </ol>
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16 }}>iPhone and computers</h2>
        <p style={{ margin: "0 0 6px" }}><b>iPhone:</b> open leo-ahema-ventures.pages.dev in <b>Safari</b>, tap the Share button, then <b>Add to Home Screen</b>. It opens like an app, with its own icon, and can show notifications.</p>
        <p style={{ margin: "0 0 8px" }}><b>Windows computer:</b> download the Windows app and double-click it. It installs in a few seconds, adds a desktop and Start menu icon, and opens in its own window. Screens update by themselves.</p>
        <a className="btn" href={WINDOWS_URL} style={{ display: "inline-block", textDecoration: "none" }}>Download for Windows</a>
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 13 }}>If Windows says "Windows protected your PC", click <b>More info</b> then <b>Run anyway</b> (the app isn't signed with a paid certificate). Alternatively open the site in Microsoft Edge and click the install icon in the address bar. Clock in/out still needs a phone.</p>
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16 }}>Do I need the app?</h2>
        <p className="muted" style={{ margin: 0 }}>Everything works in the phone's browser at leo-ahema-ventures.pages.dev. The Android app adds automatic clock-in on the shop Wi-Fi and automatic clock-out when you leave the shop. Screens update on their own; you only download again when this page says there is a newer version. iPhones and computers use the installable web app (see above); automatic Wi-Fi clock-in is Android-only.</p>
      </div>
    </div>
  );
}
