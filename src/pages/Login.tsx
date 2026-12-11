import PasswordInput from "../lib/PasswordInput";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase, staffEmail, adminCall } from "../lib/supabase";
import { ErrorBox } from "../components";
import AuthShell from "./AuthShell";

/** Why the last session ended, if it just ended in this tab: "idle" (15 minutes, no activity) or "manual" (Sign out button). */
function signedOutReason(): "idle" | "manual" | null {
  if (sessionStorage.getItem("la_idle_out")) return "idle";
  if (sessionStorage.getItem("la_signed_out")) return "manual";
  return null;
}
const clearSignedOut = () => { sessionStorage.removeItem("la_idle_out"); sessionStorage.removeItem("la_signed_out"); sessionStorage.removeItem("la_signed_out_at"); };

export default function Login({ notice, onSignOut }: { notice?: string | null; onSignOut?: () => void }) {
  const [id, setId] = useState(() => localStorage.getItem("la_last_code") || "");
  // One box for everyone: an email address signs in the CEO, anything else is a staff Employee ID.
  const isEmail = id.includes("@");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [needsOwner, setNeedsOwner] = useState(false);
  const [outReason, setOutReason] = useState(() => (notice ? null : signedOutReason()));

  useEffect(() => { adminCall<{ needsOwner: boolean }>("bootstrap_status").then((r) => setNeedsOwner(r.needsOwner)).catch(() => {}); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const email = isEmail ? id.trim() : staffEmail(id);
    localStorage.setItem("la_last_activity", String(Date.now())); clearSignedOut(); // fresh session starts the 15-minute idle timer
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (error) {
      setErr(/invalid/i.test(error.message) ? (isEmail ? "Email or password is wrong." : "Employee ID or password is wrong.")
        : /banned/i.test(error.message) ? "This account has been deactivated." : error.message);
      return;
    }
    localStorage.setItem("la_last_code", isEmail ? id.trim() : id.trim().toUpperCase());
  }

  if (outReason) return <SignedOut reason={outReason} onContinue={(other) => { clearSignedOut(); if (other) { setId(""); localStorage.removeItem("la_last_code"); } setOutReason(null); }} />;

  const first = (localStorage.getItem("la_last_name") || "").split(" ")[0];
  const known = !!id && id === localStorage.getItem("la_last_code") && !!first;

  return (
    <AuthShell>
      <div className="auth-card">
        <h1 className="auth-title">{known ? <>Welcome back, {first}</> : "Sign in"}</h1>
        <p className="auth-sub">{known ? "Enter your password to carry on." : "Use your Employee ID, or your email if you're the CEO."}</p>
        {notice ? <div className="alert warn">{notice} {onSignOut ? <button className="btn small secondary" onClick={onSignOut}>Sign out</button> : null}</div> : null}
        {needsOwner ? <div className="alert info">First-time setup: <Link to="/setup">create the owner account</Link>.</div> : null}
        <form onSubmit={submit}>
          <label htmlFor="id">Employee ID or email</label>
          <div className="auth-input">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7" /></svg>
            <input id="id" value={id} onChange={(e) => setId(e.target.value)} autoCapitalize="none" autoCorrect="off" spellCheck={false}
              autoComplete="username" placeholder="e.g. LP001 or your email" required />
          </div>
          <div className="auth-hint">
            {id.trim() ? <span className={"auth-role " + (isEmail ? "ceo" : "staff")}>{isEmail ? "Signing in as CEO" : "Signing in as staff"}</span>
              : "Staff use their Employee ID. The CEO uses their email."}
          </div>
          <label htmlFor="pw">Password</label>
          <PasswordInput id="pw" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus={known} />
          <ErrorBox msg={err} />
          <button className="btn block auth-go" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
          {known ? <button type="button" className="auth-switch" onClick={() => { setId(""); localStorage.removeItem("la_last_code"); }}>Not {first}? Use another account</button> : null}
        </form>
        <p className="auth-foot">Forgot your password? Staff: ask the CEO to reset it.</p>
      </div>
    </AuthShell>
  );
}

/** Shown right after signing out, by the button or after 15 idle minutes. */
function SignedOut({ reason, onContinue }: { reason: "idle" | "manual"; onContinue: (other: boolean) => void }) {
  const first = (localStorage.getItem("la_last_name") || "").split(" ")[0];
  const at = +(sessionStorage.getItem("la_signed_out_at") || 0);
  const when = at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : null;
  const idle = reason === "idle";
  return (
    <AuthShell>
      <div className="auth-card auth-out">
        <div className={"auth-out-icon " + (idle ? "idle" : "done")} aria-hidden="true">
          {idle
            ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
            : <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
        </div>
        <h1 className="auth-title">{idle ? "Signed out for your safety" : "You've signed out"}</h1>
        <p className="auth-sub">
          {idle ? <>There was no activity for 15 minutes, so we closed your session to keep the business data safe.</>
            : <>{first ? <>Goodbye, {first}. </> : null}Thanks for today. You can close this page safely.</>}
        </p>
        {when ? <p className="auth-when">Signed out at {when}</p> : null}
        {idle ? <p className="auth-note">Wi-Fi clock-in and automatic clock-out on your phone keep working while you're signed out.</p> : null}
        <button className="btn block auth-go" autoFocus onClick={() => onContinue(false)}>{first ? `Sign in again as ${first}` : "Sign in again"}</button>
        {first ? <button type="button" className="auth-switch" onClick={() => onContinue(true)}>Sign in with a different account</button> : null}
      </div>
    </AuthShell>
  );
}
