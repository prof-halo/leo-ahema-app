// Live value per share for each business, worked out by the database (share_value / share_values).
// Basis: book value. Equity = capital put in + all-time net profit − dividends approved − profit shares taken.
// Value per share = equity ÷ shares. It moves with every income and expense entry, so it rises with profit and falls with a loss.
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { cedi, dateOnly } from "./format";

export interface ShareHolder { owner_id: string; full_name: string; is_ceo: boolean; is_me: boolean | null; pct: number; shares: number | null; paid_in: number; value: number }
export interface SharePoint { month: string; as_of: string; equity: number; per_share: number | null }
export interface ShareValue {
  business_id: string; business_name: string; basis: string; as_of: string;
  capital: number; net_profit_all_time: number; dividends_approved: number; profit_shares: number; equity: number;
  shares: number | null; shares_notional: boolean; par: number | null; per_share: number | null; owners_recorded: number;
  history: SharePoint[]; holders: ShareHolder[];
}

const REFRESH_MS = 60_000;

/** Re-runs `load` every minute while the page is open and whenever the window comes back into view. */
function useLive(load: () => void, deps: unknown[]) {
  useEffect(() => {
    load();
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, REFRESH_MS);
    const onVis = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, deps);
}

/** One business (CEO or a shareholder of it). */
export function useShareValue(businessId: string | null | undefined) {
  const [v, setV] = useState<ShareValue | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useLive(() => {
    if (!businessId) return;
    void supabase.rpc("share_value", { p_business: businessId }).then(({ data, error }) => { if (error) setErr(error.message); else { setErr(null); setV(data as ShareValue); } });
  }, [businessId]);
  useEffect(() => { setV(null); }, [businessId]);
  return { v, err };
}

/** Every business (CEO only). */
export function useShareValues() {
  const [list, setList] = useState<ShareValue[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useLive(() => {
    void supabase.rpc("share_values").then(({ data, error }) => { if (error) setErr(error.message); else { setErr(null); setList(data as ShareValue[]); } });
  }, []);
  return { list, err };
}

const sgn = (n: number) => `${n < 0 ? "−" : ""}${cedi(Math.abs(n))}`;
const pctTxt = (x: number) => `${x >= 0 ? "+" : "−"}${Math.abs(x).toFixed(1)}%`;
const monthName = (m: string) => new Date(m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "short", year: "numeric" });
const fmtShares = (n: number | null) => (n == null ? "—" : Number.isInteger(+n) ? String(+n) : (+n).toFixed(2));

/** Value per share at the end of last month (the figure today is compared with). */
export function lastMonthEnd(v: ShareValue): SharePoint | null {
  const h = v.history ?? [];
  return h.length >= 2 ? h[h.length - 2] : null;
}

/** Plain-words explanation of how this business's value per share is worked out. */
export function basisNote(v: ShareValue) {
  const how = `Value per share = the business's book value (capital put in ${cedi(v.capital)} + net profit since it started ${sgn(v.net_profit_all_time)}`
    + `${v.dividends_approved ? ` − dividends ${cedi(v.dividends_approved)}` : ""}${v.profit_shares ? ` − profit shares taken ${cedi(v.profit_shares)}` : ""} = ${sgn(v.equity)})`;
  if (v.per_share == null) return `${how.replace("Value per share = the", "The")}. No share capital is recorded for ${v.business_name}, so there is no per-share figure yet.`;
  const sharesTxt = v.shares_notional
    ? `${fmtShares(v.shares)} shares, counting every ${cedi(v.par ?? 100)} of capital put in as one share (${v.business_name} is owned by capital, not share certificates)`
    : `${fmtShares(v.shares)} shares in issue`;
  return `${how} ÷ ${sharesTxt}. Net profit is income less operating expenses less depreciation, so every sale and expense moves the value. Updates live.`;
}

function Spark({ pts, par }: { pts: SharePoint[]; par: number | null }) {
  const ys = pts.map((p) => p.per_share).filter((y): y is number => y != null);
  if (ys.length < 2) return null;
  const all = par != null ? [...ys, par] : ys;
  const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
  const W = 300, H = 64, x = (i: number) => (i / (ys.length - 1)) * W, y = (v: number) => H - 4 - ((v - lo) / span) * (H - 8);
  const d = ys.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const up = ys[ys.length - 1] >= ys[0];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ width: "100%", height: 64, display: "block" }} role="img" aria-label="Value per share by month">
      {par != null ? <line x1={0} x2={W} y1={y(par)} y2={y(par)} stroke="#9aa5b1" strokeDasharray="4 4" strokeWidth={1} vectorEffect="non-scaling-stroke" /> : null}
      <path d={d} fill="none" stroke={up ? "var(--income)" : "var(--expense)"} strokeWidth={2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Full card: value per share now, change, history, and each holder's stake (the database only returns the lines this person may see). */
export function ShareValueCard({ v, title, showHolders = true }: { v: ShareValue; title?: string; showHolders?: boolean }) {
  const prev = lastMonthEnd(v);
  const ps = v.per_share;
  const vsMonth = ps != null && prev?.per_share ? ((ps - prev.per_share) / Math.abs(prev.per_share)) * 100 : null;
  const vsPar = ps != null && v.par ? ((ps - v.par) / v.par) * 100 : null;
  const hist = (v.history ?? []).slice(-12);
  const mine = v.holders.find((h) => h.is_me);
  return (
    <div className="card share-card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>{title ?? `Value per share · ${v.business_name}`} <span className="badge teal" title="Recalculated from the books every minute">live</span></h2>
      <div className="share-top">
        <div>
          <small className="muted">{ps != null ? "Value per share now" : "Business value (net assets) now"}</small>
          <div className="share-big" style={{ color: (ps ?? v.equity) < 0 ? "var(--expense)" : "var(--navy)" }}>{ps != null ? sgn(ps) : sgn(v.equity)}</div>
          <div className="share-deltas">
            {vsMonth != null ? <span className={vsMonth >= 0 ? "amt-in" : "amt-out"}>{vsMonth >= 0 ? "▲" : "▼"} {pctTxt(vsMonth)} since {dateOnly(prev!.as_of)} ({sgn(prev!.per_share!)})</span> : null}
            {vsPar != null ? <span className="muted">Paid in at {cedi(v.par)} a share · {pctTxt(vsPar)}</span> : null}
          </div>
        </div>
        <div className="share-facts">
          <div><small>Business value</small><b className={v.equity < 0 ? "amt-out" : ""}>{sgn(v.equity)}</b></div>
          <div><small>Shares</small><b>{fmtShares(v.shares)}{v.shares_notional ? <span className="muted" style={{ fontWeight: 400 }}> (GH₵{v.par ?? 100} units)</span> : null}</b></div>
          <div><small>Net profit, all time</small><b className={v.net_profit_all_time < 0 ? "amt-out" : "amt-in"}>{sgn(v.net_profit_all_time)}</b></div>
        </div>
      </div>
      {hist.length >= 2 && ps != null ? <div style={{ marginTop: 8 }}>
        <Spark pts={hist} par={v.par} />
        <div className="muted" style={{ fontSize: 11, display: "flex", justifyContent: "space-between" }}><span>{monthName(hist[0].month)}</span><span>{v.par ? "dashed line = price paid in" : ""}</span><span>today</span></div>
      </div> : null}
      {mine && ps != null ? <div className="alert ok" style={{ marginTop: 10 }}>Your {fmtShares(mine.shares)} share{mine.shares === 1 ? "" : "s"} ({(mine.pct * 100).toFixed(2)}%) are worth <b>{sgn(mine.value)}</b> today. You paid in {cedi(mine.paid_in)}.</div> : null}
      {showHolders && v.holders.length > (mine ? 1 : 0) ? <div className="table-wrap" style={{ marginTop: 10 }}><table className="data">
        <thead><tr><th>Shareholder</th><th className="num">Shares</th><th className="num">Holding</th><th className="num">Paid in</th><th className="num">Value now</th><th className="num">Gain / loss</th></tr></thead>
        <tbody>{v.holders.map((h) => { const g = h.value - h.paid_in; return (
          <tr key={h.owner_id}><td>{h.full_name}{h.is_ceo ? <span className="muted"> (CEO)</span> : null}</td><td className="num">{fmtShares(h.shares)}</td><td className="num">{(h.pct * 100).toFixed(2)}%</td>
            <td className="num">{cedi(h.paid_in)}</td><td className="num"><b>{sgn(h.value)}</b></td><td className={"num " + (g < 0 ? "amt-out" : "amt-in")}>{sgn(g)}</td></tr>); })}
          <tr><td><b>Total</b></td><td className="num"><b>{fmtShares(v.holders.reduce((a, h) => a + +(h.shares ?? 0), 0))}</b></td><td className="num"><b>{(v.holders.reduce((a, h) => a + h.pct, 0) * 100).toFixed(2)}%</b></td>
            <td className="num"><b>{cedi(v.holders.reduce((a, h) => a + h.paid_in, 0))}</b></td><td className="num"><b>{sgn(v.holders.reduce((a, h) => a + h.value, 0))}</b></td><td></td></tr></tbody>
      </table></div> : null}
      {v.owners_recorded === 0 ? <p className="muted" style={{ fontSize: 13 }}>No shareholders are recorded for {v.business_name}, so it counts as wholly the CEO's.</p> : null}
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>{basisNote(v)} Book value is what the business is worth on its books, not a market price.</p>
    </div>
  );
}

/** CEO dashboard: one line per business. */
export function ShareValuesTable({ list }: { list: ShareValue[] }) {
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Value per share <span className="badge teal">live</span></h2>
      <p className="muted" style={{ marginTop: 0 }}>Book value of each business ÷ its shares. Moves with profit and loss; updates every minute. Details and every shareholder's holding under Shareholders &amp; capital.</p>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Business</th><th className="num">Value per share</th><th className="num">Since last month end</th><th className="num">Paid in</th><th className="num">Shares</th><th className="num">Business value</th><th className="num">Your holding</th></tr></thead>
        <tbody>{list.map((v) => {
          const prev = lastMonthEnd(v); const ch = v.per_share != null && prev?.per_share ? ((v.per_share - prev.per_share) / Math.abs(prev.per_share)) * 100 : null;
          const ceo = v.holders.find((h) => h.is_ceo); const mine = ceo ? ceo.value : v.owners_recorded === 0 ? v.equity : 0;
          return <tr key={v.business_id}><td>{v.business_name}</td>
            <td className="num"><b className={(v.per_share ?? 0) < 0 ? "amt-out" : ""}>{v.per_share != null ? sgn(v.per_share) : "—"}</b></td>
            <td className={"num " + (ch == null ? "muted" : ch >= 0 ? "amt-in" : "amt-out")}>{ch == null ? "—" : `${ch >= 0 ? "▲" : "▼"} ${pctTxt(ch)}`}</td>
            <td className="num">{v.par != null ? cedi(v.par) : "—"}</td>
            <td className="num">{v.shares != null ? fmtShares(v.shares) + (v.shares_notional ? "*" : "") : "—"}</td>
            <td className={"num " + (v.equity < 0 ? "amt-out" : "")}>{sgn(v.equity)}</td>
            <td className={"num " + (mine < 0 ? "amt-out" : "")}>{sgn(mine)}</td></tr>; })}</tbody>
      </table></div>
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>Book value = capital put in + net profit since the start (after depreciation) − dividends and profit shares paid out. * Owned by capital, not share certificates: every GH₵100 put in counts as one share. A dash means no share capital is recorded for that business yet.</p>
    </div>
  );
}
