import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";

export interface Customer {
  id: string; name: string; phone: string | null; kind: "individual" | "shop"; business_id: string | null;
  location: string | null; note: string | null; active: boolean; employee_id?: string | null; created_by_name: string | null; created_at: string;
}

const CACHE = "la_customers_v1";
/** All active customers, cached on the phone so the picker also works offline. */
export function useCustomers() {
  const [list, setList] = useState<Customer[]>(() => { try { return JSON.parse(localStorage.getItem(CACHE) || "[]"); } catch { return []; } });
  const [v, setV] = useState(0);
  useEffect(() => {
    supabase.from("customers").select("*").eq("active", true).order("name").then(({ data, error }) => {
      if (!error && data) { setList(data as Customer[]); localStorage.setItem(CACHE, JSON.stringify(data)); }
    });
  }, [v]);
  return { customers: list, reload: () => setV((x) => x + 1) };
}

export const phoneKey = (p: string | null | undefined) => (p ?? "").replace(/\D/g, "").slice(-9);
/** wa.me link for a Ghana number (0XX… becomes 233XX…). */
export const whatsappLink = (p: string | null | undefined, text?: string) => {
  const k = phoneKey(p); if (k.length < 9) return null;
  return `https://wa.me/233${k}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
};

export async function saveCustomer(c: { id?: string | null; name: string; phone?: string | null; kind?: string; business_id?: string | null; location?: string | null; note?: string | null; active?: boolean }) {
  const { data, error } = await supabase.rpc("save_customer", {
    p_id: c.id ?? null, p_name: c.name, p_phone: c.phone || null, p_kind: c.kind ?? "individual", p_business_id: c.business_id || null,
    p_location: c.location || null, p_note: c.note || null, p_active: c.active ?? true,
  });
  if (error) throw error;
  return data as Customer;
}

/**
 * Pick a saved customer by name or phone, or add a new one on the spot.
 * `value` is the chosen customer (or null). Typing a name without saving still works: onName gets the text.
 */
export function CustomerPicker({ value, onChange, name, onName, kind = "individual", label = "Customer (optional)" }: {
  value: Customer | null; onChange: (c: Customer | null) => void; name?: string; onName?: (s: string) => void; kind?: "individual" | "shop"; label?: string;
}) {
  const { customers, reload } = useCustomers();
  const [q, setQ] = useState(name ?? "");
  const [phone, setPhone] = useState(""); const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const matches = useMemo(() => {
    const s = q.trim().toLowerCase(); const d = q.replace(/\D/g, "");
    if (!s) return [];
    return customers.filter((c) => c.name.toLowerCase().includes(s) || (d.length >= 3 && phoneKey(c.phone).includes(d.replace(/^0/, "")))).slice(0, 6);
  }, [q, customers]);

  if (value) return (
    <div>
      <label>{label}</label>
      <div className="cust-chosen">
        <div><b>{value.name}</b>{value.phone ? <span className="muted"> · {value.phone}</span> : null}</div>
        <button type="button" className="btn small secondary" onClick={() => { onChange(null); setQ(""); onName?.(""); }}>Change</button>
      </div>
    </div>
  );

  async function add() {
    setErr(null);
    if (!q.trim()) return setErr("Type the name first.");
    setBusy(true);
    try { const c = await saveCustomer({ name: q.trim(), phone, kind }); reload(); onChange(c); setAdding(false); setPhone(""); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }

  return (
    <div className="cust-picker">
      <label>{label}</label>
      <input value={q} onChange={(e) => { setQ(e.target.value); onName?.(e.target.value); }} placeholder="Type a name or phone number" maxLength={80} autoComplete="off" />
      {matches.length ? <div className="cust-list">{matches.map((c) => (
        <button type="button" key={c.id} onClick={() => { onChange(c); onName?.(c.name); }}>
          <b>{c.name}</b> <span className="muted">{c.phone ?? ""}{c.location ? ` · ${c.location}` : ""}</span>
        </button>))}</div> : null}
      {q.trim() && !adding ? <button type="button" className="link-btn" onClick={() => setAdding(true)}>+ Save “{q.trim()}” as a {kind === "shop" ? "customer shop" : "regular customer"}</button> : null}
      {adding ? <div className="cust-add">
        <label>Phone number</label>
        <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="e.g. 024 123 4567" />
        {err ? <div className="alert error">{err}</div> : null}
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button type="button" className="btn small" disabled={busy} onClick={add}>{busy ? "Saving…" : "Save customer"}</button>
          <button type="button" className="btn small secondary" onClick={() => setAdding(false)}>Cancel</button>
        </div>
      </div> : null}
    </div>
  );
}
