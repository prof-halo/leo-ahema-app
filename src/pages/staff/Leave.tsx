import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { dateOnly } from "../../lib/format";
import { LEAVE_BADGE, LEAVE_KIND, type LeaveReq } from "../../lib/leave";
import { supabase } from "../../lib/supabase";

export default function StaffLeave() {
  const { profile } = useAuth();
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const [kind, setKind] = useState<LeaveReq["kind"]>("leave"); const [from, setFrom] = useState(today); const [to, setTo] = useState(today); const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [mine, setMine] = useState<LeaveReq[]>([]);
  const load = () => supabase.from("leave_requests").select("*").eq("employee_id", profile!.id).order("created_at", { ascending: false }).limit(20).then(({ data }) => setMine((data as LeaveReq[]) ?? []));
  useEffect(() => { void load(); }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const { error } = await supabase.rpc("request_leave", { p_kind: kind, p_from: from, p_to: to < from ? from : to, p_reason: reason });
    if (error) return setErr(error.message);
    setMsg("Request sent to the CEO. You'll get a notification when it is answered."); setReason(""); void load();
  }
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>Leave &amp; excuses</h1>
        {msg ? <div className="alert ok">{msg}</div> : null}
        <form className="card" onSubmit={submit}>
          <p className="muted" style={{ marginTop: 0 }}>Ask for days off, or explain a day you missed. Approved days don't reduce your pay.</p>
          <label>Type</label>
          <div className="chips">{(Object.keys(LEAVE_KIND) as LeaveReq["kind"][]).map((k) => <button type="button" key={k} className={"chip" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>{LEAVE_KIND[k]}</button>)}</div>
          <div className="row"><div><label>First day</label><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required /></div><div><label>Last day</label><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></div></div>
          <label>Reason</label><input value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} placeholder="e.g. Hospital appointment" />
          <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Send request</button>
        </form>
        {mine.length ? <div className="card"><h2 style={{ fontSize: 16 }}>My requests</h2>
          {mine.map((r) => <div key={r.id} className="list-item"><span>{LEAVE_KIND[r.kind]} · {dateOnly(r.from_date)}{r.to_date !== r.from_date ? ` – ${dateOnly(r.to_date)}` : ""}<br /><span className="muted">{r.reason}{r.review_note ? ` · CEO: ${r.review_note}` : ""}</span></span>
            <span className={"badge " + LEAVE_BADGE[r.status][0]}>{LEAVE_BADGE[r.status][1]}</span></div>)}</div> : null}
      </div>
    </>
  );
}
