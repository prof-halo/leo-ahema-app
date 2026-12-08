import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly, randomPassword } from "../../lib/format";
import { saveSalary } from "./StaffPay";
import { adminCall, supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";

export default function Employees() {
  const [rows, setRows] = useState<Profile[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [reset, setReset] = useState<Profile | null>(null);

  async function load() {
    const { data, error } = await supabase.from("profiles").select("*").order("role").order("employee_code");
    if (error) setErr(error.message); else setRows(data as Profile[]);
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
        <thead><tr><th>Employee ID</th><th>Name</th><th>Position</th><th>Phone</th><th>Date employed</th><th className="num">Monthly salary</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} style={!p.active ? { opacity: 0.55 } : undefined}>
              <td>{p.employee_code}</td><td>{p.full_name}{p.role === "owner" ? <span className="badge teal" style={{ marginLeft: 6 }}>Owner</span> : null}</td>
              <td>{p.position}</td><td>{p.phone}</td><td>{dateOnly(p.date_employed)}</td>
              <td className="num">{p.role === "employee" ? (+(p.monthly_salary ?? 0) ? cedi(+(p.monthly_salary ?? 0)) : <span className="badge warn">not set</span>) : ""}</td>
              <td><span className={"badge " + (p.active ? "ok" : "bad")}>{p.active ? "Active" : "Deactivated"}</span></td>
              <td className="row" style={{ gap: 6 }}>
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
      {editing ? <EditEmployee p={editing} onClose={() => setEditing(null)} onDone={() => { setEditing(null); setMsg("Saved."); void load(); }} /> : null}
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
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const res = await adminCall("create_employee", v) as { user_id?: string; id?: string } | undefined;
      let note = "";
      if (+salary > 0) {
        const { data } = await supabase.from("profiles").select("id").eq("employee_code", v.employee_code.toUpperCase()).maybeSingle();
        const id = res?.user_id ?? res?.id ?? (data as { id: string } | null)?.id;
        const m = id ? await saveSalary(id, +salary, 0) : "account not found";
        note = m ? ` The salary was not saved (${m}); set it on the Dashboard.` : ` Salary ${cedi(+salary)} a month.`;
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
        <label>Temporary password (8+ characters)</label>
        <div className="row"><input value={v.password} onChange={(e) => setV({ ...v, password: e.target.value })} required minLength={8} />
          <button type="button" className="btn secondary small" style={{ flex: "0 0 auto" }} onClick={() => setV({ ...v, password: randomPassword() })}>New</button></div>
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
      </form>
    </Modal>
  );
}

function EditEmployee({ p, onClose, onDone }: { p: Profile; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ full_name: p.full_name, position: p.position ?? "", phone: p.phone ?? "", date_employed: p.date_employed ?? "", employment_status: p.employment_status });
  const [salary, setSalary] = useState(+(p.monthly_salary ?? 0) ? String(+(p.monthly_salary ?? 0)) : "");
  const [pct, setPct] = useState(+(p.commission_percent ?? 0) ? String(+(p.commission_percent ?? 0)) : "");
  const [err, setErr] = useState<string | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const { error } = await supabase.from("profiles").update({ ...v, position: v.position || null, phone: v.phone || null, date_employed: v.date_employed || null }).eq("id", p.id);
    if (error) return setErr(error.message);
    if (p.role === "employee") { const m = await saveSalary(p.id, +salary || 0, +pct || 0); if (m) return setErr(m); }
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
          <div><label>Commission (%)</label><input type="number" min="0" max="100" step="0.1" value={pct} onChange={(e) => setPct(e.target.value)} placeholder="0" /></div>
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
