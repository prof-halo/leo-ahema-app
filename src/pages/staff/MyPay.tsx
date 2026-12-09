import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { cedi } from "../../lib/format";
import { monthLabel, monthStart, PAY_RULES, PaidList, PaySlip, paidStatus, usePaidThrough, type Pay, type SalaryPayment } from "../../lib/payroll";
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
        <div className="row" style={{ alignItems: "center", marginBottom: 10 }}>
          <button className="btn small secondary" onClick={() => shift(-1)}>‹</button>
          <b style={{ minWidth: 130, textAlign: "center" }}>{monthLabel(month)}</b>
          <button className="btn small secondary" onClick={() => shift(1)} disabled={month >= monthStart()}>›</button>
        </div>
        <ErrorBox msg={err} />
        {p ? <div className="card">{+p.salary ? <>
          {(() => { const st = paidStatus(p, paid, paidThrough); return <div className={"alert " + (st.cls === "ok" ? "ok" : st.cls === "warn" ? "warn" : "info")} style={{ marginTop: 0 }}><b>{st.label === "Not paid" ? "Salary not paid yet" : st.label}</b>{st.paid ? ` · ${cedi(st.paid)} received` : ""}</div>; })()}
          <PaySlip p={p} />
          {p.payments ? <PaymentsBox p={p} readOnly /> : <PaidList items={paid} />}
          <button className="btn block" style={{ marginTop: 12 }} disabled={busy} onClick={async () => { setBusy(true); try { await downloadPayslip(p, month); } catch (e) { setErr("Could not make the PDF: " + (e as Error).message); } setBusy(false); }}>
            {busy ? "Preparing PDF…" : `Download payslip (PDF) for ${monthLabel(month)}`}</button>
        </> : <p className="muted">Your salary has not been set in the app yet.</p>}</div> : err ? null : <p className="muted">Loading…</p>}
        {profile ? <div className="card"><h2 style={{ fontSize: 16, marginTop: 0 }}>My payroll history</h2><PayrollHistory employeeId={profile.id} name={profile.full_name} /></div> : null}
        <PushToggle />
        <p className="muted">{PAY_RULES} If a day is wrong, send an explanation from My Attendance.</p>
      </div>
    </>
  );
}
