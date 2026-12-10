import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly, dateTime } from "../../lib/format";
import { monthLabel, monthStart, paidStatus, usePaidThrough, type Pay, type SalaryPayment } from "../../lib/payroll";
import { supabase } from "../../lib/supabase";
import { PassportPhoto } from "../../lib/staffDash";
import type { Wifi } from "../../lib/wifi";
import type { AttendanceSession, Profile } from "../../lib/types";

interface Txn { type: string; amount: number; status: string }

/** Read-only profile of one employee for the CEO: details, WiFi login, this month's work and pay. */
export default function EmployeeProfile({ p, wifi, onClose, onEdit, onReset }: { p: Profile; wifi?: Wifi; onClose: () => void; onEdit: () => void; onReset: () => void }) {
  const month = monthStart();
  const next = (() => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() + 1); return monthStart(d); })();
  const [pay, setPay] = useState<Pay | null>(null);
  const [paid, setPaid] = useState<SalaryPayment[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [txns, setTxns] = useState<Txn[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [showPw, setShowPw] = useState(false);
  const paidThrough = usePaidThrough();
  const isStaff = p.role === "employee";

  useEffect(() => {
    if (!isStaff) return;
    supabase.rpc("payroll_month", { p_month: month, p_employee: p.id }).then(({ data, error }) => (error ? setErr(error.message) : setPay((data as Pay[])[0] ?? null)));
    supabase.from("salary_payments").select("*").eq("employee_id", p.id).order("paid_at", { ascending: false }).limit(6)
      .then(({ data }) => setPaid((data as SalaryPayment[]) ?? []));
    supabase.from("attendance_sessions").select("*").eq("employee_id", p.id).gte("clock_in_server_at", month).lt("clock_in_server_at", next).order("clock_in_server_at", { ascending: false })
      .then(({ data }) => setSessions((data as AttendanceSession[]) ?? []));
    supabase.from("transactions").select("type,amount,status").eq("employee_id", p.id).gte("txn_date", month).lt("txn_date", next)
      .then(({ data }) => setTxns((data as Txn[]) ?? []));
  }, [p.id]);

  const live = txns.filter((t) => t.status !== "voided");
  const income = live.filter((t) => t.type === "Income").reduce((a, t) => a + +t.amount, 0);
  const expense = live.filter((t) => t.type === "Expense").reduce((a, t) => a + +t.amount, 0);
  const days = new Set(sessions.map((s) => s.clock_in_server_at.slice(0, 10))).size;
  const last = sessions[0];
  const status = pay ? paidStatus(pay, paid.filter((x) => x.month.slice(0, 10) === month), paidThrough) : null;

  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="list-item"><span className="muted">{k}</span><b style={{ textAlign: "right" }}>{v || "—"}</b></div>;

  return (
    <Modal title={p.full_name} onClose={onClose}>
      {p.role === "employee" ? <div style={{ marginBottom: 8 }}><PassportPhoto id={p.id} version={p.photo_updated_at} size={90} /></div> : null}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        <span className="badge">{p.employee_code}</span>
        {p.role === "owner" ? <span className="badge teal">CEO</span> : null}
        <span className={"badge " + (p.active ? "ok" : "bad")}>{p.active ? "Active" : "Deactivated"}</span>
        {p.employment_status !== "Active" ? <span className="badge warn">{p.employment_status}</span> : null}
      </div>
      <ErrorBox msg={err} />

      <h2 style={{ fontSize: 16, marginBottom: 4 }}>Details</h2>
      <Row k="Position" v={p.position} />
      <Row k="Department" v={p.department ?? null} />
      {+(p.transport_allowance ?? 0) + +(p.communication_allowance ?? 0) + +(p.other_allowance ?? 0) ? <Row k="Allowances (monthly)" v={[+(p.transport_allowance ?? 0) ? `transport GH₵${p.transport_allowance}` : "", +(p.communication_allowance ?? 0) ? `communication GH₵${p.communication_allowance}` : "", +(p.other_allowance ?? 0) ? `other GH₵${p.other_allowance}` : ""].filter(Boolean).join(", ")} /> : null}
      <Row k="Phone" v={p.phone ? <a href={`tel:${p.phone}`}>{p.phone}</a> : null} />
      <Row k="Email" v={p.email ? <a href={`mailto:${p.email}`}>{p.email}</a> : null} />
      <Row k="Employee ID number" v={p.index_number} />
      <Row k="Ghana Card" v={p.ghana_card} />
      <Row k="Date of birth" v={p.date_of_birth ? dateOnly(p.date_of_birth) : null} />
      <Row k="Address" v={p.address} />
      <Row k="Emergency contact" v={p.emergency_name || p.emergency_phone ? <>{p.emergency_name}{p.emergency_phone ? <> · <a href={`tel:${p.emergency_phone}`}>{p.emergency_phone}</a></> : null}</> : null} />
      {isStaff ? <Row k="Sign-in password" v={<span style={{ fontWeight: 400 }}>Hidden for security. <button type="button" className="btn small secondary" style={{ marginLeft: 4 }} onClick={onReset}>Set a new one</button></span>} /> : null}
      <Row k="Date employed" v={dateOnly(p.date_employed)} />
      <Row k="Account created" v={dateOnly(p.created_at)} />
      {isStaff ? <>
        <Row k="Monthly salary" v={+(p.monthly_salary ?? 0) ? cedi(+(p.monthly_salary ?? 0)) : <span className="badge warn">not set</span>} />
        <Row k="Commission" v="30% of project work (see Project work)" />

        <h2 style={{ fontSize: 16, margin: "14px 0 4px" }}>WiFi login</h2>
        {wifi?.username || wifi?.password ? <>
          <Row k="Username" v={wifi.username} />
          <Row k="Password" v={<>{showPw ? wifi.password : "••••••••"} <button type="button" className="btn small secondary" style={{ marginLeft: 6 }} onClick={() => setShowPw(!showPw)}>{showPw ? "Hide" : "Show"}</button></>} />
        </> : <p className="muted">Not set. Use Edit to add it.</p>}

        <h2 style={{ fontSize: 16, margin: "14px 0 4px" }}>{monthLabel(month)}</h2>
        <Row k="Days clocked in" v={String(days)} />
        <Row k="Last clock-in" v={last ? dateTime(last.clock_in_server_at) + (last.clock_out_server_at ? "" : " (still clocked in)") : "None this month"} />
        <Row k="Entries recorded" v={`${live.length} · income ${cedi(income)} · expenses ${cedi(expense)}`} />
        {pay ? <>
          <Row k="Pay so far this month" v={cedi(pay.net_pay)} />
          <Row k="Approved deductions" v={cedi(pay.total_deductions)} />
          <Row k="Salary status" v={status ? <span className={"badge " + status.cls}>{status.label}</span> : null} />
        </> : null}

        <h2 style={{ fontSize: 16, margin: "14px 0 4px" }}>Recent salary payments</h2>
        {paid.length ? paid.map((x) => (
          <div key={x.id} className="list-item" style={x.voided ? { opacity: .5, textDecoration: "line-through" } : undefined}>
            <span>{monthLabel(x.month.slice(0, 10))}<br /><span className="muted">{dateOnly(x.paid_at)} · {x.payment_method}</span></span>
            <b className="amt-in">{cedi(x.amount)}</b>
          </div>)) : <p className="muted">{paidThrough ? `Salaries up to ${monthLabel(paidThrough)} were paid before the app.` : "None recorded in the app yet."}</p>}
      </> : null}

      <div style={{ display: "flex", gap: 6, marginTop: 14, flexWrap: "wrap" }}>
        <button className="btn small" onClick={onEdit}>Edit</button>
        {isStaff ? <>
          <button className="btn small secondary" onClick={onReset}>Reset password</button>
          <Link className="btn small secondary" to="/owner/payroll">Payroll</Link>
          <Link className="btn small secondary" to="/owner/attendance">Attendance</Link>
        </> : null}
      </div>
    </Modal>
  );
}
