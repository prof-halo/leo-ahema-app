// Live value per share for each business, worked out by the database (share_value / share_values).
// Basis: book value. Equity = capital put in + all-time net profit − dividends approved − profit shares taken.
// Value per share = equity ÷ shares. It moves with every income and expense entry, so it rises with profit and falls with a loss.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { cedi, dateOnly } from "./format";

export interface ShareHolder { owner_id: string; full_name: string; is_ceo: boolean; is_me: boolean | null; pct: number; shares: number | null; paid_in: number; value: number }
export interface SharePoint { month: string; as_of: string; equity: number; per_share: number | null }
export interface ShareValue {
  business_id: string; business_name: string; basis: string; as_of: string;
  capital: number; net_profit_all_time: number; dividends_approved: number; profit_shares: number; equity: number;
  shares: number | null; shares_notional: boolean; share_unit?: "shares" | "capital_100" | "percent" | null; par: number | null; per_share: number | null; owners_recorded: number;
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
  const sharesTxt = v.share_unit === "percent" && v.owners_recorded === 0
    ? `100 shares (no shareholders or capital are recorded for ${v.business_name}, so it counts as wholly the CEO's and one share is 1% of the business)`
    : v.shares_notional
    ? `${fmtShares(v.shares)} shares, counting every ${cedi(v.par ?? 100)} of capital put in as one share (${v.business_name} is owned by capital, not share certificates)`
    : `${fmtShares(v.shares)} shares in issue`;
  return `${how} ÷ ${sharesTxt}. Net profit is income less operating expenses less depreciation, so every sale and expense moves the value. Updates live.`;
}

const short = (n: number) => { const a = Math.abs(n), t = a >= 1000 ? `${(a / 1000).toFixed(a >= 10000 ? 0 : 1)}k` : a >= 100 ? a.toFixed(0) : a.toFixed(2); return `${n < 0 ? "−" : ""}${t}`; };

/** Value per share at each month end, with the price paid in as a dashed line. */
export function GrowthChart({ v, height = 180 }: { v: ShareValue; height?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(220, Math.round(el.clientWidth))));
    ro.observe(el); setW(Math.max(220, Math.round(el.clientWidth)));
    return () => ro.disconnect();
  }, []);
  return <div ref={box} style={{ width: "100%" }}><GrowthSvg v={v} W={w} H={height} /></div>;
}

function GrowthSvg({ v, W, H }: { v: ShareValue; W: number; H: number }) {
  const pts = (v.history ?? []).filter((p) => p.per_share != null) as (SharePoint & { per_share: number })[];
  if (pts.length < 2) return <p className="muted" style={{ fontSize: 13 }}>The chart starts once there are two months of figures.</p>;
  const ys = pts.map((p) => p.per_share);
  const all = [...ys, ...(v.par != null ? [v.par] : []), ...(ys.some((y) => y < 0) ? [0] : [])];
  let lo = Math.min(...all), hi = Math.max(...all); const pad = (hi - lo || Math.abs(hi) || 1) * 0.12; lo -= pad; hi += pad;
  const L = 50, R = 10, T = 12, B = 24;
  const x = (i: number) => L + (i / (pts.length - 1)) * (W - L - R), y = (val: number) => T + (1 - (val - lo) / (hi - lo)) * (H - T - B);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.per_share).toFixed(1)}`).join(" ");
  const base = y(Math.max(lo, Math.min(hi, v.par ?? (lo < 0 && hi > 0 ? 0 : lo))));
  const area = `${line} L${x(pts.length - 1).toFixed(1)},${base.toFixed(1)} L${x(0).toFixed(1)},${base.toFixed(1)} Z`;
  const up = ys[ys.length - 1] >= ys[0]; const col = up ? "var(--income)" : "var(--expense)";
  const ticks = [lo + (hi - lo) * 0.1, (lo + hi) / 2, hi - (hi - lo) * 0.1];
  const every = Math.ceil(pts.length / Math.max(2, Math.floor(W / 70)));
  return (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={{ display: "block" }} role="img" aria-label={`${v.business_name}: value per share by month`}>
      {ticks.map((t, i) => <g key={i}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e5e7eb" /><text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="#6b7280">{short(t)}</text></g>)}
      {lo < 0 && hi > 0 ? <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="#9aa5b1" /> : null}
      <path d={area} fill={col} opacity={0.08} />
      {v.par != null ? <><line x1={L} x2={W - R} y1={y(v.par)} y2={y(v.par)} stroke="#9aa5b1" strokeDasharray="5 4" /><text x={W - R} y={y(v.par) - 4} textAnchor="end" fontSize="10.5" fill="#6b7280">paid in {short(v.par)}</text></> : null}
      <path d={line} fill="none" stroke={col} strokeWidth={2.5} strokeLinejoin="round" />
      {pts.map((p, i) => <circle key={p.month} cx={x(i)} cy={y(p.per_share)} r={i === pts.length - 1 ? 4.5 : 3} fill={i === pts.length - 1 ? col : "#fff"} stroke={col} strokeWidth={2}><title>{`${monthName(p.month)}${i === pts.length - 1 ? " (today)" : ""}: ${sgn(p.per_share)} a share`}</title></circle>)}
      {pts.map((p, i) => (i % every === 0 || i === pts.length - 1) && !(i !== pts.length - 1 && pts.length - 1 - i < every) ? <text key={"m" + p.month} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === pts.length - 1 ? "end" : "middle"} fontSize="11" fill="#6b7280">{i === pts.length - 1 ? "Today" : new Date(p.month + "-01T12:00:00").toLocaleDateString("en-GB", { month: "short", year: "2-digit" })}</text> : null)}
    </svg>
  );
}

/** Small growth charts, one per business, for the CEO dashboard. */
export function GrowthGrid({ list }: { list: ShareValue[] }) {
  return (
    <div className="card">
      <h2 style={{ marginTop: 0 }}>Value per share growth</h2>
      <p className="muted" style={{ marginTop: 0 }}>Value per share at the end of each month, up to today. Green = higher than at the start, red = lower. The dashed line is the price paid in.</p>
      <div className="growth-grid">{list.map((v) => {
        const h = (v.history ?? []).filter((p) => p.per_share != null); const first = h[0]?.per_share ?? null;
        const ch = v.per_share != null && first ? ((v.per_share - first) / Math.abs(first)) * 100 : null;
        return <div key={v.business_id} className="growth-cell">
          <div style={{ display: "flex", justifyContent: "space-between", gap: 6, alignItems: "baseline" }}><b>{v.business_name}</b><span><b className={(v.per_share ?? 0) < 0 ? "amt-out" : ""}>{v.per_share != null ? sgn(v.per_share) : "—"}</b>{ch != null ? <small className={ch >= 0 ? "amt-in" : "amt-out"}> {pctTxt(ch)} since {monthName(h[0].month)}</small> : null}</span></div>
          <GrowthChart v={v} height={150} />
        </div>; })}</div>
    </div>
  );
}

/** Full card: value per share now, change, history, and each holder's stake (the database only returns the lines this person may see). */
export function ShareValueCard({ v, title, showHolders = true }: { v: ShareValue; title?: string; showHolders?: boolean }) {
  const prev = lastMonthEnd(v);
  const ps = v.per_share;
  const vsMonth = ps != null && prev?.per_share ? ((ps - prev.per_share) / Math.abs(prev.per_share)) * 100 : null;
  const vsPar = ps != null && v.par ? ((ps - v.par) / v.par) * 100 : null;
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
          <div><small>Shares</small><b>{fmtShares(v.shares)}{v.share_unit === "capital_100" ? <span className="muted" style={{ fontWeight: 400 }}> (GH₵{v.par ?? 100} units)</span> : v.share_unit === "percent" ? <span className="muted" style={{ fontWeight: 400 }}> (1 share = 1%)</span> : null}</b></div>
          <div><small>Net profit, all time</small><b className={v.net_profit_all_time < 0 ? "amt-out" : "amt-in"}>{sgn(v.net_profit_all_time)}</b></div>
        </div>
      </div>
      {ps != null ? <div style={{ marginTop: 10 }}>
        <small className="muted">Growth: value per share at each month end{v.par ? " (dashed line = price paid in)" : ""}</small>
        <GrowthChart v={v} />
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
      {v.owners_recorded === 0 ? <p className="muted" style={{ fontSize: 13 }}>No shareholders are recorded for {v.business_name}, so it counts as wholly the CEO's: all 100 shares, worth {sgn(v.equity)} together.</p> : null}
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
            <td className="num">{v.shares != null ? fmtShares(v.shares) + (v.share_unit === "capital_100" ? "*" : v.share_unit === "percent" ? "†" : "") : "—"}</td>
            <td className={"num " + (v.equity < 0 ? "amt-out" : "")}>{sgn(v.equity)}</td>
            <td className={"num " + (mine < 0 ? "amt-out" : "")}>{sgn(mine)}</td></tr>; })}</tbody>
      </table></div>
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>Book value = capital put in + net profit since the start (after depreciation) − dividends and profit shares paid out. * Owned by capital, not share certificates: every GH₵100 put in counts as one share. † Wholly the CEO's with no capital recorded: 100 shares, so one share is 1% of the business.</p>
    </div>
  );
}
