import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cedi, dateOnly } from "./format";
import { supabase } from "./supabase";
import type { PayCommission } from "./projects";
import { EarlyLeaveList, useEarlyLeaves } from "./earlyLeave";

export interface PayDay { date: string; status: "present" | "late" | "absent" | "excused" | "not_yet"; clock_in?: string; late_minutes?: number; deduction: number }
export interface PayAdj { id: string; kind: "bonus" | "deduction" | "excused_day" | "cancelled" | "overtime" | "allowance" | "advance"; work_date: string | null; amount: number; note: string | null }
export interface Pay {
  employee_id: string; code: string; name: string; month: string; salary: number; working_days: number; daily_rate: number;
  present: number; late_days: number; late_minutes: number; absent: number; excused: number;
  absence_deduction: number; lateness_deduction: number; other_deductions: number; total_deductions: number;
  sales: number; commission_percent: number; commission: number; bonus: number; net_pay: number;
  /** Attendance deductions are only proposed by the app; the CEO approves (or lowers / waives) them. */
  proposed_attendance_deduction?: number; attendance_deduction?: number;
  attendance_status?: "none" | "pending" | "approved" | "waived" | "changed";
  attendance_review?: { approved_amount: number; proposed_amount: number; note: string | null; reviewed_at: string } | null;
  /** Project commission: paid separately from the Project work page, shown here for information. */
  project_commission_paid?: number; project_commission_owed?: number;
  /** Salary built up day by day so far (daily rate x working days counted). */
  earned_salary?: number; days_counted?: number; cancelled?: number;
  /** Filled in on the client by withCommission(). */
  pc?: PayCommission;
  adjustments: PayAdj[]; days: PayDay[];
  /** From the employee's profile (payroll upgrade). */
  department?: string | null; position?: string | null; business_unit?: string | null; date_employed?: string | null;
  transport_allowance?: number; communication_allowance?: number; other_allowance?: number; overtime?: number; advance_deduction?: number;
  gross_earnings?: number;
  /** Salary payments for the month (confirmed, pending and failed) and where that leaves the employee. */
  payments?: PayRecord[]; paid_total?: number; balance?: number; payment_status?: "paid" | "partial" | "pending" | "failed" | "none";
  run?: { status: "approved" | "reopened"; payslip_no: string; revision: number; approved_by: string | null; approved_at: string | null; reopened_at: string | null; reopen_reason: string | null } | null;
  payslip_no?: string;
}
export interface PayRecord { id: string; amount: number; status: "paid" | "pending" | "failed"; payment_method: string | null; paid_on: string; reference: string | null; external_reference: string | null; acknowledgement: string | null; business_name: string | null; note: string | null }

export const PAY_STATUS: Record<NonNullable<Pay["payment_status"]>, [string, string]> = {
  paid: ["Paid", "ok"], partial: ["Partially paid", "warn"], pending: ["Pending", ""], failed: ["Failed", "bad"], none: ["Nothing due", ""],
};
/** Gross earnings: salary earned + allowances + overtime + bonus (falls back to the older fields). */
export const grossOf = (p: Pay) => +(p.gross_earnings ?? (+(p.earned_salary ?? p.salary) + +(p.bonus || 0)));
export const allowancesOf = (p: Pay) => +(p.transport_allowance ?? 0) + +(p.communication_allowance ?? 0) + +(p.other_allowance ?? 0);

export const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
export const monthLabel = (m: string) => new Date(m + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const ADJ_LABEL: Record<PayAdj["kind"], string> = { bonus: "Bonus (CEO's choice)", overtime: "Overtime", allowance: "Allowance (one-off)", advance: "Salary advance repaid", deduction: "Other deduction", excused_day: "Excused day", cancelled: "Salary cancelled by CEO" };
export const ATT: Record<NonNullable<Pay["attendance_status"]>, [string, string]> = {
  none: ["No deduction", "ok"], pending: ["Waiting for CEO approval, not deducted yet", "warn"], approved: ["Approved by CEO", "bad"],
  waived: ["Waived by CEO", "ok"], changed: ["Approved earlier; new days since, CEO to re-check", "warn"],
};
const STATUS: Record<PayDay["status"], [string, string]> = {
  present: ["On time", "ok"], late: ["Late", "warn"], absent: ["Absent", "bad"], excused: ["Excused", "teal"], not_yet: ["Today", "teal"],
};

/** Payslip breakdown shared by the owner's Payroll page and the employee's My Pay page. */
export function PaySlip({ p, showDays = true }: { p: Pay; showDays?: boolean }) {
  const early = useEarlyLeaves(p.month.slice(0, 10), p.employee_id);
  const line = (label: string, v: number, sign: "+" | "−" | "" = "", strong = false) => (
    <tr><td style={{ fontWeight: strong ? 700 : 400 }}>{label}</td><td className="num" style={{ fontWeight: strong ? 800 : 400 }}>{sign && v ? `${sign} ` : ""}{cedi(v)}</td></tr>
  );
  return (
    <div>
      <table className="data">
        <tbody>
          {line("Monthly salary", +p.salary)}
          {p.earned_salary !== undefined && +p.earned_salary !== +p.salary ? <tr><td>Salary earned so far<div className="muted" style={{ fontSize: 12 }}>{p.days_counted} of {p.working_days} working days × {cedi(p.daily_rate)}</div></td><td className="num"><b>{cedi(p.earned_salary)}</b></td></tr> : null}
          {+(p.proposed_attendance_deduction ?? 0) || p.attendance_review ? <tr>
            <td>Attendance deduction<div className="muted" style={{ fontSize: 12 }}>
              {[+p.absence_deduction ? `absence ${p.absent} day${p.absent === 1 ? "" : "s"} × ${cedi(p.daily_rate)}` : "", +p.lateness_deduction ? `lateness ${p.late_days} day${p.late_days === 1 ? "" : "s"}, ${p.late_minutes} min` : ""].filter(Boolean).join(" + ")}
              {" "}= {cedi(p.proposed_attendance_deduction ?? 0)} proposed</div>
              <span className={"badge " + ATT[p.attendance_status ?? "none"][1]}>{ATT[p.attendance_status ?? "none"][0]}</span>
              {p.attendance_review?.note ? <span className="muted" style={{ fontSize: 12 }}> {p.attendance_review.note}</span> : null}</td>
            <td className="num">{+(p.attendance_deduction ?? 0) ? `− ${cedi(p.attendance_deduction ?? 0)}` : cedi(0)}</td></tr> : null}
          {+p.other_deductions ? line("Other deductions (CEO)", +p.other_deductions, "−") : null}
          {+(p.cancelled ?? 0) ? <tr><td>Salary cancelled by CEO{p.adjustments.filter((a) => a.kind === "cancelled").map((a) => <div key={a.id} className="muted" style={{ fontSize: 12 }}>{cedi(a.amount)}{a.work_date ? ` (${dateOnly(a.work_date)})` : ""}: {a.note}</div>)}</td><td className="num">− {cedi(p.cancelled ?? 0)}</td></tr> : null}
          {+(p.transport_allowance ?? 0) ? line("Transport allowance", +p.transport_allowance!, "+") : null}
          {+(p.communication_allowance ?? 0) ? line("Communication allowance", +p.communication_allowance!, "+") : null}
          {+(p.other_allowance ?? 0) ? line("Other allowances", +p.other_allowance!, "+") : null}
          {+(p.overtime ?? 0) ? line("Overtime", +p.overtime!, "+") : null}
          {+p.bonus ? line("Bonus (CEO's choice)", +p.bonus, "+") : null}
          {+(p.advance_deduction ?? 0) ? line("Salary advance repaid", +p.advance_deduction!, "−") : null}
          {p.gross_earnings !== undefined ? <tr><td className="muted">Gross earnings / total deductions</td><td className="num muted">{cedi(p.gross_earnings)} / {cedi(p.total_deductions)}</td></tr> : null}
          {line(p.month < monthStart() ? "Net pay" : "Pay so far this month", +p.net_pay, "", true)}
        </tbody>
      </table>
      {p.pc && (p.pc.gathered || p.pc.paid_total || p.pc.earned_so_far) ? <CommissionBox c={p.pc} net={+p.net_pay} /> : null}
      <div className="muted" style={{ marginTop: 6 }}>
        {p.working_days} working days this month, so one day = {cedi(p.daily_rate)}. Present {p.present}, late {p.late_days}, absent {p.absent}, excused {p.excused}.
      </div>
      <EarlyLeaveList rows={early} title="Left work early (clocked out automatically)" />
      {p.adjustments.filter((a) => a.note || a.kind !== "excused_day").length ? (
        <div style={{ marginTop: 8 }}>{p.adjustments.map((a) => (
          <div key={a.id} className="muted">{ADJ_LABEL[a.kind]}{a.work_date ? ` ${dateOnly(a.work_date)}` : ""}{a.kind !== "excused_day" ? ` ${cedi(a.amount)}` : ""}{a.note ? `: ${a.note}` : ""}</div>
        ))}</div>
      ) : null}
      {showDays && p.days.length ? (
        <details className="tbl"><summary>Day by day</summary>
          <table className="data"><thead><tr><th>Date</th><th>Status</th><th>Clock-in</th><th className="num">Deduction</th></tr></thead>
            <tbody>{p.days.map((d) => (
              <tr key={d.date}><td>{dateOnly(d.date)}</td><td><span className={"badge " + STATUS[d.status][1]}>{STATUS[d.status][0]}{d.late_minutes ? ` ${d.late_minutes} min` : ""}</span></td>
                <td>{d.clock_in ?? ""}</td><td className="num">{+d.deduction ? cedi(d.deduction) : ""}</td></tr>))}</tbody></table>
        </details>
      ) : null}
    </div>
  );
}

/** Project commission (30% of project work) for the payslip: what was paid this month, and the running totals. */
export function CommissionBox({ c, net }: { c: PayCommission; net: number }) {
  const full = c.gathered || 0; const w = full ? Math.min(100, (c.earned_so_far / full) * 100) : 0;
  return (
    <div className="sd-card" style={{ marginTop: 12, borderColor: "#cfe9dc", background: "linear-gradient(180deg,#f3fbf6,#fff)" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <h2 style={{ fontSize: 15, margin: 0 }}>Project commission (30%)</h2>
        <span className="muted" style={{ fontSize: 12 }}>{c.projects} project{c.projects === 1 ? "" : "s"}</span>
      </div>
      <div className="sd-k" style={{ marginTop: 10 }}>Commission earned so far</div>
      <div className="sd-v" style={{ color: "var(--income)", fontSize: 26 }}>{cedi(c.earned_so_far)}</div>
      <div className="sd-s" style={{ marginTop: 0 }}>30% of {cedi(c.received)} paid by clients{c.earned_month ? ` · ${cedi(c.earned_month)} this month` : ""}</div>
      <div className="sd-bar"><i style={{ width: `${w}%` }} /></div>
      <div className="sd-legend"><span>{Math.round(w)}% of the full {cedi(full)}</span></div>
      <div className="sd-grid" style={{ marginTop: 10, gap: 8 }}>
        <div><div className="sd-k">Paid to you</div><b>{cedi(c.paid_total)}</b>{c.paid_month ? <div className="sd-s" style={{ marginTop: 0 }}>{cedi(c.paid_month)} this month</div> : null}</div>
        <div><div className="sd-k">Owed now</div><b style={{ color: c.owed ? "var(--warn)" : undefined }}>{cedi(c.owed)}</b></div>
      </div>
      {c.payments_month.length ? <table className="data" style={{ marginTop: 10 }}><tbody>
        {c.payments_month.map((x) => <tr key={x.id}><td>Paid {dateOnly(x.paid_on)}{x.payment_method ? ` · ${x.payment_method}` : ""}{x.note ? ` · ${x.note}` : ""}</td><td className="num amt-in">+ {cedi(x.amount)}</td></tr>)}
        {c.paid_month && net ? <tr><td><b>Total received this month (salary + commission)</b></td><td className="num"><b>{cedi(net + c.paid_month)}</b></td></tr> : null}
      </tbody></table> : null}
    </div>
  );
}

export const PAY_RULES = "Salary builds up day by day: each working day adds one day's pay (monthly salary divided by the working days in the month), so the current month shows only what has been earned so far. Pay is that salary, minus any deductions the CEO has approved, plus any bonus the CEO chooses to give. The app works out a proposed attendance deduction the same way for everyone: one working day is the salary divided by the working days in the month; a missed working day with no clock-in is one day's pay unless excused (leave, sickness, holiday); after the grace period each late minute is its share of a day's pay, never more than half a day. Nothing is deducted until the CEO checks and approves it, and the CEO can lower or waive it. Bonuses are at the CEO's discretion and are not based on attendance. The CEO may also cancel part of a salary, and must give a reason, which the employee sees. Commission comes only from project work: 30% of what clients actually pay, paid separately from the Project work page.";

export interface SalaryPayment { id: string; employee_id: string; month: string; amount: number; reference: string | null; payment_method: string | null; business_name: string | null; note: string | null; voided: boolean; paid_at: string;
  status?: "paid" | "pending" | "failed"; paid_on?: string | null; external_reference?: string | null; acknowledgement?: string | null }
/** Confirmed payments only (pending/failed entries and voided ones do not count). */
export const confirmed = (x: SalaryPayment) => !x.voided && (x.status ?? "paid") === "paid";

/** How much of the month's pay has been paid out (voided payments do not count). */
export function paidStatus(p: Pay, all: SalaryPayment[], paidThrough?: string | null) {
  const paid = all.filter((x) => x.employee_id === p.employee_id && confirmed(x)).reduce((a, x) => a + +x.amount, 0);
  const due = +p.net_pay;
  if (paidThrough && p.month.slice(0, 10) <= paidThrough && !paid) return { paid: due, label: "Paid (before the app)", cls: "ok" };
  if (!paid) return { paid, label: "Not paid", cls: "" };
  if (paid + 0.005 >= due) return { paid, label: paid - due > 0.005 ? "Paid (more than due)" : "Paid", cls: "ok" };
  return { paid, label: `Part paid, ${cedi(due - paid)} left`, cls: "warn" };
}

export function PaidList({ items }: { items: SalaryPayment[] }) {
  if (!items.length) return <p className="muted" style={{ marginTop: 10 }}>No salary payment recorded for this month yet.</p>;
  return (
    <div className="paid-list">
      <h2 style={{ fontSize: 16, marginBottom: 4 }}>Salary payments</h2>
      {items.map((x) => (
        <div key={x.id} className="list-item" style={x.voided ? { opacity: .5, textDecoration: "line-through" } : undefined}>
          <span>{dateOnly(x.paid_on ?? x.paid_at)} · {x.payment_method}{x.note ? ` · ${x.note}` : ""}
            {x.status && x.status !== "paid" ? <> <span className={"badge " + (x.status === "failed" ? "bad" : "")}>{x.status === "failed" ? "Failed" : "Pending"}</span></> : null}<br />
            <span className="muted">{x.external_reference ? `Transaction ref ${x.external_reference} · ` : ""}{x.reference ? `App ref ${x.reference}` : ""}{x.acknowledgement ? ` · Received by: ${x.acknowledgement}` : ""}{x.voided ? " (voided)" : ""}</span></span>
          <b className={x.status && x.status !== "paid" ? "muted" : "amt-in"}>{cedi(x.amount)}</b>
        </div>))}
    </div>
  );
}

/** Months up to and including this one were paid before salary payments were recorded in the app (app setting). */
export function usePaidThrough() {
  const [v, setV] = useState<string | null | undefined>(undefined);
  useEffect(() => { void supabase.from("app_settings").select("value").eq("key", "salary_paid_through").maybeSingle().then(({ data }) => setV(data ? String((data as { value: unknown }).value) : null)); }, []);
  return v;
}

/** CEO reminder: last month's salaries that are not yet fully paid, with a link to pay them in Payroll. */
export function UnpaidSalaryReminder({ compact = false }: { compact?: boolean }) {
  const paidThrough = usePaidThrough();
  const prev = (() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return monthStart(d); })();
  const [list, setList] = useState<{ name: string; due: number }[] | null>(null);
  useEffect(() => {
    if (paidThrough === undefined) return;
    void Promise.all([
      supabase.rpc("payroll_month", { p_month: prev, p_employee: null }),
      supabase.from("salary_payments").select("*").eq("month", prev),
    ]).then(([a, b]) => {
      const rows = (a.data as Pay[] | null) ?? []; const pays = (b.data as SalaryPayment[] | null) ?? [];
      setList(rows.filter((r) => +r.net_pay > 0).map((r) => { const st = paidStatus(r, pays, paidThrough); return { name: r.name.split(" ")[0], due: Math.max(0, +r.net_pay - st.paid) }; }).filter((x) => x.due > 0.005));
    });
  }, [paidThrough]);
  if (!list?.length) return null;
  const total = list.reduce((a, x) => a + x.due, 0);
  return (
    <div className="alert warn" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: compact ? 0 : undefined }}>
      <span style={{ flex: 1, minWidth: 200 }}>⏰ <b>{monthLabel(prev)} salaries not fully paid: {cedi(total)}</b>
        <span style={{ display: "block", fontSize: 13 }}>{list.map((x) => `${x.name} ${cedi(x.due)}`).join(" · ")}</span></span>
      <Link className="btn small" to={`/owner/payroll?month=${prev}`}>Pay in Payroll</Link>
    </div>
  );
}
