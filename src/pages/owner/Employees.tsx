import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly, randomPassword } from "../../lib/format";
import { saveSalary } from "./StaffPay";
import { saveWifi, type Wifi } from "../../lib/wifi";
import { adminCall, supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";
import EmployeeProfile from "./EmployeeProfile";
import { PassportPhoto } from "../../lib/staffDash";

/** Details an employee still needs to fill in on My profile. */
function missing(p: Profile) {
  const m: string[] = [];
  if (!p.photo_updated_at) m.push("photo");
  if (!p.phone) m.push("phone");
  if (!p.email) m.push("email");
  if (!p.ghana_card) m.push("Ghana Card");
  if (!p.emergency_name || !p.emergency_phone) m.push("emergency contact");
  return m;
}
function tenure(d: string) {
  const a = new Date(d + "T12:00:00"), b = new Date();
  const m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() - (b.getDate() < a.getDate() ? 1 : 0);
  if (m < 1) return "new"; if (m < 12) return `${m} mo`;
  return `${Math.floor(m / 12)} yr${m >= 24 ? "s" : ""}${m % 12 ? ` ${m % 12} mo` : ""}`;
}

export default function Employees() {
  const [rows, setRows] = useState<Profile[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [reset, setReset] = useState<Profile | null>(null);
  const [viewing, setViewing] = useState<Profile | null>(null);
  const [wifi, setWifi] = useState<Record<string, Wifi>>({});

  async function load() {
    const { data, error } = await supabase.from("profiles").select("*").order("role").order("employee_code");
    if (error) setErr(error.message); else setRows(data as Profile[]);
    const w = await supabase.from("employee_wifi").select("*");
    if (!w.error) setWifi(Object.fromEntries((w.data as Wifi[]).map((x) => [x.employee_id, x])));
  }
  useEffect(() => { void load(); }, []);

  async function toggle(p: Profile) {
    if (!confirm(p.active ? `Deactivate ${p.full_name}? They will be signed out and cannot log in.` : `Reactivate ${p.full_name}?`)) return;
    try { await adminCall("set_active", { user_id: p.id, active: !p.active }); setMsg(`${p.full_name} ${p.active ? "deactivated" : "reactivated"}.`); void load(); }
    catch (e) { setErr((e as Error).message); }
  }

  const [q, setQ] = useState("");
  const [show, setShow] = useState<"active" | "inactive" | "all">("active");
  const staff = rows.filter((p) => p.role === "employee");
  const activeStaff = staff.filter((p) => p.active);
  const payroll = activeStaff.reduce((a, p) => a + +(p.monthly_salary ?? 0), 0);
  const incomplete = activeStaff.filter((p) => missing(p).length).length;
  const noWifi = activeStaff.filter((p) => !wifi[p.id]?.username).length;
  const shown = [...rows].sort((a, b) => (a.role === "owner" ? -1 : 0) - (b.role === "owner" ? -1 : 0)).filter((p) => (show === "all" || (show === "active") === p.active)
    && (!q || `${p.full_name} ${p.employee_code} ${p.position ?? ""} ${p.department ?? ""} ${p.phone ?? ""} ${p.email ?? ""}`.toLowerCase().includes(q.toLowerCase())));

  return (
    <div>
      <div className="emp-head">
        <div><h1 style={{ margin: 0 }}>Employees</h1><p className="muted" style={{ margin: "2px 0 0" }}>Staff sign in with their Employee ID and password. Every employee can record for all businesses.</p></div>
        <button className="btn" onClick={() => setAdding(true)}>+ Add employee</button>
      </div>
      <div className="sh-tiles">
        <div className="sh-tile in"><small>Active staff</small><b>{activeStaff.length}</b></div>
        <div className="sh-tile"><small>Monthly salaries (active)</small><b>{cedi(payroll)}</b></div>
        <div className={"sh-tile" + (incomplete ? " out" : "")}><small>Profiles incomplete</small><b>{incomplete}</b></div>
        <div className={"sh-tile" + (noWifi ? " out" : "")}><small>No WiFi login</small><b>{noWifi}</b></div>
      </div>
      <div className="emp-filters">
        <input placeholder="Search name, ID, position, phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="period">{(["active", "inactive", "all"] as const).map((k) => <button key={k} className={show === k ? "on" : ""} onClick={() => setShow(k)}>{k === "active" ? "Active" : k === "inactive" ? "Deactivated" : "All"}</button>)}</div>
      </div>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="emp-cards">
        {shown.map((p) => {
          const miss = missing(p); const w = wifi[p.id]; const sal = +(p.monthly_salary ?? 0);
          return (
            <div key={p.id} className={"emp-card" + (p.active ? "" : " off")}>
              <div className="emp-top" onClick={() => setViewing(p)} role="button" tabIndex={0}>
                <PassportPhoto id={p.id} version={p.photo_updated_at} size={54} />
                <div className="emp-id">
                  <b>{p.full_name}</b>
                  <div className="emp-tags">
                    <span className="badge">{p.employee_code}</span>
                    {p.role === "owner" && p.employee_code !== "CEO" ? <span className="badge teal">CEO</span> : null}
                    <span className={"badge " + (p.active ? "ok" : "bad")}>{p.active ? "Active" : "Deactivated"}</span>
                  </div>
                  <small className="muted">{[p.position, p.department].filter(Boolean).join(" · ") || "No position set"}</small>
                </div>
              </div>
              <dl className="emp-dl">
                <div><dt>Phone</dt><dd>{p.phone ? <a href={`tel:${p.phone}`}>{p.phone}</a> : "—"}</dd></div>
                <div><dt>Email</dt><dd className="ell">{p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : "—"}</dd></div>
                <div><dt>Employed</dt><dd>{p.date_employed ? <>{dateOnly(p.date_employed)} <span className="muted">({tenure(p.date_employed)})</span></> : "—"}</dd></div>
                {p.role === "employee" ? <>
                  <div><dt>Monthly salary</dt><dd>{sal ? <b>{cedi(sal)}</b> : <span className="muted">No salary (waived / not set)</span>}</dd></div>
                  <div><dt>WiFi login</dt><dd>{w?.username ? w.username : <span className="badge warn">not set</span>}</dd></div>
                </> : null}
                <div><dt>Profile</dt><dd>{miss.length ? <span className="badge warn" title={"Missing: " + miss.join(", ")}>{miss.length} missing: {miss.slice(0, 2).join(", ")}{miss.length > 2 ? "…" : ""}</span> : <span className="badge ok">Complete</span>}</dd></div>
              </dl>
              <div className="emp-acts">
                <button className="btn small" onClick={() => setViewing(p)}>View</button>
                <button className="btn small secondary" onClick={() => setEditing(p)}>Edit</button>
                {p.role === "employee" ? <>
                  <button className="btn small secondary" title="Reset password" onClick={() => setReset(p)}>Password</button>
                  <button className={"btn small " + (p.active ? "danger" : "")} onClick={() => toggle(p)}>{p.active ? "Deactivate" : "Reactivate"}</button>
                </> : null}
              </div>
            </div>
          );
        })}
        {!shown.length ? <p className="muted">No employees match.</p> : null}
      </div>
      {adding ? <AddEmployee existing={rows} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); setMsg(m); void load(); }} /> : null}
      {viewing ? <EmployeeProfile p={viewing} wifi={wifi[viewing.id]} onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null); }} onReset={() => { setReset(viewing); setViewing(null); }} /> : null}
      {editing ? <EditEmployee p={editing} wifi={wifi[editing.id]} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setMsg("Saved."); void load(); }} /> : null}
      {reset ? <ResetPassword p={reset} onClose={() => setReset(null)} onDone={(m) => { setReset(null); setMsg(m); }} /> : null}
    </div>
  );
}

function suggestCode(existing: Profile[]) {
  const nums = existing.map((p) => /^LP(\d+)$/.exec(p.employee_code)?.[1]).filter(Boolean).map(Number);
  return "LP" + String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, "0");
}

function AddEmployee({ existing, onClose, onDone }: { existing: Profile[]; onClose: () => void; onDone: (m: string) => void }) {
  const [v, setV] = useState({ employee_code: suggestCode(existing), full_name: "", position: "", phone: "", date_employed: "", password: randomPassword() });
  const [salary, setSalary] = useState("");
  const [wu, setWu] = useState(""); const [wp, setWp] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const res = await adminCall("create_employee", v) as { user_id?: string; id?: string } | undefined;
      let note = "";
      let id = res?.user_id ?? res?.id;
      if (!id && (+salary > 0 || wu || wp)) {
        const { data } = await supabase.from("profiles").select("id").eq("employee_code", v.employee_code.toUpperCase()).maybeSingle();
        id = (data as { id: string } | null)?.id;
      }
      if (+salary > 0) {
        const m = id ? await saveSalary(id, +salary) : "account not found";
        note = m ? ` The salary was not saved (${m}); set it on the Dashboard.` : ` Salary ${cedi(+salary)} a month.`;
      }
      if (wu || wp) {
        const m = id ? await saveWifi(id, wu, wp) : "account not found";
        note += m ? ` The WiFi login was not saved (${m}); add it with Edit.` : " WiFi login saved.";
      }
      onDone(`Account created for ${v.full_name}. Employee ID ${v.employee_code.toUpperCase()}, temporary password ${v.password}. Give these to them in person.${note}`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal title="Add employee" onClose={onClose}>
      <form onSubmit={save}>
        <p className="muted">Existing workbook IDs: LP001 Naomi, LP002 Emmanuel, LP003 Bright. Reuse the same ID when you create their accounts.</p>
        <div className="row">
          <div><label>Employee ID</label><input value={v.employee_code} onChange={(e) => setV({ ...v, employee_code: e.target.value.toUpperCase() })} required /></div>
          <div><label>Full name</label><input value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} required /></div>
        </div>
        <div className="row">
          <div><label>Position</label><input value={v.position} onChange={(e) => setV({ ...v, position: e.target.value })} /></div>
          <div><label>Phone</label><input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></div>
        </div>
        <div className="row">
          <div><label>Date employed</label><input type="date" value={v.date_employed} onChange={(e) => setV({ ...v, date_employed: e.target.value })} /></div>
          <div><label>Monthly salary (GH₵)</label><input type="number" min="0" step="0.01" value={salary} onChange={(e) => setSalary(e.target.value)} placeholder="e.g. 200" /></div>
        </div>
        <div className="row">
          <div><label>WiFi username</label><input value={wu} onChange={(e) => setWu(e.target.value)} autoComplete="off" /></div>
          <div><label>WiFi password</label><input value={wp} onChange={(e) => setWp(e.target.value)} autoComplete="off" /></div>
        </div>
        <label>Temporary password (8+ characters)</label>
        <div className="row"><input value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} required minLength={8} />
          <button type="button" className="btn secondary small" style={{ flex: "0 0 auto" }} onClick={() => setV({ ...v, password: randomPassword() })}>New</button></div>
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
      </form>
    </Modal>
  );
}

function EditEmployee({ p, wifi, onClose, onDone }: { p: Profile; wifi?: Wifi; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ full_name: p.full_name, position: p.position ?? "", phone: p.phone ?? "", date_employed: p.date_employed ?? "", employment_status: p.employment_status });
  const [salary, setSalary] = useState(+(p.monthly_salary ?? 0) ? String(+(p.monthly_salary ?? 0)) : "");
  const [wu, setWu] = useState(wifi?.username ?? ""); const [wp, setWp] = useState(wifi?.password ?? "");
  const [err, setErr] = useState<string | null>(null);
  const [pay, setPay] = useState({ department: p.department ?? "", business_unit_id: p.business_unit_id ?? "", transport_allowance: +(p.transport_allowance ?? 0) ? String(+(p.transport_allowance ?? 0)) : "",
    communication_allowance: +(p.communication_allowance ?? 0) ? String(+(p.communication_allowance ?? 0)) : "", other_allowance: +(p.other_allowance ?? 0) ? String(+(p.other_allowance ?? 0)) : "" });
  const [units, setUnits] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => { void supabase.from("businesses").select("id,name").eq("active", true).order("sort_order").then(({ data }) => setUnits((data ?? []) as { id: string; name: string }[])); }, []);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("profiles").update({ ...v, position: v.position || null, phone: v.phone || null, date_employed: v.date_employed || null }).eq("id", p.id);
    if (error) return setErr(error.message);
    if (p.role === "employee") {
      const r = await supabase.from("profiles").update({ department: pay.department.trim() || null, business_unit_id: pay.business_unit_id || null, transport_allowance: +pay.transport_allowance || 0,
        communication_allowance: +pay.communication_allowance || 0, other_allowance: +pay.other_allowance || 0 }).eq("id", p.id);
      if (r.error) return setErr(r.error.message);
    }
    if (p.role === "employee") { const m = await saveSalary(p.id, +salary || 0); if (m) return setErr(m); }
    if (p.role === "employee" && (wu !== (wifi?.username ?? "") || wp !== (wifi?.password ?? ""))) { const m = await saveWifi(p.id, wu, wp); if (m) return setErr(m); }
    onDone();
  }
  return (
    <Modal title={`Edit ${p.employee_code}`} onClose={onClose}>
      <form onSubmit={save}>
        <label>Full name</label><input value={v.full_name} onChange={(e) => setV({ ...v, full_name: e.target.value })} required />
        <div className="row">
          <div><label>Position</label><input value={v.position} onChange={(e) => setV({ ...v, position: e.target.value })} /></div>
          <div><label>Phone</label><input value={v.phone} onChange={(e) => setV({ ...v, phone: e.target.value })} /></div>
        </div>
        <div className="row">
          <div><label>Date employed</label><input type="date" value={v.date_employed} onChange={(e) => setV({ ...v, date_employed: e.target.value })} /></div>
          <div><label>Employment status</label><select value={v.employment_status} onChange={(e) => setV({ ...v, employment_status: e.target.value })}><option>Active</option><option>On Leave</option><option>Left</option></select></div>
        </div>
        {p.role === "employee" ? <div className="row">
          <div><label>Monthly salary (GH₵)</label><input type="number" min="0" step="0.01" value={salary} onChange={(e) => setSalary(e.target.value)} placeholder="e.g. 200" /></div>
          <div><label>Department</label><input value={pay.department} onChange={(e) => setPay({ ...pay, department: e.target.value })} placeholder="e.g. Operations" /></div>
        </div> : null}
        {p.role === "employee" ? <>
          <label>Business unit (shown on the payslip)</label>
          <select value={pay.business_unit_id} onChange={(e) => setPay({ ...pay, business_unit_id: e.target.value })}><option value="">All businesses</option>{units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select>
          <div className="row">
            <div><label>Transport allowance (GH₵/month)</label><input type="number" min="0" step="0.01" value={pay.transport_allowance} onChange={(e) => setPay({ ...pay, transport_allowance: e.target.value })} placeholder="0" /></div>
            <div><label>Communication allowance</label><input type="number" min="0" step="0.01" value={pay.communication_allowance} onChange={(e) => setPay({ ...pay, communication_allowance: e.target.value })} placeholder="0" /></div>
            <div><label>Other allowance</label><input type="number" min="0" step="0.01" value={pay.other_allowance} onChange={(e) => setPay({ ...pay, other_allowance: e.target.value })} placeholder="0" /></div>
          </div>
          <p className="muted" style={{ marginTop: 2 }}>Leave allowances at 0 if the pay is basic salary only. They are added on top of the salary, never carved out of it.</p>
        </> : null}
        {p.role === "employee" ? <div className="row">
          <div><label>WiFi username</label><input value={wu} onChange={(e) => setWu(e.target.value)} autoComplete="off" /></div>
          <div><label>WiFi password</label><input value={wp} onChange={(e) => setWp(e.target.value)} autoComplete="off" /></div>
        </div> : null}
        <ErrorBox msg={err} />
        <button className="btn block">Save</button>
      </form>
    </Modal>
  );
}

function ResetPassword({ p, onClose, onDone }: { p: Profile; onClose: () => void; onDone: (m: string) => void }) {
  const [pw, setPw] = useState(randomPassword()); const [err, setErr] = useState<string | null>(null);
  async function save() {
    try { await supabase.rpc("note_password_change", { p_user: p.id }); await adminCall("reset_password", { user_id: p.id, password: pw }); onDone(`New password for ${p.full_name} (${p.employee_code}): ${pw}`); }
    catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Reset password for ${p.full_name}`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>Passwords are stored scrambled, so no one (not even the CEO) can read an existing one. Set a new password here, give it to {p.full_name.split(" ")[0]} in person, and they can change it later in My profile. Their old password stops working straight away.</p>
      <label>New password</label><input value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} />
      <ErrorBox msg={err} />
      <button className="btn block" onClick={save} disabled={pw.length < 8}>Set password</button>
    </Modal>
  );
}
