import { useEffect, useState } from "react";
import { ErrorBox } from "../../components";
import { dateOnly, dateTime } from "../../lib/format";
import { LEAVE_BADGE, LEAVE_KIND, type LeaveReq } from "../../lib/leave";
import { supabase } from "../../lib/supabase";

const workDays = (a: string, b: string) => { let n = 0; for (let d = new Date(a + "T12:00:00Z"); d <= new Date(b + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1)) if (d.getUTCDay() !== 0) n++; return n; };

export default function LeaveRequests() {
  const [rows, setRows] = useState<LeaveReq[]>([]); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const load = () => supabase.from("leave_requests").select("*").order("created_at", { ascending: false }).limit(200).then(({ data, error }) => (error ? setErr(error.message) : setRows(data as LeaveReq[])));
  useEffect(() => { void load(); }, []);
  async function review(r: LeaveReq, ok: boolean) {
    setErr(null);
    const { data, error } = await supabase.rpc("review_leave", { p_id: r.id, p_approve: ok, p_note: notes[r.id] ?? null });
    if (error) return setErr(error.message);
    setMsg(ok ? `Approved. ${data} working day(s) marked as excused in payroll for ${r.employee_name}. The rest of the team has been told they will be away.` : `Not approved. ${r.employee_name} has been told.`); void load();
  }
  const pending = rows.filter((r) => r.status === "pending"), done = rows.filter((r) => r.status !== "pending");
  return (
    <div>
      <h1>Leave &amp; excuse requests</h1>
      <p className="muted">Staff send these from their app. Approving one marks each working day in it (Monday to Saturday) as excused, so payroll doesn't deduct it, and tells the rest of the team who will be away and when (not the reason). Each working morning everyone also gets a note of who is away that day.</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <h2>Waiting for you ({pending.length})</h2>
      {pending.map((r) => <div key={r.id} className="card">
        <div className="row"><div><b>{r.employee_name}</b> · {LEAVE_KIND[r.kind]}<div className="muted">{dateOnly(r.from_date)}{r.to_date !== r.from_date ? ` – ${dateOnly(r.to_date)}` : ""} · {workDays(r.from_date, r.to_date)} working day(s) · sent {dateTime(r.created_at)}</div></div></div>
        <p style={{ margin: "8px 0" }}>{r.reason}</p>
        <input placeholder="Note to them (optional)" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="btn" onClick={() => review(r, true)}>Approve</button><button className="btn secondary" onClick={() => review(r, false)}>Don't approve</button></div>
      </div>)}
      {!pending.length ? <p className="muted">No requests waiting.</p> : null}
      <h2 style={{ marginTop: 20 }}>Earlier requests</h2>
      <div className="table-wrap"><table className="data"><thead><tr><th>Employee</th><th>Type</th><th>Days</th><th>Reason</th><th>Status</th></tr></thead>
        <tbody>{done.map((r) => <tr key={r.id}><td>{r.employee_name}</td><td>{LEAVE_KIND[r.kind]}</td><td>{dateOnly(r.from_date)}{r.to_date !== r.from_date ? ` – ${dateOnly(r.to_date)}` : ""}</td><td>{r.reason}{r.review_note ? <div className="muted">Note: {r.review_note}</div> : null}</td><td><span className={"badge " + LEAVE_BADGE[r.status][0]}>{LEAVE_BADGE[r.status][1]}</span></td></tr>)}
          {!done.length ? <tr><td colSpan={5} className="muted">None yet.</td></tr> : null}</tbody></table></div>
    </div>
  );
}
