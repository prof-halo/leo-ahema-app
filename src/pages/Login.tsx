import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, staffEmail, adminCall } from "../lib/supabase";
import { ErrorBox } from "../components";

export default function Login({ notice, onSignOut }: { notice?: string | null; onSignOut?: () => void }) {
  const [mode, setMode] = useState<"staff" | "owner">(() => (localStorage.getItem("la_login_mode") as "staff" | "owner") || "staff");
  const [id, setId] = useState(() => localStorage.getItem("la_last_code") || "");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [needsOwner, setNeedsOwner] = useState(false);

  useEffect(() => { adminCall<{ needsOwner: boolean }>("bootstrap_status").then((r) => setNeedsOwner(r.needsOwner)).catch(() => {}); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const email = mode === "staff" ? staffEmail(id) : id.trim();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setErr(/invalid/i.test(error.message) ? (mode === "staff" ? "Employee ID or password is wrong." : "Email or password is wrong.")
        : /banned/i.test(error.message) ? "This account has been deactivated." : error.message);
      return;
    }
    localStorage.setItem("la_login_mode", mode);
    if (mode === "staff") localStorage.setItem("la_last_code", id.trim().toUpperCase());
  }

  return (
    <div className="page" style={{ paddingTop: 40 }}>
      <div className="center" style={{ marginBottom: 18 }}>
        <img src="/logo.png" width={132} height={132} alt="Leo-Ahema Ventures" style={{ borderRadius: 20, boxShadow: "0 6px 20px rgba(0,0,0,.18)" }} />
        <h1 style={{ marginTop: 12 }}>Leo-Ahema Ventures</h1>
        <div className="muted">LeoPrints · LeoNet Wifi · Ahema Aqua</div>
      </div>
      {notice ? <div className="alert warn">{notice} {onSignOut ? <button className="btn small secondary" onClick={onSignOut}>Sign out</button> : null}</div> : null}
      {needsOwner ? <div className="alert info">First-time setup: <Link to="/setup">create the owner account</Link>.</div> : null}
      <form className="card" onSubmit={submit}>
        <div className="chips" style={{ marginBottom: 6 }}>
          <button type="button" className={"chip" + (mode === "staff" ? " on" : "")} onClick={() => { setMode("staff"); setId(localStorage.getItem("la_last_code") || ""); }}>Staff</button>
          <button type="button" className={"chip" + (mode === "owner" ? " on" : "")} onClick={() => { setMode("owner"); setId(""); }}>Owner</button>
        </div>
        <label htmlFor="id">{mode === "staff" ? "Employee ID" : "Email"}</label>
        <input id="id" value={id} onChange={(e) => setId(e.target.value)} autoCapitalize={mode === "staff" ? "characters" : "none"}
          autoComplete="username" inputMode={mode === "staff" ? "text" : "email"} placeholder={mode === "staff" ? "e.g. LP001" : "you@example.com"} required />
        <label htmlFor="pw">Password</label>
        <input id="pw" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="muted center" style={{ marginBottom: 0 }}>Forgot your password? Ask the owner to reset it.</p>
      </form>
      <p className="center muted"><Link to="/privacy">Privacy and location notice</Link></p>
    </div>
  );
}
