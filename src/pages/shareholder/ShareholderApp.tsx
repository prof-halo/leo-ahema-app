import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ShellContext, ErrorBox, CreatedBy } from "../../components";
import { signOut, useAuth } from "../../lib/auth";
import { RefreshAppButton } from "../../lib/webUpdate";
import { Ico } from "../owner/OwnerLayout";
import { cedi, dateOnly } from "../../lib/format";
import { AssetRegister, DrawingsList, OwnershipTable, ownership, pct, periodResult, today, useOwnersData, type OwnersData } from "../../lib/owners";
import Privacy from "../Privacy";

function Item({ to, icon, children, end }: { to: string; icon: string; children: ReactNode; end?: boolean }) {
  return <NavLink to={to} end={end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}><Ico d={icon} /><span>{children}</span></NavLink>;
}

/** Read-only app for a business shareholder: only that business's figures (enforced by the database). */
export default function ShareholderApp() {
  const { shareholder } = useAuth();
  const { data, err, reload } = useOwnersData(shareholder?.business_id);
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [loc.pathname]);
  const biz = shareholder?.business_name ?? "Business";
  const initials = (shareholder?.full_name ?? "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  return (
    <ShellContext.Provider value={true}>
      <div className={"shell" + (open ? " nav-open" : "")}>
        <header className="mobile-bar">
          <button className="icon-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Ico d="menu" size={22} /></button>
          <img src="/logo-mark.png" alt="" className="mb-logo" /><span className="brand">{biz}</span>
        </header>
        <div className="scrim" onClick={() => setOpen(false)} />
        <aside className="sidebar" aria-label="Main menu">
          <div className="sb-brand">
            <img className="logo" src="/logo-mark.png" alt="" />
            <div><b>{biz}</b><small>Shareholder</small></div>
          </div>
          <nav>
            <Item to="/" icon="dash" end>Dashboard</Item>
            <Item to="/transactions" icon="list">Transactions</Item>
            <Item to="/statement" icon="sheet">Monthly statement</Item>
            <Item to="/ownership" icon="users">Ownership &amp; capital</Item>
          </nav>
          <div className="sb-foot">
            <RefreshAppButton />
            <div className="me">
              <div className="avatar">{initials}</div>
              <div className="who"><b>{shareholder?.full_name}</b><small>{shareholder?.login_code}</small></div>
              <button className="icon-btn" aria-label="Sign out" title="Sign out" onClick={() => { if (confirm("Sign out?")) void signOut(); }}><Ico d="out" /></button>
            </div>
          </div>
        </aside>
        <main className="content">
          <ErrorBox msg={err} />
          {!data ? <p className="muted">Loading…</p> : (
            <Routes>
              <Route index element={<Dashboard d={data} biz={biz} me={shareholder!.id} onReload={reload} />} />
              <Route path="transactions" element={<TxnPage d={data} biz={biz} />} />
              <Route path="statement" element={<Statement d={data} biz={biz} />} />
              <Route path="ownership" element={<><h1>Ownership &amp; capital</h1><OwnershipTable d={data} /><DrawingsList d={data} /><AssetRegister d={data} /></>} />
              <Route path="privacy" element={<Privacy />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
          <CreatedBy />
        </main>
      </div>
    </ShellContext.Provider>
  );
}

const ym = (d: string) => d.slice(0, 7);
const monthName = (m: string) => new Date(m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const monthStartOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;

const PERIOD_LABEL = { month: "This month", year: "This year", all: "All time" } as const;
const pl = (n: number) => (n < 0 ? "loss" : "profit");

/** Big green (profit) or red (loss) figure. */
function NetHero({ net, label, income, expenses, depreciation, share, sharePct }: { net: number; label: string; income: number; expenses: number; depreciation: number; share?: number; sharePct?: number }) {
  const k = pl(net);
  return (
    <div className={"sh-hero " + k}>
      <div className="sh-hero-top">
        <span className="sh-badge">{k === "profit" ? "▲ Net profit" : "▼ Net loss"}</span>
        <small>{label}</small>
      </div>
      <div className="sh-hero-num">{net < 0 ? "− " : ""}{cedi(Math.abs(net))}</div>
      <div className="sh-hero-eq">
        <span><small>Income</small><b>{cedi(income)}</b></span><i>−</i>
        <span><small>Expenses</small><b>{cedi(expenses)}</b></span><i>−</i>
        <span><small>Depreciation</small><b>{cedi(depreciation)}</b></span>
      </div>
      {share !== undefined ? <div className="sh-hero-share">Your share ({pct(sharePct ?? 0)}): <b>{share < 0 ? "− " : ""}{cedi(Math.abs(share))}</b> {share < 0 ? "loss" : "profit"}</div> : null}
    </div>
  );
}

function monthRows(d: OwnersData, months?: number) {
  const ms = Array.from(new Set(d.txns.filter((t) => t.status !== "voided").map((t) => ym(t.txn_date)))).sort().reverse();
  return (months ? ms.slice(0, months) : ms).map((m) => {
    const end = new Date(+m.slice(0, 4), +m.slice(5, 7), 0); const to = `${m}-${String(end.getDate()).padStart(2, "0")}`;
    return { m, ...periodResult(d, `${m}-01`, to) };
  });
}

/** Net profit per month as bars: green up for profit, red down for loss. */
function NetBars({ d, months = 6 }: { d: OwnersData; months?: number }) {
  const rows = useMemo(() => monthRows(d, months).reverse(), [d, months]);
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.net)));
  const hasLoss = rows.some((r) => r.net < 0), hasProfit = rows.some((r) => r.net >= 0);
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Net profit by month</h2>
      <div className={"sh-bars" + (hasLoss && hasProfit ? " both" : hasLoss ? " lossonly" : "")}>
        {rows.map((r) => (
          <div key={r.m} className="sh-bar-col" title={`${monthName(r.m)}: ${r.net < 0 ? "loss" : "profit"} ${cedi(Math.abs(r.net))}`}>
            <div className="sh-bar-val" style={{ color: r.net < 0 ? "var(--expense)" : "var(--income)" }}><span className="full">{r.net < 0 ? "−" : ""}{cedi(Math.abs(r.net)).replace(/\.00$/, "")}</span><span className="short">{r.net < 0 ? "−" : ""}{Math.abs(r.net) >= 1000 ? `${(Math.abs(r.net) / 1000).toFixed(1)}k` : Math.round(Math.abs(r.net))}</span></div>
            <div className="sh-bar-track"><div className="sh-bar-pos">{r.net >= 0 ? <div className="sh-bar profit" style={{ height: `${(r.net / max) * 100}%` }} /> : null}</div>
              {hasLoss ? <div className="sh-bar-neg">{r.net < 0 ? <div className="sh-bar loss" style={{ height: `${(-r.net / max) * 100}%` }} /> : null}</div> : null}</div>
            <div className="sh-bar-lbl">{new Date(r.m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "short" })}</div>
          </div>
        ))}
      </div>
      <div className="sh-legend"><span><i className="profit" />Profit</span><span><i className="loss" />Loss</span></div>
    </div>
  );
}

function Dashboard({ d, biz, me, onReload }: { d: OwnersData; biz: string; me: string; onReload: () => void }) {
  const [period, setPeriod] = useState<"month" | "year" | "all">("month");
  const from = period === "month" ? monthStartOf() : period === "year" ? `${new Date().getFullYear()}-01-01` : "1900-01-01";
  const r = periodResult(d, from, today());
  const o = useMemo(() => ownership(d), [d]);
  const mine = o.rows.find((x) => x.owner.id === me);
  const first = (mine?.owner.full_name ?? "").split(/\s+/)[0];
  return (
    <div className="sh-dash">
      <div className="sh-head">
        <div>
          <h1 style={{ margin: 0 }}>{first ? `Welcome, ${first}` : `${biz} dashboard`}</h1>
          <p className="muted" style={{ margin: "2px 0 0" }}>{mine ? <><b style={{ color: "var(--navy)" }}>{mine.owner.full_name}</b> · Shareholder, {biz} · <b style={{ color: "var(--navy)" }}>{pct(mine.pct)}</b> share · </> : null}read-only</p>
        </div>
        <div className="sh-head-r">
          <div className="period">{(["month", "year", "all"] as const).map((p) => <button key={p} className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>{PERIOD_LABEL[p]}</button>)}</div>
          <button className="btn small secondary" onClick={onReload}>⟳ Reload</button>
        </div>
      </div>
      <NetHero net={r.net} label={`${PERIOD_LABEL[period]} · ${r.count} entries`} income={r.income} expenses={r.expenses} depreciation={r.depreciation} share={mine ? r.net * mine.pct : undefined} sharePct={mine?.pct} />
      <div className="sh-tiles">
        <div className="sh-tile in"><small>Income</small><b>{cedi(r.income)}</b></div>
        <div className="sh-tile out"><small>Operating expenses</small><b>{cedi(r.expenses)}</b></div>
        <div className="sh-tile"><small>Depreciation</small><b>{cedi(r.depreciation)}</b></div>
        <div className="sh-tile"><small>Profit margin</small><b className={r.net < 0 ? "amt-out" : "amt-in"}>{r.income > 0 ? `${((r.net / r.income) * 100).toFixed(1)}%` : "—"}</b></div>
      </div>
      <div className="sh-cols">
        <NetBars d={d} />
        {mine ? <div className="card sh-pos">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Your position <span className="muted" style={{ fontWeight: 400 }}>(all time)</span></h2>
          <div className="sh-pos-share"><b>{pct(mine.pct)}</b><small>of {biz}</small></div>
          <dl>
            <div><dt>Capital you put in</dt><dd>{cedi(mine.contributed)}</dd></div>
            <div><dt>Your share of profit</dt><dd className={mine.shareOfProfit < 0 ? "amt-out" : "amt-in"}>{mine.shareOfProfit < 0 ? "− " : ""}{cedi(Math.abs(mine.shareOfProfit))}</dd></div>
            <div><dt>Profit shares received</dt><dd>{cedi(mine.profitShares)}</dd></div>
            <div className="tot"><dt>Capital position</dt><dd>{cedi(mine.position)}</dd></div>
          </dl>
        </div> : null}
      </div>
      <MonthTable d={d} months={6} />
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Latest entries</h2>
        {d.txns.filter((t) => t.status !== "voided").slice(0, 8).map((t) => <TxnRow key={t.id} t={t} />)}
        <NavLink to="/transactions">All transactions ›</NavLink>
      </div>
    </div>
  );
}

function MonthTable({ d, months }: { d: OwnersData; months?: number }) {
  const list = useMemo(() => monthRows(d, months), [d, months]);
  const chip = (n: number) => <span className={"sh-chip " + pl(n)}>{n < 0 ? "− " : ""}{cedi(Math.abs(n))}</span>;
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>{months ? `Last ${months} months` : "Month by month"}</h2>
      <table className="data sh-mtable">
        <thead><tr><th>Month</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Depreciation</th><th className="num">Net profit / loss</th></tr></thead>
        <tbody>{list.map((x) => <tr key={x.m}><td data-l="Month"><b>{monthName(x.m)}</b></td><td data-l="Income" className="num amt-in">{cedi(x.income)}</td><td data-l="Expenses" className="num amt-out">{cedi(x.expenses)}</td><td data-l="Depreciation" className="num">{cedi(x.depreciation)}</td><td data-l="Net" className="num">{chip(x.net)}</td></tr>)}
          {!months ? <tr className="tot"><td data-l=""><b>Total</b></td><td data-l="Income" className="num"><b>{cedi(list.reduce((a, x) => a + x.income, 0))}</b></td><td data-l="Expenses" className="num"><b>{cedi(list.reduce((a, x) => a + x.expenses, 0))}</b></td><td data-l="Depreciation" className="num"><b>{cedi(list.reduce((a, x) => a + x.depreciation, 0))}</b></td><td data-l="Net" className="num">{chip(list.reduce((a, x) => a + x.net, 0))}</td></tr> : null}</tbody>
      </table>
    </div>
  );
}

function Statement({ d, biz }: { d: OwnersData; biz: string }) {
  return <div><h1>{biz}: monthly statement</h1><p className="muted">Capital items (shop fit-out, equipment) are not counted as expenses; equipment is depreciated over its life instead.</p><MonthTable d={d} /></div>;
}

function TxnRow({ t }: { t: OwnersData["txns"][number] }) {
  return (
    <div className="list-item" style={t.status === "voided" ? { opacity: .5 } : undefined}>
      <span><b>{t.category_name ?? t.type}</b> <span className="muted">· {dateOnly(t.txn_date)} · {t.reference}</span>
        {t.description ? <div className="muted" style={{ fontSize: 13 }}>{t.description.split(" · [Books")[0]}</div> : null}
        {t.status === "voided" ? <div className="muted" style={{ fontSize: 12 }}>{(t.flags ?? []).includes("moved_to_capital") ? "Moved to capital items" : "Voided"}</div> : null}</span>
      <b className={t.type === "Income" ? "amt-in" : "amt-out"}>{t.type === "Income" ? "+" : "−"} {cedi(t.amount)}</b>
    </div>
  );
}

function TxnPage({ d, biz }: { d: OwnersData; biz: string }) {
  const months = useMemo(() => Array.from(new Set(d.txns.map((t) => ym(t.txn_date)))).sort().reverse(), [d]);
  const [m, setM] = useState(months[0] ?? "");
  const [type, setType] = useState<"" | "Income" | "Expense">("");
  const [q, setQ] = useState("");
  const shown = d.txns.filter((t) => (!m || ym(t.txn_date) === m) && (!type || t.type === type) && (!q || `${t.category_name} ${t.description} ${t.reference}`.toLowerCase().includes(q.toLowerCase())));
  const live = shown.filter((t) => t.status !== "voided");
  const inc = live.filter((t) => t.type === "Income").reduce((a, t) => a + +t.amount, 0), exp = live.filter((t) => t.type === "Expense").reduce((a, t) => a + +t.amount, 0);
  return (
    <div>
      <h1>{biz} transactions</h1>
      <div className="pay-filters" style={{ marginBottom: 8 }}>
        <select value={m} onChange={(e) => setM(e.target.value)}><option value="">All months</option>{months.map((x) => <option key={x} value={x}>{monthName(x)}</option>)}</select>
        <select value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="">Income and expenses</option><option value="Income">Income only</option><option value="Expense">Expenses only</option></select>
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 220 }} />
      </div>
      <div className="pay-kpis"><div className="pay-kpi"><small>Income</small><b className="amt-in">{cedi(inc)}</b></div><div className="pay-kpi"><small>Expenses</small><b className="amt-out">{cedi(exp)}</b></div><div className="pay-kpi"><small>Difference</small><b className={inc - exp < 0 ? "amt-out" : "amt-in"}>{cedi(inc - exp)}</b></div><div className="pay-kpi"><small>Entries</small><b>{live.length}</b></div></div>
      <div className="card">{shown.length ? shown.map((t) => <TxnRow key={t.id} t={t} />) : <p className="muted">No entries.</p>}</div>
    </div>
  );
}
