import { useEffect, useMemo, useState } from "react";
import { ErrorBox } from "../../components";
import { cedi, dateTime } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";

type J = Record<string, unknown>;
interface Raw { id: number; table_name: string; row_id: string; action: string; actor: string | null; at: string; old_data: J | null; new_data: J | null }
interface PayRow { id: number; at: string; actor: string | null; actor_name: string | null; action: string; employee_id: string | null; month: string | null; detail: J | null }
interface Entry { key: string; at: string; who: string; group: Group; text: string; risky: boolean; changes: string[] }
type Group = "sales" | "stock" | "payroll" | "passwords" | "staff" | "customers" | "other";
const GROUPS: [Group | "", string][] = [["", "Everything"], ["sales", "Sales & money"], ["stock", "Stock & prices"], ["payroll", "Payroll"], ["passwords", "Passwords & logins"], ["staff", "Staff & attendance"], ["customers", "Customers & deliveries"], ["other", "Settings & other"]];
const TABLE_GROUP: Record<string, Group> = {
  transactions: "sales", transaction_corrections: "sales", expense_requests: "sales", cash_ups: "sales", debts: "sales", debt_payments: "sales", wifi_payments: "sales", sales_targets: "sales",
  stock_items: "stock", stock_movements: "stock", price_items: "stock",
  passwords: "passwords",
  profiles: "staff", attendance_sessions: "staff", attendance_corrections: "staff", leave_requests: "staff", geofence_events: "staff",
  customers: "customers", delivery_orders: "customers", wifi_subscribers: "customers",
};
const SKIP = new Set(["updated_at", "version", "sync_status", "sync_attempts", "last_sync_at", "last_sync_error", "server_received_at", "level_after", "photo_updated_at", "profile_updated_at"]);
const show = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "object" ? JSON.stringify(v) : String(v));
const money = (v: unknown) => cedi(Number(v ?? 0));
const daysAgo = (n: number) => new Date(Date.now() - n * 864e5).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

function diff(o: J | null, n: J | null) {
  if (!o || !n) return [];
  return Object.keys(n).filter((k) => !SKIP.has(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])).map((k) => `${k.replace(/_/g, " ")}: ${show(o[k])} → ${show(n[k])}`);
}

/** Turns a raw database change into one plain sentence. */
function describe(r: Raw, items: Record<string, string>): { text: string; risky: boolean } {
  const n = r.new_data ?? {}, o = r.old_data ?? {}, x = { ...o, ...n } as J;
  const ref = String(x.reference ?? x.name ?? x.employee_code ?? x.key ?? r.row_id.slice(0, 8));
  const A = r.action;
  switch (r.table_name) {
    case "transactions":
      if (A === "INSERT") return { text: `Recorded ${String(x.type).toLowerCase()} ${ref}: ${money(x.amount)} · ${x.business_name} · ${x.category_name} · ${x.payment_method_name}`, risky: false };
      if (A === "UPDATE" && n.status === "voided" && o.status !== "voided") return { text: `CANCELLED ${ref} (${money(o.amount)}, ${o.business_name})${n.review_note ? `: ${n.review_note}` : ""}`, risky: true };
      if (A === "UPDATE" && o.status === "voided" && n.status !== "voided") return { text: `Restored cancelled ${ref} (${money(n.amount)})`, risky: true };
      if (A === "UPDATE" && o.amount !== n.amount) return { text: `Changed amount on ${ref}: ${money(o.amount)} → ${money(n.amount)}`, risky: true };
      if (A === "DELETE") return { text: `DELETED ${ref} (${money(o.amount)})`, risky: true };
      return { text: `Changed ${ref}`, risky: false };
    case "transaction_corrections": return { text: A === "INSERT" ? `Asked for a correction: ${show(x.reason)}` : `Correction request ${show(n.status)}`, risky: false };
    case "expense_requests": return { text: A === "INSERT" ? `Expense waiting for approval: ${money(x.amount)} ${x.category_name} (${x.business_name})` : `Expense request ${show(n.status)}: ${money(x.amount)} ${x.category_name}`, risky: n.status === "rejected" };
    case "cash_ups":
      if (A === "INSERT") return { text: `Cash-up ${x.business_name} ${x.cashup_date}: ${String(x.status).toUpperCase()}${Number(x.difference) ? ` (${money(x.difference)})` : ""}${x.momo_status && x.momo_status !== "match" ? ` · MoMo ${x.momo_status}` : ""}`, risky: x.status === "short" || (!!x.momo_status && x.momo_status !== "match") };
      if (A === "DELETE") return { text: `Cash-up ${o.business_name} ${o.cashup_date} sent back to be counted again`, risky: true };
      return { text: `Cash-up ${x.business_name} ${x.cashup_date} reviewed${n.owner_note ? `: ${n.owner_note}` : ""}`, risky: false };
    case "stock_movements": {
      const item = items[String(x.item_id)] ?? "item"; const q = Number(x.qty);
      const what = x.kind === "count" ? `Stock count ${item}: ${q >= 0 ? "+" : ""}${q}` : `${String(x.kind)[0].toUpperCase()}${String(x.kind).slice(1)} ${Math.abs(q)} ${item}`;
      return { text: `${A === "DELETE" ? "DELETED stock entry: " : ""}${what}${x.note ? ` (${x.note})` : ""}`, risky: A === "DELETE" || x.kind === "damaged" || (x.kind === "count" && q < 0) };
    }
    case "stock_items": return { text: A === "INSERT" ? `Added stock item ${ref}` : A === "DELETE" ? `Removed stock item ${ref}` : `Changed stock item ${ref}`, risky: A === "DELETE" };
    case "price_items":
      if (A === "UPDATE" && o.price !== n.price) return { text: `Price changed: ${ref} ${money(o.price)} → ${money(n.price)}`, risky: true };
      return { text: A === "INSERT" ? `Added to price list: ${ref} at ${money(x.price)}` : A === "DELETE" ? `Removed from price list: ${ref}` : `Changed price list item ${ref}`, risky: A === "DELETE" };
    case "passwords": {
      const name = String(x.full_name ?? "someone");
      if (A === "RESET") return { text: `Reset the password for ${name}`, risky: true };
      if (A === "CHANGED") return { text: `${name} changed their own password`, risky: false };
      return { text: `Password changed for ${name} (by a reset link or outside the app)`, risky: true };
    }
    case "profiles":
      if (A === "INSERT") return { text: `New staff account: ${x.full_name} (${x.employee_code})`, risky: false };
      if (A === "UPDATE" && o.active !== n.active) return { text: `${n.active ? "Re-activated" : "Deactivated"} ${x.full_name}`, risky: true };
      return { text: `Changed details for ${x.full_name}`, risky: false };
    case "debts": return { text: A === "INSERT" ? `Added ${x.direction === "owed_to_us" ? "debtor" : "creditor"} ${x.party}: ${money(x.amount)}` : A === "DELETE" ? `Deleted debt for ${x.party}` : `Changed debt for ${x.party}${o.status !== n.status ? ` (now ${n.status})` : ""}`, risky: A === "DELETE" || n.status === "written_off" };
    case "debt_payments": return { text: `Debt payment ${money(x.amount)}`, risky: false };
    case "customers": return { text: A === "INSERT" ? `New customer ${ref}${x.phone ? ` (${x.phone})` : ""}` : A === "UPDATE" && o.active && !n.active ? `Removed customer ${ref}` : `Changed customer ${ref}`, risky: false };
    case "delivery_orders":
      if (A === "INSERT") return { text: `New delivery order ${ref} for ${x.customer_name}: ${money(x.amount)}`, risky: false };
      if (n.status === "cancelled" && o.status !== "cancelled") return { text: `CANCELLED delivery ${ref} (${x.customer_name}, ${money(x.amount)}): ${show(n.cancel_reason)}`, risky: true };
      if (!o.delivered_at && n.delivered_at) return { text: `Delivered ${ref} to ${x.customer_name}`, risky: false };
      if (!o.paid_at && n.paid_at) return { text: `Payment received for ${ref}: ${money(x.amount)}`, risky: false };
      return { text: `Changed delivery ${ref}`, risky: false };
    case "attendance_sessions": return { text: A === "INSERT" ? `Clocked in (${show(x.business_name)})` : n.clock_out_server_at && !o.clock_out_server_at ? `Clocked out${n.clock_out_method && n.clock_out_method !== "manual" ? ` (${String(n.clock_out_method).replace("_", " ")})` : ""}` : "Attendance changed", risky: false };
    case "leave_requests": return { text: A === "INSERT" ? `Asked for ${x.kind} ${x.from_date} to ${x.to_date}` : `Leave ${show(n.status)} for ${x.employee_name}`, risky: false };
    case "sales_targets": return { text: `Sales target set: ${money(x.target)} for ${x.month}`, risky: false };
    case "wifi_payments": return { text: `Wifi payment ${money(x.amount)}`, risky: false };
    case "wifi_subscribers": return { text: `${A === "INSERT" ? "New" : "Changed"} wifi subscriber ${ref}`, risky: false };
    case "app_settings": return { text: `Setting changed: ${ref}`, risky: false };
    default: return { text: `${r.table_name.replace(/_/g, " ")} ${A.toLowerCase()}: ${ref}`, risky: A === "DELETE" };
  }
}

/** CEO-only record of who changed or cancelled what, and when. Written by the database itself; nobody can edit it from the app. */
export default function AuditLog() {
  const [raw, setRaw] = useState<Raw[]>([]); const [pay, setPay] = useState<PayRow[]>([]);
  const [names, setNames] = useState<Record<string, string>>({}); const [items, setItems] = useState<Record<string, string>>({});
  const [group, setGroup] = useState<Group | "">(""); const [who, setWho] = useState(""); const [from, setFrom] = useState(daysAgo(7)); const [to, setTo] = useState(daysAgo(0));
  const [risky, setRisky] = useState(false); const [q, setQ] = useState(""); const [noise, setNoise] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [loading, setLoading] = useState(true); const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    supabase.from("profiles").select("id,full_name").then(({ data }) => setNames(Object.fromEntries(((data as Profile[]) ?? []).map((p) => [p.id, p.full_name]))));
    supabase.from("stock_items").select("id,name").then(({ data }) => setItems(Object.fromEntries(((data as { id: string; name: string }[]) ?? []).map((p) => [p.id, p.name]))));
  }, []);
  useEffect(() => {
    setLoading(true);
    const end = new Date(to + "T23:59:59Z").toISOString(), start = new Date(from + "T00:00:00Z").toISOString();
    Promise.all([
      supabase.from("audit_log").select("*").gte("at", start).lte("at", end).order("at", { ascending: false }).limit(1500),
      supabase.from("payroll_audit").select("*").gte("at", start).lte("at", end).order("at", { ascending: false }).limit(500),
    ]).then(([a, p]) => {
      setLoading(false);
      if (a.error) return setErr(a.error.message);
      setRaw((a.data as Raw[]) ?? []); setPay((p.data as PayRow[]) ?? []);
    });
  }, [from, to]);

  const entries = useMemo<Entry[]>(() => {
    const a: Entry[] = raw
      .filter((r) => noise || !(r.table_name === "geofence_events" || r.table_name === "attendance_sessions" && r.action === "UPDATE" && !(r.new_data as J)?.clock_out_server_at))
      .map((r) => {
        const d = describe(r, items);
        return { key: "a" + r.id, at: r.at, who: r.actor ? names[r.actor] ?? "Unknown user" : r.table_name === "transactions" && r.action === "INSERT" ? String((r.new_data as J)?.employee_name ?? "System") : "System", group: TABLE_GROUP[r.table_name] ?? "other", text: d.text, risky: d.risky, changes: r.action === "UPDATE" ? diff(r.old_data, r.new_data) : [] };
      });
    const b: Entry[] = pay.map((p) => {
      const emp = p.employee_id ? names[p.employee_id] ?? "" : "";
      const before = (p.detail?.before ?? null) as J | null, after = (p.detail?.after ?? null) as J | null;
      return { key: "p" + p.id, at: p.at, who: p.actor_name ?? (p.actor ? names[p.actor] : null) ?? "System", group: "payroll" as Group,
        text: `${p.action}${emp ? ` · ${emp}` : ""}${p.month ? ` · ${new Date(p.month + "T12:00:00Z").toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : ""}${after?.amount ? ` · ${money(after.amount)}` : ""}`,
        risky: /removed|reopened|changed/i.test(p.action), changes: before && after ? diff(before, after) : [] };
    });
    return [...a, ...b].sort((x, y) => y.at.localeCompare(x.at));
  }, [raw, pay, names, items, noise]);

  const people = Array.from(new Set(entries.map((e) => e.who))).sort();
  const shown = entries.filter((e) => (!group || e.group === group) && (!who || e.who === who) && (!risky || e.risky) && (!q || (e.text + " " + e.changes.join(" ")).toLowerCase().includes(q.toLowerCase())));
  const riskyCount = entries.filter((e) => e.risky).length;

  return (
    <div>
      <h1>Activity log</h1>
      <p className="muted">Every change to sales, stock, prices, payroll, passwords, customers and deliveries, with who did it and when. The database writes this itself; nobody can edit or delete it from the app. Only you can see it.</p>
      <ErrorBox msg={err} />
      <div className="kpis">
        <div className="kpi"><div className="k">Changes</div><div className="v">{entries.length}</div><div className="s">{from === to ? "today" : `${from} to ${to}`}</div></div>
        <div className="kpi"><button className="kpi-btn" onClick={() => setRisky(!risky)}><div className="k">Worth a look</div><div className="v" style={{ color: riskyCount ? "#b3261e" : undefined }}>{riskyCount}</div><div className="s">cancellations, deletions, price and password changes</div></button></div>
      </div>
      <div className="filters">
        <select value={group} onChange={(e) => setGroup(e.target.value as Group | "")}>{GROUPS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
        <select value={who} onChange={(e) => setWho(e.target.value)}><option value="">Everyone</option>{people.map((p) => <option key={p}>{p}</option>)}</select>
        <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} aria-label="From" />
        <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} aria-label="To" />
        <input placeholder="Search (reference, name…)" value={q} onChange={(e) => setQ(e.target.value)} />
        <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0, fontWeight: 500 }}><input type="checkbox" style={{ width: "auto" }} checked={risky} onChange={(e) => setRisky(e.target.checked)} /> Only ones worth a look</label>
        <label style={{ display: "flex", gap: 6, alignItems: "center", margin: 0, fontWeight: 500 }}><input type="checkbox" style={{ width: "auto" }} checked={noise} onChange={(e) => setNoise(e.target.checked)} /> Include location pings</label>
      </div>
      {loading ? <p className="muted">Loading…</p> : null}
      <div className="table-wrap"><table className="data">
        <thead><tr><th>When</th><th>Who</th><th>What happened</th><th></th></tr></thead>
        <tbody>
          {shown.slice(0, 600).map((e) => <tr key={e.key} style={e.risky ? { background: "#fff5f4" } : undefined}>
            <td style={{ whiteSpace: "nowrap" }}>{dateTime(e.at)}</td><td>{e.who}</td>
            <td>{e.risky ? <span className="badge bad">Check</span> : null}{e.text}
              {open === e.key && e.changes.length ? <div style={{ fontSize: 13, marginTop: 4 }} className="muted">{e.changes.map((c) => <div key={c}>{c}</div>)}</div> : null}</td>
            <td>{e.changes.length ? <button className="btn small secondary" onClick={() => setOpen(open === e.key ? null : e.key)}>{open === e.key ? "Hide" : "Details"}</button> : null}</td>
          </tr>)}
          {!shown.length && !loading ? <tr><td colSpan={4} className="muted">Nothing in this period.</td></tr> : null}
        </tbody>
      </table></div>
      {shown.length > 600 ? <p className="muted">Showing the latest 600. Narrow the dates or filters to see more.</p> : null}
    </div>
  );
}
