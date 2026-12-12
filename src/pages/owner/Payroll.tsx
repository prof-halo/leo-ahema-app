import { useEffect, useState } from "react";
import { useEarlyLeaves } from "../../lib/earlyLeave";
import { Link, useSearchParams } from "react-router-dom";
import { ErrorBox, Modal } from "../../components";
import { cedi } from "../../lib/format";
import { ADJ_LABEL, ATT, UnpaidSalaryReminder, allowancesOf, confirmed, grossOf, monthLabel, monthStart, PAY_RULES, PaidList, PaySlip, paidStatus, usePaidThrough, type Pay, type PayAdj, type SalaryPayment } from "../../lib/payroll";
import { ApprovalBadge, ApprovalBox, MonthlySalaryBill, AuditTrail, PaymentsBox, PayrollFilters, PayrollHistory, PayrollKpis, PayStatusBadge, RecordPayment, applyFilter, emptyFilter, exportPayrollExcel, exportPayrollPdf } from "../../lib/payrollExtras";
import { supabase } from "../../lib/supabase";
import { saveSalary } from "./StaffPay";
import { downloadAllPayslips, downloadPayslip } from "../../lib/payslipPdf";
import { withCommission } from "../../lib/projects";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function Payroll() {
  const [sp] = useSearchParams();
  const [month, setMonth] = useState(/^\d{4}-\d{2}-01$/.test(sp.get("month") ?? "") ? sp.get("month")! : monthStart());
  const [rows, setRows] = useState<Pay[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<Pay | null>(null);
  const early = useEarlyLeaves(month);
  const [bonusFor, setBonusFor] = useState<Pay | null>(null);
  const [editPay, setEditPay] = useState<Pay | null>(null);
  const [rules, setRules] = useState(false);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState<SalaryPayment[]>([]);
  const paidThrough = usePaidThrough();
  const [f, setF] = useState(emptyFilter);
  const [payFor, setPayFor] = useState<Pay | null>(null);
  const [hist, setHist] = useState<Pay | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const shown = rows ? applyFilter(rows, f) : null;
  async function approveAll() {
    setErr(null); setNote(null);
    if (!confirm(`Approve ${monthLabel(month)} payroll for every employee who is ready? Approved figures are frozen until you reopen them.`)) return;
    const { data, error } = await supabase.rpc("approve_payroll", { p_month: month, p_employee: null });
    if (error) return setErr(error.message);
    const d = data as { approved: number; skipped: { name: string; why: string }[] };
    setNote(`Approved ${d.approved}.` + (d.skipped.length ? " Not approved: " + d.skipped.map((x) => `${x.name} (${x.why})`).join(", ") + "." : ""));
    void load();
  }
  async function pdf(fn: () => Promise<void>) { setBusy(true); setErr(null); try { await fn(); } catch (e) { setErr("Could not make the PDF: " + (e as Error).message); } setBusy(false); }

  async function load() {
    setErr(null);
    const { data, error } = await supabase.rpc("payroll_month", { p_month: month, p_employee: null });
    if (error) { setErr(error.message); return; }
    const list: Pay[] = await withCommission(data as Pay[], month); setRows(list);
    const sp = await supabase.from("salary_payments").select("*").eq("month", month).order("paid_at");
    setPaid(sp.error ? [] : (sp.data as SalaryPayment[]));
    if (open) setOpen(list.find((x) => x.employee_id === open.employee_id) ?? null);
  }
  useEffect(() => { setRows(null); void load(); }, [month]);
  useEffect(() => { const m = sp.get("month"); if (m && /^\d{4}-\d{2}-01$/.test(m)) setMonth(m); }, [sp]);

  const total = (k: keyof Pay) => (shown ?? []).reduce((a, r) => a + Number(r[k] ?? 0), 0);
  const shift = (n: number) => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() + n); setMonth(monthStart(d)); };

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ margin: 0 }}>Payroll</h1>
        <div className="row pay-head" style={{ alignItems: "center" }}>
          <button className="btn small secondary" onClick={() => shift(-1)}>‹</button>
          <b style={{ minWidth: 130, textAlign: "center" }}>{monthLabel(month)}</b>
          <button className="btn small secondary" onClick={() => shift(1)}>›</button>
          <button className="btn small secondary" onClick={() => setRules(true)}>Work hours and rules</button>
          <button className="btn small" disabled={!rows?.some((r) => +r.salary) || busy} onClick={() => pdf(() => downloadAllPayslips(shown!.filter((r) => +r.salary), month))}>{busy ? "Preparing PDF…" : "Download all payslips (PDF)"}</button>
        </div>
      </div>
      {month === monthStart() ? <UnpaidSalaryReminder /> : null}
      <ErrorBox msg={err} />
      <MonthlySalaryBill refresh={rows} />
      {note ? <div className="alert ok">{note}</div> : null}
      {rows ? <>
        <PayrollKpis rows={shown!} month={month} />
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", margin: "8px 0" }}>
          <PayrollFilters rows={rows} f={f} setF={setF} />
          <span style={{ flex: 1 }} />
          {month < monthStart() ? <button className="btn small" onClick={approveAll}>Approve {monthLabel(month)} payroll</button> : null}
          <button className="btn small secondary" disabled={busy} onClick={() => pdf(() => exportPayrollExcel(shown!, month))}>Export Excel</button>
          <button className="btn small secondary" disabled={busy} onClick={() => pdf(() => exportPayrollPdf(shown!, month))}>Export PDF</button>
        </div>
      </> : null}
      <details className="tbl"><summary className="muted">How pay is worked out</summary><p className="muted">{PAY_RULES} Allowances (transport, communication, other) are set per employee on the Employees page and build up daily like the salary. Overtime, one-off allowances and salary advance repayments are added under Details. Once a month has ended, check it and approve it: approval freezes the figures and numbers the payslip.</p></details>
      {!rows ? <p className="muted">Loading…</p> : (
        shown!.length === 0 ? <div className="card muted">{rows.length ? "No employees match the filters." : "No employees yet."}</div> : <>
          <div className="pay-cards">
            {shown!.map((r) => {
              const earned = +(r.earned_salary ?? r.salary), extra = grossOf(r) - earned, st = paidStatus(r, paid, paidThrough);
              return (
                <div key={r.employee_id} className="card pay-card">
                  <div className="pc-head">
                    <div><b>{r.name}</b> <span className="muted">({r.code})</span>
                      <div className="muted" style={{ fontSize: 12 }}>{[r.position, r.department].filter(Boolean).join(" · ") || "\u00a0"}</div></div>
                    <ApprovalBadge p={r} month={month} />
                  </div>
                  {!+r.salary ? <div className="muted" style={{ fontSize: 13, margin: "6px 0" }}><span className="badge warn">No salary</span> Waived or not set. Use Salary to change.</div> : null}
                  <div className="pc-grid">
                    <div><small>Salary earned</small><b>{cedi(earned)}</b>{r.earned_salary !== undefined && +r.earned_salary !== +r.salary ? <em>of {cedi(r.salary)} · {r.days_counted}/{r.working_days} days</em> : null}</div>
                    <div><small>Bonus &amp; extras</small><b className="amt-in">{extra ? "+ " + cedi(extra) : cedi(0)}</b>{+r.bonus ? <em>bonus {cedi(r.bonus)}</em> : allowancesOf(r) ? <em>allowances {cedi(allowancesOf(r))}</em> : null}</div>
                    <div><small>Deductions</small><b className="amt-out">{+r.total_deductions ? "− " + cedi(r.total_deductions) : cedi(0)}</b>
                      {r.attendance_status === "pending" || r.attendance_status === "changed" ? <button className="badge warn" style={{ border: 0, cursor: "pointer" }} onClick={() => setOpen(r)}>{cedi(r.proposed_attendance_deduction ?? 0)} to approve</button> : null}</div>
                    <div className="pc-net"><small>Net pay</small><b>{cedi(r.net_pay)}</b></div>
                    <div><small>Paid</small><b>{cedi(st.paid)}</b>{r.payment_status && !st.label.startsWith("Paid (before") ? <PayStatusBadge p={r} /> : <span className={"badge " + st.cls}>{st.label}</span>}</div>
                    <div><small>Attendance</small><b style={{ fontSize: 14 }}>{r.absent} absent · {r.late_days} late</b>{r.late_minutes ? <em>{r.late_minutes} min late in total</em> : null}
                      {(() => { const e = early.filter((x) => x.employee_id === r.employee_id); const no = e.filter((x) => !x.early_leave_reason).length; return e.length ? <button className={"badge " + (no ? "warn" : "teal")} style={{ border: 0, cursor: "pointer" }} onClick={() => setOpen(r)}>left early {e.length}×{no ? `, ${no} no reason` : ""}</button> : null; })()}</div>
                    <div><small>Commission earned so far</small><b style={{ fontSize: 14 }}>{cedi(r.pc?.earned_so_far ?? 0)}</b>{r.pc?.earned_month ? <em>{cedi(r.pc.earned_month)} this month</em> : null}{r.pc?.owed ? <span className="badge warn">{cedi(r.pc.owed)} owed</span> : r.pc?.paid_month ? <em>{cedi(r.pc.paid_month)} paid</em> : null}</div>
                  </div>
                  <div className="pc-acts">
                    {r.payments ? <button className="btn small" disabled={!+r.net_pay} onClick={() => setPayFor(r)}>Pay</button> : <Link className="btn small" to={`/owner/record?employee=${r.employee_id}&month=${month}`}>Pay</Link>}
                    <button className="btn small" onClick={() => setBonusFor(r)}>Bonus</button>
                    <button className="btn small secondary" onClick={() => setOpen(r)}>Details</button>
                    <button className="btn small secondary" disabled={!+r.salary || busy} onClick={() => pdf(() => downloadPayslip(r, month))}>Payslip</button>
                    <button className="btn small secondary" onClick={() => setHist(r)}>History</button>
                    <button className="btn small secondary" onClick={() => setEditPay(r)}>Salary</button>
                  </div>
                </div>);
            })}
          </div>
          {shown!.length > 1 ? <div className="card pay-total">
            <b>Total ({shown!.length})</b>
            <span>Salary {cedi(total("earned_salary"))}</span>
            <span className="amt-in">+ {cedi(shown!.reduce((a, r) => a + grossOf(r) - +(r.earned_salary ?? r.salary), 0))}</span>
            <span className="amt-out">− {cedi(total("total_deductions"))}</span>
            <span>Net <b>{cedi(total("net_pay"))}</b></span>
            <span>Paid {cedi(paid.filter((x) => confirmed(x) && shown!.some((r) => r.employee_id === x.employee_id)).reduce((a, x) => a + +x.amount, 0))}</span>
          </div> : null}
        </>
      )}
      {open ? <Modal title={`${open.name}: ${monthLabel(month)}`} onClose={() => setOpen(null)}>
        <AttendanceReview pay={open} month={month} onDone={load} />
        {open.run?.status === "approved" ? <p className="muted">This month is approved, so adjustments are locked. Reopen it under Payroll approval below to change anything.</p> : <>
          <AddAdjustment pay={open} month={month} onDone={load} />
          <CancelSalary pay={open} month={month} onDone={load} />
        </>}
        <PaySlip p={open} />
        {open.payments ? <PaymentsBox p={open} onDone={load} /> : <PaidList items={paid.filter((x) => x.employee_id === open.employee_id)} />}
        {open.payments ? <button className="btn small" style={{ marginTop: 6 }} disabled={!+open.net_pay} onClick={() => setPayFor(open)}>Record a payment…</button> : null}
        {open.payments ? <ApprovalBox p={open} month={month} onDone={load} /> : null}
        <AuditTrail employeeId={open.employee_id} />
      </Modal> : null}
      {bonusFor ? <Modal title={`Bonus for ${bonusFor.name}: ${monthLabel(month)}`} onClose={() => setBonusFor(null)}>
        {bonusFor.run?.status === "approved" ? <><p className="muted" style={{ marginTop: 0 }}>{monthLabel(month)} is approved, so it is locked. Reopen it here (give a reason), then add the bonus.</p><ApprovalBox p={bonusFor} month={month} onDone={() => { setBonusFor(null); void load(); }} /></>
          : <AddAdjustment pay={bonusFor} month={month} initial="bonus" onDone={() => { setBonusFor(null); void load(); }} />}
      </Modal> : null}
      {payFor ? <RecordPayment p={payFor} month={month} onClose={() => setPayFor(null)} onDone={() => { setPayFor(null); void load(); }} /> : null}
      {hist ? <PayrollHistory employeeId={hist.employee_id} name={hist.name} onClose={() => setHist(null)} /> : null}
      {editPay ? <SalaryForm pay={editPay} onClose={() => setEditPay(null)} onDone={() => { setEditPay(null); void load(); }} /> : null}
      {rules ? <RulesForm onClose={() => setRules(false)} onDone={() => { setRules(false); void load(); }} /> : null}
    </div>
  );
}

/** CEO verifies the app's proposed attendance deduction and approves it in full, lowers it, or waives it. */
function AttendanceReview({ pay, month, onDone }: { pay: Pay; month: string; onDone: () => void }) {
  const prop = +(pay.proposed_attendance_deduction ?? 0), st = pay.attendance_status ?? "none";
  const [amount, setAmount] = useState(String(pay.attendance_review ? +pay.attendance_review.approved_amount : prop));
  const [note, setNote] = useState(pay.attendance_review?.note ?? ""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { setAmount(String(st === "changed" || !pay.attendance_review ? prop : +pay.attendance_review.approved_amount)); }, [pay]);
  if (!prop && !pay.attendance_review) return <p className="muted" style={{ marginTop: 0 }}>No attendance deduction proposed this month.</p>;
  async function save(v: number) {
    setErr(null); setBusy(true);
    const { error } = await supabase.rpc("review_attendance_deduction", { p_employee: pay.employee_id, p_month: month, p_amount: v, p_note: note || null });
    setBusy(false); if (error) setErr(error.message); else onDone();
  }
  async function reopen() { setBusy(true); const { error } = await supabase.rpc("reopen_attendance_deduction", { p_employee: pay.employee_id, p_month: month }); setBusy(false); if (error) setErr(error.message); else onDone(); }
  return (
    <div className="card" style={{ background: "var(--bg)", marginTop: 0 }}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Attendance deduction</h2>
      <p style={{ margin: "4px 0" }}>The app proposes <b>{cedi(prop)}</b> ({pay.absent} absent day{pay.absent === 1 ? "" : "s"}, {pay.late_days} late day{pay.late_days === 1 ? "" : "s"} / {pay.late_minutes} min). Check the days below. Excuse any day that should not count, then approve.</p>
      <span className={"badge " + ATT[st][1]}>{ATT[st][0]}</span>{pay.attendance_review ? <span className="muted"> · {cedi(pay.attendance_review.approved_amount)} approved</span> : null}
      <ErrorBox msg={err} />
      <div className="row" style={{ marginTop: 8 }}>
        <div style={{ flex: 1 }}><label>Amount to deduct (GH₵, up to {cedi(prop)})</label><input type="number" min="0" max={prop} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
        <div style={{ flex: 2 }}><label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. verified with CCTV / reduced, first time" /></div>
      </div>
      <div className="row" style={{ marginTop: 8, flexWrap: "wrap", gap: 6 }}>
        <button className="btn small" disabled={busy || !(+amount >= 0) || +amount > prop} onClick={() => save(+amount)}>Approve {cedi(+amount || 0)}</button>
        <button className="btn small secondary" disabled={busy} onClick={() => save(0)}>Waive (deduct nothing)</button>
        {pay.attendance_review ? <button className="btn small secondary" disabled={busy} onClick={reopen}>Undo approval</button> : null}
      </div>
    </div>
  );
}

/** CEO cancels part or all of the salary earned this month, with a reason the employee is told. */
function CancelSalary({ pay, month, onDone }: { pay: Pay; month: string; onDone: () => void }) {
  const max = Math.max(0, +pay.net_pay - +(pay.bonus || 0));
  const [amount, setAmount] = useState(""); const [reason, setReason] = useState(""); const [day, setDay] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [openForm, setOpenForm] = useState(false);
  async function save() {
    setErr(null);
    if (!(+amount > 0) || +amount > max + 0.005) return setErr(`Enter an amount between 0 and ${cedi(max)}.`);
    if (!reason.trim()) return setErr("Give the reason. The employee will see it.");
    setBusy(true);
    const { error } = await supabase.rpc("cancel_salary", { p_employee: pay.employee_id, p_month: month, p_amount: +amount, p_reason: reason.trim(), p_day: day || null });
    setBusy(false); if (error) return setErr(error.message);
    setAmount(""); setReason(""); setDay(""); setOpenForm(false); onDone();
  }
  if (!openForm) return <div style={{ marginTop: 12 }}><button className="btn small secondary" disabled={!max} onClick={() => setOpenForm(true)}>Cancel part of this salary…</button></div>;
  return (
    <div style={{ borderTop: "1px solid var(--line)", marginTop: 12, paddingTop: 10 }}>
      <h2 style={{ fontSize: 16 }}>Cancel salary</h2>
      <p className="muted" style={{ marginTop: 0 }}>Removes money from {pay.name}'s {monthLabel(month)} salary. Up to {cedi(max)} (earned so far, after deductions). {pay.name} is notified with your reason. To undo, remove it from the adjustments list above.</p>
      <ErrorBox msg={err} />
      <div className="row">
        <div style={{ flex: 1 }}><label>Amount (GH₵)</label><input type="number" min="0" max={max} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <div className="chips" style={{ marginTop: 4 }}><button type="button" className="chip" onClick={() => setAmount(String(+pay.daily_rate))}>One day ({cedi(pay.daily_rate)})</button><button type="button" className="chip" onClick={() => setAmount(max.toFixed(2))}>All ({cedi(max)})</button></div></div>
        <div style={{ flex: 1 }}><label>Day (optional)</label><input type="date" value={day} onChange={(e) => setDay(e.target.value)} min={month} max={month.slice(0, 8) + "31"} /></div>
      </div>
      <label>Reason</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. left the shop unattended on 5 Dec" />
      <div className="row" style={{ marginTop: 8, gap: 6 }}><button className="btn small" disabled={busy} onClick={save}>{busy ? "Saving…" : "Cancel this amount"}</button><button className="btn small secondary" onClick={() => setOpenForm(false)}>Close</button></div>
    </div>
  );
}

function AddAdjustment({ pay, month, onDone, initial = "excused_day" }: { pay: Pay; month: string; onDone: () => void; initial?: PayAdj["kind"] }) {
  const [kind, setKind] = useState<PayAdj["kind"]>(initial);
  const [amount, setAmount] = useState(""); const [date, setDate] = useState(""); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const absentDays = pay.days.filter((d) => d.status === "absent" || d.status === "late");
  async function save() {
    setErr(null);
    if (kind === "excused_day" && !date) return setErr("Choose the day to excuse.");
    if (kind !== "excused_day" && !(+amount > 0)) return setErr("Enter an amount.");
    const { error } = await supabase.from("payroll_adjustments").insert({ employee_id: pay.employee_id, month, kind, work_date: kind === "excused_day" ? date : null, amount: kind === "excused_day" ? 0 : +amount, note: note || null });
    if (error) return setErr(error.message);
    setAmount(""); setDate(""); setNote(""); onDone();
  }
  async function remove(id: string) { const { error } = await supabase.from("payroll_adjustments").delete().eq("id", id); if (error) setErr(error.message); else onDone(); }
  const [edit, setEdit] = useState<{ id: string; amount: string; note: string } | null>(null);
  async function saveEdit() {
    if (!edit) return; setErr(null);
    if (!(+edit.amount > 0)) return setErr("Enter an amount above 0, or remove it instead.");
    const { error } = await supabase.from("payroll_adjustments").update({ amount: +edit.amount, note: edit.note.trim() || null }).eq("id", edit.id);
    if (error) return setErr(error.message);
    setEdit(null); onDone();
  }
  return (
    <div style={{ borderTop: "1px solid var(--line)", marginTop: 12, paddingTop: 10 }}>
      <h2 style={{ fontSize: 16 }}>Add an adjustment</h2>
      <ErrorBox msg={err} />
      <div className="chips">{(Object.keys(ADJ_LABEL) as PayAdj["kind"][]).filter((k) => k !== "cancelled").map((k) => <button key={k} type="button" className={"chip" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>{ADJ_LABEL[k]}</button>)}</div>
      {kind === "excused_day" ? <>
        <label>Day to excuse (no deduction)</label>
        <select value={date} onChange={(e) => setDate(e.target.value)}><option value="">Choose a day</option>{absentDays.map((d) => <option key={d.date} value={d.date}>{d.date} ({d.status})</option>)}</select>
      </> : <><label>Amount (GH₵)</label><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></>}
      <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder={kind === "excused_day" ? "e.g. sick, approved leave, public holiday" : kind === "bonus" ? "e.g. good work this month" : kind === "overtime" ? "e.g. Saturday 14 Dec, 5 hours" : kind === "advance" ? "e.g. advance given on 3 Dec" : kind === "allowance" ? "e.g. travel to supplier" : "e.g. damaged item"} />
      <button className="btn block" onClick={save}>Save</button>
      {pay.adjustments.length ? <div style={{ marginTop: 10 }}><b style={{ fontSize: 14 }}>Added this month (tap Edit to change)</b>{pay.adjustments.map((a) => (
        edit?.id === a.id ? <div key={a.id} className="list-item" style={{ flexWrap: "wrap", gap: 6 }}>
          <b style={{ flex: "1 0 100%" }}>Change {ADJ_LABEL[a.kind]}</b>
          <input type="number" min="0" step="0.01" style={{ width: 110 }} value={edit.amount} onChange={(e) => setEdit({ ...edit, amount: e.target.value })} aria-label="Amount" />
          <input style={{ flex: 1, minWidth: 140 }} value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} placeholder="Note" aria-label="Note" />
          <button className="btn small" onClick={saveEdit}>Save</button><button className="btn small secondary" onClick={() => setEdit(null)}>Cancel</button>
        </div> :
        <div key={a.id} className="list-item"><span>{ADJ_LABEL[a.kind]} {a.work_date ?? cedi(a.amount)} {a.note ? <span className="muted">· {a.note}</span> : null}</span><span className="acts">{a.kind !== "excused_day" ? <button className="btn small secondary" onClick={() => setEdit({ id: a.id, amount: String(+a.amount), note: a.note ?? "" })}>Edit</button> : null} <button className="btn small secondary" onClick={() => remove(a.id)}>Remove</button></span></div>
      ))}</div> : null}
    </div>
  );
}

function SalaryForm({ pay, onClose, onDone }: { pay: Pay; onClose: () => void; onDone: () => void }) {
  const [salary, setSalary] = useState(String(+pay.salary || "")); 
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const msg = await saveSalary(pay.employee_id, +salary || 0);
    if (msg) setErr(msg); else onDone();
  }
  return (
    <Modal title={`Salary: ${pay.name}`} onClose={onClose}>
      <ErrorBox msg={err} />
      <label>Monthly salary (GH₵)</label><input type="number" min="0" step="0.01" value={salary} onChange={(e) => setSalary(e.target.value)} />
      <p className="muted">Commission comes only from project work (30%) and is paid from the Project work page. Bonuses are added under Details.</p>
      <button className="btn block" onClick={save}>Save</button>
    </Modal>
  );
}

function RulesForm({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ work_days: [1, 2, 3, 4, 5, 6] as number[], work_start: "08:00", work_end: "18:00", late_grace_minutes: 15, payroll_start_date: "", work_wifi_ssid: "LeoNet Connect" });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { supabase.from("app_settings").select("key,value").in("key", ["work_days", "work_start", "work_end", "late_grace_minutes", "payroll_start_date", "work_wifi_ssid"]).then(({ data }) => {
    const m = Object.fromEntries((data ?? []).map((r: { key: string; value: unknown }) => [r.key, r.value])); setV((o) => ({ ...o, ...m }));
  }); }, []);
  async function save() {
    const rows = Object.entries(v).filter(([k, val]) => (k !== "payroll_start_date" && k !== "work_wifi_ssid") || val).map(([key, value]) => ({ key, value }));
    const { error } = await supabase.from("app_settings").upsert(rows);
    if (error) setErr(error.message); else onDone();
  }
  return (
    <Modal title="Work hours and lateness rules" onClose={onClose}>
      <ErrorBox msg={err} />
      <label>Working days</label>
      <div className="chips">{DAYS.map((d, i) => <button key={d} type="button" className={"chip" + (v.work_days.includes(i + 1) ? " on" : "")} onClick={() => setV({ ...v, work_days: v.work_days.includes(i + 1) ? v.work_days.filter((x) => x !== i + 1) : [...v.work_days, i + 1].sort() })}>{d}</button>)}</div>
      <div className="row">
        <div><label>Start time</label><input type="time" value={v.work_start} onChange={(e) => setV({ ...v, work_start: e.target.value })} /></div>
        <div><label>Closing time</label><input type="time" value={v.work_end} onChange={(e) => setV({ ...v, work_end: e.target.value })} /></div>
      </div>
      <label>Grace period before lateness counts (minutes)</label><input type="number" min="0" max="120" value={v.late_grace_minutes} onChange={(e) => setV({ ...v, late_grace_minutes: +e.target.value })} />
      <label>Count attendance for pay from</label><input type="date" value={v.payroll_start_date} onChange={(e) => setV({ ...v, payroll_start_date: e.target.value })} />
      <p className="muted">Days before this date are never counted as absent or late.</p>
      <label>Shop Wi-Fi name for automatic clock-in</label><input value={v.work_wifi_ssid} onChange={(e) => setV({ ...v, work_wifi_ssid: e.target.value })} placeholder="LeoNet Connect" />
      <p className="muted">Staff with the Android app are clocked in when their phone joins this Wi-Fi during work hours and their location confirms they are at a shop. Type it exactly as it appears on the phone. Staff turn it on again after a name change.</p>
      <button className="btn block" onClick={save}>Save</button>
    </Modal>
  );
}
