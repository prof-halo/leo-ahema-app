import { useEffect, useMemo, useState } from "react";
import { supabase } from "./supabase";
import { cedi, dateOnly } from "./format";

export interface Owner { id: string; business_id: string; full_name: string; is_ceo: boolean; user_id: string | null; login_code: string | null; phone: string | null; active: boolean }
export interface Capital { id: string; owner_id: string; contributed_on: string; amount: number; form: "cash" | "in_kind"; details: string | null }
export interface Drawing { id: string; owner_id: string; paid_on: string; kind: "profit_share" | "loan" | "loan_repayment"; amount: number; note: string | null }
export interface CapitalItem { id: string; business_id: string; acquired_on: string; name: string; kind: string; cost: number; depreciate: boolean; life_months: number; source: string; owner_id: string | null; disposed_on: string | null; note: string | null }
export interface Txn { id: string; reference: string; txn_date: string; type: "Income" | "Expense"; category_name: string | null; description: string | null; payment_method_name: string | null; amount: number; employee_name: string | null; status: string; flags: string[] | null }

export const DRAW_LABEL: Record<Drawing["kind"], string> = { profit_share: "Profit share", loan: "Loan to owner", loan_repayment: "Loan repaid" };
export const KIND_LABEL: Record<string, string> = { equipment: "Equipment", fit_out: "Shop fit-out", registration: "Registration & permits", other: "Other capital" };

export interface OwnersData { owners: Owner[]; capital: Capital[]; drawings: Drawing[]; items: CapitalItem[]; txns: Txn[] }

/** Everything for one business's ownership pages. Row-level security decides what comes back (CEO: all; shareholder: own business only). */
export function useOwnersData(businessId: string | null | undefined) {
  const [data, setData] = useState<OwnersData | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    if (!businessId) return;
    setErr(null);
    const [o, items] = await Promise.all([
      supabase.from("business_owners").select("*").eq("business_id", businessId).order("is_ceo", { ascending: false }).order("created_at"),
      supabase.from("capital_items").select("*").eq("business_id", businessId).order("acquired_on"),
    ]);
    if (o.error) { setErr(o.error.message); return; }
    const ids = (o.data as Owner[]).map((x) => x.id);
    const [c, d] = ids.length ? await Promise.all([
      supabase.from("owner_capital").select("*").in("owner_id", ids).order("contributed_on"),
      supabase.from("owner_drawings").select("*").in("owner_id", ids).order("paid_on"),
    ]) : [{ data: [], error: null }, { data: [], error: null }];
    const txns: Txn[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await supabase.from("transactions").select("id, reference, txn_date, type, category_name, description, payment_method_name, amount, employee_name, status, flags")
        .eq("business_id", businessId).order("txn_date", { ascending: false }).order("server_received_at", { ascending: false }).range(from, from + 999);
      if (r.error) { setErr(r.error.message); return; }
      txns.push(...(r.data as Txn[]));
      if ((r.data ?? []).length < 1000) break;
    }
    setData({ owners: o.data as Owner[], capital: (c.data ?? []) as Capital[], drawings: (d.data ?? []) as Drawing[], items: (items.data ?? []) as CapitalItem[], txns });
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

export const today = () => new Date().toISOString().slice(0, 10);
const live = (t: Txn) => t.status !== "voided";

/** Profit for a period: income, operating expenses (capital items are not expenses), depreciation. */
export function periodResult(d: OwnersData, from: string, to: string) {
  const inP = d.txns.filter((t) => live(t) && t.txn_date >= from && t.txn_date <= to);
  const income = inP.filter((t) => t.type === "Income").reduce((a, t) => a + +t.amount, 0);
  const expenses = inP.filter((t) => t.type === "Expense").reduce((a, t) => a + +t.amount, 0);
  const prev = new Date(from + "T12:00:00"); prev.setDate(prev.getDate() - 1);
  const p = prev.toISOString().slice(0, 10);
  const depreciation = d.items.reduce((a, it) => a + depreciationTo(it, to) - depreciationTo(it, p), 0);
  return { income, expenses, beforeDep: income - expenses, depreciation, net: income - expenses - depreciation, count: inP.length };
}

/** Each owner's capital, % share (from capital contributed), share of profit, drawings and capital position, all time. */
export function ownership(d: OwnersData, asOf = today()) {
  const all = periodResult(d, "1900-01-01", asOf);
  const total = d.capital.reduce((a, c) => a + +c.amount, 0);
  const rows = d.owners.map((o) => {
    const contributed = d.capital.filter((c) => c.owner_id === o.id).reduce((a, c) => a + +c.amount, 0);
    const pct = total ? contributed / total : 0;
    const dr = d.drawings.filter((x) => x.owner_id === o.id);
    const profitShares = dr.filter((x) => x.kind === "profit_share").reduce((a, x) => a + +x.amount, 0);
    const loans = dr.filter((x) => x.kind === "loan").reduce((a, x) => a + +x.amount, 0) - dr.filter((x) => x.kind === "loan_repayment").reduce((a, x) => a + +x.amount, 0);
    const shareOfProfit = all.net * pct;
    return { owner: o, contributed, pct, shareOfProfit, profitShares, loanBalance: loans, position: contributed + shareOfProfit - profitShares };
  });
  const assets = d.items.filter((i) => !i.disposed_on);
  const cost = assets.reduce((a, i) => a + +i.cost, 0);
  const dep = assets.reduce((a, i) => a + depreciationTo(i, asOf), 0);
  return { all, total, rows, assetCost: cost, assetDep: dep, assetBook: cost - dep };
}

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
            <div className="or-head"><b>{r.owner.full_name}</b><span className="badge ok">{pct(r.pct)}</span></div>
            <div className="or-grid">
              <div><small>Capital put in</small><b>{cedi(r.contributed)}</b></div>
              <div><small>Share of profit</small><b className={r.shareOfProfit < 0 ? "amt-out" : "amt-in"}>{cedi(r.shareOfProfit)}</b></div>
              <div><small>Profit shares taken</small><b>{cedi(r.profitShares)}</b></div>
              <div><small>Capital position</small><b>{cedi(r.position)}</b></div>
              {r.loanBalance ? <div><small>Owner loan still owed</small><b className="amt-out">{cedi(r.loanBalance)}</b></div> : null}
            </div>
          </div>))}
      </div>
      <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Share % = capital each owner put in ÷ total capital ({cedi(o.total)}). Profit is income less operating expenses less depreciation, all time: {cedi(o.all.net)}. Owner loans are repayable and are not profit shares.</p>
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
      {d.drawings.length === 0 ? <p className="muted">None yet.</p> : d.drawings.slice().reverse().map((x) => (
        <div key={x.id} className="list-item"><span><b>{DRAW_LABEL[x.kind]}</b> · {name(x.owner_id)} · {dateOnly(x.paid_on)}{x.note ? <span className="muted"> · {x.note}</span> : null}</span><b className={x.kind === "loan_repayment" ? "amt-in" : "amt-out"}>{cedi(x.amount)}</b></div>))}
    </div>
  );
}
