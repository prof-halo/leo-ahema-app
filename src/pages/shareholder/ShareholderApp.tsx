import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ShellContext, ErrorBox } from "../../components";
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
        </main>
      </div>
    </ShellContext.Provider>
  );
}

const ym = (d: string) => d.slice(0, 7);
const monthName = (m: string) => new Date(m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const monthStartOf = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;

function Dashboard({ d, biz, me, onReload }: { d: OwnersData; biz: string; me: string; onReload: () => void }) {
  const [period, setPeriod] = useState<"month" | "year" | "all">("month");
  const from = period === "month" ? monthStartOf() : period === "year" ? `${new Date().getFullYear()}-01-01` : "1900-01-01";
  const r = periodResult(d, from, today());
  const o = useMemo(() => ownership(d), [d]);
  const mine = o.rows.find((x) => x.owner.id === me);
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ margin: 0 }}>{biz} dashboard</h1>
        <div className="period">{(["month", "year", "all"] as const).map((p) => <button key={p} className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>{p === "month" ? "This month" : p === "year" ? "This year" : "All time"}</button>)}</div>
      </div>
      <p className="muted" style={{ marginTop: 4 }}>Live figures for {biz} only. Read-only. <button className="btn small secondary" onClick={onReload}>Reload</button></p>
      <div className="pay-kpis">
        <div className="pay-kpi"><small>Income</small><b className="amt-in">{cedi(r.income)}</b></div>
        <div className="pay-kpi"><small>Operating expenses</small><b className="amt-out">{cedi(r.expenses)}</b></div>
        <div className="pay-kpi"><small>Depreciation</small><b>{cedi(r.depreciation)}</b></div>
        <div className="pay-kpi"><small>Net profit</small><b className={r.net < 0 ? "amt-out" : "amt-in"}>{cedi(r.net)}</b></div>
        {mine ? <div className="pay-kpi"><small>Your share ({pct(mine.pct)})</small><b>{cedi(r.net * mine.pct)}</b></div> : null}
        <div className="pay-kpi"><small>Entries</small><b>{r.count}</b></div>
      </div>
      {mine ? <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Your position (all time)</h2>
        <div className="or-grid">
          <div><small>Capital you put in</small><b>{cedi(mine.contributed)}</b></div>
          <div><small>Your share</small><b>{pct(mine.pct)}</b></div>
          <div><small>Your share of profit</small><b>{cedi(mine.shareOfProfit)}</b></div>
          <div><small>Profit shares received</small><b>{cedi(mine.profitShares)}</b></div>
          <div><small>Capital position</small><b>{cedi(mine.position)}</b></div>
        </div>
      </div> : null}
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
  const list = useMemo(() => {
    const ms = Array.from(new Set(d.txns.filter((t) => t.status !== "voided").map((t) => ym(t.txn_date)))).sort().reverse();
    return (months ? ms.slice(0, months) : ms).map((m) => {
      const end = new Date(+m.slice(0, 4), +m.slice(5, 7), 0); const to = `${m}-${String(end.getDate()).padStart(2, "0")}`;
      return { m, ...periodResult(d, `${m}-01`, to) };
    });
  }, [d, months]);
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <h2 style={{ fontSize: 16, marginTop: 0 }}>{months ? `Last ${months} months` : "Month by month"}</h2>
      <table className="data">
        <thead><tr><th>Month</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Depreciation</th><th className="num">Net profit</th></tr></thead>
        <tbody>{list.map((x) => <tr key={x.m}><td>{monthName(x.m)}</td><td className="num amt-in">{cedi(x.income)}</td><td className="num amt-out">{cedi(x.expenses)}</td><td className="num">{cedi(x.depreciation)}</td><td className="num"><b className={x.net < 0 ? "amt-out" : ""}>{cedi(x.net)}</b></td></tr>)}
          {!months ? <tr><td><b>Total</b></td><td className="num"><b>{cedi(list.reduce((a, x) => a + x.income, 0))}</b></td><td className="num"><b>{cedi(list.reduce((a, x) => a + x.expenses, 0))}</b></td><td className="num"><b>{cedi(list.reduce((a, x) => a + x.depreciation, 0))}</b></td><td className="num"><b>{cedi(list.reduce((a, x) => a + x.net, 0))}</b></td></tr> : null}</tbody>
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
      <div className="pay-kpis"><div className="pay-kpi"><small>Income</small><b className="amt-in">{cedi(inc)}</b></div><div className="pay-kpi"><small>Expenses</small><b className="amt-out">{cedi(exp)}</b></div><div className="pay-kpi"><small>Difference</small><b>{cedi(inc - exp)}</b></div><div className="pay-kpi"><small>Entries</small><b>{live.length}</b></div></div>
      <div className="card">{shown.length ? shown.map((t) => <TxnRow key={t.id} t={t} />) : <p className="muted">No entries.</p>}</div>
    </div>
  );
}
