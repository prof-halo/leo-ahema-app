import { cedi, dateOnly } from "./format";

export interface PayDay { date: string; status: "present" | "late" | "absent" | "excused" | "not_yet"; clock_in?: string; late_minutes?: number; deduction: number }
export interface PayAdj { id: string; kind: "bonus" | "commission" | "deduction" | "excused_day"; work_date: string | null; amount: number; note: string | null }
export interface Pay {
  employee_id: string; code: string; name: string; month: string; salary: number; working_days: number; daily_rate: number;
  present: number; late_days: number; late_minutes: number; absent: number; excused: number;
  absence_deduction: number; lateness_deduction: number; other_deductions: number; total_deductions: number;
  sales: number; commission_percent: number; commission: number; bonus: number; net_pay: number;
  adjustments: PayAdj[]; days: PayDay[];
}

export const monthStart = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
export const monthLabel = (m: string) => new Date(m + "T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
export const ADJ_LABEL: Record<PayAdj["kind"], string> = { bonus: "Bonus", commission: "Extra commission", deduction: "Deduction", excused_day: "Excused day" };
const STATUS: Record<PayDay["status"], [string, string]> = {
  present: ["On time", "ok"], late: ["Late", "warn"], absent: ["Absent", "bad"], excused: ["Excused", "teal"], not_yet: ["Today", "teal"],
};

/** Payslip breakdown shared by the owner's Payroll page and the employee's My Pay page. */
export function PaySlip({ p, showDays = true }: { p: Pay; showDays?: boolean }) {
  const line = (label: string, v: number, sign: "+" | "−" | "" = "", strong = false) => (
    <tr><td style={{ fontWeight: strong ? 700 : 400 }}>{label}</td><td className="num" style={{ fontWeight: strong ? 800 : 400 }}>{sign && v ? `${sign} ` : ""}{cedi(v)}</td></tr>
  );
  return (
    <div>
      <table className="data">
        <tbody>
          {line("Monthly salary", +p.salary)}
          {+p.absence_deduction ? line(`Absence (${p.absent} day${p.absent === 1 ? "" : "s"} × ${cedi(p.daily_rate)})`, +p.absence_deduction, "−") : null}
          {+p.lateness_deduction ? line(`Lateness (${p.late_days} day${p.late_days === 1 ? "" : "s"}, ${p.late_minutes} min)`, +p.lateness_deduction, "−") : null}
          {+p.other_deductions ? line("Other deductions", +p.other_deductions, "−") : null}
          {+p.commission ? line(`Commission${+p.commission_percent ? ` (${+p.commission_percent}% of ${cedi(p.sales)} sales)` : ""}`, +p.commission, "+") : null}
          {+p.bonus ? line("Bonus", +p.bonus, "+") : null}
          {line("Pay so far this month", +p.net_pay, "", true)}
        </tbody>
      </table>
      <div className="muted" style={{ marginTop: 6 }}>
        {p.working_days} working days this month, so one day = {cedi(p.daily_rate)}. Present {p.present}, late {p.late_days}, absent {p.absent}, excused {p.excused}.
      </div>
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

export const PAY_RULES = "Pay is calculated fairly and the same way for everyone: one working day is the monthly salary divided by the working days in the month. A missed working day with no clock-in costs one day's pay, unless the owner marks it as excused (leave, sickness, holiday). Clocking in within the grace period after the start time costs nothing; after that, each late minute costs its share of a day's pay, and lateness never costs more than half a day. Deductions can never be more than the salary.";
