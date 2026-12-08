import { useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ErrorBox, TopBar } from "../../components";
import { cedi, newKey } from "../../lib/format";
import { getFix } from "../../lib/location";
import { enqueue, isNetworkError, send, type PendingTxn } from "../../lib/queue";
import { useRefData } from "../../lib/useRef";
import type { Transaction, TxnType } from "../../lib/types";

export default function RecordTxn() {
  const { type: t } = useParams();
  const type: TxnType = t === "expense" ? "Expense" : "Income";
  const nav = useNavigate();
  const { businesses, categories, methods, loading } = useRefData();
  const [businessId, setBusinessId] = useState(() => localStorage.getItem("la_last_biz") || "");
  const [categoryId, setCategoryId] = useState("");
  const [description, setDescription] = useState("");
  const [methodId, setMethodId] = useState(() => localStorage.getItem("la_last_pm") || "");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState<"form" | "confirm" | "done">("form");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ref?: string; queued?: boolean } | null>(null);
  // one key per form: double taps and retries can never create a second record
  const clientKey = useRef(newKey());

  const cats = useMemo(() => categories.filter((c) => c.type === type), [categories, type]);
  const biz = businesses.find((b) => b.id === businessId);
  const cat = cats.find((c) => c.id === categoryId);
  const pm = methods.find((m) => m.id === methodId);
  const amt = Number(amount);

  function review(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!biz) return setErr("Choose the business.");
    if (!cat) return setErr("Choose a category.");
    if (!pm) return setErr("Choose how the money was paid.");
    if (!(amt > 0)) return setErr("Enter an amount greater than zero.");
    setStep("confirm");
  }

  async function submit() {
    if (busy || !biz || !cat || !pm) return;
    setBusy(true); setErr(null);
    const fix = await getFix(6000);
    const item: PendingTxn = {
      client_key: clientKey.current, business_id: biz.id, business_name: biz.name, type,
      category_id: cat.id, category_name: cat.name, description: description.trim(),
      payment_method_id: pm.id, payment_method_name: pm.name, amount: Math.round(amt * 100) / 100,
      device_recorded_at: new Date().toISOString(),
      latitude: fix?.latitude ?? null, longitude: fix?.longitude ?? null, gps_accuracy_m: fix?.accuracy ?? null,
    };
    localStorage.setItem("la_last_biz", biz.id); localStorage.setItem("la_last_pm", pm.id);
    try {
      const saved: Transaction = await send(item);
      setResult({ ref: saved.reference }); setStep("done");
    } catch (e) {
      if (isNetworkError(e)) { enqueue(item); setResult({ queued: true }); setStep("done"); }
      else { setErr((e as Error).message); setStep("form"); }
    } finally { setBusy(false); }
  }

  function another() {
    clientKey.current = newKey();
    setCategoryId(""); setDescription(""); setAmount(""); setResult(null); setStep("form");
  }

  const color = type === "Income" ? "var(--income)" : "var(--expense)";

  if (step === "done") return (
    <>
      <TopBar back="/" />
      <div className="page center">
        <div className="big-tick">✓</div>
        {result?.queued
          ? <div className="alert warn">No internet. Saved on this phone and will send automatically when you are back online.</div>
          : <div className="alert ok">{type} of {cedi(amt)} recorded for {biz?.name}.</div>}
        {result?.ref ? <p>Reference <b>{result.ref}</b></p> : null}
        <button className="btn block" onClick={another}>Record another {type.toLowerCase()}</button>
        <Link className="btn block secondary" to="/">Done</Link>
      </div>
    </>
  );

  if (step === "confirm") return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1 style={{ color }}>Confirm {type.toLowerCase()}</h1>
        <div className="card">
          <dl className="summary" style={{ margin: 0 }}>
            <dt>Business</dt><dd>{biz?.name}</dd>
            <dt>Category</dt><dd>{cat?.name}</dd>
            {description.trim() ? <><dt>Description</dt><dd>{description.trim()}</dd></> : null}
            <dt>Payment method</dt><dd>{pm?.name}</dd>
            <dt>Amount</dt><dd style={{ fontSize: 26, color }}>{cedi(amt)}</dd>
          </dl>
        </div>
        <p className="muted">After you submit, this record cannot be changed or deleted. If it is wrong, request a correction from My Transactions.</p>
        <ErrorBox msg={err} />
        <button className="btn block" style={{ background: color }} onClick={submit} disabled={busy}>{busy ? "Submitting…" : `Submit ${type.toLowerCase()}`}</button>
        <button className="btn block secondary" onClick={() => setStep("form")} disabled={busy}>Edit</button>
      </div>
    </>
  );

  return (
    <>
      <TopBar back="/" />
      <form className="page" onSubmit={review}>
        <h1 style={{ color }}>Record {type.toLowerCase()}</h1>
        {loading && !businesses.length ? <p className="muted">Loading…</p> : null}
        <label>Business</label>
        <div className="chips">
          {businesses.map((b) => <button type="button" key={b.id} className={"chip" + (b.id === businessId ? " on" : "")} onClick={() => setBusinessId(b.id)}>{b.name}</button>)}
        </div>
        <label htmlFor="cat">Category</label>
        <select id="cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required>
          <option value="">Choose…</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <label htmlFor="amt">Amount (GH₵)</label>
        <input id="amt" className="amount" inputMode="decimal" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required />
        <label>Payment method</label>
        <div className="chips">
          {methods.map((m) => <button type="button" key={m.id} className={"chip" + (m.id === methodId ? " on" : "")} onClick={() => setMethodId(m.id)}>{m.name}</button>)}
        </div>
        <label htmlFor="desc">Description (optional)</label>
        <input id="desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder="e.g. sales for the day" />
        <ErrorBox msg={err} />
        <button className="btn block" style={{ background: color }}>Review</button>
      </form>
    </>
  );
}
