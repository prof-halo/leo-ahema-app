import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { cedi } from "../../lib/format";
import { CommissionBox, monthLabel, monthStart, PAY_RULES, PaidList, PaySlip, paidStatus, usePaidThrough, type Pay, type SalaryPayment } from "../../lib/payroll";
import { PushToggle } from "../../lib/push";
import { supabase } from "../../lib/supabase";
import { downloadPayslip } from "../../lib/payslipPdf";
import { withCommission } from "../../lib/projects";
import { PaymentsBox, PayrollHistory } from "../../lib/payrollExtras";

export default function MyPay() {
  const { profile } = useAuth();
  const [month, setMonth] = useState(monthStart());
  const [p, setP] = useState<Pay | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [paid, setPaid] = useState<SalaryPayment[]>([]);
  const paidThrough = usePaidThrough();
  useEffect(() => {
    setP(null); setErr(null);
    supabase.rpc("payroll_month", { p_month: month, p_employee: profile!.id }).then(async ({ data, error }) => { if (error) return setErr(error.message); const r = (data as Pay[])[0]; setP(r ? (await withCommission([r], month))[0] : null); });
    supabase.from("salary_payments").select("*").eq("month", month).order("paid_at").then(({ data, error }) => setPaid(error ? [] : (data as SalaryPayment[])));
  }, [month]);
  const shift = (n: number) => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() + n); setMonth(monthStart(d)); };
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>My pay</h1>
        <section className="sd-hero">
          <div style={{ display: "flex", alignItems: "center", gap: 8, position: "relative", zIndex: 1 }}>
            <button className="btn small secondary" aria-label="Previous month" onClick={() => shift(-1)}>‹</button>
            <b style={{ flex: 1, textAlign: "center", fontSize: 16 }}>{monthLabel(month)}</b>
            <button className="btn small secondary" aria-label="Next month" onClick={() => shift(1)} disabled={month >= monthStart()}>›</button>
          </div>
          <div className="sd-due">
            <div className="sd-due-k">{month < monthStart() ? "Net pay" : "Pay so far this month"}</div>
            <div className="sd-due-v">{p ? cedi(p.net_pay) : "…"}</div>
            {p ? (() => { const st = paidStatus(p, paid, paidThrough); const c = p.pc; return (
              <div className="sd-chips">
                <span style={{ background: st.cls === "ok" ? "rgba(46,196,182,.35)" : st.cls === "warn" ? "rgba(233,196,106,.35)" : undefined }}>{!+p.salary ? "Salary not set" : st.label === "Not paid" ? "Salary not paid yet" : st.label}</span>
                {+p.salary ? <span>{p.present} present · {p.late_days} late · {p.absent} absent</span> : null}
                {c?.earned_so_far ? <span>Commission {cedi(c.earned_so_far)} earned</span> : null}
              </div>); })() : null}
          </div>
        </section>
        <ErrorBox msg={err} />
        {p ? <div className="card">{+p.salary ? <>
          <h2 style={{ fontSize: 16 }}>Payslip details</h2>
          <PaySlip p={p} />
          {p.payments ? <PaymentsBox p={p} readOnly /> : <PaidList items={paid} />}
          <button className="btn block" style={{ marginTop: 12 }} disabled={busy} onClick={async () => { setBusy(true); try { await downloadPayslip(p, month); } catch (e) { setErr("Could not make the PDF: " + (e as Error).message); } setBusy(false); }}>
            {busy ? "Preparing PDF…" : `Download payslip (PDF) for ${monthLabel(month)}`}</button>
        </> : <><p className="muted" style={{ marginTop: 0 }}>Your salary has not been set in the app yet.</p>{p.pc && (p.pc.gathered || p.pc.paid_total) ? <CommissionBox c={p.pc} net={0} /> : null}</>}</div> : err ? null : <p className="muted">Loading…</p>}
        {profile ? <div className="card"><h2 style={{ fontSize: 16, marginTop: 0 }}>My payroll history</h2><PayrollHistory employeeId={profile.id} name={profile.full_name} /></div> : null}
        <PushToggle />
        <details className="card"><summary style={{ cursor: "pointer", fontWeight: 700, color: "var(--navy)" }}>How my pay is worked out</summary><p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>{PAY_RULES} If a day is wrong, send an explanation from My Attendance.</p></details>
      </div>
    </>
  );
}
