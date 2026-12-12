import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox } from "../../components";
import { cedi } from "../../lib/format";
import { monthLabel, monthStart, type Pay } from "../../lib/payroll";
import { withCommission } from "../../lib/projects";
import { supabase } from "../../lib/supabase";

/** Saves salary (commission is project-only, so it is always 0 here) and confirms the row really changed (RLS can silently match 0 rows). */
export async function saveSalary(employeeId: string, salary: number): Promise<string | null> {
  if (!(salary >= 0)) return "Enter a salary of 0 or more.";
  const { data, error } = await supabase.from("profiles").update({ monthly_salary: salary, commission_percent: 0 }).eq("id", employeeId).select("id, monthly_salary");
  if (error) return error.message;
  if (!data || data.length === 0) return "The salary was not saved. Sign out, sign in again as the owner and retry.";
  return null;
}

/** Owner dashboard card: every employee's salary, editable in place, with this month's pay so far. */
export default function StaffPay() {
  const month = monthStart();
  const [rows, setRows] = useState<Pay[] | null>(null);
  const [edit, setEdit] = useState<Record<string, { salary: string; pct: string }>>({});
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const { data, error } = await supabase.rpc("payroll_month", { p_month: month, p_employee: null });
    if (error) return setErr(error.message);
    const list: Pay[] = await withCommission(data as Pay[], month); setRows(list);
    setEdit(Object.fromEntries(list.map((r) => [r.employee_id, { salary: +r.salary ? String(+r.salary) : "", pct: +r.commission_percent ? String(+r.commission_percent) : "" }])));
  }
  useEffect(() => { void load(); }, []);

  async function save(r: Pay) {
    const e = edit[r.employee_id]; setErr(null); setSaved(null); setBusy(r.employee_id);
    const msg = await saveSalary(r.employee_id, +(e.salary || 0));
    setBusy(null);
    if (msg) return setErr(`${r.name}: ${msg}`);
    setSaved(`${r.name}'s salary is now ${cedi(+(e.salary || 0))} a month.`); void load();
  }

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", flexWrap: "wrap", gap: 6 }}>
        <h2 style={{ margin: 0 }}>Staff salaries</h2>
        <Link to="/owner/payroll">Full payroll for {monthLabel(month)} ›</Link>
      </div>
      <p className="muted" style={{ marginTop: 4 }}>Type each employee's monthly salary (GH₵), then press Save. Commission comes only from project work (see Project work). Staff see their own figures on My Pay.</p>
      <ErrorBox msg={err} />{saved ? <div className="alert ok">{saved}</div> : null}
      {!rows ? <p className="muted">Loading…</p> : rows.length === 0 ? <p className="muted">No employees yet.</p> : (
        <div style={{ overflowX: "auto" }}>
          <table className="data salary-table">
            <thead><tr><th>Employee</th><th>Monthly salary (GH₵)</th><th className="num">Approved deductions</th><th className="num">Pay so far</th><th className="num">Commission earned so far</th><th></th></tr></thead>
            <tbody>{rows.map((r) => {
              const e = edit[r.employee_id] ?? { salary: "", pct: "" };
              const dirty = +(e.salary || 0) !== +r.salary;
              return (
                <tr key={r.employee_id}>
                  <td>{r.name} <span className="muted">({r.code})</span>{!+r.salary ? <div><span className="badge warn">salary not set</span></div> : null}</td>
                  <td data-l="Monthly salary (GH₵)"><input type="number" inputMode="decimal" min="0" step="0.01" placeholder="e.g. 200" value={e.salary} aria-label={`Monthly salary for ${r.name}`}
                    onChange={(x) => setEdit({ ...edit, [r.employee_id]: { ...e, salary: x.target.value } })} /></td>
                  <td className="num amt-out" data-l="Approved deductions">{+r.total_deductions ? `− ${cedi(r.total_deductions)}` : cedi(0)}</td>
                  <td className="num" data-l="Pay so far" style={{ fontWeight: 800 }}>{cedi(r.net_pay)}</td>
                  <td className="num" data-l="Commission earned so far">{cedi(r.pc?.earned_so_far ?? 0)}{r.pc?.owed ? <div><span className="badge warn">{cedi(r.pc.owed)} owed</span></div> : null}</td>
                  <td><button className="btn small" disabled={!dirty || busy === r.employee_id} onClick={() => save(r)}>{busy === r.employee_id ? "Saving…" : "Save"}</button></td>
                </tr>);
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
