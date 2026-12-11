// Two-step sign-in (authenticator app codes) for the CEO account.
// The database also refuses CEO data to a session that has not passed the second step once it is turned on.
import { useEffect, useState, type ReactNode } from "react";
import { ErrorBox } from "../components";
import { signOut } from "./auth";
import { supabase } from "./supabase";
import AuthShell from "../pages/AuthShell";

/** Shows a 6-digit code screen when the account has two-step sign-in on and this session hasn't passed it yet. */
export function MfaGate({ children }: { children: ReactNode }) {
  const [need, setNeed] = useState<boolean | null>(null);
  const [code, setCode] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const check = () => supabase.auth.mfa.getAuthenticatorAssuranceLevel().then(({ data }) => setNeed(!!data && data.nextLevel === "aal2" && data.currentLevel !== "aal2"));
  useEffect(() => { void check(); }, []);
  async function verify(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const { data: f } = await supabase.auth.mfa.listFactors();
    const totp = f?.totp?.find((x) => x.status === "verified");
    if (!totp) { setBusy(false); return setErr("No authenticator is set up on this account."); }
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: totp.id, code: code.trim() });
    setBusy(false);
    if (error) return setErr("That code didn't work. Use the newest code in your authenticator app.");
    setCode(""); await check(); window.location.reload();
  }
  if (need === null) return <div className="page center muted" style={{ paddingTop: 80 }}>Loading…</div>;
  if (!need) return <>{children}</>;
  return (
    <AuthShell links={false}>
      <form className="auth-card" onSubmit={verify}>
        <div className="auth-out-icon done" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></svg></div>
        <h1 className="auth-title">Enter your code</h1>
        <p className="auth-sub">Two-step sign-in is on. Open your authenticator app (for example Google Authenticator) and type the 6-digit code for Leo-Ahema Ventures.</p>
        <input className="auth-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="••••••" aria-label="6-digit code" autoFocus required />
        <ErrorBox msg={err} />
        <button className="btn block auth-go" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Continue"}</button>
        <button type="button" className="auth-switch" onClick={() => void signOut()}>Sign out</button>
      </form>
    </AuthShell>
  );
}

/** CEO page to turn two-step sign-in on or off. */
export function TwoStepSettings() {
  const [factors, setFactors] = useState<{ id: string; friendly_name?: string; status: string; created_at: string }[]>([]);
  const [setup, setSetup] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState(""); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const load = () => supabase.auth.mfa.listFactors().then(({ data }) => setFactors((data?.all ?? []).filter((f) => f.factor_type === "totp") as typeof factors));
  useEffect(() => { void load(); }, []);
  const on = factors.some((f) => f.status === "verified");
  async function start() {
    setErr(null); setMsg(null); setBusy(true);
    for (const f of factors.filter((x) => x.status !== "verified")) await supabase.auth.mfa.unenroll({ factorId: f.id }); // clear half-finished set-ups
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "Leo-Ahema CEO " + new Date().toISOString().slice(0, 10), issuer: "Leo-Ahema Ventures" });
    setBusy(false);
    if (error) return setErr(error.message);
    setSetup({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }
  async function confirmCode(e: React.FormEvent) {
    e.preventDefault(); if (!setup) return; setErr(null); setBusy(true);
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: setup.id, code: code.trim() });
    setBusy(false);
    if (error) return setErr("That code didn't work. Check the time on your phone is correct and try the newest code.");
    setSetup(null); setCode(""); setMsg("Two-step sign-in is on. From now on you'll need a code from your authenticator app each time you sign in on a new device."); void load();
  }
  async function turnOff() {
    if (!window.confirm("Turn off two-step sign-in? Your account will be protected by your password only.")) return;
    setErr(null); setBusy(true);
    for (const f of factors) { const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id }); if (error) { setBusy(false); return setErr(error.message); } }
    setBusy(false); setMsg("Two-step sign-in is off."); await supabase.auth.refreshSession(); void load();
  }
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Two-step sign-in</h2>
      <p className="muted">With this on, signing in to the CEO account needs your password <b>and</b> a 6-digit code from an authenticator app on your phone, so a leaked password alone can't open your finances. The database itself refuses CEO data to any session that hasn't entered the code.</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <p>Status: {on ? <span className="badge ok">On</span> : <span className="badge warn">Off</span>}</p>
      {!on && !setup ? <button className="btn" disabled={busy} onClick={start}>{busy ? "Starting…" : "Turn on two-step sign-in"}</button> : null}
      {setup ? (
        <form onSubmit={confirmCode}>
          <ol style={{ paddingLeft: 18 }}>
            <li>Install <b>Google Authenticator</b> (or Microsoft Authenticator) on your phone.</li>
            <li>In the app, tap <b>+</b> then <b>Scan a QR code</b>, and scan this:</li>
          </ol>
          <img src={setup.qr} alt="QR code for your authenticator app" width={190} height={190} style={{ background: "#fff", padding: 8, borderRadius: 8, border: "1px solid #e3e8f0" }} />
          <p className="muted" style={{ fontSize: 13 }}>Can't scan? Choose "Enter a setup key" and type: <code style={{ userSelect: "all", wordBreak: "break-all" }}>{setup.secret}</code><br />
            <b>Write this key down and keep it somewhere safe.</b> If you lose your phone, it lets you set the app up again on a new one.</p>
          <label>3. Type the 6-digit code the app shows</label>
          <input className="amount" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" required />
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}><button className="btn" disabled={busy || code.length !== 6}>{busy ? "Checking…" : "Turn on"}</button>
            <button type="button" className="btn secondary" onClick={() => setSetup(null)}>Cancel</button></div>
        </form>) : null}
      {on ? <button className="btn secondary" disabled={busy} onClick={turnOff}>Turn off two-step sign-in</button> : null}
    </div>
  );
}
