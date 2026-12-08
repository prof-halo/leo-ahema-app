import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { monthLabel, monthStart, PAY_RULES, PaySlip, type Pay } from "../../lib/payroll";
import { supabase } from "../../lib/supabase";

export default function MyPay() {
  const { profile } = useAuth();
  const [month, setMonth] = useState(monthStart());
  const [p, setP] = useState<Pay | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setP(null); setErr(null);
    supabase.rpc("payroll_month", { p_month: month, p_employee: profile!.id }).then(({ data, error }) => (error ? setErr(error.message) : setP((data as Pay[])[0] ?? null)));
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
        {p ? <div className="card">{+p.salary ? <PaySlip p={p} /> : <p className="muted">Your salary has not been set in the app yet.</p>}</div> : err ? null : <p className="muted">Loading…</p>}
        <p className="muted">{PAY_RULES} If a day is wrong, send an explanation from My Attendance.</p>
      </div>
    </>
  );
}
