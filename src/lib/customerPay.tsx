import { useEffect, useRef, useState } from "react";
import { cedi, newKey } from "./format";
import { supabase } from "./supabase";
import { useRefData } from "./useRef";
import type { Customer } from "./customers";

export interface OwedItem { kind: "project" | "debt" | "delivery"; item_id: string; label: string; detail: string | null; total: number; paid: number; remaining: number }

/**
 * What a customer owes (project work, debts, delivered orders not yet paid), with a button to take a payment
 * against each. The payment is saved as income linked to the customer and lowers that balance straight away.
 */
export function CustomerBalance({ customer, onPaid, compact }: { customer: Pick<Customer, "id" | "name">; onPaid?: (msg: string) => void; compact?: boolean }) {
  const [items, setItems] = useState<OwedItem[] | null>(null);
  const [open, setOpen] = useState<OwedItem | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = () => supabase.rpc("customer_balance", { p_customer: customer.id }).then(({ data }) => setItems((data as OwedItem[]) ?? []));
  useEffect(() => { setItems(null); setMsg(null); void load(); }, [customer.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items) return null;
  if (!items.length) return msg ? <div className="alert ok">{msg}</div> : compact ? null : <p className="muted">{customer.name} doesn't owe anything.</p>;
  const total = items.reduce((a, i) => a + +i.remaining, 0);
  return (
    <div className="owed-box">
      {msg ? <div className="alert ok">{msg}</div> : null}
      <div className="owed-head"><b>{customer.name} owes {cedi(total)}</b></div>
      {items.map((i) => (
        <div key={i.item_id} className="owed-item">
          <div><b>{i.label}</b>{i.detail ? <div className="muted" style={{ fontSize: 12 }}>{i.detail}</div> : null}
            {i.kind !== "delivery" ? <div className="muted" style={{ fontSize: 12 }}>{cedi(i.total)} · paid {cedi(i.paid)}</div> : null}</div>
          <div style={{ textAlign: "right" }}><b style={{ color: "#b3261e" }}>{cedi(i.remaining)}</b><br />
            {open?.item_id === i.item_id ? null : <button type="button" className="btn small" onClick={() => setOpen(i)}>Receive payment</button>}</div>
          {open?.item_id === i.item_id ? <PayForm customer={customer} item={i} onCancel={() => setOpen(null)}
            onDone={(m) => { setOpen(null); setMsg(m); onPaid?.(m); void load(); }} /> : null}
        </div>
      ))}
    </div>
  );
}

function PayForm({ customer, item, onCancel, onDone }: { customer: Pick<Customer, "id" | "name">; item: OwedItem; onCancel: () => void; onDone: (m: string) => void }) {
  const { methods } = useRefData();
  const [amount, setAmount] = useState(String(+item.remaining)); const [method, setMethod] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const key = useRef(newKey());
  const full = item.kind === "delivery";
  async function save() {
    setErr(null);
    if (!(+amount > 0)) return setErr("Enter the amount paid.");
    if (+amount > +item.remaining + 0.005) return setErr(`That is more than the ${cedi(item.remaining)} owed.`);
    if (!method) return setErr("Choose how they paid.");
    setBusy(true);
    const { data, error } = await supabase.rpc("receive_customer_payment", { p_customer: customer.id, p_kind: item.kind, p_item_id: item.item_id, p_amount: +amount, p_payment_method_id: method, p_client_key: key.current, p_note: null });
    setBusy(false);
    if (error) return setErr(error.message);
    const left = Math.max(0, +item.remaining - +amount);
    onDone(`${cedi(+amount)} received from ${customer.name} for ${item.label} (${(data as { reference?: string })?.reference ?? "saved"}). ${left > 0.004 ? `${cedi(left)} still owed on it.` : "That is now fully paid."}`);
  }
  return (
    <div className="owed-pay">
      <label>Amount paid (GH₵)</label>
      <input type="number" inputMode="decimal" min="0.01" step="0.01" max={+item.remaining} value={amount} onChange={(e) => setAmount(e.target.value)} readOnly={full} />
      {full ? <p className="muted" style={{ fontSize: 12, margin: "4px 0 0" }}>Delivery orders are paid in full.</p> : null}
      <label>Paid by</label>
      <div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (m.id === method ? " on" : "")} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div>
      {err ? <div className="alert error" style={{ marginTop: 8 }}>{err}</div> : null}
      <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
        <button type="button" className="btn small" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save payment"}</button>
        <button type="button" className="btn small secondary" onClick={onCancel}>Cancel</button>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>This goes into the books as income under your name for today, so count it in today's cash-up.</p>
    </div>
  );
}
