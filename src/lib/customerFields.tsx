import { useEffect, useMemo, useState } from "react";
import { cedi } from "./format";
import { supabase } from "./supabase";
import { phoneKey, saveCustomer, useCustomers, type Customer } from "./customers";
import { CustomerBalance } from "./customerPay";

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
      {value.customer ? <CustomerBalance customer={value.customer} compact /> : null}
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
