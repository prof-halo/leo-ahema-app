import { useEffect, useState } from "react";
import { ErrorBox, Modal, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { cedi, dateTime, FLAG_LABELS } from "../../lib/format";
import { discard, flush, onQueueChange, pending, type PendingTxn } from "../../lib/queue";
import { supabase } from "../../lib/supabase";
import type { Correction, ExpenseRequest, Transaction } from "../../lib/types";
import { ReceiptActions, receiptFromTxn } from "../../lib/receipt";

export default function MyTransactions() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<Transaction[]>([]);
  const [corr, setCorr] = useState<Correction[]>([]);
  const [queued, setQueued] = useState<PendingTxn[]>(pending());
  const [err, setErr] = useState<string | null>(null);
  const [fix, setFix] = useState<Transaction | null>(null);
  const [reason, setReason] = useState(""); const [newAmount, setNewAmount] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [reqs, setReqs] = useState<ExpenseRequest[]>([]); const [rcpt, setRcpt] = useState<Transaction | null>(null);

  async function load() {
    supabase.from("expense_requests").select("*").eq("employee_id", profile!.id).neq("status", "approved").order("created_at", { ascending: false }).limit(30)
      .then(({ data }) => setReqs((data as ExpenseRequest[]) ?? []));
    const [t, c] = await Promise.all([
      supabase.from("transactions").select("*").eq("employee_id", profile!.id).order("server_received_at", { ascending: false }).limit(200),
      supabase.from("transaction_corrections").select("*").eq("requested_by", profile!.id).order("created_at", { ascending: false }),
    ]);
    if (t.error) setErr(t.error.message); else setRows(t.data as Transaction[]);
    if (!c.error) setCorr(c.data as Correction[]);
  }
  useEffect(() => { void load(); const off = onQueueChange(() => { setQueued(pending()); void load(); }); void flush(); return off; }, []);

  async function requestFix() {
    if (!fix) return;
    const proposed: Record<string, unknown> = {};
    if (newAmount && Number(newAmount) > 0) proposed.amount = Number(newAmount);
    const { error } = await supabase.rpc("request_transaction_correction", { p_transaction_id: fix.id, p_reason: reason, p_proposed: proposed });
    if (error) return setErr(error.message);
    setFix(null); setReason(""); setNewAmount(""); setMsg("Correction request sent to the owner."); void load();
  }

  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>My transactions</h1>
        <ErrorBox msg={err} />
        {msg ? <div className="alert ok">{msg}</div> : null}
        {queued.length ? (
          <div className="card">
            <h2>Waiting to send ({queued.length})</h2>
            {queued.map((q) => (
              <div className="list-item" key={q.client_key}>
                <div><b>{q.business_name}</b> · {q.category_name}<div className="muted">{dateTime(q.device_recorded_at)} <span className="badge warn">Pending upload</span></div>
                  {q.last_error ? <div className="alert error">Not accepted: {q.last_error} <button className="btn small secondary" onClick={() => discard(q.client_key)}>Remove</button></div> : null}</div>
                <div className={q.type === "Income" ? "amt-in" : "amt-out"}>{cedi(q.amount)}</div>
              </div>
            ))}
            <button className="btn small secondary" onClick={() => flush()}>Try sending now</button>
          </div>
        ) : null}
        {reqs.length ? (
          <div className="card">
            <h2>Expenses sent to the CEO</h2>
            {reqs.map((q) => <div className="list-item" key={q.id}>
              <div><b>{q.business_name}</b> · {q.category_name}<div className="muted">{dateTime(q.device_recorded_at)}{q.description ? ` · ${q.description}` : ""}</div>
                <span className={"badge " + (q.status === "pending" ? "warn" : "bad")}>{q.status === "pending" ? "Waiting for approval" : "Not approved"}</span>{q.review_note ? <span className="muted"> {q.review_note}</span> : null}</div>
              <div className="amt-out">−{cedi(q.amount)}</div></div>)}
          </div>) : null}
        <div className="card">
          {rows.length === 0 ? <p className="muted">No transactions yet.</p> : rows.map((r) => {
            const c = corr.filter((x) => x.transaction_id === r.id);
            return (
              <div className="list-item" key={r.id}>
                <div>
                  <b>{r.business_name}</b> · {r.category_name}
                  <div className="muted">{r.reference} · {dateTime(r.device_recorded_at ?? r.server_received_at)}</div>
                  {r.description ? <div className="muted">{r.description}</div> : null}
                  <div>
                    <span className="badge ok">Received</span>
                    {r.status === "corrected" ? <span className="badge teal">Corrected by owner</span> : null}
                    {r.status === "voided" ? <span className="badge bad">Voided</span> : null}
                    {r.flags.filter((f) => f !== "no_location").map((f) => <span key={f} className="badge warn">{FLAG_LABELS[f] ?? f}</span>)}
                    {c.map((x) => <span key={x.id} className={"badge " + (x.status === "pending" ? "warn" : x.status === "approved" ? "ok" : "bad")}>Correction {x.status}</span>)}
                  </div>
                  {r.status !== "voided" ? <div style={{ display: "flex", gap: 6, marginTop: 6, flexWrap: "wrap" }}>
                    {r.type === "Income" ? <button className="btn small wa" onClick={() => setRcpt(r)}>Receipt</button> : null}
                    <button className="btn small secondary" onClick={() => setFix(r)}>Request correction</button></div> : null}
                </div>
                <div className={r.type === "Income" ? "amt-in" : "amt-out"}>{r.type === "Expense" ? "−" : ""}{cedi(r.amount)}</div>
              </div>
            );
          })}
        </div>
      </div>
      {rcpt ? <Modal title={`Receipt ${rcpt.reference}`} onClose={() => setRcpt(null)}><p className="muted" style={{ margin: 0 }}>{rcpt.business_name} · {rcpt.category_name} · {cedi(rcpt.amount)}</p><ReceiptActions receipt={receiptFromTxn(rcpt)} /></Modal> : null}
      {fix ? (
        <Modal title="Request a correction" onClose={() => setFix(null)}>
          <p className="muted">{fix.reference} · {fix.business_name} · {fix.category_name} · {cedi(fix.amount)}</p>
          <label>What is wrong?</label>
          <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. I typed 500 instead of 50" />
          <label>Correct amount (if the amount was wrong)</label>
          <input type="number" inputMode="decimal" step="0.01" value={newAmount} onChange={(e) => setNewAmount(e.target.value)} />
          <button className="btn block" disabled={reason.trim().length < 3} onClick={requestFix}>Send to owner</button>
        </Modal>
      ) : null}
    </>
  );
}
