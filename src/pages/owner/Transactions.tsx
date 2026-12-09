import { useEffect, useMemo, useState } from "react";
import { ReceiptActions, receiptFromTxn } from "../../lib/receipt";
import { useSearchParams } from "react-router-dom";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly, dateTime, FLAG_LABELS } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { Profile, Transaction } from "../../lib/types";

export default function Transactions() {
  const [params, setParams] = useSearchParams();
  const { businesses, categories, methods } = useRefData(true);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [rows, setRows] = useState<Transaction[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [edit, setEdit] = useState<Transaction | null>(null); const [rcpt, setRcpt] = useState<Transaction | null>(null);
  const f = Object.fromEntries(params.entries());
  const set = (k: string, v: string) => { const p = new URLSearchParams(params); if (v) p.set(k, v); else p.delete(k); setParams(p, { replace: true }); };

  async function load() {
    let q = supabase.from("transactions").select("*").order("server_received_at", { ascending: false }).limit(1000);
    if (f.business) q = q.eq("business_id", f.business);
    if (f.type) q = q.eq("type", f.type);
    if (f.employee) q = q.eq("employee_id", f.employee);
    if (f.method) q = q.eq("payment_method_id", f.method);
    if (f.status) q = q.eq("status", f.status);
    if (f.from) q = q.gte("txn_date", f.from);
    if (f.to) q = q.lte("txn_date", f.to);
    const { data, error } = await q;
    if (error) setErr(error.message); else setRows(data as Transaction[]);
  }
  useEffect(() => { void load(); }, [params.toString()]);
  useEffect(() => { supabase.from("profiles").select("*").order("full_name").then(({ data }) => setStaff((data as Profile[]) ?? [])); }, []);

  const totals = useMemo(() => {
    const live = rows.filter((r) => r.status !== "voided");
    const i = live.filter((r) => r.type === "Income").reduce((a, r) => a + Number(r.amount), 0);
    const e = live.filter((r) => r.type === "Expense").reduce((a, r) => a + Number(r.amount), 0);
    return { i, e };
  }, [rows]);

  return (
    <div>
      <h1>Transactions</h1>
      <div className="filters">
        <select value={f.business ?? ""} onChange={(e) => set("business", e.target.value)}><option value="">All businesses</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <select value={f.type ?? ""} onChange={(e) => set("type", e.target.value)}><option value="">Income + expense</option><option>Income</option><option>Expense</option></select>
        <select value={f.employee ?? ""} onChange={(e) => set("employee", e.target.value)}><option value="">All staff</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.employee_code})</option>)}</select>
        <select value={f.method ?? ""} onChange={(e) => set("method", e.target.value)}><option value="">All payment methods</option>{methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
        <select value={f.status ?? ""} onChange={(e) => set("status", e.target.value)}><option value="">Any status</option><option value="flagged">Flagged</option><option value="submitted">Submitted</option><option value="corrected">Corrected</option><option value="voided">Voided</option></select>
        <input type="date" value={f.from ?? ""} onChange={(e) => set("from", e.target.value)} title="From" />
        <input type="date" value={f.to ?? ""} onChange={(e) => set("to", e.target.value)} title="To" />
      </div>
      <p className="muted">{rows.length} rows · income <span className="amt-in">{cedi(totals.i)}</span> · expenses <span className="amt-out">{cedi(totals.e)}</span> (voided rows excluded)</p>
      <ErrorBox msg={err} />
      <table className="data">
        <thead><tr><th>Date</th><th>Reference</th><th>Business</th><th>Type</th><th>Category</th><th>Description</th><th>Payment</th><th className="num">Amount</th><th>Recorded by</th><th>Received</th><th>Status</th><th>Excel</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} style={r.status === "voided" ? { opacity: 0.5, textDecoration: "line-through" } : undefined}>
              <td>{dateOnly(r.txn_date)}</td><td>{r.reference}</td><td>{r.business_name}</td><td>{r.type}</td><td>{r.category_name}</td><td>{r.description}</td><td>{r.payment_method_name}</td>
              <td className={"num " + (r.type === "Income" ? "amt-in" : "amt-out")}>{cedi(r.amount)}</td>
              <td>{r.employee_name}<div className="muted">{r.employee_code}</div></td>
              <td>{dateTime(r.server_received_at)}{r.latitude != null ? <div><a href={`https://maps.google.com/?q=${r.latitude},${r.longitude}`} target="_blank" rel="noreferrer">map</a></div> : null}</td>
              <td><span className={"badge " + (r.status === "flagged" ? "warn" : r.status === "voided" ? "bad" : r.status === "corrected" ? "teal" : "ok")}>{r.status}</span>
                {r.flags.map((x) => <div key={x}><span className="badge">{FLAG_LABELS[x] ?? x}</span></div>)}{r.version > 1 ? <div className="muted">v{r.version}</div> : null}</td>
              <td><span className={"badge " + (r.sync_status === "synced" ? "ok" : r.sync_status === "failed" ? "bad" : "")}>{r.sync_status}</span></td>
              <td style={{ whiteSpace: "nowrap" }}><button className="btn small secondary" onClick={() => setEdit(r)}>Review</button>{r.type === "Income" && r.status !== "voided" ? <> <button className="btn small wa" onClick={() => setRcpt(r)}>Receipt</button></> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rcpt ? <Modal title={`Receipt ${rcpt.reference}`} onClose={() => setRcpt(null)}><p className="muted" style={{ margin: 0 }}>{rcpt.business_name} · {rcpt.category_name} · {cedi(rcpt.amount)}</p><ReceiptActions receipt={receiptFromTxn(rcpt)} /></Modal> : null}
      {edit ? <ReviewModal t={edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); void load(); }} lists={{ businesses, categories, methods }} /> : null}
    </div>
  );
}

export function ReviewModal({ t, onClose, onSaved, lists, correctionId, proposed }: {
  t: Transaction; onClose: () => void; onSaved: () => void; correctionId?: string; proposed?: Record<string, unknown>;
  lists: ReturnType<typeof useRefData> | { businesses: ReturnType<typeof useRefData>["businesses"]; categories: ReturnType<typeof useRefData>["categories"]; methods: ReturnType<typeof useRefData>["methods"] };
}) {
  const [v, setV] = useState({
    business_id: t.business_id, type: t.type, category_id: t.category_id ?? "", payment_method_id: t.payment_method_id ?? "",
    description: t.description ?? "", amount: String(proposed?.amount ?? t.amount), txn_date: t.txn_date,
  });
  const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const cats = lists.categories.filter((c) => c.type === v.type);

  async function save(kind: "approve" | "correct" | "void" | "reject") {
    setBusy(true); setErr(null);
    let changes: Record<string, unknown> = {};
    if (kind === "approve") changes = { approve_only: true };
    if (kind === "void") changes = { void: true };
    if (kind === "correct") {
      for (const k of Object.keys(v) as (keyof typeof v)[]) {
        const orig = String((t as unknown as Record<string, unknown>)[k] ?? "");
        if (String(v[k]) !== orig) changes[k] = k === "amount" ? Number(v[k]) : v[k];
      }
      if (!Object.keys(changes).length) { setBusy(false); return setErr("Nothing has been changed."); }
    }
    const { error } = await supabase.rpc("owner_update_transaction", { p_transaction_id: t.id, p_changes: changes, p_note: note || null, p_correction_id: correctionId ?? null, p_reject: kind === "reject" });
    setBusy(false);
    if (error) return setErr(error.message);
    onSaved();
  }

  return (
    <Modal title={`Review ${t.reference}`} onClose={onClose}>
      <p className="muted">Recorded by {t.employee_name} ({t.employee_code}) · phone time {dateTime(t.device_recorded_at)} · received {dateTime(t.server_received_at)}. The original values stay in the audit trail.</p>
      <div className="row">
        <div><label>Business</label><select value={v.business_id} onChange={(e) => setV({ ...v, business_id: e.target.value })}>{lists.businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
        <div><label>Type</label><select value={v.type} onChange={(e) => setV({ ...v, type: e.target.value as "Income" | "Expense", category_id: "" })}><option>Income</option><option>Expense</option></select></div>
      </div>
      <label>Category</label><select value={v.category_id} onChange={(e) => setV({ ...v, category_id: e.target.value })}><option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      <div className="row">
        <div><label>Payment</label><select value={v.payment_method_id} onChange={(e) => setV({ ...v, payment_method_id: e.target.value })}>{lists.methods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></div>
        <div><label>Amount (GH₵)</label><input type="number" step="0.01" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} /></div>
      </div>
      <div className="row">
        <div><label>Date</label><input type="date" value={v.txn_date} onChange={(e) => setV({ ...v, txn_date: e.target.value })} /></div>
        <div><label>Description</label><input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></div>
      </div>
      <label>Note (why)</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. employee typed wrong amount" />
      <ErrorBox msg={err} />
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn" disabled={busy} onClick={() => save("correct")}>Save correction</button>
        {correctionId ? <button className="btn secondary" disabled={busy} onClick={() => save("reject")}>Reject request</button>
          : <button className="btn secondary" disabled={busy} onClick={() => save("approve")}>Mark reviewed</button>}
        {t.status !== "voided" ? <button className="btn danger" disabled={busy} onClick={() => { if (confirm("Void this transaction? It stays in the records but no longer counts.")) void save("void"); }}>Void</button> : null}
      </div>
    </Modal>
  );
}
