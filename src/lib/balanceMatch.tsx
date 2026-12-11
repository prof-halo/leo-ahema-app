import { useEffect, useMemo, useState } from "react";
import { cedi } from "./format";
import { supabase } from "./supabase";
import { phoneKey } from "./customers";

export interface OpenItem { source: "project" | "debt" | "delivery" | "owner_loan"; item_id: string; customer_id: string | null; party: string; phone: string | null; label: string; business_id: string | null; total: number; paid: number; remaining: number }
export type Direction = "owed_to_us" | "we_owe";

/** Finds open balances whose name or phone matches what was typed. */
function matchItems(items: OpenItem[], name: string, phone: string) {
  const words = name.trim().toLowerCase().split(/\s+/).filter((w) => w.length >= 2);
  const d = phoneKey(phone);
  if (!words.length && d.length < 4) return [];
  return items.filter((i) => {
    const p = i.party.toLowerCase();
    return (words.length > 0 && words.every((w) => p.includes(w))) || (d.length >= 4 && phoneKey(i.phone).includes(d));
  });
}

/**
 * On Record income / Record expense: when the name typed belongs to someone who owes us (or whom we owe),
 * offer to put this money against that balance, so Debtors & creditors, Customers and Projects all update.
 */
export function BalanceMatch({ direction, name, phone, value, onChange }: {
  direction: Direction; name: string; phone: string; value: OpenItem | null; onChange: (i: OpenItem | null) => void;
}) {
  const [items, setItems] = useState<OpenItem[]>([]);
  useEffect(() => { void supabase.rpc("open_balances", { p_direction: direction }).then(({ data }) => setItems((data as OpenItem[]) ?? [])); }, [direction]);
  const found = useMemo(() => matchItems(items, name, phone), [items, name, phone]);
  useEffect(() => { if (value && !found.some((f) => f.item_id === value.item_id)) onChange(null); }, [found]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!found.length) return null;
  const owe = direction === "owed_to_us";
  return (
    <div className="cust-fields card" style={{ marginTop: 10 }}>
      <h2 style={{ fontSize: 15, margin: "0 0 4px" }}>{owe ? "Is this paying off what they owe?" : "Is this paying someone we owe?"}</h2>
      <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>{owe ? "Choose the balance and it comes off what they owe everywhere: Debtors & creditors, Customers and Projects."
        : "Choose the balance and it comes off what we owe on Debtors & creditors."}</p>
      {found.map((i) => (
        <label key={i.source + i.item_id} className={"proj-opt" + (value?.item_id === i.item_id ? " on" : "")}>
          <input type="radio" name={"bal-" + direction} checked={value?.item_id === i.item_id} onChange={() => onChange(i)} />
          <span className="po-main"><b>{i.party}</b> <span className="muted">· {i.label}</span>
            <span className="muted po-sub">{cedi(i.total)} · paid {cedi(i.paid)}</span></span>
          <b className="po-owe">{owe ? "owes" : "we owe"} {cedi(i.remaining)}</b>
        </label>
      ))}
      <label className={"proj-opt" + (!value ? " on" : "")}>
        <input type="radio" name={"bal-" + direction} checked={!value} onChange={() => onChange(null)} />
        <span className="po-main"><b>No</b><span className="muted po-sub">{owe ? "This is a new sale, not a repayment" : "This is a separate expense"}</span></span>
      </label>
      {value?.source === "owner_loan" ? <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>A shareholder paying back a loan is not income, so it is saved on Owners &amp; capital and does not change profit.</p> : null}
      {value?.source === "delivery" ? <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>Delivery orders are paid in full.</p> : null}
    </div>
  );
}

/** Checks the amount against the chosen balance. Returns an error message or null. */
export function checkAgainst(i: OpenItem, amt: number) {
  if (amt > +i.remaining + 0.005) return `Only ${cedi(i.remaining)} is outstanding on ${i.party}'s ${i.label.toLowerCase()}.`;
  if (i.source === "delivery" && Math.abs(amt - +i.remaining) > 0.005) return `Delivery orders are paid in full (${cedi(i.remaining)}).`;
  return null;
}

/** Saves the payment against the chosen balance. Returns the saved transaction (if any) and a message. */
export async function payAgainst(i: OpenItem, o: { amount: number; methodId: string; key: string; note: string; businessId?: string; categoryId?: string; direction: Direction }) {
  const amt = Math.round(o.amount * 100) / 100;
  const left = Math.max(0, +i.remaining - amt);
  const tail = left > 0.004 ? `${cedi(left)} still outstanding.` : "Fully settled now.";
  if (o.direction === "we_owe") {
    const { error } = await supabase.rpc("pay_debt", { p_debt_id: i.item_id, p_amount: amt, p_record: true, p_client_key: o.key, p_business_id: o.businessId ?? null, p_category_id: o.categoryId ?? null, p_payment_method_id: o.methodId, p_note: o.note || null });
    if (error) throw new Error(error.message);
    return { txn: null, msg: `${cedi(amt)} paid to ${i.party} and recorded as an expense. ${tail}` };
  }
  if (i.source === "owner_loan") {
    const { error } = await supabase.from("owner_drawings").insert({ owner_id: i.item_id, paid_on: new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }), kind: "loan_repayment", amount: amt, note: o.note || "Recorded from Record income" });
    if (error) throw new Error(error.message);
    return { txn: null, msg: `${cedi(amt)} loan repayment from ${i.party} saved on Owners & capital (not counted as income). ${tail}` };
  }
  const { data, error } = await supabase.rpc("receive_customer_payment", { p_customer: i.customer_id, p_kind: i.source, p_item_id: i.item_id, p_amount: amt, p_payment_method_id: o.methodId, p_client_key: o.key, p_note: o.note || null });
  if (error) throw new Error(error.message);
  return { txn: data as import("./types").Transaction, msg: `${cedi(amt)} from ${i.party} recorded against ${i.label} (reference ${(data as { reference: string }).reference}). ${tail}` };
}
