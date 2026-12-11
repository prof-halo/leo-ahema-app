import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ErrorBox, TopBar } from "../../components";
import { cedi, newKey } from "../../lib/format";
import { getFix } from "../../lib/location";
import { enqueue, isNetworkError, send, type PendingTxn } from "../../lib/queue";
import { useRefData } from "../../lib/useRef";
import type { PriceItem, Transaction, TxnType } from "../../lib/types";
import { ReceiptActions, receiptFromTxn } from "../../lib/receipt";
import { supabase } from "../../lib/supabase";
import { BalanceMatch, checkAgainst, payAgainst, type OpenItem } from "../../lib/balanceMatch";
import { AmountDue, checkDue, CustomerFields, emptyCust, PROJECT_CATEGORY, resolveCustomer, type CustState } from "../../lib/customerFields";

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
  const [result, setResult] = useState<{ ref?: string; queued?: boolean; txn?: Transaction } | null>(null);
  const [prices, setPrices] = useState<PriceItem[]>([]); const [qty, setQty] = useState<Record<string, number>>({});
  const [cs, setCs] = useState<CustState>(emptyCust()); const [match, setMatch] = useState<OpenItem | null>(null); const [due, setDue] = useState("");
  useEffect(() => {
    if (type !== "Income") return;
    supabase.from("price_items").select("*, stock_items(name, unit)").eq("active", true).order("sort_order").order("name").then(({ data }) => setPrices((data as PriceItem[]) ?? []));
  }, [type]);
  // one key per form: double taps and retries can never create a second record
  const clientKey = useRef(newKey());

  const cats = useMemo(() => categories.filter((c) => c.type === type), [categories, type]);
  const biz = businesses.find((b) => b.id === businessId);
  const cat = cats.find((c) => c.id === categoryId);
  const pm = methods.find((m) => m.id === methodId);
  const bizPrices = prices.filter((p) => p.business_id === businessId);
  const lines = bizPrices.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({ p, q: qty[p.id], total: Math.round(qty[p.id] * p.price * 100) / 100 }));
  const fromList = lines.length > 0;
  const listTotal = Math.round(lines.reduce((a, l) => a + l.total, 0) * 100) / 100;
  const amt = fromList ? listTotal : Number(amount);
  const setQ = (id: string, n: number) => setQty({ ...qty, [id]: Math.max(0, Math.round(n * 100) / 100) });
  // The category follows the biggest line, so the books stay right without staff choosing it.
  useEffect(() => { if (fromList) { const top = [...lines].sort((a, b) => b.total - a.total)[0]; if (top.p.category_id !== categoryId) setCategoryId(top.p.category_id); } }, [fromList, listTotal]); // eslint-disable-line react-hooks/exhaustive-deps
  const isProject = type === "Income" && !fromList && cat?.name === PROJECT_CATEGORY;
  useEffect(() => { if (!isProject && (cs.project || cs.isNew)) setCs(emptyCust()); }, [isProject]); // eslint-disable-line react-hooks/exhaustive-deps
  const useMatch = type === "Income" && !fromList && !isProject;
  const showDue = useMatch && !match;
  const dueAmt = showDue && Number(due) > 0 ? Math.round(Number(due) * 100) / 100 : 0;
  const owesAfter = dueAmt > 0 ? Math.max(0, Math.round((dueAmt - amt) * 100) / 100) : 0;
  const autoDesc = lines.map((l) => `${l.q} x ${l.p.name}`).join(", ");

  function review(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!biz) return setErr("Choose the business.");
    if (!cat) return setErr("Choose a category.");
    if (!pm) return setErr("Choose how the money was paid.");
    if (!(amt > 0)) return setErr("Enter an amount greater than zero.");
    if (cs.project && amt > +cs.project.remaining + 0.005) return setErr(`${cs.project.name} only owes ${cedi(cs.project.remaining)} on ${cs.project.project_code}.`);
    if (useMatch && match) { const bad = checkAgainst(match, amt); if (bad) return setErr(bad); }
    if (cs.phone.trim() && !cs.name.trim()) return setErr("Add the customer's name as well as the phone number, or clear the phone number.");
    if (showDue) { const bad = checkDue(due, amt, cs); if (bad) return setErr(bad); }
    setStep("confirm");
  }

  async function submit() {
    if (busy || !biz || !cat || !pm) return;
    setBusy(true); setErr(null);
    localStorage.setItem("la_last_biz", biz.id); localStorage.setItem("la_last_pm", pm.id);
    // Paying off project work: goes against that project so the balance drops.
    if (cs.project) {
      const { data, error } = await supabase.rpc("receive_customer_payment", { p_customer: cs.project.customer_id, p_kind: "project", p_item_id: cs.project.project_id, p_amount: Math.round(amt * 100) / 100, p_payment_method_id: pm.id, p_client_key: clientKey.current, p_note: description.trim() || null });
      setBusy(false);
      if (error) { setErr(error.message); setStep("form"); return; }
      setResult({ ref: (data as Transaction).reference, txn: data as Transaction }); setStep("done"); return;
    }
    if (useMatch && match) {
      try { const r = await payAgainst(match, { amount: amt, methodId: pm.id, key: clientKey.current, note: description.trim(), direction: "owed_to_us" }); setResult({ ref: r.txn?.reference, txn: r.txn ?? undefined }); setStep("done"); }
      catch (e) { setErr((e as Error).message); setStep("form"); }
      finally { setBusy(false); }
      return;
    }
    let who: { customer_id?: string; customer_name?: string } = {};
    try { who = await resolveCustomer(cs); } catch (e) { setBusy(false); setErr((e as Error).message); setStep("form"); return; }
    const fix = await getFix(6000);
    const item: PendingTxn = {
      client_key: clientKey.current, business_id: biz.id, business_name: biz.name, type,
      category_id: cat.id, category_name: cat.name, description: (description.trim() || autoDesc).slice(0, 200),
      payment_method_id: pm.id, payment_method_name: pm.name, amount: Math.round(amt * 100) / 100,
      device_recorded_at: new Date().toISOString(),
      latitude: fix?.latitude ?? null, longitude: fix?.longitude ?? null, gps_accuracy_m: fix?.accuracy ?? null,
      ...(fromList ? { items: lines.map((l) => ({ id: l.p.id, qty: l.q })) } : {}), ...(who.customer_name ? { customer_name: who.customer_name } : {}), ...(who.customer_id ? { customer_id: who.customer_id } : {}),
      ...(owesAfter > 0 ? { amount_due: dueAmt, customer_phone: cs.phone.trim() || undefined } : {}),
    };
    try {
      const saved: Transaction = await send(item);
      setResult({ ref: saved.reference, txn: saved }); setStep("done");
    } catch (e) {
      if (isNetworkError(e)) { enqueue(item); setResult({ queued: true }); setStep("done"); }
      else { setErr((e as Error).message); setStep("form"); }
    } finally { setBusy(false); }
  }

  function another() {
    clientKey.current = newKey();
    setCategoryId(""); setDescription(""); setAmount(""); setResult(null); setQty({}); setCs(emptyCust()); setMatch(null); setDue(""); setStep("form");
  }

  const color = type === "Income" ? "var(--income)" : "var(--expense)";

  if (step === "done") return (
    <>
      <TopBar back="/" />
      <div className="page center">
        <div className="big-tick">✓</div>
        {result?.queued
          ? <div className="alert warn">No internet. Saved on this phone and will send automatically when you are back online. You can send the receipt from My Transactions once it has gone.</div>
          : result?.txn?.status === "pending_approval"
            ? <div className="alert warn">This expense of {cedi(amt)} is above the limit, so it has been sent to the CEO for approval. It counts once approved. You'll get a notice either way.</div>
            : <div className="alert ok">{type} of {cedi(amt)} recorded for {biz?.name}.{owesAfter > 0 ? ` ${cs.name.trim()} still owes ${cedi(owesAfter)}; it is saved under Debts and on their customer record.` : ""}</div>}
        {result?.ref ? <p>Reference <b>{result.ref}</b></p> : null}
        {result?.txn && type === "Income" && result.txn.status !== "pending_approval" ? <div className="card" style={{ textAlign: "left" }}><h2 style={{ fontSize: 16, margin: 0 }}>Customer receipt</h2><ReceiptActions receipt={receiptFromTxn(result.txn)} /></div> : null}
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
            {fromList ? <><dt>Items</dt><dd>{lines.map((l) => <div key={l.p.id}>{l.q} × {l.p.name} = {cedi(l.total)}</div>)}</dd></> : null}
            {description.trim() || autoDesc ? <><dt>Description</dt><dd>{description.trim() || autoDesc}</dd></> : null}
            {cs.name.trim() ? <><dt>Customer</dt><dd>{cs.name.trim()}{cs.phone.trim() ? ` · ${cs.phone.trim()}` : ""}{useMatch && match ? <div className="muted">Pays towards {match.label}: {cedi(match.remaining)} owed, {cedi(Math.max(0, +match.remaining - amt))} left after this</div> : null}{cs.project ? <div className="muted">Pays towards {cs.project.project_code}: {cedi(cs.project.remaining)} owed, {cedi(Math.max(0, +cs.project.remaining - amt))} left after this</div> : null}</dd></> : null}
            <dt>Payment method</dt><dd>{pm?.name}</dd>
            {owesAfter > 0 ? <><dt>Amount due</dt><dd>{cedi(dueAmt)} <span className="muted">· {cedi(owesAfter)} still owed after this</span></dd></> : null}
            <dt>{owesAfter > 0 ? "Amount paid now" : "Amount"}</dt><dd style={{ fontSize: 26, color }}>{cedi(amt)}</dd>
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
        {type === "Income" && bizPrices.length ? (
          <div className="card" style={{ marginTop: 10 }}>
            <h2 style={{ fontSize: 15, margin: "0 0 4px" }}>Pick from the price list</h2>
            <p className="muted" style={{ margin: 0, fontSize: 13 }}>Tap + for each item. The total is worked out for you. For anything not on the list, leave these at 0 and type the amount below.</p>
            {bizPrices.map((p) => <div key={p.id} className="pl-item"><div className="nm"><b>{p.name}</b><div className="muted" style={{ fontSize: 13 }}>{cedi(p.price)}{p.unit !== "each" ? ` per ${p.unit}` : " each"}{p.stock_items && p.stock_qty ? ` · takes ${+p.stock_qty} ${p.stock_items.unit} off stock` : ""}</div></div>
              <div className="qty"><button type="button" aria-label={`Less ${p.name}`} onClick={() => setQ(p.id, (qty[p.id] ?? 0) - 1)}>−</button>
                <input type="number" inputMode="decimal" min="0" step="any" value={qty[p.id] ? String(qty[p.id]) : ""} placeholder="0" onChange={(e) => setQ(p.id, +e.target.value || 0)} aria-label={`How many ${p.name}`} />
                <button type="button" aria-label={`More ${p.name}`} onClick={() => setQ(p.id, (qty[p.id] ?? 0) + 1)}>+</button></div></div>)}
            {fromList ? <div className="pl-total"><span>Total</span><span>{cedi(listTotal)}</span></div> : null}
          </div>) : null}
        <label htmlFor="cat">Category</label>
        <select id="cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)} required disabled={fromList}>
          <option value="">Choose…</option>
          {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        {type === "Income" ? <CustomerFields value={cs} onChange={setCs} projectMode={isProject} onPickProject={(p) => { if (p) setAmount(String(+p.remaining)); }} /> : null}
        {useMatch ? <BalanceMatch direction="owed_to_us" name={cs.name} phone={cs.phone} value={match} onChange={(i) => { setMatch(i); if (i) setAmount(String(+i.remaining)); }} /> : null}
        {showDue ? <AmountDue value={due} onChange={setDue} paid={Number(amount) || 0} /> : null}
        <label htmlFor="amt">{showDue && due.trim() ? "Amount paid now (GH₵)" : "Amount (GH₵)"}</label>
        {fromList ? <input id="amt" className="amount" value={listTotal.toFixed(2)} readOnly aria-readonly="true" />
          : <input id="amt" className="amount" inputMode="decimal" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" required />}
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
