import { useState } from "react";
import { ErrorBox, Modal } from "../components";
import { cedi, dateOnly, newKey } from "./format";
import { supabase } from "./supabase";
import { useRefData } from "./useRef";
import { ReceiptActions, type Receipt } from "./receipt";

export interface WifiSub { id: string; name: string; phone: string | null; location: string | null; plan: string | null; monthly_fee: number; start_date: string; paid_until: string | null; active: boolean; note: string | null }

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const days = (a: string, b: string) => Math.round((new Date(b + "T12:00:00Z").getTime() - new Date(a + "T12:00:00Z").getTime()) / 864e5);

/** Payment status of a subscriber today. */
export function subStatus(s: WifiSub): { cls: string; label: string; unpaid: boolean; dueSoon: boolean } {
  const t = today();
  if (!s.active) return { cls: "", label: "Stopped", unpaid: false, dueSoon: false };
  if (!s.paid_until || s.paid_until < t) {
    const since = s.paid_until ? days(s.paid_until, t) : days(s.start_date, t) + 1;
    return { cls: "bad", label: s.paid_until ? `Unpaid ${since} day${since === 1 ? "" : "s"}` : "Not paid yet", unpaid: true, dueSoon: false };
  }
  const left = days(t, s.paid_until);
  if (left <= 3) return { cls: "warn", label: left === 0 ? "Due today" : `Due in ${left} day${left === 1 ? "" : "s"}`, unpaid: false, dueSoon: true };
  return { cls: "ok", label: `Paid to ${dateOnly(s.paid_until)}`, unpaid: false, dueSoon: false };
}

export function TakePayment({ s, onClose, onDone }: { s: WifiSub; onClose: () => void; onDone: (m: string) => void }) {
  const { methods } = useRefData();
  const [months, setMonths] = useState(1); const [amount, setAmount] = useState(String(+s.monthly_fee));
  const [method, setMethod] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [key] = useState(newKey()); const [done, setDone] = useState<{ msg: string; receipt: Receipt } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc("record_wifi_payment", { p_client_key: key, p_subscriber_id: s.id, p_months: months, p_payment_method_id: method, p_amount: +amount });
    setBusy(false);
    if (error) return setErr(error.message);
    const r = data as { reference: string; paid_until: string };
    const pmName = methods.find((m) => m.id === method)?.name ?? null;
    setDone({ msg: `${s.name} paid ${cedi(+amount)}. Now paid to ${dateOnly(r.paid_until)}. Recorded as LeoNet Wifi income (${r.reference}).`,
      receipt: { reference: r.reference, at: new Date().toISOString(), business: "LeoNet Wifi", customer: s.name, phone: s.phone, method: pmName,
        lines: [{ name: `Wifi subscription${s.plan ? ` (${s.plan})` : ""}, ${months} month${months > 1 ? "s" : ""}`, qty: 1, price: +amount, total: +amount }], total: +amount,
        note: `Paid up to ${dateOnly(r.paid_until)}.` } });
  }
  if (done) return (
    <Modal title="Payment saved" onClose={() => onDone(done.msg)}>
      <div className="alert ok">{done.msg}</div>
      <ReceiptActions receipt={done.receipt} />
      <button className="btn block secondary" style={{ marginTop: 12 }} onClick={() => onDone(done.msg)}>Done</button>
    </Modal>
  );
  return (
    <Modal title={`Take payment: ${s.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <p className="muted" style={{ marginTop: 0 }}>{s.plan ? `${s.plan} · ` : ""}{cedi(s.monthly_fee)} a month · {subStatus(s).label}</p>
        <div className="row">
          <div><label>Months</label><select value={months} onChange={(e) => { const m = +e.target.value; setMonths(m); setAmount(String(+s.monthly_fee * m)); }}>{[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{m}</option>)}</select></div>
          <div><label>Amount received (GH₵)</label><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required /></div>
        </div>
        <label>Paid by</label>
        <div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (method === m.id ? " on" : "")} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div>
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy || !method} style={{ marginTop: 12 }}>{busy ? "Saving…" : "Save payment"}</button>
      </form>
    </Modal>
  );
}
