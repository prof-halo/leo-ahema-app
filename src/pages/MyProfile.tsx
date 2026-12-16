import { useEffect, useState } from "react";
import { ErrorBox } from "../components";
import { useAuth } from "../lib/auth";
import PasswordInput from "../lib/PasswordInput";
import { PassportPhoto } from "../lib/staffDash";
import { supabase } from "../lib/supabase";

interface Details { full_name: string; phone: string; email: string; index_number: string; ghana_card: string; date_of_birth: string; address: string; emergency_name: string; emergency_phone: string }
const EMPTY: Details = { full_name: "", phone: "", email: "", index_number: "", ghana_card: "", date_of_birth: "", address: "", emergency_name: "", emergency_phone: "" };
const COLS = "full_name, phone, email, index_number, ghana_card, date_of_birth, address, emergency_name, emergency_phone, photo_updated_at, profile_updated_at";

/** "My profile": every user (staff, CEO, shareholder) keeps their own details up to date. Saved through update_my_profile, which only touches these fields. */
export default function MyProfile() {
  const { session, profile, shareholder, refresh } = useAuth();
  const uid = session?.user?.id ?? profile?.id ?? "";
  const [f, setF] = useState<Details>(EMPTY);
  const [photo, setPhoto] = useState<string | null>(null);
  const [updated, setUpdated] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const q = profile ? supabase.from("profiles").select(COLS).eq("id", uid) : supabase.from("business_owners").select(COLS).eq("user_id", uid).order("created_at").limit(1);
      const { data, error } = await q.maybeSingle();
      if (error) { setErr(/column/.test(error.message) ? "Profile details aren't switched on yet. Please ask the CEO to finish the update." : error.message); setLoaded(true); return; }
      const r = (data ?? {}) as Record<string, string | null>;
      setF(Object.fromEntries(Object.keys(EMPTY).map((k) => [k, r[k] ?? ""])) as unknown as Details);
      setPhoto(r.photo_updated_at ?? null); setUpdated(r.profile_updated_at ?? null); setLoaded(true);
    })();
  }, [uid, profile?.id]);

  const set = (k: keyof Details) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null); setOk(null);
    const { error } = await supabase.rpc("update_my_profile", { p: f });
    setBusy(false);
    if (error) return setErr(error.message);
    setOk("Saved."); setUpdated(new Date().toISOString()); void refresh?.();
  }

  const role = profile ? (profile.role === "owner" ? "Chief Executive Officer" : profile.position || "Employee") : `Shareholder, ${(shareholder?.holdings ?? []).map((h) => (h.brand_group === "path" ? "PATH Group Limited" : h.business_name)).join(", ") || shareholder?.business_name || ""}`;
  const loginId = profile ? profile.employee_code : shareholder?.login_code;

  return (
    <div className="my-profile">
      <h1>My profile</h1>
      <div className="card mp-head">
        <PassportPhoto id={uid} version={photo} size={96} editable onChange={setPhoto} />
        <div>
          <b className="mp-name">{f.full_name || profile?.full_name || shareholder?.full_name}</b>
          <div className="muted">{role}</div>
          <div className="muted">Sign-in ID: <b>{loginId}</b>{profile?.department ? ` · ${profile.department}` : ""}</div>
          {updated ? <small className="muted">Last updated {new Date(updated).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</small> : null}
        </div>
      </div>
      {!loaded ? <p className="muted">Loading…</p> : (
        <form className="card" onSubmit={save}>
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Personal details</h2>
          <div className="mp-grid">
            <div className="wide"><label>Full name *</label><input required maxLength={120} value={f.full_name} onChange={set("full_name")} autoComplete="name" /></div>
            <div><label>Phone number</label><input inputMode="tel" value={f.phone} onChange={set("phone")} placeholder="e.g. 0241234567" autoComplete="tel" /></div>
            <div><label>Email address</label><input type="email" value={f.email} onChange={set("email")} placeholder="name@example.com" autoComplete="email" /></div>
            <div><label>Employee ID number</label><input maxLength={40} value={f.index_number} onChange={set("index_number")} /></div>
            <div><label>Ghana Card number</label><input maxLength={30} value={f.ghana_card} onChange={set("ghana_card")} placeholder="GHA-000000000-0" /></div>
            <div><label>Date of birth</label><input type="date" value={f.date_of_birth} onChange={set("date_of_birth")} /></div>
            <div className="wide"><label>Residential address</label><input maxLength={300} value={f.address} onChange={set("address")} autoComplete="street-address" /></div>
          </div>
          <h2 style={{ fontSize: 16, margin: "18px 0 0" }}>Emergency contact</h2>
          <div className="mp-grid">
            <div><label>Name</label><input maxLength={120} value={f.emergency_name} onChange={set("emergency_name")} /></div>
            <div><label>Phone number</label><input inputMode="tel" value={f.emergency_phone} onChange={set("emergency_phone")} placeholder="e.g. 0241234567" /></div>
          </div>
          <ErrorBox msg={err} />
          {ok ? <div className="alert ok" style={{ marginTop: 10 }}>{ok}</div> : null}
          <button className="btn" style={{ marginTop: 14 }} disabled={busy}>{busy ? "Saving…" : "Save my details"}</button>
          <p className="muted" style={{ fontSize: 12 }}>Your sign-in ID{profile && profile.role !== "owner" ? ", position, pay and department are" : " is"} set by the CEO and can't be changed here.</p>
        </form>
      )}
      <ChangePassword />
    </div>
  );
}

function ChangePassword() {
  const [a, setA] = useState(""); const [b, setB] = useState("");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState(false);
  async function go(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setOk(false);
    if (a.length < 8) return setErr("Use at least 8 characters.");
    if (a !== b) return setErr("The two passwords don't match.");
    setBusy(true);
    await supabase.rpc("note_password_change", { p_user: null }); // lets the activity log say who changed it
    const { error } = await supabase.auth.updateUser({ password: a });
    setBusy(false);
    if (error) return setErr(error.message);
    setOk(true); setA(""); setB("");
  }
  return (
    <form className="card" onSubmit={go}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Change my password</h2>
      <div className="mp-grid">
        <div><label>New password</label><PasswordInput value={a} onChange={(e) => setA(e.target.value)} autoComplete="new-password" /></div>
        <div><label>Type it again</label><PasswordInput value={b} onChange={(e) => setB(e.target.value)} autoComplete="new-password" /></div>
      </div>
      <ErrorBox msg={err} />
      {ok ? <div className="alert ok" style={{ marginTop: 10 }}>Password changed. Use the new one next time you sign in.</div> : null}
      <button className="btn secondary" style={{ marginTop: 14 }} disabled={busy}>{busy ? "Changing…" : "Change password"}</button>
    </form>
  );
}
