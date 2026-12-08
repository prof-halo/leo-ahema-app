import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox } from "../../components";
import { cedi } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import { exportExcel, exportPdf, type Range, type Summary } from "../../lib/exporter";

type Preset = "today" | "week" | "month" | "lastmonth" | "year" | "custom";
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function presetRange(p: Preset): [string, string] {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if (p === "today") return [iso(now), iso(now)];
  if (p === "week") { const s = new Date(now); s.setDate(now.getDate() - ((now.getDay() + 6) % 7)); return [iso(s), iso(now)]; }
  if (p === "lastmonth") return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (p === "year") return [iso(new Date(y, 0, 1)), iso(now)];
  return [iso(new Date(y, m, 1)), iso(now)];
}

function Bars({ rows }: { rows: { label: string; income: number; expense: number }[] }) {
  const max = Math.max(1, ...rows.flatMap((r) => [+r.income, +r.expense]));
  if (!rows.length) return <p className="muted">No transactions in this period.</p>;
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 160, overflowX: "auto", paddingBottom: 18, position: "relative" }}>
      {rows.map((r) => (
        <div key={r.label} title={`${r.label}\nIncome ${cedi(r.income)}\nExpenses ${cedi(r.expense)}`} style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 18, flex: "1 0 18px" }}>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 1, height: 140 }}>
            <div style={{ width: 7, height: `${(r.income / max) * 100}%`, background: "var(--income)", borderRadius: "2px 2px 0 0" }} />
            <div style={{ width: 7, height: `${(r.expense / max) * 100}%`, background: "var(--expense)", borderRadius: "2px 2px 0 0" }} />
          </div>
          <div className="muted" style={{ fontSize: 10 }}>{r.label.slice(8)}</div>
        </div>
      ))}
    </div>
  );
}

function Share({ items }: { items: { label: string; amount: number }[] }) {
  const total = items.reduce((a, b) => a + +b.amount, 0) || 1;
  return (
    <div>{items.map((i) => (
      <div key={i.label} style={{ margin: "6px 0" }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14 }}><span>{i.label}</span><span>{cedi(i.amount)} · {Math.round((+i.amount / total) * 100)}%</span></div>
        <div style={{ height: 6, background: "var(--line)", borderRadius: 3 }}><div style={{ height: 6, width: `${(+i.amount / total) * 100}%`, background: "var(--teal)", borderRadius: 3 }} /></div>
      </div>
    ))}</div>
  );
}

export default function Overview() {
  const { businesses } = useRefData();
  const [preset, setPreset] = useState<Preset>("month");
  const [[from, to], setRange] = useState(presetRange("month"));
  const [biz, setBiz] = useState("");
  const [s, setS] = useState<Summary | null>(null);
  const [pendingCorr, setPendingCorr] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    setS(null); setErr(null);
    supabase.rpc("dashboard_summary", { p_from: from, p_to: to, p_business_id: biz || null }).then(({ data, error }) => (error ? setErr(error.message) : setS(data as Summary)));
  }, [from, to, biz]);
  useEffect(() => { supabase.from("transaction_corrections").select("id", { count: "exact", head: true }).eq("status", "pending").then(({ count }) => setPendingCorr(count ?? 0)); }, []);

  const range: Range = { from, to, businessId: biz || null, businessName: businesses.find((b) => b.id === biz)?.name ?? "All businesses" };
  const days = useMemo(() => (s?.by_day ?? []).map((d) => ({ label: d.day, income: +d.income, expense: +d.expense })), [s]);
  const inc = s ? +s.totals.income : 0, exp = s ? +s.totals.expense : 0;

  async function run(kind: "xlsx" | "pdf") {
    if (!s) return;
    setBusy(kind === "xlsx" ? "Preparing Excel file…" : "Preparing PDF…"); setErr(null);
    try { kind === "xlsx" ? await exportExcel(range, s) : await exportPdf(range, s); } catch (e) { setErr("Export failed: " + (e as Error).message); }
    setBusy(null);
  }

  const P: [Preset, string][] = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["lastmonth", "Last month"], ["year", "This year"], ["custom", "Custom"]];
  return (
    <div>
      <h1>Dashboard</h1>
      <div className="card filters">
        <div className="chips">{P.map(([k, l]) => <button key={k} className={"chip" + (preset === k ? " on" : "")} onClick={() => { setPreset(k); if (k !== "custom") setRange(presetRange(k)); }}>{l}</button>)}</div>
        <div className="row">
          {preset === "custom" ? <>
            <div><label>From</label><input type="date" value={from} max={to} onChange={(e) => setRange([e.target.value, to])} /></div>
            <div><label>To</label><input type="date" value={to} min={from} onChange={(e) => setRange([from, e.target.value])} /></div>
          </> : null}
          <div><label>Business</label><select value={biz} onChange={(e) => setBiz(e.target.value)}><option value="">All businesses</option>{businesses.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></div>
          <div style={{ alignSelf: "flex-end" }}>
            <button className="btn small secondary" disabled={!s || !!busy} onClick={() => run("xlsx")}>Export Excel</button>{" "}
            <button className="btn small secondary" disabled={!s || !!busy} onClick={() => run("pdf")}>Export PDF</button>
          </div>
        </div>
        <div className="muted">{from} to {to} · {range.businessName} · voided transactions excluded</div>
      </div>
      <ErrorBox msg={err} />{busy ? <div className="alert info">{busy}</div> : null}
      {!s ? (err ? null : <p className="muted">Loading…</p>) : <>
        <div className="row" style={{ alignItems: "stretch" }}>
          <div className="card"><div className="muted">Income</div><div className="amt-in" style={{ fontSize: 24 }}>{cedi(inc)}</div></div>
          <div className="card"><div className="muted">Expenses</div><div className="amt-out" style={{ fontSize: 24 }}>{cedi(exp)}</div></div>
          <div className="card"><div className="muted">Net</div><div style={{ fontSize: 24, fontWeight: 700, color: inc - exp < 0 ? "var(--expense)" : undefined }}>{cedi(inc - exp)}</div></div>
          <div className="card"><div className="muted">Transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{s.totals.count}</div></div>
        </div>
        {s.totals.flagged || pendingCorr ? (
          <div className="alert warn">
            {s.totals.flagged ? <><Link to="/owner/transactions?status=flagged">{s.totals.flagged} flagged transaction{s.totals.flagged > 1 ? "s" : ""}</Link> in this period. </> : null}
            {pendingCorr ? <><Link to="/owner/corrections">{pendingCorr} correction request{pendingCorr > 1 ? "s" : ""}</Link> waiting.</> : null}
          </div>
        ) : null}
        <div className="card">
          <h2>Daily income and expenses</h2>
          <div className="muted" style={{ fontSize: 13 }}><span style={{ color: "var(--income)" }}>■</span> Income <span style={{ color: "var(--expense)" }}>■</span> Expenses</div>
          <Bars rows={days} />
        </div>
        <div className="card">
          <h2>By business</h2>
          <table className="data">
            <thead><tr><th>Business</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Net</th><th className="num">Count</th></tr></thead>
            <tbody>{s.by_business.length === 0 ? <tr><td colSpan={5} className="muted">No transactions in this period.</td></tr> : s.by_business.map((b) => (
              <tr key={b.name}><td>{b.name}</td><td className="num amt-in">{cedi(b.income)}</td><td className="num amt-out">{cedi(b.expense)}</td><td className="num">{cedi(b.income - b.expense)}</td><td className="num">{b.count}</td></tr>))}</tbody>
          </table>
        </div>
        <div className="row" style={{ alignItems: "stretch" }}>
          <div className="card" style={{ flex: 1, minWidth: 260 }}><h2>Income by category</h2><Share items={s.by_category.filter((c) => c.type === "Income").map((c) => ({ label: c.category, amount: c.amount }))} /></div>
          <div className="card" style={{ flex: 1, minWidth: 260 }}><h2>Expenses by category</h2><Share items={s.by_category.filter((c) => c.type === "Expense").map((c) => ({ label: c.category, amount: c.amount }))} /></div>
        </div>
        <div className="card"><h2>Income by payment method</h2><Share items={s.by_payment.filter((p) => p.type === "Income").map((p) => ({ label: p.method ?? "Not given", amount: p.amount }))} /></div>
        <div className="card">
          <h2>By employee</h2>
          <table className="data">
            <thead><tr><th>Employee</th><th className="num">Income recorded</th><th className="num">Expenses recorded</th><th className="num">Entries</th></tr></thead>
            <tbody>{s.by_employee.length === 0 ? <tr><td colSpan={4} className="muted">None.</td></tr> : s.by_employee.map((e) => (
              <tr key={(e.code ?? "") + e.name}><td>{e.name ?? "Owner/import"} {e.code ? <span className="muted">({e.code})</span> : null}</td><td className="num">{cedi(e.income)}</td><td className="num">{cedi(e.expense)}</td><td className="num">{e.count}</td></tr>))}</tbody>
          </table>
        </div>
        <div className="card">
          <h2>Attendance</h2>
          <table className="data">
            <thead><tr><th>Employee</th><th className="num">Days</th><th className="num">Hours</th><th className="num">Auto clock-outs</th><th className="num">Unverified clock-ins</th></tr></thead>
            <tbody>{s.attendance.length === 0 ? <tr><td colSpan={5} className="muted">No attendance in this period.</td></tr> : s.attendance.map((a) => (
              <tr key={a.code}><td>{a.name} <span className="muted">({a.code})</span>{a.open ? <span className="badge teal">clocked in</span> : null}</td><td className="num">{a.days}</td><td className="num">{a.hours}</td><td className="num">{a.auto_closed}</td><td className="num">{a.unverified}</td></tr>))}</tbody>
          </table>
          <Link to="/owner/attendance">Open attendance details</Link>
        </div>
      </>}
    </div>
  );
}
