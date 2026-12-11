// Offline queue for transactions. Each item keeps its client_key and original device time,
// so a retry can never create a duplicate (the server returns the existing row for a known key).
import { supabase } from "./supabase";
import type { Transaction, TxnType } from "./types";

export interface PendingTxn {
  client_key: string;
  business_id: string; business_name: string;
  type: TxnType;
  category_id: string; category_name: string;
  description: string;
  payment_method_id: string; payment_method_name: string;
  amount: number;
  device_recorded_at: string;
  latitude: number | null; longitude: number | null; gps_accuracy_m: number | null;
  items?: { id: string; qty: number }[]; customer_name?: string; customer_id?: string;
  amount_due?: number; customer_phone?: string; // part-payment: the full price, the rest becomes a debt
  last_error?: string;
}
const KEY = "la_pending_txns_v1";
const listeners = new Set<() => void>();

export function pending(): PendingTxn[] {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}
function save(items: PendingTxn[]) { localStorage.setItem(KEY, JSON.stringify(items)); listeners.forEach((f) => f()); }
export function onQueueChange(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }

export function enqueue(t: PendingTxn) {
  const items = pending().filter((x) => x.client_key !== t.client_key);
  items.push(t); save(items);
}

export async function send(t: PendingTxn): Promise<Transaction> {
  // submit_transaction_v2 also links the sale to a saved customer; v3 also records an unpaid balance as a debt.
  const fn = t.amount_due ? "submit_transaction_v3" : t.customer_id ? "submit_transaction_v2" : "submit_transaction";
  const { data, error } = await supabase.rpc(fn, {
    p_client_key: t.client_key, p_business_id: t.business_id, p_type: t.type, p_category_id: t.category_id,
    p_description: t.description, p_payment_method_id: t.payment_method_id, p_amount: t.amount,
    p_device_recorded_at: t.device_recorded_at, p_latitude: t.latitude, p_longitude: t.longitude, p_gps_accuracy_m: t.gps_accuracy_m,
    ...(t.items?.length ? { p_items: t.items } : {}), ...(t.customer_name ? { p_customer_name: t.customer_name } : {}), ...(t.customer_id ? { p_customer_id: t.customer_id } : {}),
    ...(t.amount_due ? { p_amount_due: t.amount_due, p_customer_phone: t.customer_phone || null } : {}),
  });
  if (error) throw error;
  return data as Transaction;
}

/** Network-type failures are retried later; validation errors are kept with their message. */
export function isNetworkError(e: unknown): boolean {
  const m = String((e as { message?: string })?.message ?? e);
  return !navigator.onLine || /fetch|network|timeout|Failed to fetch|Load failed/i.test(m);
}

let flushing = false;
export async function flush(): Promise<number> {
  if (flushing || !navigator.onLine) return 0;
  flushing = true; let sent = 0;
  try {
    for (const item of pending()) {
      try { await send(item); save(pending().filter((x) => x.client_key !== item.client_key)); sent++; }
      catch (e) {
        if (isNetworkError(e)) break;
        save(pending().map((x) => (x.client_key === item.client_key ? { ...x, last_error: (e as Error).message } : x)));
      }
    }
  } finally { flushing = false; }
  return sent;
}
export function discard(client_key: string) { save(pending().filter((x) => x.client_key !== client_key)); }

if (typeof window !== "undefined") {
  window.addEventListener("online", () => { void flush(); });
  setInterval(() => { if (pending().length) void flush(); }, 60000);
}
