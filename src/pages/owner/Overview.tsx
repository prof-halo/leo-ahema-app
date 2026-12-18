import { useAuth } from "../../lib/auth";
import { GrowthGrid, ShareValueCard, ShareValuesTable, useShareValues } from "../../lib/shareValue";
import TargetsCard from "./TargetsCard";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox } from "../../components";
import { cedi } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import StaffPay from "./StaffPay";
import { UnpaidSalaryReminder } from "../../lib/payroll";
import { exportExcel, exportPdf, type Range, type Summary } from "../../lib/exporter";

type Preset = "today" | "week" | "month" | "lastmonth" | "year" | "all" | "custom";
const iso = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
function presetRange(p: Preset): [string, string] {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth();
  if (p === "today") return [iso(now), iso(now)];
  if (p === "week") { const s = new Date(now); s.setDate(now.getDate() - ((now.getDay() + 6) % 7)); return [iso(s), iso(now)]; }
  if (p === "lastmonth") return [iso(new Date(y, m - 1, 1)), iso(new Date(y, m, 0))];
  if (p === "year") return [iso(new Date(y, 0, 1)), iso(now)];
  return [iso(new Date(y, m, 1)), iso(now)];
}

const BIZ_COLOR: Record<string, string> = { LeoPrints: "var(--b1)", "Ahema Aqua": "var(--b3)", "LeoNet Wifi": "var(--b2)", "PATH Group Limited": "var(--b4)" };
const bizColor = (n: string) => BIZ_COLOR[n] ?? "var(--muted)";
const short = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
const long = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const pct = (n: number) => (isFinite(n) ? `${n >= 0 ? "" : "−"}${Math.abs(n).toFixed(1)}%` : "–");

/** Daily income vs expense columns with hover tooltip. One y-axis (GH₵). */
function DailyChart({ rows }: { rows: { day: string; income: number; expense: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!rows.length) return <p className="muted">No transactions in this period.</p>;
  const W = Math.max(320, rows.length * 34), H = 190, pad = { l: 44, b: 22, t: 8 };
  const max = Math.max(1, ...rows.flatMap((r) => [r.income, r.expense]));
  const nice = Math.pow(10, Math.floor(Math.log10(max))); const top = Math.ceil(max / nice) * nice;
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / top);
  const slot = (W - pad.l) / rows.length, bw = Math.min(12, (slot - 6) / 2);
  const ticks = [0, top / 2, top];
  const every = Math.ceil(rows.length / 10);
  const bar = (x: number, v: number, c: string) => { const h = (H - pad.b) - y(v); if (h <= 0) return null; const r = Math.min(4, h, bw / 2);
    return <path d={`M${x},${H - pad.b} v${-(h - r)} q0,${-r} ${r},${-r} h${bw - 2 * r} q${r},0 ${r},${r} v${h - r} z`} fill={c} />; };
  const hv = hover != null ? rows[hover] : null;
  return (
    <div className="chart" style={{ overflowX: "auto" }} onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ minWidth: W > 600 ? W : undefined, height: H }} role="img" aria-label="Daily income and expenses">
        {ticks.map((t) => <g key={t}><line x1={pad.l} x2={W} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth={1} /><text x={pad.l - 6} y={y(t) + 4} fontSize={11} textAnchor="end" fill="var(--muted)">{t >= 1000 ? `${t / 1000}k` : t}</text></g>)}
        {rows.map((r, i) => { const x0 = pad.l + i * slot + (slot - (2 * bw + 2)) / 2; return (
          <g key={r.day} onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}>
            <rect x={pad.l + i * slot} y={pad.t} width={slot} height={H - pad.t - pad.b} fill={hover === i ? "var(--teal-soft)" : "transparent"} />
            {bar(x0, r.income, "var(--s-income)")}{bar(x0 + bw + 2, r.expense, "var(--s-expense)")}
            {i % every === 0 ? <text x={pad.l + i * slot + slot / 2} y={H - 6} fontSize={11} textAnchor="middle" fill="var(--muted)">{short(r.day)}</text> : null}
          </g>); })}
      </svg>
      {hv ? <div className="tip" style={{ left: `${((pad.l + hover! * slot + slot / 2) / W) * 100}%`, top: 8 }}>
        <b>{short(hv.day)}</b><br />Income {cedi(hv.income)}<br />Expenses {cedi(hv.expense)}<br />Net <b>{hv.income - hv.expense < 0 ? "−" : ""}{cedi(Math.abs(hv.income - hv.expense))}</b></div> : null}
    </div>
  );
}

function useWidth<T extends HTMLElement>(dep: unknown): [React.RefObject<T>, number] {
  const ref = useRef<T>(null); const [w, setW] = useState(600);
  useLayoutEffect(() => { const el = ref.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth || 600)); ro.observe(el); setW(el.clientWidth || 600); return () => ro.disconnect(); }, [dep]);
  return [ref, w];
}

/** Running profit/loss across the period. Zero line marked. */
function CumulativeChart({ rows }: { rows: { day: string; income: number; expense: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [ref, W] = useWidth<HTMLDivElement>(rows.length >= 2);
  if (rows.length < 2) return <p className="muted">Needs at least two days of data.</p>;
  let run = 0; const pts = rows.map((r) => ({ day: r.day, v: (run += r.income - r.expense) }));
  const H = 170, pad = { l: 52, r: 12, t: 12, b: 22 };
  const lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v)); const span = hi - lo || 1;
  const x = (i: number) => pad.l + (W - pad.l - pad.r) * (i / (pts.length - 1));
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - (v - lo) / span);
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.v)}`).join(" ");
  const last = pts[pts.length - 1]; const col = last.v >= 0 ? "var(--income)" : "var(--expense)";
  const hv = hover != null ? pts[hover] : null;
  return (
    <div className="chart" ref={ref} onMouseLeave={() => setHover(null)}
      onMouseMove={(e) => { const b = (e.currentTarget as HTMLDivElement).getBoundingClientRect(); const fx = ((e.clientX - b.left) / b.width) * W; setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((fx - pad.l) / (W - pad.l - pad.r)) * (pts.length - 1))))); }}>
      <svg viewBox={`0 0 ${W} ${H}`} style={{ height: H }} role="img" aria-label="Running profit or loss">
        {[lo, 0, hi].filter((v, i, a) => a.indexOf(v) === i).map((t) => <g key={t}><line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--muted)" : "var(--line)"} strokeWidth={1} /><text x={pad.l - 6} y={y(t) + 4} fontSize={11} textAnchor="end" fill="var(--muted)">{Math.round(t).toLocaleString()}</text></g>)}
        <path d={`${d} L${x(pts.length - 1)},${y(0)} L${x(0)},${y(0)} z`} fill={col} opacity={0.1} />
        <path d={d} fill="none" stroke={col} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(pts.length - 1)} cy={y(last.v)} r={4.5} fill={col} stroke="#fff" strokeWidth={2} />
        <text x={pad.l} y={H - 6} fontSize={11} fill="var(--muted)">{short(pts[0].day)}</text>
        <text x={W - pad.r} y={H - 6} fontSize={11} textAnchor="end" fill="var(--muted)">{short(last.day)}</text>
        {hv ? <><line x1={x(hover!)} x2={x(hover!)} y1={pad.t} y2={H - pad.b} stroke="var(--muted)" strokeWidth={1} /><circle cx={x(hover!)} cy={y(hv.v)} r={4.5} fill={col} stroke="#fff" strokeWidth={2} /></> : null}
      </svg>
      {hv ? <div className="tip" style={{ left: `${(x(hover!) / W) * 100}%`, top: 4 }}><b>{short(hv.day)}</b><br />Running {hv.v >= 0 ? "profit" : "loss"}: <b>{cedi(Math.abs(hv.v))}</b></div> : null}
    </div>
  );
}

function HBars({ items, color }: { items: { label: string; amount: number }[]; color: string }) {
  if (!items.length) return <p className="muted">None in this period.</p>;
  const total = items.reduce((a, b) => a + b.amount, 0) || 1, max = Math.max(...items.map((i) => i.amount)) || 1;
  return <div>{items.map((i) => (
    <div className="hbar" key={i.label}>
      <div className="t"><span>{i.label}</span><span>{cedi(i.amount)} <span className="muted">· {Math.round((i.amount / total) * 100)}%</span></span></div>
      <div className="b" style={{ width: `${Math.max(2, (i.amount / max) * 100)}%`, background: color }} />
    </div>))}</div>;
}

function PL({ v }: { v: number }) {
  return v >= 0 ? <span className="pill profit">▲ Profit</span> : <span className="pill loss">▼ Loss</span>;
}

export default function Overview() {
  const { businesses } = useRefData();
  const { profile } = useAuth();
  const [preset, setPreset] = useState<Preset>("month");
  const [[from, to], setRange] = useState(presetRange("month"));
  const [biz, setBiz] = useState("");
  const [s, setS] = useState<Summary | null>(null);
  const [prev, setPrev] = useState<Summary["totals"] | null>(null);
  const [onDuty, setOnDuty] = useState<number | null>(null);
  const [pendingCorr, setPendingCorr] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Previous period of the same length, for the "vs previous" comparison.
  const days = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000) + 1;
  const pTo = iso(new Date(new Date(from + "T12:00:00").getTime() - 86400000));
  const pFrom = iso(new Date(new Date(from + "T12:00:00").getTime() - days * 86400000));

  useEffect(() => {
    setS(null); setPrev(null); setErr(null);
    const b = biz || null;
    supabase.rpc("dashboard_summary", { p_from: from, p_to: to, p_business_id: b }).then(({ data, error }) => (error ? setErr(error.message) : setS(data as Summary)));
    supabase.rpc("dashboard_summary", { p_from: pFrom, p_to: pTo, p_business_id: b }).then(({ data }) => setPrev(data ? (data as Summary).totals : null));
  }, [from, to, biz]);
  useEffect(() => {
    supabase.from("transaction_corrections").select("id", { count: "exact", head: true }).eq("status", "pending").then(({ count }) => setPendingCorr(count ?? 0));
    supabase.from("attendance_sessions").select("id", { count: "exact", head: true }).eq("status", "open").neq("employee_id", profile?.id ?? "").then(({ count }) => setOnDuty(count ?? 0)); // staff only, not the CEO
  }, []);

  const range: Range = { from, to, businessId: biz || null, businessName: businesses.find((b) => b.id === biz)?.name ?? "All businesses" };
  const daily = useMemo(() => (s?.by_day ?? []).map((d) => ({ day: d.day, income: +d.income, expense: +d.expense })), [s]);
  const inc = s ? +s.totals.income : 0, exp = s ? +s.totals.expense : 0, net = inc - exp;
  const margin = inc ? (net / inc) * 100 : NaN;
  const prevNet = prev ? +prev.income - +prev.expense : null;
  const activeDays = daily.length;
  const order = Object.keys(BIZ_COLOR);
  const bizRows = [...(s?.by_business ?? [])].sort((a, b) => (order.indexOf(a.name) + 99 * +!order.includes(a.name)) - (order.indexOf(b.name) + 99 * +!order.includes(b.name))).map((b) => ({ ...b, income: +b.income, expense: +b.expense, net: +b.income - +b.expense }));
  const best = [...bizRows].sort((a, b) => b.net - a.net)[0];
  const [ceoPct, setCeoPct] = useState<Record<string, number>>({});
  useEffect(() => { void supabase.rpc("ceo_ownership").then(({ data }) => setCeoPct(Object.fromEntries(((data ?? []) as { business_name: string; pct: number }[]).map((r) => [r.business_name, +r.pct])))); }, []);

  // "All time": from the first recorded transaction to today.
  async function allTime() {
    const { data } = await supabase.from("transactions").select("txn_date").order("txn_date", { ascending: true }).limit(1);
    const first = (data?.[0] as { txn_date: string } | undefined)?.txn_date ?? iso(new Date());
    setRange([first, iso(new Date())]);
  }

  async function run(kind: "xlsx" | "pdf") {
    if (!s) return;
    setBusy(kind === "xlsx" ? "Preparing Excel file…" : "Preparing PDF…"); setErr(null);
    try { kind === "xlsx" ? await exportExcel(range, s) : await exportPdf(range, s); } catch (e) { setErr("Export failed: " + (e as Error).message); }
    setBusy(null);
  }

  const P: [Preset, string][] = [["today", "Today"], ["week", "This week"], ["month", "This month"], ["lastmonth", "Last month"], ["year", "This year"], ["all", "All time"], ["custom", "Custom"]];
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", flexWrap: "wrap", gap: 8 }}>
        <div><div className="group-title"><img src="/arleosa-mark.png" alt="" />ARLEOSA GROUP LIMITED – Business Management System</div><h1 style={{ marginBottom: 2 }}>CEO Dashboard</h1><div className="muted">{range.businessName} · {preset === "all" ? `All time (${long(from)} – ${long(to)})` : `${short(from)} – ${short(to)}`}</div></div>
        <div>
          <button className="btn small secondary" disabled={!s || !!busy} onClick={() => run("xlsx")}>Export Excel</button>{" "}
          <button className="btn small secondary" disabled={!s || !!busy} onClick={() => run("pdf")}>Export PDF</button>
        </div>
      </div>
      <div className="dash-filters">
        <div className="period" role="tablist" aria-label="Time period">{P.map(([k, l]) => <button key={k} role="tab" aria-selected={preset === k} className={preset === k ? "on" : ""} onClick={() => { setPreset(k); if (k === "all") void allTime(); else if (k !== "custom") setRange(presetRange(k)); }}>{l}</button>)}</div>
      </div>
      <div className="biz-tabs" role="tablist" aria-label="Business">
        <button role="tab" aria-selected={!biz} className={!biz ? "on" : ""} onClick={() => setBiz("")}>All</button>
        {[...businesses].sort((a, b) => (order.indexOf(a.name) + 99 * +!order.includes(a.name)) - (order.indexOf(b.name) + 99 * +!order.includes(b.name))).map((b) =>
          <button key={b.id} role="tab" aria-selected={biz === b.id} className={biz === b.id ? "on" : ""} style={{ ["--bc" as string]: bizColor(b.name) }} onClick={() => setBiz(b.id)}>{b.name}</button>)}
      </div>
      {preset === "custom" ? <div className="dash-custom">
        <label>From <input type="date" value={from} max={to} onChange={(e) => setRange([e.target.value, to])} /></label>
        <label>To <input type="date" value={to} min={from} onChange={(e) => setRange([from, e.target.value])} /></label>
      </div> : null}
      <UnpaidSalaryReminder />
      <ErrorBox msg={err} />{busy ? <div className="alert info">{busy}</div> : null}
      {!s ? (err ? null : <p className="muted">Loading…</p>) : <>
        <div className="dash-hero">
          <div>
            <div className="lbl">Overall {net >= 0 ? "profit" : "loss"}</div>
            <div className="big">{net < 0 ? "−" : ""}{cedi(Math.abs(net))}</div>
            <PL v={net} /> <span style={{ marginLeft: 8, fontSize: 14 }}>Profit margin <b>{pct(margin)}</b></span>
            {prevNet != null && preset !== "all" ? <div className="delta">{net - prevNet >= 0 ? "▲" : "▼"} {cedi(Math.abs(net - prevNet))} {net - prevNet >= 0 ? "better" : "worse"} than the previous {days} day{days > 1 ? "s" : ""} ({prevNet < 0 ? "−" : ""}{cedi(Math.abs(prevNet))})</div> : null}
          </div>
          <div className="hero-side">
            <div><span className="lbl">Income</span><b>{cedi(inc)}</b></div>
            <div><span className="lbl">Expenses</span><b>{cedi(exp)}</b></div>
          </div>
        </div>

        <div className="kpis">
          <div className="kpi"><div className="k">Avg daily income</div><div className="v">{cedi(activeDays ? inc / activeDays : 0)}</div><div className="s">over {activeDays} trading day{activeDays === 1 ? "" : "s"}</div></div>
          <div className="kpi"><div className="k">Expense ratio</div><div className="v">{inc ? `${((exp / inc) * 100).toFixed(0)}%` : "–"}</div><div className="s">of income spent</div></div>
          <div className="kpi"><div className="k">Best business</div><div className="v" style={{ fontSize: 18 }}>{best ? best.name : "–"}</div><div className="s">{best ? `${best.net < 0 ? "−" : ""}${cedi(Math.abs(best.net))} net` : ""}</div></div>
          <div className="kpi"><div className="k">Transactions</div><div className="v">{s.totals.count}</div><div className="s">{prev && preset !== "all" ? `${prev.count} in previous period` : ""}</div></div>
          <div className="kpi"><div className="k">Staff on duty now</div><div className="v">{onDuty ?? "–"}</div><div className="s"><Link to="/owner/attendance">attendance</Link></div></div>
          <div className="kpi"><div className="k">Needs review</div><div className="v" style={{ color: s.totals.flagged + pendingCorr ? "var(--warn)" : undefined }}>{s.totals.flagged + pendingCorr}</div>
            <div className="s"><Link to="/owner/transactions?status=flagged">{s.totals.flagged} flagged</Link> · <Link to="/owner/corrections">{pendingCorr} corrections</Link></div></div>
        </div>

        <h2>Business performance</h2>
        <div className="biz-grid">
          {bizRows.length === 0 ? <p className="muted">No transactions in this period.</p> : bizRows.map((b) => {
            const m = b.income ? (b.net / b.income) * 100 : NaN, tot = b.income + b.expense || 1;
            return (
              <div className="biz-card" key={b.name} style={{ ["--bc" as string]: bizColor(b.name) }}>
                <h3>{b.name} <PL v={b.net} /></h3>
                <div className="row2"><span className="muted">Income</span><span>{cedi(b.income)}</span></div>
                <div className="row2"><span className="muted">Expenses</span><span>{cedi(b.expense)}</span></div>
                <div className="track"><div style={{ width: `${(b.income / tot) * 100}%`, background: "var(--s-income)" }} /><div style={{ width: `${(b.expense / tot) * 100}%`, background: "var(--s-expense)" }} /></div>
                <div className="net" style={{ color: b.net >= 0 ? "var(--income)" : "var(--expense)" }}>{b.net < 0 ? "−" : ""}{cedi(Math.abs(b.net))}</div>
                <div className="muted">Margin {pct(m)} · {b.count} entries</div>
              </div>);
          })}
        </div>

        <AttributableShare rows={bizRows} shares={ceoPct} single={!!biz} />
        <ShareValues only={biz || null} />
        <TargetsCard businesses={businesses} />
        <StaffPay />

        <div className="card">
          <h2>Daily income and expenses</h2>
          <div className="legend"><span><i style={{ background: "var(--s-income)" }} />Income</span><span><i style={{ background: "var(--s-expense)" }} />Expenses</span></div>
          <DailyChart rows={daily} />
          <details className="tbl"><summary>Show as table</summary>
            <table className="data"><thead><tr><th>Date</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Net</th></tr></thead>
              <tbody>{daily.map((d) => <tr key={d.day}><td>{short(d.day)}</td><td className="num">{cedi(d.income)}</td><td className="num">{cedi(d.expense)}</td><td className="num">{cedi(d.income - d.expense)}</td></tr>)}</tbody></table>
          </details>
        </div>
        <div className="card">
          <h2>Running profit / loss</h2>
          <div className="muted" style={{ marginBottom: 6 }}>Cumulative net across the period. Above the line = in profit.</div>
          <CumulativeChart rows={daily} />
        </div>

        <div className="two-col">
          <div className="card"><h2>Where income comes from</h2><HBars color="var(--s-income)" items={s.by_category.filter((c) => c.type === "Income").map((c) => ({ label: c.category, amount: +c.amount })).slice(0, 8)} /></div>
          <div className="card"><h2>Where money goes</h2><HBars color="var(--s-expense)" items={s.by_category.filter((c) => c.type === "Expense").map((c) => ({ label: c.category, amount: +c.amount })).slice(0, 8)} /></div>
        </div>
        <div className="two-col">
          <div className="card"><h2>Income by payment method</h2><HBars color="var(--s-income)" items={s.by_payment.filter((p) => p.type === "Income").map((p) => ({ label: p.method ?? "Not given", amount: +p.amount }))} /></div>
          <div className="card">
            <h2>Staff activity</h2>
            <table className="data">
              <thead><tr><th>Employee</th><th className="num">Entries</th><th className="num">Days</th><th className="num">Hours</th></tr></thead>
              <tbody>{(() => {
                const names = Array.from(new Set([...s.by_employee.filter((e) => e.code).map((e) => e.code!), ...s.attendance.map((a) => a.code)]));
                if (!names.length) return <tr><td colSpan={4} className="muted">No staff activity in this period.</td></tr>;
                return names.map((c) => { const e = s.by_employee.find((x) => x.code === c), a = s.attendance.find((x) => x.code === c);
                  return <tr key={c}><td>{e?.name ?? a?.name} <span className="muted">({c})</span>{a?.open ? <span className="badge teal">on duty</span> : null}{a?.auto_closed ? <span className="badge warn">{a.auto_closed} auto clock-out</span> : null}</td><td className="num">{e?.count ?? 0}</td><td className="num">{a?.days ?? 0}</td><td className="num">{a?.hours ?? 0}</td></tr>; });
              })()}</tbody>
            </table>
            {s.by_employee.some((e) => !e.code) ? <div className="muted" style={{ marginTop: 6 }}>Plus {s.by_employee.filter((e) => !e.code).reduce((a, e) => a + e.count, 0)} entries imported from the workbook.</div> : null}
          </div>
        </div>
      </>}
    </div>
  );
}

/** Full-company results next to the CEO's own share (PATH Group counts at the CEO's shareholding, not 100%). */
function AttributableShare({ rows, shares, single }: { rows: { name: string; income: number; expense: number; net: number }[]; shares: Record<string, number>; single: boolean }) {
  if (!rows.length || !Object.keys(shares).length) return null;
  const list = rows.map((r) => { const p = shares[r.name] ?? 1; return { ...r, p, mine: r.net * p }; });
  const full = list.reduce((a, r) => a + r.net, 0), mine = list.reduce((a, r) => a + r.mine, 0);
  const sgn = (n: number) => `${n < 0 ? "−" : ""}${cedi(Math.abs(n))}`;
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Company results and your attributable share</h2>
      <p className="muted" style={{ marginTop: 0 }}>Company figures are always shown in full. Your share counts each business at your ownership, so PATH Group Limited counts at your shareholding, not 100%. Before depreciation, as on this dashboard.</p>
      <div className="table-wrap"><table className="data pnl-table">
        <thead><tr><th>Business</th><th className="num">Company net (100%)</th><th className="num">Your ownership</th><th className="num">Your share</th></tr></thead>
        <tbody>{list.map((r) => <tr key={r.name}><td>{r.name}</td><td className={"num " + (r.net < 0 ? "neg" : "pos")}>{sgn(r.net)}</td><td className="num">{(r.p * 100).toFixed(2)}%</td><td className={"num " + (r.mine < 0 ? "neg" : "pos")}>{sgn(r.mine)}</td></tr>)}
          {!single && list.length > 1 ? <tr className="net"><td>Total</td><td className={"num " + (full < 0 ? "neg" : "pos")}>{sgn(full)}</td><td className="num"></td><td className={"num " + (mine < 0 ? "neg" : "pos")}>{sgn(mine)}</td></tr> : null}</tbody>
      </table></div>
    </div>
  );
}

/** Live value per share for each business (or just the selected one). */
function ShareValues({ only }: { only: string | null }) {
  const { list, err } = useShareValues();
  if (err) return <ErrorBox msg={err} />;
  if (!list) return null;
  const rows = only ? list.filter((v) => v.business_id === only) : list;
  if (only && rows[0]) return <ShareValueCard v={rows[0]} />;
  return <><ShareValuesTable list={rows} /><GrowthGrid list={rows} /></>;
}
