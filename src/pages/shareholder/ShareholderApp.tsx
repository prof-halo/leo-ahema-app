import { useEffect, useMemo, useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ShellContext, ErrorBox, CreatedBy } from "../../components";
import { signOut, useAuth } from "../../lib/auth";
import { RefreshAppButton } from "../../lib/webUpdate";
import { Ico } from "../owner/OwnerLayout";
import { cedi, dateOnly } from "../../lib/format";
import { AssetRegister, DrawingsList, OwnershipTable, activeMonths, monthEnd, ownership, pct, periodResult, today, useOwnersData, type OwnersData } from "../../lib/owners";
import { supabase } from "../../lib/supabase";
import { ShareValueCard, useShareValue } from "../../lib/shareValue";
import { AnnouncementList, DocumentList, logEvent, usePortal } from "../../lib/portal";
import Privacy from "../Privacy";
import ShareRegisterPage from "../ShareRegister";
import { useMyRegisters } from "../../lib/shareRegister";
import MyProfile from "../MyProfile";
import { AcctBooks, AcctDebts, AcctDividends, AcctExpenses } from "./Accountant";
import { shareholderPnlPdf, shareholderStatementPdf, type ShPeriod } from "../../lib/shareholderPdf";

function Item({ to, icon, children, end }: { to: string; icon: string; children: ReactNode; end?: boolean }) {
  return <NavLink to={to} end={end} className={({ isActive }) => "nav-item" + (isActive ? " active" : "")}><Ico d={icon} /><span>{children}</span></NavLink>;
}

/** Overview figures worked out by the database (shareholder_overview). */
interface Overview { net_profit_all_time: number; dividends_declared: number; dividends_paid: number; dividends_unpaid: number; profit_shares_before_dividends: number; retained_earnings: number;
  cash: { as_of: string; cash: number; bank: number; momo: number; total: number } | null; creditors: number; shareholder_loans: number; debtors: number; liabilities_total: number;
  my: { declaration_id: string; declared_on: string; period_from: string; period_to: string; pool: number; pct: number; amount: number; paid: number }[] }

/** Brand mark for the shareholder's business: the lion for Leo-Ahema businesses, the PATH arrow for PATH Group. */
function Mark({ path, cls }: { path: boolean; cls: string }) {
  return <img src={path ? "/path-mark.png" : "/logo-mark.png"} alt="" className={cls} />;
}

/** Read-only app for a business shareholder: only the businesses they hold shares in (enforced by the database). */
export default function ShareholderApp() {
  const { shareholder, session } = useAuth();
  const holdings = shareholder?.holdings ?? [];
  const [hid, setHid] = useState<string>(() => localStorage.getItem("la_sh_holding") ?? "");
  const h = holdings.find((x) => x.id === hid) ?? holdings[0];
  const { data, err, reload } = useOwnersData(h?.business_id);
  const [ov, setOv] = useState<Overview | null>(null);
  useEffect(() => { setOv(null); if (h) void supabase.rpc("shareholder_overview", { p_business: h.business_id }).then(({ data }) => setOv((data ?? null) as Overview | null)); }, [h?.business_id]);
  const register = useMyRegisters(session?.user.id)?.some((x) => x.business_id === h?.business_id) ?? null;
  const [open, setOpen] = useState(false);
  const loc = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); if (h) logEvent(h.business_id, "view", loc.pathname); }, [loc.pathname, h?.business_id]);
  const path = h?.brand_group === "path";
  const biz = path ? "PATH GROUP LIMITED" : (h?.business_name ?? "Business");
  const acct = !!h?.is_accountant;
  const sec = !!h?.is_secretary;
  const sub = acct || sec ? `${[acct ? "Chief Accountant" : "", sec ? "Company Secretary" : ""].filter(Boolean).join(" · ")} · Shareholder` : path ? "Shareholder portal" : `${h?.brand_name ?? "Leo-Ahema Ventures"} · Shareholder`;
  const initials = (shareholder?.full_name ?? "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const me = data?.register.find((r) => r.is_me)?.owner_id ?? h?.id ?? "";
  const pick = (id: string) => { localStorage.setItem("la_sh_holding", id); setHid(id); };
  return (
    <ShellContext.Provider value={true}>
      <div className={"shell" + (open ? " nav-open" : "") + (path ? " brand-path" : "")}>
        <header className="mobile-bar">
          <button className="icon-btn" aria-label="Open menu" onClick={() => setOpen(true)}><Ico d="menu" size={22} /></button>
          <Mark path={path} cls="mb-logo" /><span className="brand">{biz}</span>
        </header>
        <div className="scrim" onClick={() => setOpen(false)} />
        <aside className="sidebar" aria-label="Main menu">
          <div className="sb-brand">
            <Mark path={path} cls="logo" />
            <div><b>{biz}</b><small>{sub}</small></div>
          </div>
          {holdings.length > 1 ? <div style={{ padding: "0 12px 8px" }}><label className="muted" style={{ fontSize: 12 }}>Business</label>
            <select aria-label="Business" value={h?.id} onChange={(e) => pick(e.target.value)}>{holdings.map((x) => <option key={x.id} value={x.id}>{x.brand_group === "path" ? "PATH Group Limited" : x.business_name}</option>)}</select></div> : null}
          <nav>
            <Item to="/" icon="dash" end>Dashboard</Item>
            <Item to="/statement" icon="sheet">Statements &amp; PDFs</Item>
            {data?.txnsAllowed !== false ? <Item to="/transactions" icon="list">Transactions</Item> : null}
            <Item to="/ownership" icon="users">Ownership &amp; capital</Item>
            {register ? <Item to="/share-register" icon="audit">Company &amp; ownership</Item> : null}
            <Item to="/dividends" icon="cash">Dividends</Item>
            <Item to="/announcements" icon="bell">Announcements &amp; meetings</Item>
            <Item to="/documents" icon="cloud">Documents</Item>
            {acct ? <>
              <div className="nav-label" style={{ padding: "10px 14px 2px", fontSize: 11, letterSpacing: ".06em", textTransform: "uppercase", opacity: .7 }}>Chief Accountant</div>
              <Item to="/books" icon="sheet">Books &amp; Excel</Item>
              <Item to="/debts" icon="list">Debtors &amp; creditors</Item>
              <Item to="/expense-requests" icon="cash">Expense approvals</Item>
              <Item to="/dividends-cash" icon="cash">Dividends &amp; cash</Item>
            </> : null}
            <Item to="/profile" icon="user">My profile</Item>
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
          {!data || !h ? <p className="muted">Loading…</p> : (
            <Routes>
              <Route index element={<Dashboard d={data} biz={biz} me={me} ov={ov} onReload={reload} />} />
              <Route path="transactions" element={data.txnsAllowed ? <TxnPage d={data} biz={biz} /> : <Navigate to="/" replace />} />
              <Route path="statement" element={<Statement d={data} biz={biz} me={me} />} />
              <Route path="ownership" element={<><h1>Ownership &amp; capital</h1><ShareValueBlock businessId={h.business_id} /><OwnershipTable d={data} /><DrawingsList d={data} /><AssetRegister d={data} /></>} />
              <Route path="share-register" element={register === null ? <p className="muted">Loading…</p> : register ? <ShareRegisterPage businessId={h.business_id} /> : <Navigate to="/" replace />} />
              <Route path="dividends" element={<Dividends ov={ov} biz={biz} />} />
              <Route path="announcements" element={<PortalPage kind="ann" businessId={h.business_id} biz={biz} />} />
              <Route path="documents" element={<PortalPage kind="docs" businessId={h.business_id} biz={biz} />} />
              {acct ? <>
                <Route path="books" element={<AcctBooks d={data} biz={biz} />} />
                <Route path="debts" element={<AcctDebts d={data} biz={biz} />} />
                <Route path="expense-requests" element={<AcctExpenses d={data} biz={biz} />} />
                <Route path="dividends-cash" element={<AcctDividends d={data} biz={biz} />} />
              </> : null}
              <Route path="privacy" element={<Privacy />} />
              <Route path="profile" element={<MyProfile />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          )}
          <CreatedBy />
        </main>
      </div>
    </ShellContext.Provider>
  );
}

function Dividends({ ov, biz }: { ov: Overview | null; biz: string }) {
  if (!ov) return <p className="muted">Loading…</p>;
  return (
    <div>
      <h1>Dividends</h1>
      <p className="muted">Dividends are paid only after the company declares and approves them. Accounting profit is not the same as cash available to pay out.</p>
      <div className="pay-kpis">
        <div className="pay-kpi"><small>Approved dividends ({biz})</small><b>{cedi(ov.dividends_declared)}</b></div>
        <div className="pay-kpi"><small>Paid so far</small><b>{cedi(ov.dividends_paid)}</b></div>
        <div className="pay-kpi"><small>Still to pay</small><b>{cedi(ov.dividends_unpaid)}</b></div>
        <div className="pay-kpi"><small>Retained earnings</small><b className={ov.retained_earnings < 0 ? "amt-out" : "amt-in"}>{cedi(ov.retained_earnings)}</b></div>
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Your dividends</h2>
        {!ov.my.length ? <p className="muted">No dividends have been declared for you yet.</p> : ov.my.map((x) => (
          <div key={x.declaration_id} className="list-item"><span><b>{dateOnly(x.period_from)} – {dateOnly(x.period_to)}</b> <span className="muted">· declared {dateOnly(x.declared_on)} · your share {pct(+x.pct)} of {cedi(x.pool)}</span></span>
            <span><b>{cedi(x.amount)}</b> <span className={"badge " + (+x.paid >= +x.amount ? "ok" : "warn")}>{+x.paid >= +x.amount ? "paid" : +x.paid > 0 ? `${cedi(x.paid)} paid` : "not paid yet"}</span></span></div>))}
      </div>
    </div>
  );
}

function PortalPage({ kind, businessId, biz }: { kind: "ann" | "docs"; businessId: string; biz: string }) {
  const { ann, docs, err } = usePortal(businessId);
  const [e2, setE2] = useState<string | null>(null);
  return (
    <div>
      <h1>{kind === "ann" ? "Announcements & meetings" : "Documents"}</h1>
      <p className="muted">{kind === "ann" ? `Business updates, meeting notices, agendas, minutes and resolutions from ${biz}.` : `Reports, statements, plans, agreements, minutes and resolutions shared with ${biz} shareholders.`}</p>
      <ErrorBox msg={err ?? e2} />
      {kind === "ann" ? (!ann ? <p className="muted">Loading…</p> : <AnnouncementList items={ann} />) : (!docs ? <p className="muted">Loading…</p> : <DocumentList items={docs} onError={setE2} />)}
    </div>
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
  const ms = activeMonths(d);
  return (months ? ms.slice(0, months) : ms).map((m) => ({ m, ...periodResult(d, `${m}-01`, monthEnd(m)) }));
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

function Dashboard({ d, biz, me, ov, onReload }: { d: OwnersData; biz: string; me: string; ov: Overview | null; onReload: () => void }) {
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
          <p className="muted" style={{ margin: "2px 0 0" }}>{mine ? <><b style={{ color: "var(--navy)" }}>{mine.owner.full_name}</b> · {mine.reg.shareholder_role === "director" ? "Director" : mine.reg.shareholder_role === "major" ? "Major shareholder" : "Shareholder"}, {biz} · <b style={{ color: "var(--navy)" }}>{pct(mine.pct)}</b> share{mine.shares ? ` (${mine.shares} shares)` : ""} · </> : null}read-only</p>
        </div>
        <div className="sh-head-r">
          <div className="period">{(["month", "year", "all"] as const).map((p) => <button key={p} className={period === p ? "on" : ""} onClick={() => setPeriod(p)}>{PERIOD_LABEL[p]}</button>)}</div>
          <button className="btn small secondary" onClick={() => { logEvent(d.biz?.id, "download", `P&L PDF ${period}`); void shareholderPnlPdf(d, { from: period === "all" ? `${activeMonths(d).slice(-1)[0] ?? today().slice(0, 7)}-01` : from, to: today(), label: period === "month" ? `${MONTHS_LONG[new Date().getMonth()]} ${new Date().getFullYear()} (to date)` : period === "year" ? `Year ${new Date().getFullYear()} (to date)` : "All time" }, biz, me).catch((e) => alert(String(e))); }}>⬇ PDF</button>
          <button className="btn small secondary" onClick={onReload}>⟳ Reload</button>
        </div>
      </div>
      <NetHero net={r.net} label={`${PERIOD_LABEL[period]} · ${r.count} entries`} income={r.income} expenses={r.expenses} depreciation={r.depreciation} share={mine ? r.net * mine.pct : undefined} sharePct={mine?.pct} />
      <ShareValueBlock businessId={d.biz?.id} />
      <div className="sh-tiles">
        <div className="sh-tile in"><small>Income</small><b>{cedi(r.income)}</b></div>
        <div className="sh-tile out"><small>Operating expenses</small><b>{cedi(r.expenses)}</b></div>
        <div className="sh-tile"><small>Depreciation</small><b>{cedi(r.depreciation)}</b></div>
        <div className="sh-tile"><small>Profit margin</small><b className={r.net < 0 ? "amt-out" : "amt-in"}>{r.income > 0 ? `${((r.net / r.income) * 100).toFixed(1)}%` : "—"}</b></div>
      </div>
      {ov ? <div className="sh-tiles">
        <div className="sh-tile"><small>Cash, bank &amp; MoMo</small><b>{ov.cash ? cedi(ov.cash.total) : "—"}</b><span className="muted" style={{ fontSize: 11 }}>{ov.cash ? `as at ${dateOnly(ov.cash.as_of)}` : "not recorded yet"}</span></div>
        <div className="sh-tile out"><small>Liabilities</small><b>{cedi(ov.liabilities_total)}</b><span className="muted" style={{ fontSize: 11 }}>creditors {cedi(ov.creditors)} · loans {cedi(ov.shareholder_loans)}</span></div>
        <div className="sh-tile"><small>Dividends approved</small><b>{cedi(ov.dividends_declared)}</b><span className="muted" style={{ fontSize: 11 }}>{cedi(ov.dividends_paid)} paid</span></div>
        <div className="sh-tile"><small>Retained earnings</small><b className={ov.retained_earnings < 0 ? "amt-out" : "amt-in"}>{cedi(ov.retained_earnings)}</b><span className="muted" style={{ fontSize: 11 }}>profit kept in the business</span></div>
      </div> : null}
      <div className="sh-cols">
        <NetBars d={d} />
        {mine ? <div className="card sh-pos">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Your position <span className="muted" style={{ fontWeight: 400 }}>(all time)</span></h2>
          <div className="sh-pos-share"><b>{pct(mine.pct)}</b><small>of {biz}</small></div>
          <dl>
            <div><dt>Capital you put in</dt><dd>{cedi(mine.contributed)}</dd></div>
            <div><dt>Your share of profit</dt><dd className={mine.shareOfProfit < 0 ? "amt-out" : "amt-in"}>{mine.shareOfProfit < 0 ? "− " : ""}{cedi(Math.abs(mine.shareOfProfit))}</dd></div>
            <div><dt>Profit shares &amp; dividends received</dt><dd>{cedi(mine.profitShares)}</dd></div>
            {mine.loansToBusiness ? <div><dt>Your loan to the business</dt><dd>{cedi(mine.loansToBusiness)}</dd></div> : null}
            <div className="tot"><dt>Capital position</dt><dd>{cedi(mine.position)}</dd></div>
          </dl>
        </div> : null}
      </div>
      <MonthTable d={d} months={6} />
      {d.txnsAllowed && d.txns.length ? <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Latest entries</h2>
        {d.txns.filter((t) => t.status !== "voided").slice(0, 8).map((t) => <TxnRow key={t.id} t={t} />)}
        <NavLink to="/transactions">All transactions ›</NavLink>
      </div> : null}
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

const pad2 = (n: number) => String(n).padStart(2, "0");
const lastOf = (y: number, m: number) => `${y}-${pad2(m)}-${pad2(new Date(y, m, 0).getDate())}`;
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Periods offered for the profit & loss PDF: each month with entries, each quarter and year, and all time. */
function pdfPeriods(d: OwnersData): { key: string; p: ShPeriod; group: string }[] {
  const ms = activeMonths(d);
  const out: { key: string; p: ShPeriod; group: string }[] = [];
  for (const m of ms) { const y = +m.slice(0, 4), mo = +m.slice(5, 7); out.push({ key: "m" + m, group: "Month", p: { from: `${m}-01`, to: lastOf(y, mo), label: `${MONTHS_LONG[mo - 1]} ${y}` } }); }
  const qs = Array.from(new Set(ms.map((m) => `${m.slice(0, 4)}-Q${Math.ceil(+m.slice(5, 7) / 3)}`)));
  for (const q of qs) { const y = +q.slice(0, 4), n = +q.slice(-1), m1 = (n - 1) * 3 + 1; out.push({ key: "q" + q, group: "Quarter", p: { from: `${y}-${pad2(m1)}-01`, to: lastOf(y, m1 + 2), label: `Q${n} ${y} (${MONTHS_LONG[m1 - 1].slice(0, 3)}–${MONTHS_LONG[m1 + 1].slice(0, 3)})` } }); }
  for (const y of Array.from(new Set(ms.map((m) => m.slice(0, 4))))) out.push({ key: "y" + y, group: "Year", p: { from: `${y}-01-01`, to: `${y}-12-31`, label: `Year ${y}` } });
  // A period that hasn't ended yet runs to today (so depreciation isn't charged for future months).
  const t = today();
  for (const x of out) if (x.p.to > t) { x.p = { ...x.p, to: t, label: `${x.p.label} (to date)` }; }
  if (ms.length) out.push({ key: "all", group: "All time", p: { from: `${ms[ms.length - 1]}-01`, to: today(), label: "All time" } });
  return out;
}

type Kind = "Month" | "Quarter" | "Year";
const KIND_ADJ = { Month: "Monthly", Quarter: "Quarterly", Year: "Yearly" } as const;

/** Statements page: monthly / quarterly / yearly view, each period downloadable as a profit & loss PDF. */
function Statement({ d, biz, me }: { d: OwnersData; biz: string; me: string }) {
  const all = useMemo(() => pdfPeriods(d), [d]);
  const [kind, setKind] = useState<Kind>("Month");
  const list = all.filter((x) => x.group === kind);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const go = async (k: string, f: () => Promise<void>) => { setBusy(k); setErr(null); logEvent(d.biz?.id, "download", `Statement ${k}`); try { await f(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); } finally { setBusy(""); } };
  const rows = list.map((x) => ({ ...x, r: periodResult(d, x.p.from, x.p.to) }));
  const tot = rows.reduce((a, x) => ({ i: a.i + x.r.income, e: a.e + x.r.expenses, dp: a.dp + x.r.depreciation, n: a.n + x.r.net }), { i: 0, e: 0, dp: 0, n: 0 });
  const chip = (n: number) => <span className={"sh-chip " + pl(n)}>{n < 0 ? "− " : ""}{cedi(Math.abs(n))}</span>;
  const allTime = all.find((x) => x.key === "all");
  return (
    <div>
      <div className="sh-head">
        <h1 style={{ margin: 0 }}>{biz}: financial statements</h1>
        <div className="period">{(["Month", "Quarter", "Year"] as const).map((k) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{KIND_ADJ[k]}</button>)}</div>
      </div>
      <div className="card sh-pdf">
        <div className="sh-pdf-top">
          <div><b>Download {KIND_ADJ[kind].toLowerCase()} statement (PDF)</b><br /><small className="muted">Every {kind.toLowerCase()} side by side, with totals and your position.</small></div>
          <div className="sh-head-r">
            <button className="btn" disabled={!!busy || !list.length} onClick={() => void go("stmt", () => shareholderStatementPdf(d, biz, me, list.map((x) => x.p), KIND_ADJ[kind]))}>{busy === "stmt" ? "Preparing…" : `⬇ ${KIND_ADJ[kind]} statement`}</button>
            {allTime ? <button className="btn secondary" disabled={!!busy} onClick={() => void go("all", () => shareholderPnlPdf(d, allTime.p, biz, me))}>{busy === "all" ? "Preparing…" : "⬇ All-time P&L"}</button> : null}
          </div>
        </div>
        <ErrorBox msg={err} />
      </div>
      <div className="card" style={{ overflowX: "auto" }}>
        <h2 style={{ fontSize: 16, marginTop: 0 }}>{KIND_ADJ[kind]} profit &amp; loss</h2>
        <p className="muted" style={{ marginTop: 0 }}>Tap <b>PDF</b> on any line for that {kind.toLowerCase()}'s full profit &amp; loss statement (income and expenses by category).</p>
        <table className="data sh-mtable">
          <thead><tr><th>{kind}</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Depreciation</th><th className="num">Net profit / loss</th><th></th></tr></thead>
          <tbody>
            {rows.map((x) => <tr key={x.key}><td data-l="Month"><b>{x.p.label}</b></td><td data-l="Income" className="num amt-in">{cedi(x.r.income)}</td><td data-l="Expenses" className="num amt-out">{cedi(x.r.expenses)}</td><td data-l="Depreciation" className="num">{cedi(x.r.depreciation)}</td><td data-l="Net" className="num">{chip(x.r.net)}</td>
              <td data-l="" className="num"><button className="btn small secondary" disabled={!!busy} onClick={() => void go(x.key, () => shareholderPnlPdf(d, x.p, biz, me))}>{busy === x.key ? "…" : "⬇ PDF"}</button></td></tr>)}
            {rows.length > 1 ? <tr className="tot"><td data-l=""><b>Total</b></td><td data-l="Income" className="num"><b>{cedi(tot.i)}</b></td><td data-l="Expenses" className="num"><b>{cedi(tot.e)}</b></td><td data-l="Depreciation" className="num"><b>{cedi(tot.dp)}</b></td><td data-l="Net" className="num">{chip(tot.n)}</td><td data-l=""></td></tr> : null}
          </tbody>
        </table>
      </div>
      <p className="muted">These are the same figures as the company's own profit and loss statement. Capital items (shop fit-out, equipment) are not counted as expenses; equipment is depreciated over its useful life instead.</p>
    </div>
  );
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

/** Live value per share and what this shareholder's holding is worth today. */
function ShareValueBlock({ businessId }: { businessId: string | null | undefined }) {
  const { v, err } = useShareValue(businessId);
  if (err) return <ErrorBox msg={err} />;
  return v ? <ShareValueCard v={v} title="Value per share" /> : null;
}
