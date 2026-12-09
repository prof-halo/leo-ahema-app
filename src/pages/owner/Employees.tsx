import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly, randomPassword } from "../../lib/format";
import { saveSalary } from "./StaffPay";
import { saveWifi, type Wifi } from "../../lib/wifi";
import { adminCall, supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";
import EmployeeProfile from "./EmployeeProfile";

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

  return (
    <div>
      <div className="row"><h1>Employees</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setAdding(true)}>Add employee</button></div></div>
      <p className="muted">Staff sign in with their Employee ID and password. Every employee can record for all businesses.</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <table className="data">
        <thead><tr><th>Employee ID</th><th>Name</th><th>Position</th><th>Phone</th><th>Date employed</th><th className="num">Monthly salary</th><th>WiFi login</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} style={!p.active ? { opacity: 0.55 } : undefined}>
              <td>{p.employee_code}</td><td><a href="#" onClick={(e) => { e.preventDefault(); setViewing(p); }}>{p.full_name}</a>{p.role === "owner" ? <span className="badge teal" style={{ marginLeft: 6 }}>CEO</span> : null}</td>
              <td>{p.position}</td><td>{p.phone}</td><td>{dateOnly(p.date_employed)}</td>
              <td className="num">{p.role === "employee" ? (+(p.monthly_salary ?? 0) ? cedi(+(p.monthly_salary ?? 0)) : <span className="badge warn">not set</span>) : ""}</td>
              <td>{p.role === "employee" ? (wifi[p.id]?.username ? <>{wifi[p.id].username}<div className="muted">password set</div></> : <span className="badge warn">not set</span>) : ""}</td>
              <td><span className={"badge " + (p.active ? "ok" : "bad")}>{p.active ? "Active" : "Deactivated"}</span></td>
              <td className="row" style={{ gap: 6 }}>
                <button className="btn small" onClick={() => setViewing(p)}>View</button>
                <button className="btn small secondary" onClick={() => setEditing(p)}>Edit</button>
                {p.role === "employee" ? <>
                  <button className="btn small secondary" onClick={() => setReset(p)}>Reset password</button>
                  <button className={"btn small " + (p.active ? "danger" : "")} onClick={() => toggle(p)}>{p.active ? "Deactivate" : "Reactivate"}</button>
                </> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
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
    try { await adminCall("reset_password", { user_id: p.id, password: pw }); onDone(`New password for ${p.full_name} (${p.employee_code}): ${pw}`); }
    catch (e) { setErr((e as Error).message); }
  }
  return (
    <Modal title={`Reset password for ${p.full_name}`} onClose={onClose}>
      <label>New password</label><input value={pw} onChange={(e) => setPw(e.target.value)} minLength={8} />
      <ErrorBox msg={err} />
      <button className="btn block" onClick={save} disabled={pw.length < 8}>Set password</button>
    </Modal>
  );
}
