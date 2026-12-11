import { useEffect, useMemo, useRef, useState } from "react";
import { ReceiptActions, receiptFromTxn } from "../../lib/receipt";
import { Link, useSearchParams } from "react-router-dom";
import { ErrorBox } from "../../components";
import { cedi, newKey } from "../../lib/format";
import { confirmed, monthLabel, monthStart, usePaidThrough, type Pay, type SalaryPayment } from "../../lib/payroll";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { Transaction, TxnType } from "../../lib/types";
import { BalanceMatch, checkAgainst, payAgainst, type OpenItem } from "../../lib/balanceMatch";
import { AmountDue, checkDue, CustomerFields, emptyCust, PROJECT_CATEGORY, resolveCustomer, type CustState } from "../../lib/customerFields";

export const SALARY_CATEGORY = "Salaries & Wages";

const months = () => {
  const out: string[] = []; const d = new Date(); d.setDate(1);
  for (let i = 0; i < 6; i++) { out.push(monthStart(d)); d.setMonth(d.getMonth() - 1); }
  return out;
};

/** Owner: record income or an expense. A "Salaries & Wages" expense is tied to an employee and month,
 *  marks that salary as paid on Payroll / My Pay and notifies the employee. */
export default function RecordEntry() {
  const [qs] = useSearchParams();
  const { businesses, categories, methods } = useRefData();
  const [type, setType] = useState<TxnType>(qs.get("type") === "income" ? "Income" : "Expense");
  const [businessId, setBusinessId] = useState(() => localStorage.getItem("la_last_biz") || "");
  const [categoryId, setCategoryId] = useState("");
  const [methodId, setMethodId] = useState(() => localStorage.getItem("la_last_pm") || "");
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [employeeId, setEmployeeId] = useState(qs.get("employee") ?? "");
  const [month, setMonth] = useState(qs.get("month") ?? monthStart());
  const [pay, setPay] = useState<Pay[] | null>(null);
  const [paid, setPaid] = useState<Record<string, number>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null); const [saved, setSaved] = useState<Transaction | null>(null);
  const key = useRef(newKey());
  const paidThrough = usePaidThrough();

  const cats = useMemo(() => categories.filter((c) => c.type === type), [categories, type]);
  const cat = cats.find((c) => c.id === categoryId);
  const isSalary = type === "Expense" && cat?.name === SALARY_CATEGORY;
  const [cs, setCs] = useState<CustState>(emptyCust());
  const [payee, setPayee] = useState(""); const [match, setMatch] = useState<OpenItem | null>(null);
  useEffect(() => { setMatch(null); }, [type]);
  const isProject = type === "Income" && cat?.name === PROJECT_CATEGORY;
  const [due, setDue] = useState("");
  const showDue = type === "Income" && !isProject && !match;
  useEffect(() => { if (!isProject && (cs.project || cs.isNew)) setCs(emptyCust()); }, [isProject]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (qs.get("employee") && !categoryId) { const c = categories.find((x) => x.name === SALARY_CATEGORY); if (c) setCategoryId(c.id); } }, [categories]);

  // For salary payments: show what is owed and already paid for that month.
  useEffect(() => {
    if (!isSalary) return;
    setPay(null);
    void supabase.rpc("payroll_month", { p_month: month, p_employee: null }).then(({ data }) => setPay((data as Pay[]) ?? []));
    void supabase.from("salary_payments").select("*").eq("month", month).eq("voided", false).then(({ data }) => {
      const m: Record<string, number> = {}; for (const r of ((data ?? []) as SalaryPayment[]).filter(confirmed)) m[r.employee_id] = (m[r.employee_id] ?? 0) + +r.amount; setPaid(m);
    });
  }, [isSalary, month]);
  const emp = pay?.find((p) => p.employee_id === employeeId);
  const before = !!paidThrough && month <= paidThrough;
  const owed = emp && !before ? Math.max(0, Math.round((+emp.net_pay - (paid[emp.employee_id] ?? 0)) * 100) / 100) : 0;
  useEffect(() => { if (isSalary && emp && !amount && owed > 0) setAmount(String(owed)); }, [emp?.employee_id, owed]);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const amt = Math.round(Number(amount) * 100) / 100;
    if (!businessId) return setErr("Choose the business.");
    if (!cat) return setErr("Choose a category.");
    if (!methodId) return setErr("Choose how the money was paid.");
    if (!(amt > 0)) return setErr("Enter an amount greater than zero.");
    if (isSalary && !employeeId) return setErr("Choose the employee who was paid.");
    if (showDue) { const bad = checkDue(due, amt, cs); if (bad) return setErr(bad); }
    const dueAmt = showDue && Number(due) > 0 ? Math.round(Number(due) * 100) / 100 : 0;
    const owesAfter = dueAmt > 0 ? Math.max(0, Math.round((dueAmt - amt) * 100) / 100) : 0;
    setBusy(true);
    localStorage.setItem("la_last_biz", businessId); localStorage.setItem("la_last_pm", methodId);
    if (isSalary) {
      const { data, error } = await supabase.rpc("record_salary_payment", { p_client_key: key.current, p_employee_id: employeeId, p_month: month, p_business_id: businessId, p_payment_method_id: methodId, p_amount: amt, p_note: description.trim() || null });
      setBusy(false);
      if (error) return setErr(error.message.includes("record_salary_payment") ? "The salary-payment update has not been added to the database yet." : error.message);
      setDone(`Salary of ${cedi(amt)} for ${monthLabel(month)} recorded for ${emp?.name ?? "the employee"} (reference ${(data as { reference: string }).reference}). It shows as paid on Payroll and on their My Pay page, and they have been notified.`);
    } else if (match && !isProject && !cs.project) {
      const bad = checkAgainst(match, amt); if (bad) { setBusy(false); return setErr(bad); }
      try {
        const r = await payAgainst(match, { amount: amt, methodId, key: key.current, note: description.trim(), businessId, categoryId: cat.id, direction: type === "Income" ? "owed_to_us" : "we_owe" });
        setBusy(false); setSaved(r.txn); setDone(r.msg);
      } catch (x) { setBusy(false); return setErr((x as Error).message); }
    } else if (cs.project) {
      if (amt > +cs.project.remaining + 0.005) { setBusy(false); return setErr(`${cs.project.name} only owes ${cedi(cs.project.remaining)} on ${cs.project.project_code}.`); }
      const { data, error } = await supabase.rpc("receive_customer_payment", { p_customer: cs.project.customer_id, p_kind: "project", p_item_id: cs.project.project_id, p_amount: amt, p_payment_method_id: methodId, p_client_key: key.current, p_note: description.trim() || null });
      setBusy(false);
      if (error) return setErr(error.message);
      const left = Math.max(0, +cs.project.remaining - amt);
      setSaved(data as Transaction); setDone(`Payment of ${cedi(amt)} from ${cs.project.name} recorded against ${cs.project.project_code} (reference ${(data as Transaction).reference}). ${left > 0.004 ? `${cedi(left)} still owed.` : "Fully paid now."}`);
    } else {
      let who: { customer_id?: string; customer_name?: string } = {};
      if (type === "Income") { try { who = await resolveCustomer(cs); } catch (x) { setBusy(false); return setErr((x as Error).message); } }
      const { data, error } = await supabase.rpc(owesAfter > 0 ? "submit_transaction_v3" : who.customer_id ? "submit_transaction_v2" : "submit_transaction", { p_client_key: key.current, p_business_id: businessId, p_type: type, p_category_id: cat.id, p_description: (type === "Expense" && payee.trim() ? `Paid to ${payee.trim()}${description.trim() ? " - " + description.trim() : ""}` : description.trim()).slice(0, 200), p_payment_method_id: methodId, p_amount: amt, p_device_recorded_at: new Date().toISOString(),
        ...(who.customer_name ? { p_customer_name: who.customer_name } : {}), ...(who.customer_id ? { p_customer_id: who.customer_id } : {}),
        ...(owesAfter > 0 ? { p_amount_due: dueAmt, p_customer_phone: cs.phone.trim() || null } : {}) });
      setBusy(false);
      if (error) return setErr(error.message);
      setSaved(data as Transaction); setDone(`${type} of ${cedi(amt)} recorded (reference ${(data as Transaction).reference}).${owesAfter > 0 ? ` ${who.customer_name ?? cs.name.trim()} still owes ${cedi(owesAfter)}; it is on Debts "Owed to us" and their customer record.` : ""}`);
    }
  }
  function again() { key.current = newKey(); setAmount(""); setDescription(""); setEmployeeId(""); setDone(null); setSaved(null); setCs(emptyCust()); setPayee(""); setMatch(null); setDue(""); }

  const color = type === "Income" ? "var(--income)" : "var(--expense)";
  if (done) return (
    <div style={{ maxWidth: 560 }}>
      <h1>Recorded</h1>
      <div className="alert ok">{done}</div>
      {saved && saved.type === "Income" ? <div className="card"><h2 style={{ fontSize: 16, margin: 0 }}>Customer receipt</h2><ReceiptActions receipt={receiptFromTxn(saved)} /></div> : null}
      <div className="row"><button className="btn" onClick={again}>Record another</button><Link className="btn secondary" to={isSalary ? "/owner/payroll" : "/owner/transactions"}>{isSalary ? "Open payroll" : "Open transactions"}</Link></div>
    </div>
  );

  return (
    <form onSubmit={submit} style={{ maxWidth: 620 }}>
      <h1>Record income or expense</h1>
      <div className="seg">
        {(["Income", "Expense"] as TxnType[]).map((t) => <button type="button" key={t} className={"seg-btn" + (type === t ? " on " + t.toLowerCase() : "")} onClick={() => { setType(t); setCategoryId(""); }}>{t}</button>)}
      </div>
      <div className="card">
        <label>Business</label>
        <div className="chips">{businesses.map((b) => <button type="button" key={b.id} className={"chip" + (b.id === businessId ? " on" : "")} onClick={() => setBusinessId(b.id)}>{b.name}</button>)}</div>
        <label htmlFor="cat">Category</label>
        <select id="cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>

        {type === "Income" ? <CustomerFields value={cs} onChange={setCs} projectMode={isProject} onPickProject={(p) => { if (p) setAmount(String(+p.remaining)); }} /> : null}
        {type === "Income" && !isProject ? <BalanceMatch direction="owed_to_us" name={cs.name} phone={cs.phone} value={match} onChange={(i) => { setMatch(i); if (i) setAmount(String(+i.remaining)); }} /> : null}
        {type === "Expense" && !isSalary ? <>
          <label htmlFor="payee">Paid to (optional)</label>
          <input id="payee" value={payee} maxLength={80} autoComplete="off" onChange={(e) => setPayee(e.target.value)} placeholder="e.g. the supplier's name" />
          <BalanceMatch direction="we_owe" name={payee} phone="" value={match} onChange={(i) => { setMatch(i); if (i) setAmount(String(+i.remaining)); }} />
        </> : null}
        {isSalary ? <div className="salary-box">
          <div className="row">
            <div><label htmlFor="emp">Employee paid</label>
              <select id="emp" value={employeeId} onChange={(e) => { setEmployeeId(e.target.value); setAmount(""); }}>
                <option value="">Choose…</option>{(pay ?? []).map((p) => <option key={p.employee_id} value={p.employee_id}>{p.name} ({p.code})</option>)}
              </select></div>
            <div><label htmlFor="mon">Salary for</label>
              <select id="mon" value={month} onChange={(e) => { setMonth(e.target.value); setAmount(""); }}>{months().map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></div>
          </div>
          {emp ? <div className="muted" style={{ marginTop: 8 }}>
            {before ? <>Salaries up to {monthLabel(paidThrough!)} were paid before the app. Only record this if it is an extra payment.</> : +emp.salary ? <>Pay {month === monthStart() ? "so far" : "for the month"}: <b>{cedi(emp.net_pay)}</b> · already paid: <b>{cedi(paid[emp.employee_id] ?? 0)}</b> · still to pay: <b>{cedi(owed)}</b></> : <>No salary is set for {emp.name} yet (Dashboard › Staff salaries).</>}
          </div> : null}
        </div> : null}

        {showDue ? <AmountDue value={due} onChange={setDue} paid={Number(amount) || 0} /> : null}
        <label htmlFor="amt">{showDue && due.trim() ? "Amount paid now (GH₵)" : "Amount (GH₵)"}</label>
        <input id="amt" className="amount" inputMode="decimal" type="number" step="0.01" min="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" style={{ color }} />
        <label>Payment method</label>
        <div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (m.id === methodId ? " on" : "")} onClick={() => setMethodId(m.id)}>{m.name}</button>)}</div>
        <label htmlFor="desc">{isSalary ? "Note (optional)" : "Description (optional)"}</label>
        <input id="desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={200} placeholder={isSalary ? "e.g. part payment" : "e.g. sales for the day"} />
        <ErrorBox msg={err} />
        <button className="btn block" style={{ background: color }} disabled={busy}>{busy ? "Saving…" : isSalary ? "Record salary payment" : `Record ${type.toLowerCase()}`}</button>
      </div>
    </form>
  );
}
