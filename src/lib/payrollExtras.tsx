import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../components";
import { cedi, dateOnly } from "./format";
import { supabase } from "./supabase";
import { allowancesOf, grossOf, monthLabel, monthStart, PAY_STATUS, type Pay } from "./payroll";
import { downloadPayslip } from "./payslipPdf";
import { saveFile } from "./saveFile";
import { BLACK, GOLD, pdfFooters, pdfLetterhead, pdfSignatures, sheetWatermark, COMPANY } from "./company";

const statusOf = (p: Pay) => p.payment_status ?? (+p.net_pay > 0 ? "pending" : "none");
const approved = (p: Pay) => p.run?.status === "approved";

/** Headline: the base salary bill the owner pays every month (active employees' full monthly salaries). */
export function MonthlySalaryBill({ refresh }: { refresh?: unknown }) {
  type Row = { full_name: string; employee_code: string; monthly_salary: number | string | null; transport_allowance?: number | null; communication_allowance?: number | null; other_allowance?: number | null };
  const [list, setList] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.from("profiles").select("*").eq("active", true).neq("role", "owner").order("employee_code").then(({ data, error }) => {
      if (!live) return;
      if (error) setErr(error.message); else { setErr(null); setList(data as Row[]); }
    });
    return () => { live = false; };
  }, [refresh]);
  if (err) return <ErrorBox msg={"Could not load the monthly salary total: " + err} />;
  if (!list) return null;
  const paid = list.filter((p) => +(p.monthly_salary ?? 0) > 0);
  const total = paid.reduce((a, p) => a + +(p.monthly_salary ?? 0), 0);
  const allow = (p: Row) => +(p.transport_allowance ?? 0) + +(p.communication_allowance ?? 0) + +(p.other_allowance ?? 0);
  const allowTotal = list.reduce((a, p) => a + allow(p), 0);
  const amounts = [...new Set(paid.map((p) => +(p.monthly_salary ?? 0)))];
  const how = paid.length === 0 ? "No salaries set yet." : amounts.length === 1 ? `${paid.length} × ${cedi(amounts[0])}` : paid.map((p) => cedi(+(p.monthly_salary ?? 0))).join(" + ");
  const noSalary = list.length - paid.length;
  return (
    <div className="card salary-bill">
      <div>
        <small>Total salaries to pay every month</small>
        <b>{cedi(total)}</b>
        <em>{paid.length} employee{paid.length === 1 ? "" : "s"} on salary · {how}</em>
      </div>
      {allowTotal ? <div><small>Monthly allowances</small><b className="sb-sub">{cedi(allowTotal)}</b><em>Salaries + allowances: {cedi(total + allowTotal)}</em></div> : null}
      <details>
        <summary className="muted">See each salary</summary>
        <table className="sb-list"><tbody>
          {paid.map((p) => <tr key={p.employee_code}><td>{p.full_name} <span className="muted">({p.employee_code})</span></td><td style={{ textAlign: "right" }}>{cedi(+(p.monthly_salary ?? 0))}</td></tr>)}
          <tr><td><b>Total</b></td><td style={{ textAlign: "right" }}><b>{cedi(total)}</b></td></tr>
        </tbody></table>
        {noSalary ? <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>{noSalary} active employee{noSalary === 1 ? " has" : "s have"} no salary (waived or not set) and {noSalary === 1 ? "is" : "are"} not counted.</p> : null}
        <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>Full monthly base salaries before bonuses, deductions or days missed. Change a salary with the Salary button on each card.</p>
      </details>
    </div>
  );
}

/** Dashboard tiles above the payroll table. */
export function PayrollKpis({ rows, month }: { rows: Pay[]; month: string }) {
  const sum = (f: (p: Pay) => number) => rows.reduce((a, p) => a + f(p), 0);
  const finished = month < monthStart();
  const awaiting = rows.filter((p) => +p.salary > 0 && !approved(p)).length;
  const attention = rows.filter((p) => !+p.salary || p.attendance_status === "pending" || p.attendance_status === "changed" || statusOf(p) === "failed").length;
  const tiles: [string, string, string?][] = [
    ["Employees", String(rows.length)],
    ["Gross payroll", cedi(sum(grossOf))],
    ["Total deductions", cedi(sum((p) => +p.total_deductions))],
    ["Net payroll", cedi(sum((p) => +p.net_pay))],
    ["Paid", cedi(sum((p) => +(p.paid_total ?? 0))), "ok"],
    ["Outstanding", cedi(sum((p) => +(p.balance ?? Math.max(0, +p.net_pay - +(p.paid_total ?? 0))))), "warn"],
    [finished ? "Awaiting approval" : "Approval (after month end)", String(awaiting), awaiting && finished ? "warn" : ""],
    ["Need attention", String(attention), attention ? "bad" : "ok"],
  ];
  return (
    <div className="pay-kpis">
      {tiles.map(([k, v, c]) => <div key={k} className={"pay-kpi " + (c ?? "")}><span>{k}</span><b>{v}</b></div>)}
    </div>
  );
}

export interface PayFilter { employee: string; department: string; unit: string; status: string }
export const emptyFilter: PayFilter = { employee: "", department: "", unit: "", status: "" };
export function applyFilter(rows: Pay[], f: PayFilter) {
  return rows.filter((p) => (!f.employee || p.employee_id === f.employee) && (!f.department || (p.department || "Not recorded") === f.department)
    && (!f.unit || (p.business_unit || "All businesses") === f.unit) && (!f.status || statusOf(p) === f.status));
}
export function PayrollFilters({ rows, f, setF }: { rows: Pay[]; f: PayFilter; setF: (f: PayFilter) => void }) {
  const uniq = (a: string[]) => [...new Set(a)].sort();
  return (
    <div className="pay-filters">
      <select value={f.employee} onChange={(e) => setF({ ...f, employee: e.target.value })}><option value="">All employees</option>{rows.map((r) => <option key={r.employee_id} value={r.employee_id}>{r.name}</option>)}</select>
      <select value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}><option value="">All departments</option>{uniq(rows.map((r) => r.department || "Not recorded")).map((d) => <option key={d}>{d}</option>)}</select>
      <select value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}><option value="">All business units</option>{uniq(rows.map((r) => r.business_unit || "All businesses")).map((d) => <option key={d}>{d}</option>)}</select>
      <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Any payment status</option>{(["pending", "partial", "paid", "failed"] as const).map((s) => <option key={s} value={s}>{PAY_STATUS[s][0]}</option>)}</select>
      {Object.values(f).some(Boolean) ? <button className="btn small secondary" onClick={() => setF(emptyFilter)}>Clear</button> : null}
    </div>
  );
}

export function PayStatusBadge({ p }: { p: Pay }) {
  const s = statusOf(p); const [label, cls] = PAY_STATUS[s];
  return <span className={"badge " + cls}>{label}{s === "partial" ? `, ${cedi(p.balance ?? 0)} left` : ""}</span>;
}
export function ApprovalBadge({ p, month }: { p: Pay; month: string }) {
  if (approved(p)) return <span className="badge ok" title={p.run?.approved_at ? dateOnly(p.run.approved_at) : ""}>Approved CEO</span>;
  if (p.run?.status === "reopened") return <span className="badge warn" title={p.run.reopen_reason ?? ""}>Reopened</span>;
  return <span className="badge">{month < monthStart() ? "Not approved" : "In progress"}</span>;
}

/** CEO approves the month's payroll (freezes the figures and gives the payslip its number) or reopens it with a reason. */
export function ApprovalBox({ p, month, onDone }: { p: Pay; month: string; onDone: () => void }) {
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [reason, setReason] = useState(""); const [reopening, setReopening] = useState(false);
  const finished = month < monthStart();
  async function approve() {
    setErr(null); setBusy(true);
    const { data, error } = await supabase.rpc("approve_payroll", { p_month: month, p_employee: p.employee_id });
    setBusy(false); if (error) return setErr(error.message);
    const sk = (data as { skipped: { why: string }[] }).skipped; if (sk.length) return setErr("Not approved: " + sk[0].why + ".");
    onDone();
  }
  async function reopen() {
    setErr(null); if (!reason.trim()) return setErr("Give the reason for reopening.");
    setBusy(true); const { error } = await supabase.rpc("reopen_payroll", { p_employee: p.employee_id, p_month: month, p_reason: reason.trim() });
    setBusy(false); if (error) return setErr(error.message); setReason(""); setReopening(false); onDone();
  }
  return (
    <div className="card" style={{ background: "var(--bg)" }}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Payroll approval</h2>
      <ErrorBox msg={err} />
      {approved(p) ? <>
        <p style={{ margin: "4px 0" }}>✅ Approved CEO ({dateOnly(p.run!.approved_at!)}). Payslip {p.run?.payslip_no}. These figures are frozen; changes need the payroll reopened.</p>
        {reopening ? <div className="row" style={{ gap: 6 }}><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for reopening (kept in the audit trail)" /><button className="btn small" disabled={busy} onClick={reopen}>Reopen</button></div>
          : <button className="btn small secondary" onClick={() => setReopening(true)}>Reopen this payroll…</button>}
      </> : <>
        {p.run?.status === "reopened" ? <p className="muted" style={{ margin: "4px 0" }}>Reopened {p.run.reopened_at ? dateOnly(p.run.reopened_at) : ""}: {p.run.reopen_reason}</p> : null}
        <p className="muted" style={{ margin: "4px 0" }}>{finished ? "Check the earnings, deductions and attendance, then approve. Approval freezes the figures and gives the payslip its number." : "You can approve once the month has ended."}</p>
        <button className="btn small" disabled={busy || !finished || !+p.salary} onClick={approve}>{busy ? "Approving…" : `Approve ${monthLabel(month)} for ${p.name.split(" ")[0]}`}</button>
      </>}
    </div>
  );
}

interface Opt { id: string; name: string }
/** Record a salary payment: method, date, transaction reference, status; cash can carry the employee's acknowledgement. */
export function RecordPayment({ p, month, onClose, onDone }: { p: Pay; month: string; onClose: () => void; onDone: () => void }) {
  const [methods, setMethods] = useState<Opt[]>([]); const [biz, setBiz] = useState<Opt[]>([]);
  const bal = +(p.balance ?? Math.max(0, +p.net_pay - +(p.paid_total ?? 0)));
  const [v, setV] = useState({ method: "", business: "", amount: bal ? bal.toFixed(2) : "", paid_on: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }), reference: "", status: "paid", ack: "", note: "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [key] = useState(() => crypto.randomUUID());
  useEffect(() => {
    void supabase.from("payment_methods").select("id,name").eq("active", true).order("sort_order").then(({ data }) => setMethods(((data ?? []) as Opt[]).filter((m) => ["Mobile Money", "Bank Transfer", "Cash"].includes(m.name))));
    void supabase.from("businesses").select("id,name").eq("active", true).order("sort_order").then(({ data }) => { const b = (data ?? []) as Opt[]; setBiz(b); if (b[0]) setV((o) => ({ ...o, business: o.business || b[0].id })); });
  }, []);
  const mname = methods.find((m) => m.id === v.method)?.name ?? "";
  async function save() {
    setErr(null);
    if (!v.method) return setErr("Choose Mobile Money, Bank Transfer or Cash.");
    if (!(+v.amount > 0)) return setErr("Enter the amount.");
    if (v.status === "paid" && mname !== "Cash" && !v.reference.trim()) return setErr(`Enter the ${mname} transaction reference.`);
    setBusy(true);
    const { error } = await supabase.rpc("record_salary_payment_v2", { p_client_key: key, p_employee_id: p.employee_id, p_month: month, p_business_id: v.business || null, p_payment_method_id: v.method,
      p_amount: +v.amount, p_paid_on: v.paid_on || null, p_reference: v.reference.trim() || null, p_status: v.status, p_acknowledgement: v.ack.trim() || null, p_note: v.note.trim() || null });
    setBusy(false); if (error) return setErr(error.message); onDone();
  }
  return (
    <Modal title={`Pay ${p.name}: ${monthLabel(month)}`} onClose={onClose}>
      <p style={{ marginTop: 0 }}>Net pay <b>{cedi(p.net_pay)}</b> · paid so far <b>{cedi(p.paid_total ?? 0)}</b> · balance <b>{cedi(bal)}</b></p>
      <ErrorBox msg={err} />
      <label>Payment method</label>
      <div className="chips">{methods.map((m) => <button key={m.id} type="button" className={"chip" + (v.method === m.id ? " on" : "")} onClick={() => setV({ ...v, method: m.id })}>{m.name}</button>)}</div>
      <div className="row">
        <div style={{ flex: 1 }}><label>Amount (GH₵)</label><input type="number" min="0" step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></div>
        <div style={{ flex: 1 }}><label>Payment date</label><input type="date" value={v.paid_on} onChange={(e) => setV({ ...v, paid_on: e.target.value })} /></div>
      </div>
      <label>Status</label>
      <div className="chips">{([["paid", "Paid (confirmed)"], ["pending", "Pending"], ["failed", "Failed"]] as const).map(([k, l]) => <button key={k} type="button" className={"chip" + (v.status === k ? " on" : "")} onClick={() => setV({ ...v, status: k })}>{l}</button>)}</div>
      {mname && mname !== "Cash" ? <><label>{mname} transaction reference</label><input value={v.reference} onChange={(e) => setV({ ...v, reference: e.target.value })} placeholder={mname === "Mobile Money" ? "e.g. MoMo transaction ID" : "e.g. bank reference"} /></> : null}
      {mname === "Cash" && v.status === "paid" ? <><label>Received by (employee acknowledgement)</label><input value={v.ack} onChange={(e) => setV({ ...v, ack: e.target.value })} placeholder={`e.g. ${p.name.split(" ")[0]} signed the cash book`} /></> : null}
      {v.status === "paid" ? <><label>Paid from (business, for the expense record)</label><select value={v.business} onChange={(e) => setV({ ...v, business: e.target.value })}>{biz.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></> : null}
      <label>Note (optional)</label><input value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />
      <p className="muted">Only <b>Paid (confirmed)</b> counts towards the salary and is recorded as a "Salaries & Wages" expense. Pending and failed entries are kept for the record. You can pay in parts, by more than one method.</p>
      <button className="btn block" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save payment"}</button>
    </Modal>
  );
}

/** The month's payment entries with status; pending/failed entries can be removed. */
export function PaymentsBox({ p, onDone, readOnly = false }: { p: Pay; onDone?: () => void; readOnly?: boolean }) {
  const [err, setErr] = useState<string | null>(null);
  if (!p.payments) return null;
  async function remove(id: string) { setErr(null); const { error } = await supabase.rpc("remove_salary_payment_attempt", { p_id: id }); if (error) setErr(error.message); else onDone?.(); }
  return (
    <div style={{ marginTop: 10 }}>
      <h2 style={{ fontSize: 16, marginBottom: 4 }}>Payments <PayStatusBadge p={p} /></h2>
      <ErrorBox msg={err} />
      {!p.payments.length ? <p className="muted" style={{ margin: 0 }}>No payment recorded yet.</p> : p.payments.map((x) => (
        <div key={x.id} className="list-item">
          <span>{dateOnly(x.paid_on)} · {x.payment_method} <span className={"badge " + (x.status === "paid" ? "ok" : x.status === "failed" ? "bad" : "")}>{x.status === "paid" ? "Paid" : x.status === "failed" ? "Failed" : "Pending"}</span>
            <br /><span className="muted">{x.external_reference ? `Ref ${x.external_reference}` : ""}{x.reference ? ` · App ref ${x.reference}` : ""}{x.acknowledgement ? ` · Received by ${x.acknowledgement}` : ""}{x.note ? ` · ${x.note}` : ""}</span></span>
          <span style={{ textAlign: "right" }}><b className={x.status === "paid" ? "amt-in" : "muted"}>{cedi(x.amount)}</b>
            {x.status !== "paid" && !readOnly ? <><br /><button className="btn small secondary" onClick={() => remove(x.id)}>Remove</button></> : null}</span>
        </div>))}
      {readOnly ? null : <p className="muted" style={{ fontSize: 12 }}>To undo a confirmed payment, void its expense entry in Transactions.</p>}
    </div>
  );
}

const lastMonths = (n: number, from = monthStart()) => Array.from({ length: n }, (_, i) => { const d = new Date(from + "T12:00:00"); d.setMonth(d.getMonth() - i); return monthStart(d); });

/** Payroll history for one employee (CEO, or the employee for themselves): last 12 months, with payslip downloads. */
export function PayrollHistory({ employeeId, name, onClose }: { employeeId: string; name: string; onClose?: () => void }) {
  const [rows, setRows] = useState<Pay[] | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState("");
  useEffect(() => {
    void Promise.all(lastMonths(12).map((m) => supabase.rpc("payroll_month", { p_month: m, p_employee: employeeId })))
      .then((res) => { const e = res.find((r) => r.error); if (e?.error) setErr(e.error.message); setRows(res.flatMap((r) => ((r.data as Pay[] | null) ?? []).filter((p) => +p.salary > 0 || +(p.paid_total ?? 0) > 0))); });
  }, [employeeId]);
  const body = (
    <div style={{ overflowX: "auto" }}>
      <ErrorBox msg={err} />
      {!rows ? <p className="muted">Loading…</p> : !rows.length ? <p className="muted">No payroll yet.</p> : (
        <table className="data">
          <thead><tr><th>Month</th><th className="num">Gross</th><th className="num">Deductions</th><th className="num">Net</th><th className="num">Paid</th><th>Method / date / ref</th><th>Status</th><th>Approved</th><th></th></tr></thead>
          <tbody>{rows.map((p) => {
            const ok = (p.payments ?? []).filter((x) => x.status === "paid");
            return <tr key={p.month}>
              <td>{monthLabel(p.month)}<div className="muted" style={{ fontSize: 12 }}>{p.payslip_no}</div></td>
              <td className="num">{cedi(grossOf(p))}</td><td className="num">{cedi(p.total_deductions)}</td><td className="num"><b>{cedi(p.net_pay)}</b></td>
              <td className="num">{cedi(p.paid_total ?? 0)}</td>
              <td style={{ fontSize: 12 }}>{ok.length ? ok.map((x) => <div key={x.id}>{x.payment_method} · {dateOnly(x.paid_on)}{x.external_reference || x.reference ? ` · ${x.external_reference || x.reference}` : ""}</div>) : <span className="muted">-</span>}</td>
              <td><PayStatusBadge p={p} /></td>
              <td style={{ fontSize: 12 }}>{approved(p) ? <>Approved CEO<div className="muted">{dateOnly(p.run!.approved_at!)}</div></> : <ApprovalBadge p={p} month={p.month} />}</td>
              <td><button className="btn small secondary" disabled={!!busy} onClick={async () => { setBusy(p.month); try { await downloadPayslip(p, p.month); } catch (e) { setErr((e as Error).message); } setBusy(""); }}>{busy === p.month ? "…" : "Payslip"}</button></td>
            </tr>;
          })}</tbody>
        </table>)}
    </div>
  );
  return onClose ? <Modal title={`Payroll history: ${name}`} onClose={onClose}>{body}</Modal> : body;
}

interface Audit { id: number; at: string; actor_name: string | null; action: string; month: string | null; detail: Record<string, unknown> | null }
/** Audit trail of pay changes for one employee (CEO only). */
export function AuditTrail({ employeeId }: { employeeId: string }) {
  const [rows, setRows] = useState<Audit[] | null>(null);
  useEffect(() => { void supabase.from("payroll_audit").select("*").eq("employee_id", employeeId).order("at", { ascending: false }).limit(30).then(({ data }) => setRows((data as Audit[] | null) ?? [])); }, [employeeId]);
  if (!rows?.length) return null;
  const brief = (d: Record<string, unknown> | null) => {
    const a = (d?.after ?? {}) as Record<string, unknown>;
    return ["amount", "kind", "status", "payment_method", "approved_amount", "monthly_salary", "transport_allowance", "communication_allowance", "other_allowance", "department", "reopen_reason", "net_pay", "note"]
      .filter((k) => a[k] !== undefined && a[k] !== null && a[k] !== "").map((k) => `${k.replace(/_/g, " ")}: ${a[k]}`).join(" · ");
  };
  return (
    <details className="tbl" style={{ marginTop: 10 }}><summary>Audit trail ({rows.length})</summary>
      {rows.map((r) => <div key={r.id} className="list-item" style={{ fontSize: 13 }}><span><b>{r.action}</b>{r.month ? ` · ${monthLabel(r.month)}` : ""}<br /><span className="muted">{brief(r.detail)}</span></span>
        <span className="muted" style={{ textAlign: "right" }}>{new Date(r.at).toLocaleString("en-GB", { timeZone: "Africa/Accra", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}<br />{r.actor_name ?? ""}</span></div>)}
    </details>
  );
}

// ---- Exports --------------------------------------------------------------------------------------
const cols = ["Employee ID", "Employee", "Department", "Job title", "Business unit", "Basic salary earned", "Allowances", "Overtime", "Bonus", "Gross earnings", "Deductions", "Net pay", "Paid", "Balance", "Payment status", "Methods", "References", "Approval", "Approved by", "Payslip no."];
function rowOf(p: Pay) {
  const ok = (p.payments ?? []).filter((x) => x.status === "paid");
  return [p.code, p.name, p.department ?? "", p.position ?? "", p.business_unit ?? "All businesses", +(p.earned_salary ?? p.salary), allowancesOf(p), +(p.overtime ?? 0), +p.bonus, grossOf(p), +p.total_deductions, +p.net_pay,
    +(p.paid_total ?? 0), +(p.balance ?? 0), PAY_STATUS[statusOf(p)][0], [...new Set(ok.map((x) => x.payment_method))].join(", "), ok.map((x) => x.external_reference || x.reference).filter(Boolean).join(", "),
    approved(p) ? "Approved CEO" : p.run?.status === "reopened" ? "Reopened" : "Not approved", approved(p) ? "CEO" : "", p.payslip_no ?? ""] as (string | number)[];
}
export async function exportPayrollExcel(rows: Pay[], month: string) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet(`Payroll ${month.slice(0, 7)}`);
  ws.addRow([`${COMPANY.name} - Payroll summary, ${monthLabel(month)}`]).font = { bold: true, size: 14 };
  ws.addRow([]);
  const h = ws.addRow(cols); h.font = { bold: true, color: { argb: "FFE3B341" } }; h.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0C0C0C" } }; });
  const first = ws.rowCount + 1;
  rows.forEach((p) => ws.addRow(rowOf(p)));
  const last = ws.rowCount;
  const tot = ws.addRow(["", "TOTAL"]); tot.font = { bold: true };
  for (let c = 6; c <= 14; c++) { const L = ws.getColumn(c).letter; tot.getCell(c).value = { formula: `SUM(${L}${first}:${L}${last})` }; }
  for (let c = 6; c <= 14; c++) ws.getColumn(c).numFmt = '"GH₵"#,##0.00';
  ws.columns.forEach((c, i) => { c.width = i < 2 ? 22 : i < 5 ? 18 : 14; });
  await sheetWatermark(wb);
  await saveFile(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `Payroll-summary-${month.slice(0, 7)}.xlsx`);
}
export async function exportPayrollPdf(rows: Pay[], month: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  const y = await pdfLetterhead(doc, "PAYROLL SUMMARY", monthLabel(month));
  const m = (v: number) => "GHS " + v.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const sum = (f: (p: Pay) => number) => rows.reduce((a, p) => a + f(p), 0);
  autoTable(doc, {
    startY: y, head: [["ID", "Employee", "Department", "Gross", "Deductions", "Net pay", "Paid", "Balance", "Status", "Approval"]],
    headStyles: { fillColor: BLACK, textColor: GOLD }, styles: { fontSize: 8.5, cellPadding: 3 }, columnStyles: { 3: { halign: "right" }, 4: { halign: "right" }, 5: { halign: "right" }, 6: { halign: "right" }, 7: { halign: "right" } },
    body: [...rows.map((p) => [p.code, p.name, p.department ?? "", m(grossOf(p)), m(+p.total_deductions), m(+p.net_pay), m(+(p.paid_total ?? 0)), m(+(p.balance ?? 0)), PAY_STATUS[statusOf(p)][0], approved(p) ? "Approved CEO" : "Not approved"]),
      [{ content: "TOTAL", colSpan: 3, styles: { fontStyle: "bold" } }, ...[sum(grossOf), sum((p) => +p.total_deductions), sum((p) => +p.net_pay), sum((p) => +(p.paid_total ?? 0)), sum((p) => +(p.balance ?? 0))].map((v) => ({ content: m(v), styles: { fontStyle: "bold" as const, halign: "right" as const } })), "", ""]],
  });
  pdfSignatures(doc, doc.internal.pageSize.getHeight() - 90);
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `Payroll-summary-${month.slice(0, 7)}.pdf`);
}
