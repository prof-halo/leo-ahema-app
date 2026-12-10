import { useEffect, useMemo, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { saveCustomer, whatsappLink, type Customer } from "../../lib/customers";
import { CustomerBalance } from "../../lib/customerPay";
import { cedi, dateOnly } from "../../lib/format";
import { saveFile } from "../../lib/saveFile";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { Transaction } from "../../lib/types";

interface Sum { customer_id: string; purchases: number; spent: number; last_purchase: string | null; first_purchase: string | null; owed: number; orders: number }
interface Proj { customer_id: string; project_id: string; project_code: string; topic: string | null; amount_charged: number; paid: number; remaining: number; employee_name: string | null }
type Sort = "spent" | "recent" | "owed" | "name" | "lapsed";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const daysSince = (d: string | null) => (d ? Math.round((Date.parse(today()) - Date.parse(d)) / 864e5) : null);

/** CEO: regular customers, what they buy, what they owe, and who has stopped coming. */
export default function Customers() {
  const { businesses } = useRefData();
  const [rows, setRows] = useState<Customer[]>([]); const [sums, setSums] = useState<Record<string, Sum>>({});
  const [q, setQ] = useState(""); const [sort, setSort] = useState<Sort>("spent"); const [biz, setBiz] = useState("");
  const [edit, setEdit] = useState<Partial<Customer> | null>(null); const [open, setOpen] = useState<Customer | null>(null);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [staff, setStaff] = useState<Record<string, string>>({}); const [projects, setProjects] = useState<Proj[]>([]);
  useEffect(() => { supabase.from("profiles").select("id,full_name").eq("role", "employee").eq("active", true).order("full_name").then(({ data }) => setStaff(Object.fromEntries(((data as { id: string; full_name: string }[]) ?? []).map((p) => [p.id, p.full_name])))); }, []);
  const load = () => {
    supabase.rpc("customer_projects").then(({ data }) => setProjects((data as Proj[]) ?? []));
    supabase.from("customers").select("*").eq("active", true).order("name").then(({ data, error }) => (error ? setErr(error.message) : setRows(data as Customer[])));
    supabase.rpc("customer_summary").then(({ data }) => setSums(Object.fromEntries(((data as Sum[]) ?? []).map((s) => [s.customer_id, s]))));
  };
  useEffect(() => { load(); }, []);
  const s = (c: Customer) => sums[c.id] ?? { customer_id: c.id, purchases: 0, spent: 0, last_purchase: null, first_purchase: null, owed: 0, orders: 0 };
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase(); const d = q.replace(/\D/g, "");
    let xs = rows.filter((c) => (!t || c.name.toLowerCase().includes(t) || (d.length >= 3 && (c.phone ?? "").replace(/\D/g, "").includes(d))) && (!biz || c.business_id === biz));
    if (sort === "lapsed") xs = xs.filter((c) => s(c).purchases >= 2 && (daysSince(s(c).last_purchase) ?? 0) > 30);
    const by: Record<Sort, (a: Customer, b: Customer) => number> = {
      spent: (a, b) => +s(b).spent - +s(a).spent, recent: (a, b) => (s(b).last_purchase ?? "").localeCompare(s(a).last_purchase ?? ""),
      owed: (a, b) => +s(b).owed - +s(a).owed, name: (a, b) => a.name.localeCompare(b.name), lapsed: (a, b) => (s(a).last_purchase ?? "").localeCompare(s(b).last_purchase ?? ""),
    };
    return [...xs].sort(by[sort]);
  }, [rows, sums, q, sort, biz]); // eslint-disable-line react-hooks/exhaustive-deps
  const totalOwed = rows.reduce((a, c) => a + +s(c).owed, 0);
  const repeat = rows.filter((c) => s(c).purchases >= 2).length;
  const month = today().slice(0, 7);
  const newThisMonth = rows.filter((c) => c.created_at.slice(0, 7) === month).length;
  const lapsed = rows.filter((c) => s(c).purchases >= 2 && (daysSince(s(c).last_purchase) ?? 0) > 30).length;

  async function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [["Name", "Phone", "Type", "Location", "Purchases", "Total spent", "Last purchase", "Owes"].join(",")]
      .concat(shown.map((c) => [c.name, c.phone, c.kind, c.location, s(c).purchases, (+s(c).spent).toFixed(2), s(c).last_purchase, (+s(c).owed).toFixed(2)].map(esc).join(",")));
    await saveFile(new Blob([lines.join("\n")], { type: "text/csv" }), `LeoAhema_customers_${today()}.csv`);
  }
  async function copyNumbers() {
    const nums = shown.map((c) => c.phone).filter(Boolean).join(", ");
    try { await navigator.clipboard.writeText(nums); setMsg(`Copied ${shown.filter((c) => c.phone).length} phone numbers. Paste them into a WhatsApp broadcast list to send a promo.`); }
    catch { setMsg(nums); }
  }

  return (
    <div>
      <div className="row"><h1>Customers</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setEdit({ kind: "individual" })}>Add customer</button></div></div>
      <p className="muted">Staff can pick or add a customer when they record a sale or a delivery order. Each customer's purchases, delivery orders, project work and debts are linked here.</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="kpis">
        <div className="kpi"><div className="k">Customers</div><div className="v">{rows.length}</div><div className="s">{newThisMonth} new this month</div></div>
        <div className="kpi"><div className="k">Repeat customers</div><div className="v">{repeat}</div><div className="s">bought 2 or more times</div></div>
        <div className="kpi"><div className="k">Owed by customers</div><div className="v" style={{ color: totalOwed ? "#b3261e" : undefined }}>{cedi(totalOwed)}</div><div className="s">debts, unpaid orders and project work</div></div>
        <div className="kpi"><button className="kpi-btn" onClick={() => setSort("lapsed")}><div className="k">Stopped coming</div><div className="v">{lapsed}</div><div className="s">regulars not seen for 30+ days</div></button></div>
      </div>
      <div className="filters">
        <input placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="spent">Top spenders</option><option value="recent">Most recent</option><option value="owed">Owe the most</option><option value="lapsed">Stopped coming (30+ days)</option><option value="name">A to Z</option>
        </select>
        <select value={biz} onChange={(e) => setBiz(e.target.value)}><option value="">All businesses</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
        <button className="btn small secondary" onClick={copyNumbers}>Copy phone numbers</button>
        <button className="btn small secondary" onClick={exportCsv}>Download list</button>
      </div>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Customer</th><th className="num">Purchases</th><th className="num">Spent</th><th>Last purchase</th><th className="num">Owes</th><th>Responsible</th><th></th></tr></thead>
        <tbody>
          {shown.map((c) => { const x = s(c); const ago = daysSince(x.last_purchase); const wa = whatsappLink(c.phone); return (
            <tr key={c.id}>
              <td><b>{c.name}</b> {c.kind === "shop" ? <span className="badge teal">Shop</span> : null}<div className="muted" style={{ fontSize: 13 }}>{c.phone ?? "no phone"}{c.location ? ` · ${c.location}` : ""}</div></td>
              <td className="num">{x.purchases}{x.orders ? <div className="muted" style={{ fontSize: 12 }}>{x.orders} order(s)</div> : null}</td>
              <td className="num">{cedi(x.spent)}</td>
              <td>{x.last_purchase ? <>{dateOnly(x.last_purchase)}<div className="muted" style={{ fontSize: 12 }}>{ago === 0 ? "today" : `${ago} day(s) ago`}</div></> : <span className="muted">none yet</span>}</td>
              <td className="num" style={{ color: +x.owed > 0 ? "#b3261e" : undefined }}>{+x.owed > 0 ? cedi(x.owed) : "—"}{projects.some((p) => p.customer_id === c.id && +p.remaining > 0) ? <div className="muted" style={{ fontSize: 12 }}>project work</div> : null}</td>
              <td>{c.employee_id ? staff[c.employee_id] ?? "—" : <span className="muted">—</span>}</td>
              <td style={{ whiteSpace: "nowrap" }}>
                <button className="btn small secondary" onClick={() => setOpen(c)}>History</button>{" "}
                {wa ? <a className="btn small secondary" href={wa} target="_blank" rel="noreferrer">WhatsApp</a> : null}{" "}
                <button className="btn small secondary" onClick={() => setEdit(c)}>Edit</button>
              </td>
            </tr>); })}
          {!shown.length ? <tr><td colSpan={7} className="muted">{rows.length ? "No customers match." : "No customers yet. They appear here as staff add them to sales and delivery orders."}</td></tr> : null}
        </tbody>
      </table></div>
      {edit ? <EditCustomer staff={staff} c={edit} onClose={() => setEdit(null)} onDone={(m) => { setEdit(null); setMsg(m); load(); }} /> : null}
      {open ? <History c={open} projects={projects.filter((p) => p.customer_id === open.id)} staffName={open.employee_id ? staff[open.employee_id] : undefined} sum={s(open)} onPaid={load} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

function EditCustomer({ c, staff, onClose, onDone }: { c: Partial<Customer>; staff: Record<string, string>; onClose: () => void; onDone: (m: string) => void }) {
  const { businesses } = useRefData();
  const [v, setV] = useState({ name: c.name ?? "", phone: c.phone ?? "", kind: c.kind ?? "individual", business_id: c.business_id ?? "", location: c.location ?? "", note: c.note ?? "", employee_id: c.employee_id ?? "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });
  async function save(active = true) {
    setErr(null); setBusy(true);
    try {
      const { employee_id, ...rest } = v;
      const saved = await saveCustomer({ id: c.id ?? null, ...rest, active });
      if ((employee_id || null) !== (saved.employee_id ?? null)) { const { error } = await supabase.from("customers").update({ employee_id: employee_id || null }).eq("id", saved.id); if (error) throw error; } onDone(active ? `${v.name} saved.` : `${v.name} removed from the list. Their past sales stay in the books.`); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  return (
    <Modal title={c.id ? `Edit ${c.name}` : "Add customer"} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="row"><div><label>Name</label><input value={v.name} onChange={set("name")} required maxLength={80} /></div><div><label>Phone</label><input value={v.phone} onChange={set("phone")} inputMode="tel" /></div></div>
        <div className="row"><div><label>Type</label><select value={v.kind} onChange={set("kind")}><option value="individual">Person</option><option value="shop">Shop / business</option></select></div>
          <div><label>Mainly buys from</label><select value={v.business_id} onChange={set("business_id")}><option value="">Any</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div></div>
        <label>Employee responsible</label><select value={v.employee_id} onChange={set("employee_id")}><option value="">Nobody in particular</option>{Object.entries(staff).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select>
        <label>Location / address</label><input value={v.location} onChange={set("location")} placeholder="e.g. Adum, near the lorry station" />
        <label>Note</label><input value={v.note} onChange={set("note")} placeholder="e.g. prefers delivery on Mondays" />
        <ErrorBox msg={err} />
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button className="btn" disabled={busy}>Save</button>
          {c.id ? <button type="button" className="btn secondary" disabled={busy} onClick={() => { if (confirm(`Remove ${c.name} from the customer list?`)) void save(false); }}>Remove</button> : null}
        </div>
      </form>
    </Modal>
  );
}

interface Order { id: string; reference: string; amount: number; status: string; created_at: string; items: { name: string; qty: number }[] }
interface DebtRow { id: string; description: string | null; amount: number; paid: number; status: string; due_date: string | null }
function History({ c, sum, projects, staffName, onClose, onPaid }: { c: Customer; sum: Sum; projects: Proj[]; staffName?: string; onClose: () => void; onPaid: () => void }) {
  const [v, setV] = useState(0);
  const [txns, setTxns] = useState<Transaction[]>([]); const [orders, setOrders] = useState<Order[]>([]); const [debts, setDebts] = useState<DebtRow[]>([]);
  useEffect(() => {
    supabase.from("transactions").select("*").eq("customer_id", c.id).order("txn_date", { ascending: false }).limit(100).then(({ data }) => setTxns((data as Transaction[]) ?? []));
    supabase.from("delivery_orders").select("id,reference,amount,status,created_at,items").eq("customer_id", c.id).order("created_at", { ascending: false }).limit(50).then(({ data }) => setOrders((data as Order[]) ?? []));
    supabase.from("debts").select("id,description,amount,paid,status,due_date").eq("customer_id", c.id).order("start_date", { ascending: false }).then(({ data }) => setDebts((data as DebtRow[]) ?? []));
  }, [c.id, v]);
  // what they buy most, from the price-list lines on their sales
  const top = (() => {
    const m: Record<string, number> = {};
    txns.filter((t) => t.status !== "voided").forEach((t) => (t.items ?? []).forEach((l) => { m[l.name] = (m[l.name] ?? 0) + +l.qty; }));
    return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 4);
  })();
  return (
    <Modal title={c.name} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>{c.phone ?? "No phone"}{c.location ? ` · ${c.location}` : ""}{c.note ? ` · ${c.note}` : ""}</p>
      <div className="list-item"><span className="muted">Purchases · spent</span><b>{sum.purchases} · {cedi(sum.spent)}</b></div>
      <div className="list-item"><span className="muted">Customer since</span><b>{dateOnly(sum.first_purchase ?? c.created_at.slice(0, 10))}</b></div>
      <div className="list-item"><span className="muted">Owes now</span><b style={{ color: +sum.owed ? "#b3261e" : undefined }}>{cedi(sum.owed)}</b></div>
      {top.length ? <div className="list-item"><span className="muted">Buys most</span><b style={{ textAlign: "right" }}>{top.map(([n, q]) => `${n} (${q})`).join(", ")}</b></div> : null}
      <CustomerBalance customer={c} onPaid={() => { onPaid(); setV((x) => x + 1); }} />
      {staffName ? <div className="list-item"><span className="muted">Employee responsible</span><b>{staffName}</b></div> : null}
      {projects.length ? <><h3 style={{ fontSize: 15, marginBottom: 4 }}>Project work</h3>{projects.map((p) => <div key={p.project_id} className="list-item"><span>{p.project_code}{p.employee_name ? ` · ${p.employee_name}` : ""}<div className="muted" style={{ fontSize: 12 }}>{p.topic}</div><div className="muted" style={{ fontSize: 12 }}>Charged {cedi(p.amount_charged)} · paid {cedi(p.paid)}</div></span><b style={{ color: +p.remaining > 0 ? "#b3261e" : undefined, whiteSpace: "nowrap" }}>{+p.remaining > 0 ? `${cedi(p.remaining)} left` : "Paid"}</b></div>)}
        <p className="muted" style={{ fontSize: 12 }}>Record project payments under Project work; the balance here updates by itself.</p></> : null}
      {debts.length ? <><h3 style={{ fontSize: 15, marginBottom: 4 }}>Debts</h3>{debts.map((d) => <div key={d.id} className="list-item"><span>{d.description ?? "Debt"}{d.due_date ? <span className="muted"> · due {dateOnly(d.due_date)}</span> : null}</span><b>{d.status === "open" ? cedi(+d.amount - +d.paid) + " left" : d.status}</b></div>)}</> : null}
      {orders.length ? <><h3 style={{ fontSize: 15, marginBottom: 4 }}>Delivery orders</h3>{orders.map((o) => <div key={o.id} className="list-item"><span>{o.reference}<div className="muted" style={{ fontSize: 12 }}>{o.items.map((l) => `${l.qty} × ${l.name}`).join(", ")}</div></span><span style={{ textAlign: "right" }}><b>{cedi(o.amount)}</b><br /><span className="badge">{o.status}</span></span></div>)}</> : null}
      <h3 style={{ fontSize: 15, marginBottom: 4 }}>Purchases</h3>
      {txns.length ? txns.map((t) => <div key={t.id} className="list-item" style={t.status === "voided" ? { opacity: .5 } : undefined}><span>{dateOnly(t.txn_date)} · {t.business_name}<div className="muted" style={{ fontSize: 12 }}>{t.description ?? t.category_name} · {t.payment_method_name}</div></span><b>{t.status === "voided" ? "cancelled" : cedi(t.amount)}</b></div>) : <p className="muted">No purchases linked yet.</p>}
      {whatsappLink(c.phone) ? <a className="btn block" style={{ marginTop: 12 }} href={whatsappLink(c.phone, `Hello ${c.name}, `)!} target="_blank" rel="noreferrer">Message on WhatsApp</a> : null}
    </Modal>
  );
}
