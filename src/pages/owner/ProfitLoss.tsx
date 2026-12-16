import { useEffect, useState } from "react";
import { ErrorBox } from "../../components";
import { cedi } from "../../lib/format";
import { buildPnl, customPeriod, margin, monthPeriod, pnlExcel, pnlPdf, quarterPeriod, yearPeriod, type PeriodKind, type Pnl } from "../../lib/pnl";
import type { Business } from "../../lib/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const money = (n: number) => (n < 0 ? `(${cedi(-n)})` : cedi(n));

/** Profit and loss statement for one business or all of them side by side, for a month, quarter, year or custom dates. */
export default function ProfitLoss({ businesses, scope, setScope }: { businesses: Business[]; scope: string; setScope: (s: string) => void }) {
  const now = new Date();
  const [kind, setKind] = useState<PeriodKind>("month");
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [quarter, setQuarter] = useState(Math.floor(now.getMonth() / 3) + 1);
  const [from, setFrom] = useState(`${now.getFullYear()}-01-01`);
  const [to, setTo] = useState(now.toISOString().slice(0, 10));
  const [p, setP] = useState<Pnl | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const period = kind === "month" ? monthPeriod(year, month) : kind === "quarter" ? quarterPeriod(year, quarter) : kind === "year" ? yearPeriod(year) : customPeriod(from, to);
  const cols = scope ? businesses.filter((b) => b.id === scope) : businesses;
  const key = `${period.from}|${period.to}|${scope}|${businesses.length}`;

  useEffect(() => {
    if (!businesses.length || period.from > period.to) return;
    let live = true; setErr(null);
    buildPnl(period, cols).then((r) => live && setP(r)).catch((e) => live && setErr((e as Error).message));
    return () => { live = false; };
  }, [key]);

  async function dl(kindOf: "pdf" | "xlsx") {
    if (!p) return; setBusy(kindOf === "pdf" ? "Preparing PDF…" : "Preparing Excel file…");
    try { await (kindOf === "pdf" ? pnlPdf(p) : pnlExcel(p)); } catch (e) { setErr((e as Error).message); } finally { setBusy(null); }
  }
  const years = Array.from({ length: Math.max(1, now.getFullYear() - 2024 + 1) }, (_, i) => now.getFullYear() - i);
  const shown = p && p.period.from === period.from && p.period.to === period.to ? p : null;

  return (
    <div className="card pnl" id="pnl">
      <div className="pnl-head">
        <div><h2 style={{ marginBottom: 2 }}>Profit and loss statement</h2><div className="muted">{scope ? cols[0]?.name : "All businesses, side by side"} · {period.label}</div></div>
        <div className="pnl-dl">
          <button className="btn small secondary" disabled={!shown || !!busy} onClick={() => dl("pdf")}>Download PDF</button>
          <button className="btn small secondary" disabled={!shown || !!busy} onClick={() => dl("xlsx")}>Download Excel</button>
        </div>
      </div>
      <div className="dash-filters" style={{ marginBottom: 8 }}>
        <div className="period" role="tablist" aria-label="Period type">
          {([["month", "Monthly"], ["quarter", "Quarterly"], ["year", "Yearly"], ["custom", "Custom"]] as [PeriodKind, string][]).map(([k, l]) =>
            <button key={k} role="tab" aria-selected={kind === k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}</button>)}
        </div>
        <select className="seg-select" aria-label="Business" value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="">All businesses</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </select>
      </div>
      <div className="dash-custom">
        {kind === "month" ? <label>Month <select value={month} onChange={(e) => setMonth(+e.target.value)}>{MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label> : null}
        {kind === "quarter" ? <label>Quarter <select value={quarter} onChange={(e) => setQuarter(+e.target.value)}>{[1, 2, 3, 4].map((q) => <option key={q} value={q}>Q{q} ({MONTHS[(q - 1) * 3]}–{MONTHS[(q - 1) * 3 + 2]})</option>)}</select></label> : null}
        {kind !== "custom" ? <label>Year <select value={year} onChange={(e) => setYear(+e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select></label> : <>
          <label>From <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        </>}
      </div>
      <ErrorBox msg={err} />{busy ? <div className="alert info">{busy}</div> : null}
      {!shown ? (err ? null : <p className="muted">Loading…</p>) : (
        <div className="table-wrap">
          <table className="data pnl-table">
            <thead><tr><th></th>{shown.columns.map((c) => <th key={c} className="num">{c}</th>)}</tr></thead>
            <tbody>
              <tr className="sect"><td colSpan={shown.columns.length + 1}>Revenue (income)</td></tr>
              {shown.income.length ? shown.income.map((l) => <tr key={"i" + l.category}><td className="ind">{l.category}</td>{l.amounts.map((a, i) => <td key={i} className="num">{a ? cedi(a) : "–"}</td>)}</tr>)
                : <tr><td className="ind muted" colSpan={shown.columns.length + 1}>No income recorded in this period.</td></tr>}
              <tr className="tot"><td>Total revenue</td>{shown.totalIncome.map((a, i) => <td key={i} className="num">{cedi(a)}</td>)}</tr>
              <tr className="sect"><td colSpan={shown.columns.length + 1}>Operating expenses</td></tr>
              {shown.expense.length ? shown.expense.map((l) => <tr key={"e" + l.category}><td className="ind">{l.category}</td>{l.amounts.map((a, i) => <td key={i} className="num">{a ? cedi(a) : "–"}</td>)}</tr>)
                : <tr><td className="ind muted" colSpan={shown.columns.length + 1}>No expenses recorded in this period.</td></tr>}
              <tr className="tot"><td>Total operating expenses</td>{shown.totalExpense.map((a, i) => <td key={i} className="num">{cedi(a)}</td>)}</tr>
              <tr className="tot"><td>Profit / (loss) before depreciation</td>{shown.beforeDep.map((a, i) => <td key={i} className="num">{money(a)}</td>)}</tr>
              <tr><td className="ind">Depreciation of equipment</td>{shown.depreciation.map((a, i) => <td key={i} className="num">{a ? cedi(a) : "–"}</td>)}</tr>
              <tr className="net"><td>Net profit / (loss)</td>{shown.net.map((a, i) => <td key={i} className={"num " + (a < 0 ? "neg" : "pos")}>{money(a)}</td>)}</tr>
              <tr><td className="muted">Profit margin</td>{shown.net.map((a, i) => <td key={i} className="num muted">{margin(a, shown.totalIncome[i])}</td>)}</tr>
            </tbody>
          </table>
        </div>)}
      <p className="muted" style={{ fontSize: 12, margin: "8px 0 0" }}>Built from every recorded transaction in the period (voided ones left out), with equipment depreciation. This is the same statement shareholders see. Losses are shown in brackets.</p>
    </div>
  );
}
