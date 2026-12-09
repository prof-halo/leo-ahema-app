import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi } from "../../lib/format";
import { monthLabel, monthStart } from "../../lib/payroll";
import { supabase } from "../../lib/supabase";
import type { Business } from "../../lib/types";

/** This month's sales (income) against the target set for each business, with the pace needed to hit it. */
export default function TargetsCard({ businesses }: { businesses: Business[] }) {
  const month = monthStart();
  const [targets, setTargets] = useState<Record<string, number>>({});
  const [sales, setSales] = useState<Record<string, number>>({});
  const [edit, setEdit] = useState(false);
  const end = (() => { const d = new Date(month + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); })();
  const load = () => {
    supabase.from("sales_targets").select("business_id, target").eq("month", month).then(({ data }) => setTargets(Object.fromEntries(((data as { business_id: string; target: number }[]) ?? []).map((t) => [t.business_id, +t.target]))));
    supabase.rpc("dashboard_summary", { p_from: month, p_to: end, p_business_id: null }).then(({ data }) => {
      const by = (data as { by_business?: { name: string; income: number }[] } | null)?.by_business ?? [];
      setSales(Object.fromEntries(businesses.map((b) => [b.id, +(by.find((x) => x.name === b.name)?.income ?? 0)])));
    });
  };
  useEffect(() => { if (businesses.length) load(); }, [businesses.length]);
  const now = new Date(); const dim = +end.slice(8, 10); const dayNo = Math.min(dim, +now.toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }).slice(8, 10));
  const pace = dayNo / dim;
  const any = Object.values(targets).some((t) => t > 0);
  const totT = businesses.reduce((a, b) => a + (targets[b.id] ?? 0), 0), totS = businesses.reduce((a, b) => a + (sales[b.id] ?? 0), 0);
  return (
    <div className="card">
      <div className="row"><h2 style={{ margin: 0 }}>Sales targets · {monthLabel(month)}</h2><div style={{ flex: "0 0 auto" }}><button className="btn small secondary" onClick={() => setEdit(true)}>{any ? "Edit targets" : "Set targets"}</button></div></div>
      {!any ? <p className="muted">No targets set for this month yet.</p> : <div style={{ marginTop: 10 }}>
        {[...businesses.filter((b) => targets[b.id] > 0).map((b) => ({ k: b.id, name: b.name, t: targets[b.id], s: sales[b.id] ?? 0 })), { k: "all", name: "All businesses", t: totT, s: totS }].map((r) => {
          const pct = r.t ? r.s / r.t : 0; const onTrack = pct >= pace - 0.02;
          return <div key={r.k} style={{ margin: "10px 0" }}>
            <div className="row" style={{ fontSize: 14 }}><b style={{ fontWeight: r.k === "all" ? 800 : 600 }}>{r.name}</b><span style={{ flex: "0 0 auto" }}>{cedi(r.s)} of {cedi(r.t)} · <b>{Math.round(pct * 100)}%</b></span></div>
            <div className="tbar"><div className="fill" style={{ width: `${Math.min(100, pct * 100)}%`, background: pct >= 1 ? "#11713f" : onTrack ? "#1b998b" : "#d08c00" }} /><div className="pace" style={{ left: `${pace * 100}%` }} title="Where you should be by today" /></div>
            <div className="muted" style={{ fontSize: 12 }}>{pct >= 1 ? "Target reached" : onTrack ? "On track" : `Behind pace: needs ${cedi(Math.max(0, r.t - r.s) / Math.max(1, dim - dayNo + 1))} a day from here`}</div>
          </div>; })}
      </div>}
      {edit ? <EditTargets businesses={businesses} month={month} targets={targets} onClose={() => setEdit(false)} onDone={() => { setEdit(false); load(); }} /> : null}
    </div>
  );
}

function EditTargets({ businesses, month, targets, onClose, onDone }: { businesses: Business[]; month: string; targets: Record<string, number>; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState<Record<string, string>>(Object.fromEntries(businesses.map((b) => [b.id, targets[b.id] ? String(targets[b.id]) : ""])));
  const [err, setErr] = useState<string | null>(null);
  async function save() {
    const rows = businesses.filter((b) => +v[b.id] > 0).map((b) => ({ business_id: b.id, month, target: +v[b.id], updated_at: new Date().toISOString() }));
    const clear = businesses.filter((b) => !(+v[b.id] > 0)).map((b) => b.id);
    if (rows.length) { const { error } = await supabase.from("sales_targets").upsert(rows); if (error) return setErr(error.message); }
    if (clear.length) { const { error } = await supabase.from("sales_targets").delete().eq("month", month).in("business_id", clear); if (error) return setErr(error.message); }
    onDone();
  }
  return (
    <Modal title={`Sales targets for ${monthLabel(month)}`} onClose={onClose}>
      {businesses.map((b) => <div key={b.id}><label>{b.name} (GH₵ income)</label><input type="number" min="0" step="1" value={v[b.id]} onChange={(e) => setV({ ...v, [b.id]: e.target.value })} placeholder="No target" /></div>)}
      <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 12 }} onClick={save}>Save targets</button>
    </Modal>
  );
}
