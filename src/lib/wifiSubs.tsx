import { useState } from "react";
import { ErrorBox, Modal } from "../components";
import { cedi, dateOnly, newKey } from "./format";
import { supabase } from "./supabase";
import { useRefData } from "./useRef";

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
  const [key] = useState(newKey());
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const { data, error } = await supabase.rpc("record_wifi_payment", { p_client_key: key, p_subscriber_id: s.id, p_months: months, p_payment_method_id: method, p_amount: +amount });
    setBusy(false);
    if (error) return setErr(error.message);
    const r = data as { reference: string; paid_until: string };
    onDone(`${s.name} paid ${cedi(+amount)}. Now paid to ${dateOnly(r.paid_until)}. Recorded as LeoNet Wifi income (${r.reference}).`);
  }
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
