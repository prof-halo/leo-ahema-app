import PasswordInput from "../lib/PasswordInput";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, staffEmail, adminCall } from "../lib/supabase";
import { ErrorBox, CreatedBy } from "../components";

export default function Login({ notice, onSignOut }: { notice?: string | null; onSignOut?: () => void }) {
  const [id, setId] = useState(() => localStorage.getItem("la_last_code") || "");
  // One box for everyone: an email address signs in the CEO, anything else is a staff Employee ID.
  const isEmail = id.includes("@");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [needsOwner, setNeedsOwner] = useState(false);

  useEffect(() => { adminCall<{ needsOwner: boolean }>("bootstrap_status").then((r) => setNeedsOwner(r.needsOwner)).catch(() => {}); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const email = isEmail ? id.trim() : staffEmail(id);
    localStorage.setItem("la_last_activity", String(Date.now())); sessionStorage.removeItem("la_idle_out"); // fresh session starts the 15-minute idle timer
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setErr(/invalid/i.test(error.message) ? (isEmail ? "Email or password is wrong." : "Employee ID or password is wrong.")
        : /banned/i.test(error.message) ? "This account has been deactivated." : error.message);
      return;
    }
    localStorage.setItem("la_last_code", isEmail ? id.trim() : id.trim().toUpperCase());
  }

  return (
    <div className="page" style={{ paddingTop: 40 }}>
      <div className="center" style={{ marginBottom: 18 }}>
        <img src="/logo.png" width={132} height={132} alt="Leo-Ahema Ventures" style={{ borderRadius: 20, boxShadow: "0 6px 20px rgba(0,0,0,.18)" }} />
        <h1 style={{ marginTop: 12 }}>Leo-Ahema Ventures</h1>
        <div className="muted">LeoPrints · LeoNet Wifi · Ahema Aqua</div>
      </div>
      {!notice && sessionStorage.getItem("la_idle_out") ? <div className="alert info">You were signed out after 15 minutes without activity. Please sign in again.</div> : null}
      {notice ? <div className="alert warn">{notice} {onSignOut ? <button className="btn small secondary" onClick={onSignOut}>Sign out</button> : null}</div> : null}
      {needsOwner ? <div className="alert info">First-time setup: <Link to="/setup">create the owner account</Link>.</div> : null}
      <form className="card" onSubmit={submit}>
        <label htmlFor="id">Employee ID or email</label>
        <input id="id" value={id} onChange={(e) => setId(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false}
          autoComplete="username" placeholder="Staff: e.g. LP001 · CEO: your email" required />
        <div className="muted" style={{ fontSize: 13, marginTop: -4, marginBottom: 6 }}>{id.trim() ? (isEmail ? "Signing in as CEO" : "Signing in as staff") : "Staff use their Employee ID. The CEO uses their email."}</div>
        <label htmlFor="pw">Password</label>
        <PasswordInput id="pw" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="muted center" style={{ marginBottom: 0 }}>Forgot your password? Staff: ask the CEO to reset it.</p>
      </form>
      <p className="center muted"><a href="https://github.com/prof-halo/leo-ahema-app/releases/download/latest-apk/leo-ahema-staff.apk">Download the Android staff app</a> · <a href="https://github.com/prof-halo/leo-ahema-app/releases/download/latest-windows/Leo-Ahema-Ventures-Setup.exe">Windows app</a> · <Link to="/privacy">Privacy and location notice</Link></p>
      <CreatedBy />
    </div>
  );
}
