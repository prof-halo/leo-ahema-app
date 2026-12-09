import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { supabase } from "./lib/supabase";
import { Link } from "react-router-dom";
import { useAuth, signOut } from "./lib/auth";

/** True inside a layout that already has the left menu, so the old phone top bar is not drawn. */
export const ShellContext = createContext(false);
export function TopBar({ back }: { back?: string }) {
  const { profile } = useAuth();
  const inShell = useContext(ShellContext);
  if (inShell) return null;
  return (
    <div className="topbar">
      {back ? <Link to={back} style={{ color: "#fff", textDecoration: "none", fontSize: 20 }} aria-label="Back">←</Link> : null}
      <img src="/logo-mark.png" alt="" className="mb-logo" /><span className="brand">Leo-Ahema</span>
      <Bell to={profile?.role === "owner" ? "/owner/notifications" : "/notifications"} />
      <span className="who">{profile?.full_name}<br /><small>{profile?.employee_code}</small></span>
      <button onClick={() => { if (confirm("Sign out?")) void signOut(); }}>Sign out</button>
    </div>
  );
}
export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="modal-bg" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={title}>
        <div className="row" style={{ marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn secondary small" style={{ flex: "0 0 auto" }} onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </div>
  );
}
export function ErrorBox({ msg }: { msg: string | null | undefined }) { return msg ? <div className="alert error">{msg}</div> : null; }

export function Bell({ to }: { to: string }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    const load = () => supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null).then(({ count }) => setN(count ?? 0));
    void load(); const t = setInterval(load, 60000); return () => clearInterval(t);
  }, []);
  return <Link to={to} aria-label="Notifications" style={{ color: "#fff", textDecoration: "none", marginLeft: "auto", position: "relative", fontSize: 20 }}>
    🔔{n ? <span style={{ position: "absolute", top: -6, right: -10, background: "#2ec4b6", color: "#0b2545", borderRadius: 999, fontSize: 11, padding: "1px 5px", fontWeight: 700 }}>{n > 99 ? "99+" : n}</span> : null}
  </Link>;
}

/** Credit line shown at the bottom of every screen. */
export function CreatedBy() {
  return <footer className="created-by">Created by sae</footer>;
}
