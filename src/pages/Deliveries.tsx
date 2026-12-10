import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorBox, Modal, TopBar } from "../components";
import { CustomerPicker, whatsappLink, type Customer } from "../lib/customers";
import { cedi, dateOnly, dateTime, newKey } from "../lib/format";
import { supabase } from "../lib/supabase";
import { useRefData } from "../lib/useRef";
import type { PriceItem } from "../lib/types";

export interface DeliveryOrder {
  id: string; reference: string; business_id: string; business_name: string; customer_id: string | null; customer_name: string; phone: string | null; address: string | null;
  items: { id: string; name: string; unit: string; qty: number; price: number; total: number }[]; amount: number; deliver_on: string | null;
  status: "pending" | "delivered" | "paid" | "cancelled"; note: string | null; created_by_name: string | null; created_at: string;
  delivered_at: string | null; delivered_by_name: string | null; paid_at: string | null; paid_by_name: string | null; transaction_id: string | null;
  cancelled_at: string | null; cancel_reason: string | null;
}
type Tab = "pending" | "unpaid" | "done" | "cancelled";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const stage = (o: DeliveryOrder): [string, string] =>
  o.status === "cancelled" ? ["", "Cancelled"] : o.delivered_at && o.paid_at ? ["ok", "Delivered & paid"] : o.delivered_at ? ["warn", "Delivered, not paid"] : o.paid_at ? ["teal", "Paid, to deliver"] : ["bad", "Pending"];

/** Ahema Aqua delivery orders, for staff and the CEO: pending → delivered → paid. Stock leaves when delivered; the payment goes into the books. */
export default function Deliveries({ owner = false }: { owner?: boolean }) {
  const { businesses } = useRefData();
  const [rows, setRows] = useState<DeliveryOrder[]>([]); const [tab, setTab] = useState<Tab>("pending");
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [adding, setAdding] = useState(false); const [pay, setPay] = useState<{ o: DeliveryOrder; deliver: boolean } | null>(null); const [cancel, setCancel] = useState<DeliveryOrder | null>(null);
  const load = () => supabase.from("delivery_orders").select("*").order("deliver_on", { ascending: true }).order("created_at", { ascending: false }).limit(300)
    .then(({ data, error }) => (error ? setErr(error.message) : setRows(data as DeliveryOrder[])));
  useEffect(() => { void load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, []);
  const groups: Record<Tab, DeliveryOrder[]> = {
    pending: rows.filter((o) => o.status !== "cancelled" && !o.delivered_at),
    unpaid: rows.filter((o) => o.status === "delivered"),
    done: rows.filter((o) => o.status === "paid" && o.delivered_at).sort((a, b) => (b.paid_at ?? "").localeCompare(a.paid_at ?? "")),
    cancelled: rows.filter((o) => o.status === "cancelled"),
  };
  const owedTotal = groups.unpaid.reduce((a, o) => a + +o.amount, 0);
  const dueToday = groups.pending.filter((o) => (o.deliver_on ?? today()) <= today()).length;

  async function deliver(o: DeliveryOrder) {
    if (!confirm(`Mark ${o.reference} for ${o.customer_name} as delivered? The stock will be taken off.`)) return;
    setErr(null);
    const { error } = await supabase.rpc("deliver_order", { p_id: o.id });
    if (error) setErr(error.message); else { setMsg(`${o.reference} delivered. Mark it paid when the money comes in.`); void load(); }
  }

  const body = (
    <>
      <div className="row"><h1>Delivery orders</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setAdding(true)}>New order</button></div></div>
      <p className="muted">Shops and customers who order water for delivery. Mark each order delivered when it arrives (stock comes off then) and paid when the money is received (it goes into the books as a sale).</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="kpis">
        <div className="kpi"><div className="k">To deliver</div><div className="v">{groups.pending.length}</div><div className="s">{dueToday} due today or late</div></div>
        <div className="kpi"><div className="k">Delivered, not paid</div><div className="v" style={{ color: owedTotal ? "#b3261e" : undefined }}>{cedi(owedTotal)}</div><div className="s">{groups.unpaid.length} order(s)</div></div>
        <div className="kpi"><div className="k">Completed</div><div className="v">{groups.done.length}</div><div className="s">delivered and paid</div></div>
      </div>
      <div className="dash-filters" style={{ marginTop: 0 }}><div className="period">
        <button className={tab === "pending" ? "on" : ""} onClick={() => setTab("pending")}>To deliver ({groups.pending.length})</button>
        <button className={tab === "unpaid" ? "on" : ""} onClick={() => setTab("unpaid")}>Not paid ({groups.unpaid.length})</button>
        <button className={tab === "done" ? "on" : ""} onClick={() => setTab("done")}>Completed</button>
        <button className={tab === "cancelled" ? "on" : ""} onClick={() => setTab("cancelled")}>Cancelled</button>
      </div></div>
      <div className="del-list">
        {groups[tab].map((o) => { const [cls, label] = stage(o); const late = !o.delivered_at && o.status !== "cancelled" && (o.deliver_on ?? today()) < today(); const wa = whatsappLink(o.phone); return (
          <div key={o.id} className="card del-card">
            <div className="del-top">
              <div><b>{o.customer_name}</b> <span className="muted">· {o.reference}</span>
                <div className="muted" style={{ fontSize: 13 }}>{o.address ?? ""}{o.phone ? <>{o.address ? " · " : ""}<a href={`tel:${o.phone}`}>{o.phone}</a></> : null}</div></div>
              <div style={{ textAlign: "right" }}><b style={{ fontSize: 18 }}>{cedi(o.amount)}</b><br /><span className={"badge " + cls}>{label}</span></div>
            </div>
            <div className="del-items">{o.items.map((l) => <span key={l.id}>{+l.qty} × {l.name}</span>)}</div>
            <div className="muted" style={{ fontSize: 13 }}>
              {o.status === "cancelled" ? <>Cancelled {dateTime(o.cancelled_at)}: {o.cancel_reason}</> : <>
                {o.delivered_at ? <>Delivered {dateTime(o.delivered_at)} by {o.delivered_by_name}. </> : <span style={late ? { color: "#b3261e", fontWeight: 600 } : undefined}>Deliver {o.deliver_on === today() ? "today" : dateOnly(o.deliver_on)}{late ? " (late)" : ""}. </span>}
                {o.paid_at ? <>Paid {dateTime(o.paid_at)} ({o.paid_by_name}). </> : null}
                Ordered {dateTime(o.created_at)} by {o.created_by_name}.{o.note ? ` Note: ${o.note}` : ""}</>}
            </div>
            {o.status !== "cancelled" && !(o.delivered_at && o.paid_at) ? <div className="del-actions">
              {!o.delivered_at && !o.paid_at ? <button className="btn small" onClick={() => setPay({ o, deliver: true })}>Delivered &amp; paid</button> : null}
              {!o.delivered_at ? <button className="btn small secondary" onClick={() => deliver(o)}>Delivered (not paid yet)</button> : null}
              {o.delivered_at && !o.paid_at ? <button className="btn small" onClick={() => setPay({ o, deliver: false })}>Record payment</button> : null}
              {!o.delivered_at && !o.paid_at ? <button className="btn small secondary" onClick={() => setPay({ o, deliver: false })}>Paid in advance</button> : null}
              {wa ? <a className="btn small secondary" href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null}
              {owner || (!o.delivered_at && !o.paid_at) ? <button className="btn small secondary" onClick={() => setCancel(o)}>Cancel order</button> : null}
            </div> : null}
          </div>); })}
        {!groups[tab].length ? <p className="muted">Nothing here.</p> : null}
      </div>
      {adding ? <NewOrder businesses={businesses} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); setMsg(m); void load(); }} /> : null}
      {pay ? <PayOrder o={pay.o} deliverToo={pay.deliver} onClose={() => setPay(null)} onDone={(m) => { setPay(null); setMsg(m); void load(); }} /> : null}
      {cancel ? <CancelOrder o={cancel} onClose={() => setCancel(null)} onDone={(m) => { setCancel(null); setMsg(m); void load(); }} /> : null}
    </>
  );
  return owner ? <div>{body}</div> : <><TopBar back="/" /><div className="page">{body}</div></>;
}

function NewOrder({ businesses, onClose, onDone }: { businesses: { id: string; name: string }[]; onClose: () => void; onDone: (m: string) => void }) {
  const aqua = businesses.find((b) => /aqua/i.test(b.name));
  const [biz, setBiz] = useState(aqua?.id ?? businesses[0]?.id ?? "");
  const [prices, setPrices] = useState<PriceItem[]>([]); const [qty, setQty] = useState<Record<string, number>>({});
  const [cust, setCust] = useState<Customer | null>(null); const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [address, setAddress] = useState("");
  const [when, setWhen] = useState(today()); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const key = useRef(newKey());
  useEffect(() => { supabase.from("price_items").select("*").eq("active", true).order("sort_order").order("name").then(({ data }) => setPrices((data as PriceItem[]) ?? [])); }, []);
  const list = prices.filter((p) => p.business_id === biz);
  const lines = list.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({ p, q: qty[p.id] }));
  const total = useMemo(() => Math.round(lines.reduce((a, l) => a + l.q * l.p.price, 0) * 100) / 100, [lines]);
  const setQ = (id: string, n: number) => setQty({ ...qty, [id]: Math.max(0, Math.round(n * 100) / 100) });
  useEffect(() => { if (cust) { setPhone(cust.phone ?? ""); setAddress(cust.location ?? ""); } }, [cust]);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    if (!cust && !name.trim()) return setErr("Choose or type the customer.");
    if (!lines.length) return setErr("Add at least one item.");
    setBusy(true);
    const { data, error } = await supabase.rpc("create_delivery", {
      p_client_key: key.current, p_business_id: biz, p_customer_id: cust?.id ?? null, p_customer_name: cust?.name ?? name.trim(), p_phone: phone || null,
      p_address: address || null, p_items: lines.map((l) => ({ id: l.p.id, qty: l.q })), p_deliver_on: when, p_note: note || null,
    });
    setBusy(false);
    if (error) return setErr(error.message);
    const o = data as DeliveryOrder;
    onDone(`Order ${o.reference} saved for ${o.customer_name} (${cedi(o.amount)}). The team has been told.`);
  }
  return (
    <Modal title="New delivery order" onClose={onClose}>
      <form onSubmit={save}>
        {businesses.length > 1 ? <><label>Business</label><div className="chips">{businesses.map((b) => <button type="button" key={b.id} className={"chip" + (b.id === biz ? " on" : "")} onClick={() => { setBiz(b.id); setQty({}); }}>{b.name}</button>)}</div></> : null}
        <CustomerPicker value={cust} onChange={setCust} name={name} onName={setName} kind="shop" label="Customer or shop" />
        <div className="row"><div><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></div><div><label>Deliver on</label><input type="date" value={when} min={today()} onChange={(e) => setWhen(e.target.value)} /></div></div>
        <label>Where to deliver</label><input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="e.g. Kejetia, shop 14" />
        <label>Items</label>
        {list.length ? list.map((p) => <div key={p.id} className="pl-item"><div className="nm"><b>{p.name}</b><div className="muted" style={{ fontSize: 13 }}>{cedi(p.price)} {p.unit !== "each" ? `per ${p.unit}` : "each"}</div></div>
          <div className="qty"><button type="button" aria-label={`Less ${p.name}`} onClick={() => setQ(p.id, (qty[p.id] ?? 0) - 1)}>−</button>
            <input type="number" inputMode="decimal" min="0" step="any" value={qty[p.id] ? String(qty[p.id]) : ""} placeholder="0" onChange={(e) => setQ(p.id, +e.target.value || 0)} aria-label={`How many ${p.name}`} />
            <button type="button" aria-label={`More ${p.name}`} onClick={() => setQ(p.id, (qty[p.id] ?? 0) + 1)}>+</button></div></div>)
          : <p className="muted">No price list items for this business yet. The CEO adds them under Price list.</p>}
        {lines.length ? <div className="pl-total"><span>Total</span><span>{cedi(total)}</span></div> : null}
        <label>Note (optional)</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. call before coming" />
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy} style={{ marginTop: 12 }}>{busy ? "Saving…" : "Save order"}</button>
      </form>
    </Modal>
  );
}

function PayOrder({ o, deliverToo, onClose, onDone }: { o: DeliveryOrder; deliverToo: boolean; onClose: () => void; onDone: (m: string) => void }) {
  const { methods } = useRefData();
  const [method, setMethod] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const key = useRef(newKey());
  async function save() {
    if (!method) return setErr("Choose how they paid.");
    setBusy(true); setErr(null);
    if (deliverToo) { const r = await supabase.rpc("deliver_order", { p_id: o.id }); if (r.error) { setBusy(false); return setErr(r.error.message); } }
    const { error } = await supabase.rpc("pay_delivery", { p_id: o.id, p_payment_method_id: method, p_client_key: key.current });
    setBusy(false);
    if (error) setErr(error.message); else onDone(`${o.reference}: ${cedi(o.amount)} received${deliverToo ? " and delivered" : ""}. It is in the books as a sale.`);
  }
  return (
    <Modal title={`${deliverToo ? "Delivered & paid" : "Payment"} · ${o.reference}`} onClose={onClose}>
      <div className="list-item"><span className="muted">Customer</span><b>{o.customer_name}</b></div>
      <div className="list-item"><span className="muted">Amount</span><b style={{ fontSize: 20 }}>{cedi(o.amount)}</b></div>
      <label>How did they pay?</label>
      <div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (m.id === method ? " on" : "")} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div>
      <p className="muted" style={{ fontSize: 13 }}>This records the sale under your name for today, so count it in today's cash-up.</p>
      <ErrorBox msg={err} />
      <button className="btn block" disabled={busy} onClick={save}>{busy ? "Saving…" : "Confirm payment"}</button>
    </Modal>
  );
}

function CancelOrder({ o, onClose, onDone }: { o: DeliveryOrder; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    const { error } = await supabase.rpc("cancel_delivery", { p_id: o.id, p_reason: reason });
    if (error) setErr(error.message); else onDone(`${o.reference} cancelled.${o.delivered_at ? " The stock was put back." : ""}${o.paid_at ? " The sale was cancelled in the books." : ""}`);
  }
  return (
    <Modal title={`Cancel ${o.reference}?`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>{o.customer_name} · {cedi(o.amount)}</p>
      <label>Why?</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. customer changed their mind" />
      <ErrorBox msg={err} />
      <button className="btn block" style={{ marginTop: 12, background: "var(--expense)" }} onClick={save}>Cancel order</button>
    </Modal>
  );
}
