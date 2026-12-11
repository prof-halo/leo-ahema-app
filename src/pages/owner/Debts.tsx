import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly, newKey } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import { CustomerPicker, useCustomers, type Customer } from "../../lib/customers";
import { CustomerBalance } from "../../lib/customerPay";
import { Link } from "react-router-dom";

interface Other { source: "project" | "delivery" | "owner_loan"; item_id: string; customer_id: string | null; party: string; phone: string | null; description: string; business_name: string | null; amount: number; paid: number; outstanding: number; since: string | null; employee_name: string | null }
const SOURCE: Record<Other["source"], [string, string, string]> = {
  project: ["teal", "Project work", "/owner/projects"], delivery: ["warn", "Delivery order", "/owner/deliveries"], owner_loan: ["", "Shareholder loan", "/owner/owners"],
};

interface Debt { id: string; direction: "owed_to_us" | "we_owe"; business_id: string | null; party: string; phone: string | null; description: string | null; amount: number; paid: number; start_date: string; due_date: string | null; status: "open" | "settled" | "written_off"; note: string | null; customer_id?: string | null }
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

/** Who owes the business money (debtors) and who the business owes (creditors). */
export default function Debts() {
  const { businesses } = useRefData();
  const [dir, setDir] = useState<Debt["direction"]>("owed_to_us");
  const [rows, setRows] = useState<Debt[]>([]); const [showDone, setShowDone] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<Debt> | null>(null); const [pay, setPay] = useState<Debt | null>(null);
  const [others, setOthers] = useState<Other[]>([]); const [payFor, setPayFor] = useState<Other | null>(null);
  const loadOthers = () => supabase.rpc("other_debtors").then(({ data }) => setOthers((data as Other[]) ?? []));
  useEffect(() => { void loadOthers(); }, []);
  const load = () => supabase.from("debts").select("*").order("due_date", { nullsFirst: false }).then(({ data, error }) => (error ? setErr(error.message) : setRows(data as Debt[])));
  useEffect(() => { void load(); }, []);
  const [by, setBy] = useState<Record<string, string>>({});
  useEffect(() => { void supabase.rpc("debt_recorders").then(({ data }) => setBy(Object.fromEntries(((data as { debt_id: string; recorded_by: string | null }[]) ?? []).filter((x) => x.recorded_by).map((x) => [x.debt_id, x.recorded_by as string])))); }, [rows.length]);
  const open = (d: Debt["direction"]) => rows.filter((r) => r.direction === d && r.status === "open");
  const left = (r: Debt) => +r.amount - +r.paid;
  const othersTotal = others.reduce((a, o) => a + +o.outstanding, 0);
  const total = (d: Debt["direction"]) => open(d).reduce((a, r) => a + left(r), 0) + (d === "owed_to_us" ? othersTotal : 0);
  const overdue = (d: Debt["direction"]) => open(d).filter((r) => r.due_date && r.due_date < today());
  const shown = rows.filter((r) => r.direction === dir && (showDone || r.status === "open"));
  const bizName = (id: string | null) => businesses.find((b) => b.id === id)?.name ?? "";
  return (
    <div>
      <div className="row"><h1>Debtors &amp; creditors</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setEdit({ direction: dir, start_date: today() })}>Add {dir === "owed_to_us" ? "debtor" : "creditor"}</button></div></div>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(190px,1fr))", gap: 10, marginBottom: 14 }}>
        <div className="kpi"><div className="k">Owed to us</div><div className="v" style={{ color: "#11713f" }}>{cedi(total("owed_to_us"))}</div><div className="s">{open("owed_to_us").length + others.length} open · {overdue("owed_to_us").length} overdue</div></div>
        <div className="kpi"><div className="k">We owe</div><div className="v" style={{ color: "#b3261e" }}>{cedi(total("we_owe"))}</div><div className="s">{open("we_owe").length} open · {overdue("we_owe").length} overdue</div></div>
        <div className="kpi"><div className="k">Net position</div><div className="v">{cedi(total("owed_to_us") - total("we_owe"))}</div><div className="s">owed to us minus what we owe</div></div>
      </div>
      <div className="dash-filters" style={{ marginTop: 0 }}>
        <div className="period"><button className={dir === "owed_to_us" ? "on" : ""} onClick={() => setDir("owed_to_us")}>Owed to us (debtors)</button><button className={dir === "we_owe" ? "on" : ""} onClick={() => setDir("we_owe")}>We owe (creditors)</button></div>
        <label style={{ margin: "0 0 0 auto", display: "flex", gap: 6, alignItems: "center", fontWeight: 500 }}><input type="checkbox" style={{ width: "auto" }} checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show settled</label>
      </div>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>{dir === "owed_to_us" ? "Who owes us" : "Who we owe"}</th><th>For</th><th>Business</th><th className="num">Amount</th><th className="num">Outstanding</th><th>Due</th><th></th></tr></thead>
        <tbody>{shown.map((r) => { const late = r.status === "open" && r.due_date && r.due_date < today(); return <tr key={r.id} style={r.status !== "open" ? { opacity: .55 } : undefined}>
          <td><b>{r.party}</b>{r.phone ? <div className="muted"><a href={`tel:${r.phone}`}>{r.phone}</a></div> : null}{by[r.id] ? <div className="muted" style={{ fontSize: 12 }}>Recorded by: {by[r.id]}</div> : null}</td><td>{r.description}</td><td>{bizName(r.business_id)}</td>
          <td className="num">{cedi(r.amount)}</td><td className="num"><b>{cedi(left(r))}</b></td>
          <td>{r.status === "settled" ? <span className="badge ok">Settled</span> : r.status === "written_off" ? <span className="badge">Written off</span> : r.due_date ? <span className={"badge " + (late ? "bad" : "")}>{late ? "Overdue " : ""}{dateOnly(r.due_date)}</span> : <span className="muted">no date</span>}</td>
          <td style={{ whiteSpace: "nowrap" }}>{r.status === "open" ? <button className="btn small" onClick={() => setPay(r)}>Record payment</button> : null} <button className="btn small secondary" onClick={() => setEdit(r)}>Edit</button></td></tr>; })}
          {!shown.length ? <tr><td colSpan={7} className="muted">Nothing here.</td></tr> : null}</tbody>
      </table></div>
      {dir === "owed_to_us" ? <>
        <h2 style={{ fontSize: 17, marginTop: 18 }}>Also owed to us <span className="muted" style={{ fontWeight: 400, fontSize: 14 }}>· from project work, deliveries and shareholder loans ({cedi(othersTotal)})</span></h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>These come straight from their own pages. A payment recorded on Record income (or Record expense for what we owe) with their name comes off here by itself.</p>
        <div className="table-wrap"><table className="data">
          <thead><tr><th>Who owes us</th><th>For</th><th>Business</th><th className="num">Amount</th><th className="num">Paid</th><th className="num">Outstanding</th><th></th></tr></thead>
          <tbody>{others.map((o) => <tr key={o.source + o.item_id}>
            <td><b>{o.party}</b> <span className={"badge " + SOURCE[o.source][0]}>{SOURCE[o.source][1]}</span>{o.phone ? <div className="muted"><a href={`tel:${o.phone}`}>{o.phone}</a></div> : null}{o.employee_name ? <div className="muted" style={{ fontSize: 12 }}>Recorded by: {o.employee_name}</div> : null}</td>
            <td>{o.description}{o.since ? <div className="muted" style={{ fontSize: 12 }}>since {dateOnly(o.since)}</div> : null}</td><td>{o.business_name}</td>
            <td className="num">{cedi(o.amount)}</td><td className="num">{cedi(o.paid)}</td><td className="num"><b>{cedi(o.outstanding)}</b></td>
            <td style={{ whiteSpace: "nowrap" }}>{o.customer_id && o.source !== "owner_loan" ? <button className="btn small" onClick={() => setPayFor(o)}>Record payment</button> : null} <Link className="btn small secondary" to={SOURCE[o.source][2]}>Open</Link></td></tr>)}
            {!others.length ? <tr><td colSpan={7} className="muted">Nothing owed from project work, deliveries or shareholder loans.</td></tr> : null}</tbody>
        </table></div>
      </> : null}
      <p className="muted" style={{ fontSize: 13 }}>Staff see the "Owed to us" list (who owes, how much is left, who recorded it) on their Debtors page. They don't see what we owe, shareholder loans or your notes. Each morning you get one reminder of debts that are overdue or due within 2 days.</p>
      {edit ? <EditDebt d={edit} businesses={businesses} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void load(); }} /> : null}
      {payFor && payFor.customer_id ? <Modal title={`Payment from ${payFor.party}`} onClose={() => setPayFor(null)}>
        <CustomerBalance customer={{ id: payFor.customer_id, name: payFor.party }} onPaid={(m) => { setMsg(m); void loadOthers(); }} />
      </Modal> : null}
      {pay ? <PayDebt d={pay} onClose={() => setPay(null)} onDone={(m) => { setPay(null); setMsg(m); void load(); }} /> : null}
    </div>
  );
}

function EditDebt({ d, businesses, onClose, onDone }: { d: Partial<Debt>; businesses: { id: string; name: string }[]; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ party: d.party ?? "", phone: d.phone ?? "", description: d.description ?? "", business_id: d.business_id ?? "", amount: String(d.amount ?? ""), start_date: d.start_date ?? today(), due_date: d.due_date ?? "", status: d.status ?? "open", note: d.note ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const { customers } = useCustomers();
  const [cust, setCust] = useState<Customer | null>(null);
  useEffect(() => { if (d.customer_id && !cust) setCust(customers.find((c) => c.id === d.customer_id) ?? null); }, [customers.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { direction: d.direction, party: v.party.trim(), phone: v.phone || null, description: v.description || null, business_id: v.business_id || null, amount: +v.amount, start_date: v.start_date, due_date: v.due_date || null, status: v.status, note: v.note || null, ...(d.direction === "owed_to_us" ? { customer_id: cust?.id ?? null } : {}) };
    const { error } = d.id ? await supabase.from("debts").update(row).eq("id", d.id) : await supabase.from("debts").insert(row);
    if (error) setErr(error.message); else onDone();
  }
  const them = d.direction === "owed_to_us";
  return (
    <Modal title={d.id ? `Edit ${d.party}` : them ? "Add someone who owes us" : "Add someone we owe"} onClose={onClose}>
      <form onSubmit={save}>
        {them ? <CustomerPicker value={cust} onChange={(c) => { setCust(c); if (c) setV({ ...v, party: c.name, phone: c.phone ?? v.phone }); }} label="Link to a saved customer (optional)" /> : null}
        <div className="row"><div><label>{them ? "Customer / person" : "Supplier / person"}</label><input value={v.party} onChange={set("party")} required /></div><div><label>Phone</label><input value={v.phone} onChange={set("phone")} inputMode="tel" /></div></div>
        <label>What for</label><input value={v.description} onChange={set("description")} placeholder={them ? "e.g. 2 boxes of sachet water on credit" : "e.g. Toner supplied on credit"} />
        <div className="row"><div><label>Business</label><select value={v.business_id} onChange={set("business_id")}><option value="">—</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div><label>Amount (GH₵)</label><input type="number" min="0.01" step="0.01" value={v.amount} onChange={set("amount")} required /></div></div>
        <div className="row"><div><label>Date</label><input type="date" value={v.start_date} onChange={set("start_date")} /></div><div><label>Due date</label><input type="date" value={v.due_date} onChange={set("due_date")} /></div></div>
        {d.id ? <><label>Status</label><select value={v.status} onChange={set("status")}><option value="open">Open</option><option value="settled">Settled</option><option value="written_off">Written off</option></select></> : null}
        <label>Note</label><input value={v.note} onChange={set("note")} />
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Save</button>
      </form>
    </Modal>
  );
}

function PayDebt({ d, onClose, onDone }: { d: Debt; onClose: () => void; onDone: (m: string) => void }) {
  const { businesses, categories, methods } = useRefData();
  const them = d.direction === "owed_to_us";
  const outstanding = +d.amount - +d.paid;
  const [amount, setAmount] = useState(String(outstanding)); const [record, setRecord] = useState(false);
  const [biz, setBiz] = useState(d.business_id ?? ""); const [cat, setCat] = useState(""); const [method, setMethod] = useState(""); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null); const [key] = useState(newKey());
  const cats = categories.filter((c) => c.type === (them ? "Income" : "Expense"));
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const { error } = await supabase.rpc("pay_debt", { p_debt_id: d.id, p_amount: +amount, p_record: record, p_client_key: key, p_business_id: record ? biz : null, p_category_id: record ? cat : null, p_payment_method_id: record ? method || null : null, p_note: note || null });
    if (error) setErr(error.message); else onDone(`${cedi(+amount)} recorded for ${d.party}.${record ? ` Also saved as ${them ? "income" : "an expense"}.` : ""}`);
  }
  return (
    <Modal title={`${them ? "Payment from" : "Payment to"} ${d.party}`} onClose={onClose}>
      <form onSubmit={save}>
        <p className="muted" style={{ marginTop: 0 }}>Outstanding: <b>{cedi(outstanding)}</b></p>
        <label>Amount paid (GH₵)</label><input type="number" min="0.01" max={outstanding} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required />
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={record} onChange={(e) => setRecord(e.target.checked)} /> Also record it as {them ? "income" : "an expense"} now</label>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Tick this only if the original {them ? "sale" : "purchase"} was not already recorded, so it isn't counted twice.</p>
        {record ? <>
          <div className="row"><div><label>Business</label><select value={biz} onChange={(e) => setBiz(e.target.value)} required><option value="">Choose…</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
            <div><label>Category</label><select value={cat} onChange={(e) => setCat(e.target.value)} required><option value="">Choose…</option>{cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div></div>
          <label>Paid by</label><div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (method === m.id ? " on" : "")} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div>
        </> : null}
        <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} />
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Save payment</button>
      </form>
    </Modal>
  );
}
