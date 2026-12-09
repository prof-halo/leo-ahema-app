import { useEffect, useState } from "react";
import { ErrorBox } from "../../components";
import { cedi, dateTime, FLAG_LABELS } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import type { ExpenseRequest } from "../../lib/types";

/** Staff expenses above the CEO's limit wait here. Approving records them; declining tells the staff member. */
export default function Approvals() {
  const [rows, setRows] = useState<ExpenseRequest[]>([]); const [limit, setLimit] = useState(""); const [saved, setSaved] = useState<number | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const load = () => {
    supabase.from("expense_requests").select("*").order("created_at", { ascending: false }).limit(150).then(({ data, error }) => (error ? setErr(error.message) : setRows(data as ExpenseRequest[])));
    supabase.from("app_settings").select("value").eq("key", "expense_approval_threshold").maybeSingle().then(({ data }) => { const n = data ? Number(data.value) : null; setSaved(n); setLimit(n ? String(n) : ""); });
  };
  useEffect(() => { load(); }, []);
  async function review(r: ExpenseRequest, ok: boolean) {
    setErr(null); setMsg(null); setBusy(r.id);
    const { error } = await supabase.rpc("review_expense", { p_id: r.id, p_approve: ok, p_note: notes[r.id] || null });
    setBusy(null); if (error) return setErr(error.message);
    setMsg(ok ? `Approved. ${cedi(r.amount)} is now recorded as an expense for ${r.business_name}.` : `Declined. ${r.employee_name} has been told.`); load();
  }
  async function saveLimit() {
    setErr(null); const { error } = await supabase.rpc("set_expense_approval_threshold", { p_amount: limit ? +limit : null });
    if (error) return setErr(error.message); setMsg(limit ? `Staff expenses above ${cedi(+limit)} now wait for you.` : "Approval turned off: all staff expenses count straight away."); load();
  }
  const pending = rows.filter((r) => r.status === "pending"), done = rows.filter((r) => r.status !== "pending");
  return (
    <div>
      <h1>Expense approvals</h1>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="card"><div className="row" style={{ alignItems: "end" }}>
        <div><label>Staff expenses above this amount wait for your OK (GH₵)</label><input type="number" min="0" step="1" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder="Blank = no approval needed" /></div>
        <div style={{ flex: "0 0 auto" }}><button className="btn" onClick={saveLimit} disabled={(limit ? +limit : null) === saved}>Save</button></div></div>
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>Your own entries never need approval. Until you approve, a request isn't counted anywhere: not in profit, reports, cash-ups or the Excel workbook.</p></div>
      <h2>Waiting for you ({pending.length})</h2>
      {pending.map((r) => <div key={r.id} className="card">
        <div className="row"><div><b>{r.employee_name}</b> · {r.business_name} · {r.category_name}<div className="muted">{dateTime(r.device_recorded_at)} · {r.payment_method_name}{r.flags.filter((f) => f !== "no_location").map((f) => ` · ${FLAG_LABELS[f] ?? f}`).join("")}</div></div>
          <div style={{ flex: "0 0 auto", fontSize: 22, fontWeight: 800, color: "var(--expense)" }}>{cedi(r.amount)}</div></div>
        {r.description ? <p style={{ margin: "8px 0" }}>{r.description}</p> : null}
        <input placeholder="Note to them (optional)" value={notes[r.id] ?? ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} />
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}><button className="btn" disabled={busy === r.id} onClick={() => review(r, true)}>Approve</button><button className="btn secondary" disabled={busy === r.id} onClick={() => review(r, false)}>Decline</button></div>
      </div>)}
      {!pending.length ? <p className="muted">Nothing waiting.</p> : null}
      <h2 style={{ marginTop: 20 }}>Earlier</h2>
      <div className="table-wrap"><table className="data"><thead><tr><th>Sent</th><th>Employee</th><th>For</th><th className="num">Amount</th><th>Decision</th></tr></thead>
        <tbody>{done.map((r) => <tr key={r.id}><td>{dateTime(r.created_at)}</td><td>{r.employee_name}</td><td>{r.business_name} · {r.category_name}{r.description ? <div className="muted">{r.description}</div> : null}</td><td className="num">{cedi(r.amount)}</td>
          <td><span className={"badge " + (r.status === "approved" ? "ok" : "bad")}>{r.status === "approved" ? "Approved" : "Declined"}</span>{r.review_note ? <div className="muted">{r.review_note}</div> : null}</td></tr>)}
          {!done.length ? <tr><td colSpan={5} className="muted">None yet.</td></tr> : null}</tbody></table></div>
    </div>
  );
}
