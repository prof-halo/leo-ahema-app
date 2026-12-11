import PasswordInput from "../lib/PasswordInput";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adminCall, supabase } from "../lib/supabase";
import { ErrorBox } from "../components";
import AuthShell from "./AuthShell";

export default function OwnerSetup() {
  const [status, setStatus] = useState<{ needsOwner: boolean; ownerEmailConfigured: boolean } | null>(null);
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [pw, setPw] = useState(""); const [pw2, setPw2] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { adminCall<{ needsOwner: boolean; ownerEmailConfigured: boolean }>("bootstrap_status").then(setStatus).catch((e) => setErr(e.message)); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (pw.length < 10) return setErr("Use at least 10 characters for the owner password.");
    if (pw !== pw2) return setErr("The two passwords do not match.");
    setBusy(true);
    try {
      await adminCall("bootstrap_owner", { email, password: pw, full_name: name });
      const { error } = await supabase.auth.signInWithPassword({ email, password: pw });
      if (error) throw error;
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  if (!status) return <div className="page muted">Checking…<ErrorBox msg={err} /></div>;
  if (!status.needsOwner) return <div className="page"><div className="alert info">The owner account already exists. <Link to="/">Sign in</Link>.</div></div>;
  return (
    <AuthShell links={false}>
      <div className="auth-card">
      <h1 className="auth-title">Create the owner account</h1>
      <p className="auth-sub">This page works once. Use the owner email that was registered during setup.</p>
      {!status.ownerEmailConfigured ? <div className="alert warn">No owner email has been registered yet, so setup cannot continue.</div> : null}
      <form onSubmit={submit}>
        <label>Your name</label><input value={name} onChange={(e) => setName(e.target.value)} required />
        <label>Owner email</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
        <label>Password (10+ characters)</label><PasswordInput value={pw} onChange={(e) => setPw(e.target.value)} required autoComplete="new-password" />
        <label>Repeat password</label><PasswordInput value={pw2} onChange={(e) => setPw2(e.target.value)} required autoComplete="new-password" />
        <ErrorBox msg={err} />
        <button className="btn block auth-go" disabled={busy || !status.ownerEmailConfigured}>{busy ? "Creating…" : "Create owner account"}</button>
      </form>
      </div>
    </AuthShell>
  );
}
