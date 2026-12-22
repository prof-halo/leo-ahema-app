import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "./supabase";

/** True inside the Leo-Ahema Windows app (Electron), which cannot receive web push. */
export const isDesktopApp = () => /LeoAhemaDesktop|Electron\//.test(navigator.userAgent);
/** Browsers without a push service (Windows app, some Chromium builds) fall back to checking while open. */
export const POLL_KEY = "la_poll_notify";
export const usesInAppAlerts = () => isDesktopApp() || localStorage.getItem(POLL_KEY) === "1";

type DesktopBridge = { focus?: () => void };
const KEY = "la_desktop_notified_at";

/**
 * Windows app: checks for new notifications every 20 seconds while the app is running
 * (it keeps running in the system tray when the window is closed) and shows a Windows pop-up.
 */
export function DesktopNotifier({ fallback }: { fallback: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!usesInAppAlerts() || !("Notification" in window)) return;
    if (Notification.permission === "default") void Notification.requestPermission();
    // Start from "now" the first time so old notifications don't all pop up at once.
    if (!localStorage.getItem(KEY)) localStorage.setItem(KEY, new Date().toISOString());
    let busy = false;
    const check = async () => {
      if (busy || Notification.permission !== "granted") return;
      busy = true;
      try {
        const since = localStorage.getItem(KEY)!;
        const { data } = await supabase.from("notifications").select("id,title,body,link,created_at")
          .is("read_at", null).gt("created_at", since).order("created_at", { ascending: true }).limit(10);
        for (const n of (data ?? []) as { id: string; title: string; body: string | null; link: string | null; created_at: string }[]) {
          if (Date.parse(n.created_at) <= Date.parse(localStorage.getItem(KEY)!)) continue;
          const pop = new Notification(n.title, { body: n.body ?? "", tag: String(n.id), icon: "/arleosa-icon-192.png" });
          pop.onclick = () => {
            (window as unknown as { leoDesktop?: DesktopBridge }).leoDesktop?.focus?.();
            window.focus();
            navigate(n.link || fallback);
          };
          localStorage.setItem(KEY, n.created_at);
        }
      } catch { /* offline: try again next time */ } finally { busy = false; }
    };
    void check();
    const t = window.setInterval(check, 20_000);
    return () => clearInterval(t);
  }, [navigate, fallback]);
  return null;
}
