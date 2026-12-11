import { useEffect, useMemo, useState } from "react";
import { cedi } from "./format";
import { supabase } from "./supabase";
import { phoneKey, saveCustomer, useCustomers, type Customer } from "./customers";

export const PROJECT_CATEGORY = "Project Writing";
export interface ProjectDebtor { customer_id: string; name: string; phone: string | null; project_id: string; project_code: string; topic: string | null; amount_charged: number; paid: number; remaining: number; employee_name: string | null }
export interface CustState { name: string; phone: string; customer: Customer | null; project: ProjectDebtor | null; isNew: boolean }
export const emptyCust = (): CustState => ({ name: "", phone: "", customer: null, project: null, isNew: false });

/**
 * Customer name + phone on the income screen (both optional).
 * For project work it lists the project customers who still owe, with the balance, plus a "new customer" option.
 */
export function CustomerFields({ value, onChange, projectMode, onPickProject }: {
  value: CustState; onChange: (v: CustState) => void; projectMode: boolean; onPickProject?: (p: ProjectDebtor | null) => void;
}) {
  const { customers } = useCustomers();
  const [debtors, setDebtors] = useState<ProjectDebtor[] | null>(null);
  const [focus, setFocus] = useState(false);
  useEffect(() => { if (projectMode) void supabase.rpc("project_debtors").then(({ data }) => setDebtors((data as ProjectDebtor[]) ?? [])); }, [projectMode]);
  const set = (p: Partial<CustState>) => onChange({ ...value, ...p });
  const matches = useMemo(() => {
    if (value.customer) return [];
    const s = value.name.trim().toLowerCase(); const d = phoneKey(value.phone);
    if (s.length < 2 && d.length < 4) return [];
    return customers.filter((c) => (s.length >= 2 && c.name.toLowerCase().includes(s)) || (d.length >= 4 && phoneKey(c.phone).includes(d))).slice(0, 5);
  }, [value.name, value.phone, value.customer, customers]);
  const pickCustomer = (c: Customer) => set({ customer: c, name: c.name, phone: c.phone ?? "" });

  const nameAndPhone = (
    <>
      <div className="row">
        <div><label htmlFor="cname">Customer name (optional)</label>
          <input id="cname" value={value.name} maxLength={80} autoComplete="off" onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 200)}
            onChange={(e) => set({ name: e.target.value, customer: null })} placeholder="e.g. Kwame Mensah" /></div>
        <div><label htmlFor="cphone">Customer phone (optional)</label>
          <input id="cphone" value={value.phone} inputMode="tel" autoComplete="off" onFocus={() => setFocus(true)} onBlur={() => setTimeout(() => setFocus(false), 200)}
            onChange={(e) => set({ phone: e.target.value, customer: value.customer && phoneKey(e.target.value) === phoneKey(value.customer.phone) ? value.customer : null })} placeholder="e.g. 024 123 4567" /></div>
      </div>
      {focus && matches.length ? <div className="cust-list">{matches.map((c) => (
        <button type="button" key={c.id} onMouseDown={(e) => e.preventDefault()} onClick={() => pickCustomer(c)}>
          <b>{c.name}</b> <span className="muted">{c.phone ?? ""}{c.location ? ` · ${c.location}` : ""}</span></button>))}</div> : null}
      {value.customer ? <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>Saved customer ✓</p>
        : value.name.trim() ? <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>New customer: they'll be added to the customer list when you submit.</p> : null}
    </>
  );

  if (!projectMode) return (
    <div className="cust-fields">
      {nameAndPhone}
    </div>
  );

  return (
    <div className="cust-fields card" style={{ marginTop: 10 }}>
      <h2 style={{ fontSize: 15, margin: "0 0 4px" }}>Project work customer</h2>
      <p className="muted" style={{ margin: "0 0 8px", fontSize: 13 }}>Choose who is paying. The amount they still owe is filled in, and the payment comes off their balance.</p>
      {debtors === null ? <p className="muted">Loading…</p> : null}
      {debtors?.map((d) => (
        <label key={d.project_id} className={"proj-opt" + (value.project?.project_id === d.project_id ? " on" : "")}>
          <input type="radio" name="projcust" checked={value.project?.project_id === d.project_id}
            onChange={() => { onChange({ ...emptyCust(), project: d, name: d.name, phone: d.phone ?? "" }); onPickProject?.(d); }} />
          <span className="po-main"><b>{d.name}</b> <span className="muted">· {d.project_code}{d.employee_name ? ` · ${d.employee_name}` : ""}</span>
            <span className="muted po-sub">Charged {cedi(d.amount_charged)} · paid {cedi(d.paid)}</span></span>
          <b className="po-owe">owes {cedi(d.remaining)}</b>
        </label>
      ))}
      {debtors && !debtors.length ? <p className="muted">No project customers owe anything right now.</p> : null}
      <label className={"proj-opt" + (value.isNew ? " on" : "")}>
        <input type="radio" name="projcust" checked={value.isNew} onChange={() => { onChange({ ...emptyCust(), isNew: true }); onPickProject?.(null); }} />
        <span className="po-main"><b>+ New customer</b><span className="muted po-sub">Someone not on the list yet</span></span>
      </label>
      {value.isNew ? <div style={{ marginTop: 6 }}>{nameAndPhone}</div> : null}
      {value.project || value.isNew ? <button type="button" className="link-btn" onClick={() => { onChange(emptyCust()); onPickProject?.(null); }}>Clear choice</button> : null}
    </div>
  );
}

/** Turns what was typed into a saved customer (new ones are added, a known phone number is matched). */
export async function resolveCustomer(v: CustState): Promise<{ customer_id?: string; customer_name?: string }> {
  if (v.customer) return { customer_id: v.customer.id, customer_name: v.customer.name };
  const name = v.name.trim(); const phone = v.phone.trim();
  if (!name && !phone) return {};
  if (!name) throw new Error("Add the customer's name as well as the phone number, or clear the phone number.");
  try { const c = await saveCustomer({ name, phone: phone || null }); return { customer_id: c.id, customer_name: c.name }; }
  catch (e) {
    const m = (e as Error).message ?? "";
    if (/fetch|network|Failed|Load failed/i.test(m) || !navigator.onLine) return { customer_name: name }; // offline: keep the name on the sale
    throw e;
  }
}

/** Optional full price on Record income. When the customer pays less, the rest is saved as what they owe. */
export function AmountDue({ value, onChange, paid }: { value: string; onChange: (v: string) => void; paid: number }) {
  const due = Number(value); const left = due > 0 && paid > 0 ? Math.round((due - paid) * 100) / 100 : 0;
  return (
    <>
      <label htmlFor="due">Amount due, full price (optional)</label>
      <input id="due" inputMode="decimal" type="number" step="0.01" min="0" value={value} onChange={(e) => onChange(e.target.value)} placeholder="Leave empty if paid in full" />
      {left > 0.004 ? <p className="muted" style={{ fontSize: 13, margin: "4px 0 0" }}>Part-payment: <b>{cedi(left)}</b> will be recorded as still owed by this customer (Debts and Customers).</p> : null}
    </>
  );
}

/** Checks a part-payment. Returns an error message or null. */
export function checkDue(dueText: string, paid: number, cs: CustState) {
  if (!dueText.trim()) return null;
  const due = Number(dueText);
  if (!(due > 0)) return "Enter the amount due, or leave it empty.";
  if (paid > due + 0.005) return `The amount paid (${cedi(paid)}) is more than the amount due (${cedi(due)}).`;
  if (due - paid > 0.004 && !cs.name.trim() && !cs.customer) return `Add the customer's name (and phone if you have it) so the ${cedi(due - paid)} they still owe is recorded against them.`;
  return null;
}
