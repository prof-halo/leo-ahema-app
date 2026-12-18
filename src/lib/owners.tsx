import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { cedi, dateOnly } from "./format";

export interface Owner { id: string; business_id: string; full_name: string; is_ceo: boolean; user_id: string | null; login_code: string | null; phone: string | null; active: boolean;
  email?: string | null; ownership_pct?: number | null; shares?: number | null; shareholder_role?: "ordinary" | "major" | "director"; status?: "active" | "inactive" | "exited";
  invested_on?: string | null; notes?: string | null; can_view_transactions?: boolean | null; can_view_documents?: boolean | null; can_view_register?: boolean | null; email_statements?: boolean; is_accountant?: boolean }
export interface Capital { id: string; owner_id: string; contributed_on: string; amount: number; form: "cash" | "in_kind"; details: string | null; kind?: "share_capital" | "additional_capital"; reference?: string | null; status?: "active" | "reversed"; reversed_reason?: string | null }
export interface Drawing { id: string; owner_id: string; paid_on: string; kind: "profit_share" | "loan" | "loan_repayment"; amount: number; note: string | null; status?: "active" | "reversed"; reversed_reason?: string | null }
export interface CapitalItem { id: string; business_id: string; acquired_on: string; name: string; kind: string; cost: number; depreciate: boolean; life_months: number; source: string; owner_id: string | null; disposed_on: string | null; note: string | null }
export interface Txn { id: string; reference: string; txn_date: string; type: "Income" | "Expense"; category_name: string | null; description: string | null; payment_method_name: string | null; amount: number; employee_name: string | null; status: string; flags: string[] | null }
/** One line of the ownership register, worked out by the database (business_ownership). Shareholders get only their own line unless the CEO shows them the register. */
export interface RegRow { owner_id: string; full_name: string; is_ceo: boolean; shareholder_role: string; status: string; pct: number; shares: number | null; capital: number; profit_shares: number; loans_to_business: number; is_me: boolean }
/** One month of the profit and loss, from the database (pnl_monthly): the same figures as the CEO's statement. */
export interface MonthRow { month: string; income: number; expense: number; depreciation: number; net: number; entries: number }
export interface BizInfo { id: string; name: string; brand_group?: string | null; brand_name?: string | null; ownership_basis?: string | null; shares_in_issue?: number | null; shareholders_see_register?: boolean | null; contact_email?: string | null; contact_phone?: string | null }

export const DRAW_LABEL: Record<Drawing["kind"], string> = { profit_share: "Profit share", loan: "Loan to owner", loan_repayment: "Loan repaid" };
export const KIND_LABEL: Record<string, string> = { equipment: "Equipment", fit_out: "Shop fit-out", registration: "Registration & permits", other: "Other capital" };

export interface OwnersData { biz: BizInfo | null; owners: Owner[]; capital: Capital[]; drawings: Drawing[]; items: CapitalItem[]; txns: Txn[]; register: RegRow[]; months: MonthRow[]; txnsAllowed: boolean }

const pad2 = (n: number) => String(n).padStart(2, "0");
const accraToday = () => new Date(Date.now() + 0).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

/** Everything for one business's ownership pages. Row-level security and the database functions decide what comes back. */
export function useOwnersData(businessId: string | null | undefined, opts: { txns?: boolean } = { txns: true }) {
  const [data, setData] = useState<OwnersData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    if (!businessId) return;
    setErr(null);
    const t = accraToday();
    const [bz, o, items, reg, months] = await Promise.all([
      supabase.from("businesses").select("id, name, brand_group, brand_name, ownership_basis, shares_in_issue, shareholders_see_register, contact_email, contact_phone").eq("id", businessId).maybeSingle(),
      supabase.from("business_owners").select("*").eq("business_id", businessId).order("is_ceo", { ascending: false }).order("created_at"),
      supabase.from("capital_items").select("*").eq("business_id", businessId).order("acquired_on"),
      supabase.rpc("business_ownership", { p_business: businessId }),
      supabase.rpc("pnl_monthly", { p_business: businessId, p_from: "2024-01-01", p_to: t }),
    ]);
    const e = o.error ?? reg.error ?? months.error;
    if (e) { setErr(e.message); return; }
    const ids = (o.data as Owner[]).map((x) => x.id);
    const [c, d] = ids.length ? await Promise.all([
      supabase.from("owner_capital").select("*").in("owner_id", ids).order("contributed_on"),
      supabase.from("owner_drawings").select("*").in("owner_id", ids).order("paid_on"),
    ]) : [{ data: [], error: null }, { data: [], error: null }];
    const txns: Txn[] = [];
    let txnsAllowed = true;
    if (opts.txns !== false) {
      for (let from = 0; ; from += 1000) {
        const r = await supabase.from("transactions").select("id, reference, txn_date, type, category_name, description, payment_method_name, amount, employee_name, status, flags")
          .eq("business_id", businessId).order("txn_date", { ascending: false }).order("server_received_at", { ascending: false }).range(from, from + 999);
        if (r.error) { txnsAllowed = false; break; }
        txns.push(...(r.data as Txn[]));
        if ((r.data ?? []).length < 1000) break;
      }
      const mEntries = (months.data as MonthRow[]).reduce((a, m) => a + +m.entries, 0);
      if (mEntries > 0 && txns.length === 0) txnsAllowed = false; // hidden by permission
    }
    const num = <T,>(rows: T[], keys: (keyof T)[]) => rows.map((r) => { const x = { ...r }; for (const k of keys) (x as Record<keyof T, unknown>)[k] = r[k] == null ? r[k] : +(r[k] as unknown as number); return x; });
    setData({ biz: (bz.data ?? null) as BizInfo | null, owners: o.data as Owner[], capital: (c.data ?? []) as Capital[], drawings: (d.data ?? []) as Drawing[], items: (items.data ?? []) as CapitalItem[], txns,
      register: num(reg.data as RegRow[], ["pct", "capital", "profit_shares", "loans_to_business"]),
      months: num((months.data as MonthRow[]).map((m) => ({ ...m, month: String(m.month).slice(0, 10) })), ["income", "expense", "depreciation", "net", "entries"]), txnsAllowed });
  }
  useEffect(() => { setData(null); void load(); }, [businessId]);
  return { data, err, reload: load };
}

const monthsBetween = (from: string, to: string) => {
  const a = new Date(from + "T12:00:00"), b = new Date(to + "T12:00:00");
  return Math.max(0, (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth() + (b.getDate() >= a.getDate() ? 0 : -1) + 1);
};
/** Straight-line depreciation charged from the month after purchase up to `asOf`. */
export function depreciationTo(it: CapitalItem, asOf: string) {
  if (!it.depreciate || asOf < it.acquired_on) return 0;
  const end = it.disposed_on && it.disposed_on < asOf ? it.disposed_on : asOf;
  const m = Math.min(it.life_months, Math.max(0, monthsBetween(it.acquired_on, end) - 1));
  return +(+it.cost * m / it.life_months).toFixed(2);
}

export const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

/** Profit for a period, summed from the database's monthly figures (whole months; the current month runs to today). */
export function periodResult(d: OwnersData, from: string, to: string) {
  const f = from.slice(0, 7), t = to.slice(0, 7);
  const ms = d.months.filter((m) => m.month.slice(0, 7) >= f && m.month.slice(0, 7) <= t);
  const income = r2(ms.reduce((a, m) => a + m.income, 0)), expenses = r2(ms.reduce((a, m) => a + m.expense, 0)), depreciation = r2(ms.reduce((a, m) => a + m.depreciation, 0));
  return { income, expenses, beforeDep: r2(income - expenses), depreciation, net: r2(income - expenses - depreciation), count: ms.reduce((a, m) => a + m.entries, 0) };
}
const r2 = (n: number) => Math.round(n * 100) / 100;
/** Months that have entries, newest first, as YYYY-MM. */
export const activeMonths = (d: OwnersData) => d.months.filter((m) => m.entries > 0 || m.depreciation > 0).map((m) => m.month.slice(0, 7)).reverse();
export const monthEnd = (ym: string) => { const y = +ym.slice(0, 4), m = +ym.slice(5, 7); return `${ym}-${pad2(new Date(y, m, 0).getDate())}`; };

/** Each owner's % (from the database: capital, shares or a stated %), capital, share of profit, payouts and position, all time. */
export function ownership(d: OwnersData, asOf = today()) {
  const all = periodResult(d, "1900-01-01", asOf);
  const total = d.register.reduce((a, r) => a + r.capital, 0);
  const rows = d.register.map((g) => {
    const owner: Owner = d.owners.find((o) => o.id === g.owner_id) ?? { id: g.owner_id, business_id: d.biz?.id ?? "", full_name: g.full_name, is_ceo: g.is_ceo, user_id: null, login_code: null, phone: null, active: true };
    const dr = d.drawings.filter((x) => x.owner_id === g.owner_id && x.status !== "reversed");
    const loans = dr.filter((x) => x.kind === "loan").reduce((a, x) => a + +x.amount, 0) - dr.filter((x) => x.kind === "loan_repayment").reduce((a, x) => a + +x.amount, 0);
    const shareOfProfit = r2(all.net * g.pct);
    return { owner, reg: g, contributed: g.capital, pct: g.pct, shares: g.shares, shareOfProfit, profitShares: g.profit_shares, loanBalance: loans, loansToBusiness: g.loans_to_business, position: r2(g.capital + shareOfProfit - g.profit_shares) };
  });
  const assets = d.items.filter((i) => !i.disposed_on);
  const cost = assets.reduce((a, i) => a + +i.cost, 0);
  const dep = assets.reduce((a, i) => a + depreciationTo(i, asOf), 0);
  return { all, total, rows, assetCost: cost, assetDep: dep, assetBook: cost - dep };
}

export const basisText = (d: OwnersData, total: number) => d.biz?.ownership_basis === "shares" ? `Share % = shares held ÷ ${d.biz?.shares_in_issue ?? "all"} shares in issue.`
  : d.biz?.ownership_basis === "stated" ? "Share % as recorded by the company." : `Share % = capital each owner put in ÷ total capital (${cedi(total)}).`;

export const pct = (x: number) => (x * 100).toFixed(1) + "%";

/** Ownership table shared by the CEO page and the shareholder dashboard. */
export function OwnershipTable({ d }: { d: OwnersData }) {
  const o = useMemo(() => ownership(d), [d]);
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Ownership &amp; capital (all time)</h2>
      <div className="owner-rows">
        {o.rows.map((r) => (
          <div key={r.owner.id} className="owner-row">
            <div className="or-head"><b>{r.owner.full_name}</b>{r.reg.shareholder_role !== "ordinary" ? <span className="muted" style={{ fontSize: 12, textTransform: "capitalize" }}>{r.reg.shareholder_role}</span> : null}<span className="badge ok">{pct(r.pct)}{r.shares ? ` · ${r.shares} shares` : ""}</span></div>
            <div className="or-grid">
              <div><small>Capital put in</small><b>{cedi(r.contributed)}</b></div>
              <div><small>Share of profit</small><b className={r.shareOfProfit < 0 ? "amt-out" : "amt-in"}>{cedi(r.shareOfProfit)}</b></div>
              <div><small>Profit shares taken</small><b>{cedi(r.profitShares)}</b></div>
              <div><small>Capital position</small><b>{cedi(r.position)}</b></div>
              {r.loanBalance ? <div><small>Owner loan still owed</small><b className="amt-out">{cedi(r.loanBalance)}</b></div> : null}
              {r.loansToBusiness ? <div><small>Loan to the business (owed back)</small><b>{cedi(r.loansToBusiness)}</b></div> : null}
            </div>
          </div>))}
      </div>
      <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>{basisText(d, o.total)} Profit is income less operating expenses less depreciation, all time: {cedi(o.all.net)}. Profit shares include dividends paid. Loans are repayable and are not profit shares.{o.rows.length === 1 && o.rows[0].reg.is_me ? " Other shareholders' details are private." : ""}</p>
    </div>
  );
}

export function AssetRegister({ d }: { d: OwnersData }) {
  const t = today();
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Capital items &amp; assets</h2>
      <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Setup spending and equipment. These are capital, not monthly expenses. Equipment loses value evenly over its life (usually 3 years).</p>
      <table className="data">
        <thead><tr><th>Date</th><th>Item</th><th>Type</th><th className="num">Cost</th><th className="num">Depreciation to date</th><th className="num">Book value</th></tr></thead>
        <tbody>
          {d.items.map((i) => { const dep = depreciationTo(i, t); return (
            <tr key={i.id}><td>{dateOnly(i.acquired_on)}</td><td>{i.name}{i.source === "in_kind" && !/brought in/i.test(i.name) ? <span className="muted"> (brought in by owner)</span> : null}</td><td>{KIND_LABEL[i.kind] ?? i.kind}{i.depreciate ? <span className="muted"> · {i.life_months / 12} yrs</span> : null}</td>
              <td className="num">{cedi(i.cost)}</td><td className="num">{i.depreciate ? cedi(dep) : "—"}</td><td className="num"><b>{cedi(+i.cost - dep)}</b></td></tr>); })}
          <tr><td colSpan={3}><b>Total</b></td><td className="num"><b>{cedi(d.items.reduce((a, i) => a + +i.cost, 0))}</b></td><td className="num"><b>{cedi(d.items.reduce((a, i) => a + depreciationTo(i, t), 0))}</b></td><td className="num"><b>{cedi(d.items.reduce((a, i) => a + +i.cost - depreciationTo(i, t), 0))}</b></td></tr>
        </tbody>
      </table>
    </div>
  );
}

export function DrawingsList({ d }: { d: OwnersData; }) {
  const name = (id: string) => d.owners.find((o) => o.id === id)?.full_name ?? "";
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Profit shares &amp; owner loans</h2>
      {d.drawings.filter((x) => x.status !== "reversed").length === 0 ? <p className="muted">None yet.</p> : d.drawings.filter((x) => x.status !== "reversed").reverse().map((x) => (
        <div key={x.id} className="list-item"><span><b>{DRAW_LABEL[x.kind]}</b> · {name(x.owner_id)} · {dateOnly(x.paid_on)}{x.note ? <span className="muted"> · {x.note}</span> : null}</span><b className={x.kind === "loan_repayment" ? "amt-in" : "amt-out"}>{cedi(x.amount)}</b></div>))}
    </div>
  );
}
