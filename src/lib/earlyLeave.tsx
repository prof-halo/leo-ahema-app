import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../components";
import { dateOnly, timeOnly } from "./format";
import { supabase } from "./supabase";
import type { AttendanceSession } from "./types";

const COLS = "id, employee_id, employee_name, business_name, clock_in_device_at, clock_out_device_at, left_early_at, early_leave_reason, early_leave_reason_at";
const localDate = (s: string) => new Date(s).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const LATER = "la_early_leave_later";

export type EarlyLeave = Pick<AttendanceSession, "id" | "employee_id" | "employee_name" | "business_name" | "clock_in_device_at" | "clock_out_device_at" | "left_early_at" | "early_leave_reason" | "early_leave_reason_at">;

/** Days in a month on which this employee (or everyone, if no id) left before closing time and was clocked out automatically. */
export function useEarlyLeaves(month: string, employeeId?: string) {
  const [rows, setRows] = useState<EarlyLeave[]>([]);
  useEffect(() => {
    const [y, m] = month.split("-").map(Number);
    let q = supabase.from("attendance_sessions").select(COLS).not("left_early_at", "is", null)
      .gte("left_early_at", new Date(Date.UTC(y, m - 1, 1)).toISOString()).lt("left_early_at", new Date(Date.UTC(y, m, 1)).toISOString())
      .order("left_early_at");
    if (employeeId) q = q.eq("employee_id", employeeId);
    void q.then(({ data }) => setRows((data as EarlyLeave[]) ?? []));
  }, [month, employeeId]);
  return rows;
}

/** One line per early leave: date, time left, and the reason (or that none was given yet). */
export function EarlyLeaveList({ rows, title = "Left work early" }: { rows: EarlyLeave[]; title?: string }) {
  if (!rows.length) return null;
  return (
    <div style={{ marginTop: 8 }}>
      <b style={{ fontSize: 14 }}>{title} ({rows.length})</b>
      {rows.map((r) => (
        <div key={r.id} className="muted" style={{ fontSize: 13 }}>
          {dateOnly(localDate(r.left_early_at!))}, left at {timeOnly(r.left_early_at)}: {r.early_leave_reason ? <span style={{ color: "var(--text, inherit)" }}>"{r.early_leave_reason}"</span> : <span className="badge warn">no reason given yet</span>}
        </div>
      ))}
    </div>
  );
}

/** Staff pop-up: if the geofence clocked them out before closing time and they haven't said why, ask. Comes back each time the app is opened until answered. */
export function EarlyLeavePrompt({ employeeId }: { employeeId: string }) {
  const [due, setDue] = useState<EarlyLeave[]>([]);
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  // "Later" hides the pop-up for 30 minutes; it comes back the next time the app is opened after that.
  const laterOk = () => Date.now() - Number(localStorage.getItem(LATER) || 0) < 30 * 60000;
  const [hidden, setHidden] = useState(laterOk);

  async function load() {
    const since = new Date(Date.now() - 31 * 864e5).toISOString();
    const { data } = await supabase.from("attendance_sessions").select(COLS).eq("employee_id", employeeId)
      .not("left_early_at", "is", null).is("early_leave_reason", null).gte("left_early_at", since).order("left_early_at");
    setDue((data as EarlyLeave[]) ?? []);
  }
  useEffect(() => {
    void load();
    const onShow = () => { if (document.visibilityState === "visible") { setHidden(laterOk()); void load(); } };
    document.addEventListener("visibilitychange", onShow);
    return () => document.removeEventListener("visibilitychange", onShow);
  }, [employeeId]);

  const cur = due[0];
  if (!cur || hidden) return null;
  async function send() {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("explain_early_leave", { p_session_id: cur.id, p_reason: reason });
    setBusy(false);
    if (error) return setErr(/fetch|network/i.test(error.message) ? "No internet connection. Try again when connected." : error.message);
    setReason(""); setDue(due.slice(1));
  }
  function later() { localStorage.setItem(LATER, String(Date.now())); setHidden(true); }
  return (
    <Modal title="Why did you leave work early?" onClose={later}>
      <p style={{ marginTop: 0 }}>
        On <b>{dateOnly(localDate(cur.left_early_at!))}</b> you left the workplace at <b>{timeOnly(cur.left_early_at)}</b>, before closing time (6 pm), and were clocked out automatically at {timeOnly(cur.clock_out_device_at)}.
      </p>
      <p className="muted">Please tell the CEO why. The CEO reads this before deciding on any attendance deduction.{due.length > 1 ? ` (${due.length} days need a reason.)` : ""}</p>
      <label>Reason</label>
      <textarea rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I went to deliver a print job to a customer" autoFocus />
      <ErrorBox msg={err} />
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn" disabled={busy || reason.trim().length < 3} onClick={send}>{busy ? "Sending…" : "Send to CEO"}</button>
        <button className="btn secondary" onClick={later}>Later</button>
      </div>
    </Modal>
  );
}
