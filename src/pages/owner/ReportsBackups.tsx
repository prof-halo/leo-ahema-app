import { useEffect, useState } from "react";
import { ErrorBox } from "../../components";
import { dateTime } from "../../lib/format";
import { supabase } from "../../lib/supabase";

type Status = { weekly_report_email: string | null; last_backup: { at: string; date: string; size_kb: number; counts: Record<string, number> } | null; dropbox_connected: boolean };

// Calls an edge function with the CEO's own login and returns its JSON, or throws its error text.
async function callFn(name: string, body: object) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (error) {
    let text = error.message;
    try { const b = await (error as unknown as { context: Response }).context.json(); text = b.error ?? text; } catch { /* keep message */ }
    throw new Error(text);
  }
  return data as Record<string, unknown>;
}

export default function ReportsBackups() {
  const [s, setS] = useState<Status | null>(null); const [email, setEmail] = useState("");
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const load = () => supabase.rpc("reports_status").then(({ data, error }) => { if (error) return setErr(error.message); setS(data as Status); setEmail((data as Status).weekly_report_email ?? ""); });
  useEffect(() => { void load(); }, []);

  async function act(label: string, fn: () => Promise<string>) {
    setErr(null); setMsg(null); setBusy(label);
    try { setMsg(await fn()); void load(); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  const saveEmail = () => act("save", async () => {
    const { error } = await supabase.rpc("set_weekly_report_email", { p_email: email.trim() }); if (error) throw error;
    return email.trim() ? `Saved. The weekly summary will go to ${email.trim()} every Monday at 7 am.` : "Weekly email turned off.";
  });
  const sendNow = () => act("send", async () => { const r = await callFn("weekly-summary", {}); return `Sent last week's summary to ${r.to}. Check your inbox (and spam the first time).`; });
  const connect = () => act("connect", async () => { const r = await callFn("backup-dropbox", { action: "start" }); window.location.href = String(r.url); return "Opening Dropbox…"; });
  const backupNow = () => act("backup", async () => { const r = await callFn("backup-dropbox", { action: "run" }); return `Backup saved to Dropbox: Apps folder, backups/${r.date} (${r.size_kb} KB).`; });

  const [note, setNote] = useState<string | null>(null);
  const preview = () => act("preview", async () => { const { data, error } = await supabase.rpc("morning_team_note", { p_send: false }); if (error) throw error; setNote(String(data)); return "Here is what the team would get this morning."; });
  const sendNote = () => act("note", async () => {
    if (!confirm("Send today's morning note to every member of staff now?")) return "Not sent.";
    const { data, error } = await supabase.rpc("morning_team_note", { p_send: true }); if (error) throw error; setNote(String(data)); return "Sent to all staff.";
  });
  const lb = s?.last_backup;
  return (
    <div>
      <h1>Reports &amp; backups</h1>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Monday summary by email</h2>
        <p className="muted">Every Monday at 7 am (Ghana time) you get a PDF of last week: profit by business compared with the week before, each employee's days and hours, and anything that needs your attention.</p>
        <label>Send it to<input type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <div style={{ display: "flex", gap: 8, marginTop: 8, flexWrap: "wrap" }}>
          <button className="btn" disabled={!!busy} onClick={saveEmail}>{busy === "save" ? "Saving…" : "Save"}</button>
          <button className="btn secondary" disabled={!!busy || !s?.weekly_report_email} onClick={sendNow}>{busy === "send" ? "Sending…" : "Send last week's now"}</button>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Morning team note</h2>
        <p className="muted">Every day Monday to Saturday at 6:30 am, all staff (and you) get a notification saying who is on approved leave today, each shop's sales target for the day, and any water deliveries due. The day's target is what is left of the month's target divided by the working days left, so it rises if the month falls behind.</p>
        {note ? <div className="note-preview">{note.split("\n").map((l, i) => (i === 0 ? <b key={i}>{l}</b> : <p key={i}>{l}</p>))}</div> : null}
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className="btn secondary" disabled={!!busy} onClick={preview}>{busy === "preview" ? "Loading…" : "Preview today's note"}</button>
          <button className="btn secondary" disabled={!!busy} onClick={sendNote}>{busy === "note" ? "Sending…" : "Send it now"}</button>
        </div>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0 }}>Nightly backup to Dropbox</h2>
        <p className="muted">Every night at 2 am a full copy of the app's records (transactions, attendance, payroll, stock, subscribers, debts and more) is saved to your Dropbox, with a spreadsheet of transactions you can open in Excel.</p>
        <p>Dropbox: {s ? (s.dropbox_connected ? <span className="badge ok">Connected</span> : <span className="badge warn">Not connected</span>) : "…"}</p>
        <p>Last backup: {lb ? <>{dateTime(lb.at)} · {lb.size_kb} KB · {lb.counts?.transactions ?? 0} transactions</> : <span className="muted">none yet</span>}</p>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button className={s?.dropbox_connected ? "btn secondary" : "btn"} disabled={!!busy} onClick={connect}>{busy === "connect" ? "Opening…" : s?.dropbox_connected ? "Reconnect Dropbox" : "Connect Dropbox"}</button>
          <button className="btn secondary" disabled={!!busy || !s?.dropbox_connected} onClick={backupNow}>{busy === "backup" ? "Backing up…" : "Back up now"}</button>
        </div>
      </div>
    </div>
  );
}
