import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ErrorBox, Modal } from "../../components";
import { dateOnly, FLAG_LABELS, hoursBetween, timeOnly } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { AttendanceCorrection, AttendanceSession, Profile } from "../../lib/types";

const STATUS: Record<string, [string, string]> = { open: ["Clocked in", "ok"], closed: ["Clocked out", ""], auto_closed: ["Auto clock-out", "warn"], corrected: ["Corrected", "teal"] };
const accraToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const localDate = (s: string) => new Date(s).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

export default function AttendanceAdmin() {
  const [params, setParams] = useSearchParams();
  const { businesses } = useRefData(true);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [rows, setRows] = useState<AttendanceSession[]>([]);
  const [corr, setCorr] = useState<AttendanceCorrection[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [review, setReview] = useState<{ s: AttendanceSession; c?: AttendanceCorrection } | null>(null);
  const f = Object.fromEntries(params.entries());
  const date = f.date ?? (f.month ? "" : accraToday());
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); if (k === "month" && v) p.set("date", ""); setParams(p, { replace: true }); };

  async function load() {
    let q = supabase.from("attendance_sessions").select("*").order("clock_in_device_at", { ascending: false }).limit(2000);
    if (date) { const d = new Date(date + "T00:00:00Z"); q = q.gte("clock_in_device_at", d.toISOString()).lt("clock_in_device_at", new Date(d.getTime() + 864e5).toISOString()); }
    else if (f.month) { const [y, m] = f.month.split("-").map(Number); q = q.gte("clock_in_device_at", new Date(Date.UTC(y, m - 1, 1)).toISOString()).lt("clock_in_device_at", new Date(Date.UTC(y, m, 1)).toISOString()); }
    if (f.employee) q = q.eq("employee_id", f.employee);
    if (f.business) q = q.eq("business_id", f.business);
    if (f.status) q = q.eq("status", f.status);
    const [s, c] = await Promise.all([q, supabase.from("attendance_corrections").select("*").order("created_at", { ascending: false })]);
    if (s.error) setErr(s.error.message); else setRows(s.data as AttendanceSession[]);
    setCorr((c.data as AttendanceCorrection[]) ?? []);
  }
  useEffect(() => { void load(); }, [params.toString()]);
  useEffect(() => { supabase.from("profiles").select("*").eq("role", "employee").order("full_name").then(({ data }) => setStaff((data as Profile[]) ?? [])); }, []);

  const pendingCorr = corr.filter((c) => c.status === "pending");
  const today = date === accraToday() && !f.employee && !f.business && !f.status;
  const notReported = useMemo(() => staff.filter((p) => p.active && !rows.some((r) => r.employee_id === p.id)), [staff, rows]);
  const early = rows.filter((r) => r.left_early_at);
  const exceptions = rows.filter((r) => r.status === "auto_closed" || r.flags.some((x) => ["outside_workplace", "no_location", "late_arrival", "early_departure", "late_upload"].includes(x)));

  return (
    <div>
      <h1>Attendance</h1>
      <div className="filters">
        <input type="date" value={date} onChange={(e) => { const p = new URLSearchParams(params); p.set("date", e.target.value); p.delete("month"); setParams(p, { replace: true }); }} title="Day" />
        <input type="month" value={f.month ?? ""} onChange={(e) => set("month", e.target.value)} title="Month" />
        <select value={f.employee ?? ""} onChange={(e) => set("employee", e.target.value)}><option value="">All employees</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select>
        <select value={f.business ?? ""} onChange={(e) => set("business", e.target.value)}><option value="">All businesses</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select value={f.status ?? ""} onChange={(e) => set("status", e.target.value)}><option value="">Any status</option><option value="open">Clocked in</option><option value="closed">Clocked out</option><option value="auto_closed">Auto clock-out</option><option value="corrected">Corrected</option></select>
      </div>
      <ErrorBox msg={err} />
      <div className="row" style={{ alignItems: "stretch" }}>
        <div className="card"><div className="muted">Clocked in now</div><div style={{ fontSize: 24, fontWeight: 700 }}>{rows.filter((r) => r.status === "open").length}</div></div>
        <div className="card"><div className="muted">Clocked out</div><div style={{ fontSize: 24, fontWeight: 700 }}>{rows.filter((r) => r.status !== "open").length}</div></div>
        {today ? <div className="card"><div className="muted">Not reported today</div><div style={{ fontSize: 24, fontWeight: 700 }}>{notReported.length}</div><div className="muted">{notReported.map((p) => p.full_name).join(", ")}</div></div> : null}
        <div className="card"><div className="muted">Exceptions</div><div style={{ fontSize: 24, fontWeight: 700, color: exceptions.length ? "var(--warn)" : undefined }}>{exceptions.length}</div></div>
        <div className="card"><div className="muted">Left early</div><div style={{ fontSize: 24, fontWeight: 700, color: early.length ? "var(--warn)" : undefined }}>{early.length}</div>{early.some((r) => !r.early_leave_reason) ? <div className="muted">{early.filter((r) => !r.early_leave_reason).length} without a reason yet</div> : null}</div>
        <div className="card"><div className="muted">Explanations waiting</div><div style={{ fontSize: 24, fontWeight: 700, color: pendingCorr.length ? "var(--warn)" : undefined }}>{pendingCorr.length}</div></div>
      </div>
      {pendingCorr.length ? (
        <div className="card">
          <h2>Explanations waiting for you</h2>
          {pendingCorr.map((c) => { const s = rows.find((r) => r.id === c.session_id); return (
            <div className="list-item" key={c.id}>
              <div><b>{staff.find((p) => p.id === c.requested_by)?.full_name}</b>: {c.reason}{s ? <div className="muted">{s.business_name} · {dateOnly(localDate(s.clock_in_device_at))} · {timeOnly(s.clock_in_device_at)}–{timeOnly(s.clock_out_device_at)}</div> : <div className="muted">Record is outside the current filter</div>}</div>
              <button className="btn small" onClick={async () => { const t = s ?? ((await supabase.from("attendance_sessions").select("*").eq("id", c.session_id).single()).data as AttendanceSession); setReview({ s: t, c }); }}>Review</button>
            </div>); })}
        </div>
      ) : null}
      {early.length ? (
        <div className="card">
          <h2>Left work early</h2>
          <p className="muted" style={{ marginTop: 0 }}>Staff who left the premises before closing time (6 pm, Monday to Saturday) and were clocked out automatically. The app asks each of them why; check the reason before approving any attendance deduction in Payroll.</p>
          {early.map((r) => (
            <div className="list-item" key={r.id}>
              <div><b>{r.employee_name}</b> · {dateOnly(localDate(r.left_early_at!))}, left at {timeOnly(r.left_early_at)} (clocked in {timeOnly(r.clock_in_device_at)})
                <div>{r.early_leave_reason ? <>Reason: "{r.early_leave_reason}"</> : <span className="badge warn">No reason given yet</span>}</div></div>
              <button className="btn small secondary" onClick={() => setReview({ s: r })}>Edit times</button>
            </div>))}
        </div>
      ) : null}
      <table className="data">
        <thead><tr><th>Date</th><th>Employee</th><th>Business</th><th>In</th><th>Out</th><th className="num">Hours</th><th>Status</th><th>Flags</th><th>Location</th><th></th></tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={10} className="muted">No attendance records for this filter.</td></tr> : rows.map((r) => (
            <tr key={r.id}>
              <td>{dateOnly(localDate(r.clock_in_device_at))}</td><td>{r.employee_name}<div className="muted">{r.employee_code}</div></td><td>{r.business_name}</td>
              <td>{timeOnly(r.clock_in_device_at)}{r.clock_in_verified ? <div><span className="badge ok">verified</span></div> : null}</td>
              <td>{timeOnly(r.clock_out_device_at)}{r.clock_out_method ? <div className="muted">{r.clock_out_method === "auto_geofence" ? "automatic" : r.clock_out_method === "auto_nightly" ? "11 pm auto" : r.clock_out_method}</div> : null}
                {r.left_early_at ? <div><span className="badge bad">left early {timeOnly(r.left_early_at)}</span></div> : r.pending_exit_at ? <div><span className="badge warn">left {timeOnly(r.pending_exit_at)}</span></div> : null}</td>
              <td className="num">{hoursBetween(r.clock_in_device_at, r.clock_out_device_at)}</td>
              <td><span className={"badge " + STATUS[r.status][1]}>{STATUS[r.status][0]}</span></td>
              <td>{r.flags.map((x) => <div key={x}><span className="badge warn">{FLAG_LABELS[x] ?? x}</span></div>)}
                {r.left_early_at ? <div style={{ maxWidth: 260 }}>{r.early_leave_reason ? <><b>Reason:</b> {r.early_leave_reason}</> : <span className="muted">No reason given yet</span>}</div> : null}
                {r.owner_note ? <div className="muted">{r.owner_note}</div> : null}</td>
              <td>{r.clock_in_lat != null ? <a href={`https://maps.google.com/?q=${r.clock_in_lat},${r.clock_in_lng}`} target="_blank" rel="noreferrer">in</a> : "—"}
                {r.clock_in_distance_m != null ? <span className="muted"> {Math.round(r.clock_in_distance_m)} m</span> : null}
                {r.clock_out_lat != null ? <> · <a href={`https://maps.google.com/?q=${r.clock_out_lat},${r.clock_out_lng}`} target="_blank" rel="noreferrer">out</a></> : null}</td>
              <td><button className="btn small secondary" onClick={() => setReview({ s: r })}>Edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {review ? <ReviewAttendance s={review.s} c={review.c} onClose={() => setReview(null)} onDone={() => { setReview(null); void load(); }} /> : null}
    </div>
  );
}

function ReviewAttendance({ s, c, onClose, onDone }: { s: AttendanceSession; c?: AttendanceCorrection; onClose: () => void; onDone: () => void }) {
  const toLocalInput = (iso: string | null) => (iso ? new Date(new Date(iso).getTime()).toISOString().slice(0, 16) : "");
  const [out, setOut] = useState(toLocalInput(c?.proposed_clock_out ?? s.clock_out_device_at));
  const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save(reject: boolean) {
    const { error } = await supabase.rpc("owner_review_attendance", { p_session_id: s.id, p_clock_out: out ? new Date(out + ":00Z").toISOString() : null, p_note: note || null, p_correction_id: c?.id ?? null, p_reject: reject });
    if (error) setErr(error.message); else onDone();
  }
  return (
    <Modal title={`${s.employee_name} · ${s.business_name}`} onClose={onClose}>
      <p className="muted">Clocked in {dateOnly(localDate(s.clock_in_device_at))} at {timeOnly(s.clock_in_device_at)}. Times are Ghana time (GMT). The original record stays in the audit trail.</p>
      {c ? <div className="alert info">Employee's explanation: {c.reason}</div> : null}
      {s.left_early_at ? <div className="alert warn">Left the premises at {timeOnly(s.left_early_at)}, before closing time. {s.early_leave_reason ? `Reason given: "${s.early_leave_reason}"` : "No reason given yet."}</div> : null}
      <label>Clock-out time (GMT)</label>
      <input type="datetime-local" value={out} onChange={(e) => setOut(e.target.value)} />
      <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. errand approved" />
      <ErrorBox msg={err} />
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn" onClick={() => save(false)}>{c ? "Approve" : "Save"}</button>
        {c ? <button className="btn secondary" onClick={() => save(true)}>Reject</button> : null}
      </div>
    </Modal>
  );
}
