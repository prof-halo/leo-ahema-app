import { useEffect, useRef, useState } from "react";
import { ErrorBox, Modal, TopBar } from "../../components";
import { deviceInfo } from "../../lib/device";
import { dateOnly, FLAG_LABELS, hoursBetween, newKey, timeOnly } from "../../lib/format";
import { getFix } from "../../lib/location";
import { disableWifiClockIn, enableWifiClockIn, geofenceStatus, geofenceSupported, startGeofence, stopGeofence, wifiClockInStatus, type StartResult, type WifiState } from "../../lib/geofence";
import { supabase } from "../../lib/supabase";
import { useAuth } from "../../lib/auth";
import { useRefData } from "../../lib/useRef";
import type { AttendanceCorrection, AttendanceSession } from "../../lib/types";

const STATUS: Record<string, string> = { open: "Clocked in", closed: "Clocked out", auto_closed: "Auto clocked out", corrected: "Corrected by owner" };

/** Staff attendance page. The CEO uses the same page (ceo) for their own clock-in; it never affects payroll. */
export default function Attendance({ ceo = false }: { ceo?: boolean }) {
  const { profile } = useAuth();
  const { businesses } = useRefData();
  const [open, setOpen] = useState<AttendanceSession | null>(null);
  const [history, setHistory] = useState<AttendanceSession[]>([]);
  const [corr, setCorr] = useState<AttendanceCorrection[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [explain, setExplain] = useState<AttendanceSession | null>(null);
  const [reason, setReason] = useState("");
  const key = useRef(newKey());
  const [, tick] = useState(0);
  const [fence, setFence] = useState<{ active: boolean; pending: number } | null>(null);
  const native = geofenceSupported();

  async function load() {
    const [s, c] = await Promise.all([
      supabase.from("attendance_sessions").select("*").eq("employee_id", profile!.id).order("clock_in_server_at", { ascending: false }).limit(60),
      supabase.from("attendance_corrections").select("*").eq("requested_by", profile!.id),
    ]);
    if (s.error) return setErr(s.error.message);
    const rows = s.data as AttendanceSession[];
    const cur = rows.find((r) => r.status === "open") ?? null;
    setOpen(cur); setHistory(rows); setCorr((c.data as AttendanceCorrection[]) ?? []);
    if (native) {
      if (!cur) await stopGeofence(); // closed elsewhere (owner, auto clock-out): remove the boundary
      const st = await geofenceStatus(); setFence(st ? { active: st.active, pending: st.pending } : null);
    }
  }

  const FENCE_MSG: Record<StartResult, string> = {
    started: "Automatic clock-out is on: if you leave the business premises for 15 minutes, you will be clocked out.",
    unsupported: "",
    no_shop_location: "Automatic clock-out is off because the owner has not set this workplace's location yet.",
    no_permission: "Automatic clock-out is off. To turn it on, allow location \"All the time\" for this app, then tap Turn on below.",
    error: "Automatic clock-out could not be started. Check your internet and tap Turn on below.",
  };

  async function armFence(s: AttendanceSession) {
    const r = await startGeofence(s, businesses.find((b) => b.id === s.business_id));
    const st = await geofenceStatus(); setFence(st ? { active: st.active, pending: st.pending } : null);
    return FENCE_MSG[r];
  }
  useEffect(() => { void load(); const t = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(t); }, []);

  async function clockIn() {
    setErr(null); setMsg(null); setBusy("Getting your location…");
    const fix = await getFix(15000);
    if (!fix && !confirm(ceo ? "Your location could not be read. Clock in anyway? It will be marked 'no location'." : "Your location could not be read. Clock in anyway? It will be marked 'no location' for the owner to review.")) { setBusy(null); return; }
    setBusy("Clocking in…");
    const { data, error } = await supabase.rpc("clock_in", {
      p_client_key: key.current, p_business_id: null, p_device_at: new Date().toISOString(),
      p_lat: fix?.latitude ?? null, p_lng: fix?.longitude ?? null, p_accuracy_m: fix?.accuracy ?? null, p_device_info: deviceInfo(),
    });
    setBusy(null);
    if (error) return setErr(/fetch|network/i.test(error.message) ? "No internet connection. Clock-in needs internet so your location can be verified. Try again when connected." : error.message);
    key.current = newKey();
    const s = data as AttendanceSession;
    const base = s.clock_in_verified ? `Clocked in at ${s.business_name}, ${timeOnly(s.clock_in_device_at)}. Location verified.` : `Clocked in at ${s.business_name}, ${timeOnly(s.clock_in_device_at)}. Not verified: ${s.flags.map((f) => FLAG_LABELS[f] ?? f).join(", ")}.`;
    setMsg(base);
    if (native) { setBusy("Turning on automatic clock-out…"); const m = await armFence(s); setBusy(null); setMsg(base + " " + m); }
    void load();
  }

  async function clockOut() {
    if (!confirm("Clock out now?")) return;
    setErr(null); setMsg(null); setBusy("Getting your location…");
    const fix = await getFix(12000);
    setBusy("Clocking out…");
    const { data, error } = await supabase.rpc("clock_out", { p_device_at: new Date().toISOString(), p_lat: fix?.latitude ?? null, p_lng: fix?.longitude ?? null, p_accuracy_m: fix?.accuracy ?? null, p_reason: null });
    setBusy(null);
    if (error) return setErr(/fetch|network/i.test(error.message) ? "No internet connection. Try again when connected." : error.message);
    await stopGeofence();
    const s = data as AttendanceSession;
    setMsg(`Clocked out at ${timeOnly(s.clock_out_device_at)}. Time worked: ${hoursBetween(s.clock_in_device_at, s.clock_out_device_at)}.`);
    void load();
  }

  async function sendExplain() {
    if (!explain) return;
    const { error } = await supabase.rpc("request_attendance_correction", { p_session_id: explain.id, p_reason: reason, p_proposed_clock_out: null });
    if (error) return setErr(error.message);
    setExplain(null); setReason(""); setMsg("Explanation sent to the owner."); void load();
  }

  return (
    <>
      {ceo ? null : <TopBar back="/" />}
      <div className="page">
        <h1>{ceo ? "My clock-in" : "Attendance"}</h1>
        {ceo ? <p className="muted">Your own clock-in and clock-out, with the same automatic clock-in on the shop Wi-Fi and automatic clock-out as staff. Your salary is waived, so this never creates pay deductions, and staff are not alerted when you clock in or out.</p> : null}
        <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
        {busy ? <div className="alert info">{busy}</div> : null}
        {open ? (
          <div className="card">
            <div className="muted">Clocked in for</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "var(--navy)" }}>{open.business_name}</div>
            <div>since {timeOnly(open.clock_in_device_at)} · {hoursBetween(open.clock_in_device_at, null)} so far</div>
            {open.pending_exit_at ? <div className="alert warn">You left the workplace boundary at {timeOnly(open.pending_exit_at)}. Return before {timeOnly(open.auto_clockout_due_at)} or you will be clocked out automatically.</div> : null}
            {native ? (
              fence?.active ? (
                <p className="muted" style={{ marginBottom: 0 }}>Automatic clock-out is on. Your phone only reports when you cross the workplace boundary; it does not track you during the day.{fence.pending ? ` ${fence.pending} boundary event(s) waiting for internet.` : ""}</p>
              ) : (
                <div className="alert warn">Automatic clock-out is off on this phone. <button className="btn small secondary" onClick={async () => { setBusy("Turning on…"); const m = await armFence(open); setBusy(null); setMsg(m); }}>Turn on</button></div>
              )
            ) : (
              <p className="muted" style={{ marginBottom: 0 }}>Automatic clock-out when you leave the workplace works in the Android app only. In the browser, remember to clock out yourself.</p>
            )}
            <button className="btn block danger" onClick={clockOut} disabled={!!busy}>Clock Out</button>
          </div>
        ) : (
          <div className="card">
            <p style={{ marginTop: 0 }}>{ceo ? "One clock-in covers all businesses (LeoPrints, LeoNet Wifi and Ahema Aqua)." : <>One clock-in covers all businesses (LeoPrints, LeoNet Wifi and Ahema Aqua). Clock in when you arrive and clock out when you leave.</>}</p>
            <p className="muted">Your phone will ask for location permission. Location is only recorded when you clock in or out. <a href="/privacy">Privacy notice</a></p>
            <button className="btn block" onClick={clockIn} disabled={!!busy}>Clock In</button>
          </div>
        )}
        <WifiCard native={native} />
        <div className="card">
          <h2>{ceo ? "My clock-in history" : "My attendance history"}</h2>
          {history.filter((h) => h.status !== "open").length === 0 ? <p className="muted">No completed days yet.</p> : history.filter((h) => h.status !== "open").map((h) => {
            const c = corr.filter((x) => x.session_id === h.id);
            return (
              <div className="list-item" key={h.id}>
                <div>
                  <b>{dateOnly(h.clock_in_device_at.slice(0, 10))}</b> · {h.business_name}
                  <div className="muted">{timeOnly(h.clock_in_device_at)} – {timeOnly(h.clock_out_device_at)} · {hoursBetween(h.clock_in_device_at, h.clock_out_device_at)}</div>
                  <div>
                    <span className={"badge " + (h.status === "auto_closed" ? "warn" : h.status === "corrected" ? "teal" : "ok")}>{STATUS[h.status]}</span>
                    {h.flags.filter((f) => f !== "auto_clock_out").map((f) => <span key={f} className="badge warn">{FLAG_LABELS[f] ?? f}</span>)}
                    {c.map((x) => <span key={x.id} className={"badge " + (x.status === "pending" ? "warn" : x.status === "approved" ? "ok" : "bad")}>Explanation {x.status}</span>)}
                  </div>
                  {!ceo && h.left_early_at ? <div className="muted">Left early at {timeOnly(h.left_early_at)}. {h.early_leave_reason ? <>Your reason: "{h.early_leave_reason}"</> : <span className="badge warn">Reason needed: reopen the app to answer</span>}</div> : null}
                  {h.owner_note ? <div className="muted">Owner: {h.owner_note}</div> : null}
                </div>
                <div>{!ceo && !c.some((x) => x.status === "pending") ? <button className="btn small secondary" onClick={() => setExplain(h)}>{h.status === "auto_closed" ? "This was wrong" : "Explain"}</button> : null}</div>
              </div>
            );
          })}
        </div>
      </div>
      {explain ? (
        <Modal title="Send an explanation" onClose={() => setExplain(null)}>
          <p className="muted">{explain.business_name} · {dateOnly(explain.clock_in_device_at.slice(0, 10))} · {timeOnly(explain.clock_in_device_at)}–{timeOnly(explain.clock_out_device_at)}</p>
          <label>What happened?</label>
          <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I went to buy toner for the shop and came back at 2:30pm" />
          <button className="btn block" disabled={reason.trim().length < 3} onClick={sendExplain}>Send to owner</button>
        </Modal>
      ) : null}
    </>
  );
}

/** Automatic clock-in when the phone joins the shop Wi-Fi (Android app). */
function WifiCard({ native }: { native: boolean }) {
  const [st, setSt] = useState<WifiState | null>(null); const [busy, setBusy] = useState(false); const [note, setNote] = useState<string | null>(null);
  const refresh = () => void wifiClockInStatus().then(setSt);
  useEffect(refresh, []);
  if (!native) return <div className="card"><h2 style={{ fontSize: 16 }}>Automatic clock-in on LeoNet Connect</h2><p className="muted" style={{ margin: 0 }}>Works only in the Leo-Ahema Android app. Browsers and iPhones cannot see which Wi-Fi a phone is on, so clock in with the button above. On an Android phone, <a href="https://github.com/prof-halo/leo-ahema-app/releases/download/latest-apk/leo-ahema-staff.apk">download the app here</a> (allow "install unknown apps" when asked).</p></div>;
  async function on() {
    setBusy(true); setNote(null);
    const r = await enableWifiClockIn();
    setBusy(false); refresh();
    setNote(r === "enabled" ? "Turned on. When this phone joins the shop Wi-Fi during work hours, it checks your location once and clocks you in." :
      r === "no_permission" ? "Location must be set to \"Allow all the time\" for this app, and Location must be on." :
      r === "update_app" ? "Please install the latest version of the app first." : r);
  }
  async function off() { setBusy(true); await disableWifiClockIn(); setBusy(false); refresh(); setNote("Turned off."); }
  const last = st?.lastStatus ?? null;
  return (
    <div className="card">
      <h2 style={{ fontSize: 16 }}>Automatic clock-in on {st?.ssid || "LeoNet Connect"}</h2>
      {st === null ? <p className="muted" style={{ margin: 0 }}>Update the app to the latest version to use this.</p> : st.enabled ? <>
        <p className="muted" style={{ marginTop: 0 }}>On. When this phone joins the shop Wi-Fi between 5 am and closing time, it takes one location reading to confirm you are at the shop and clocks you in. Keep Wi-Fi and Location on.</p>
        {last ? <p className="muted" style={{ fontSize: 13 }}>Last try: {last.replace("_", " ")}</p> : null}
        <button className="btn small secondary" disabled={busy} onClick={off}>Turn off</button>
      </> : <>
        <p className="muted" style={{ marginTop: 0 }}>Turn this on and you will be clocked in automatically when your phone connects to the shop Wi-Fi. Your location is checked once at that moment only.</p>
        <button className="btn small" disabled={busy} onClick={on}>{busy ? "Turning on…" : "Turn on automatic clock-in"}</button>
      </>}
      {note ? <div className="alert info" style={{ marginTop: 8 }}>{note}</div> : null}
    </div>
  );
}
