import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { CASHUP_BADGE, MOMO_BADGE, type CashUp } from "../../lib/cashup";
import { MomoCheck } from "../../lib/momoCheck";
import { cedi, dateOnly, dateTime } from "../../lib/format";
import { monthLabel, monthStart } from "../../lib/payroll";
import { supabase } from "../../lib/supabase";

/** CEO view of every shop's daily cash-up, with gaps flagged. */
export default function CashUps() {
  const [month, setMonth] = useState(monthStart());
  const [rows, setRows] = useState<CashUp[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [open, setOpen] = useState<CashUp | null>(null);
  const next = (() => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() + 1); return monthStart(d); })();
  const load = () => supabase.from("cash_ups").select("*").gte("cashup_date", month).lt("cashup_date", next).order("cashup_date", { ascending: false }).order("business_name")
    .then(({ data, error }) => (error ? setErr(error.message) : setRows(data as CashUp[])));
  useEffect(() => { void load(); }, [month]);
  const shift = (n: number) => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() + n); setMonth(monthStart(d)); };
  const short = rows.filter((r) => r.status === "short").reduce((a, r) => a + -r.difference, 0);
  const over = rows.filter((r) => r.status === "over").reduce((a, r) => a + +r.difference, 0);
  const momoGaps = rows.filter((r) => r.momo_status && r.momo_status !== "match");
  const unrecorded = rows.reduce((a, r) => a + (r.momo_check?.not_recorded ?? []).reduce((x, l) => x + +l.amount, 0), 0);

  return (
    <div>
      <div className="row"><h1>Cash-ups</h1>
        <div style={{ flex: "0 0 auto", display: "flex", gap: 6, alignItems: "center" }}>
          <button className="btn small secondary" onClick={() => shift(-1)}>‹</button><b style={{ minWidth: 120, textAlign: "center" }}>{monthLabel(month)}</b><button className="btn small secondary" onClick={() => shift(1)}>›</button>
        </div></div>
      <p className="muted">Staff count the cash and Mobile Money at closing. The app compares it with the sales and expenses recorded for that shop and day. Staff don't see the recorded figure until they have submitted. When staff enter the payments from their MoMo statement, each one is matched to a recorded MoMo sale and anything left over is flagged.</p>
      <ErrorBox msg={err} />
      <div className="kpis" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 10, marginBottom: 14 }}>
        <div className="kpi"><div className="k">Cash-ups</div><div className="v">{rows.length}</div></div>
        <div className="kpi"><div className="k">Balanced</div><div className="v">{rows.filter((r) => r.status === "balanced").length}</div></div>
        <div className="kpi"><div className="k">Total short</div><div className="v" style={{ color: short ? "#b3261e" : undefined }}>{cedi(short)}</div><div className="s">{rows.filter((r) => r.status === "short").length} day(s)</div></div>
        <div className="kpi"><div className="k">Total over</div><div className="v">{cedi(over)}</div><div className="s">{rows.filter((r) => r.status === "over").length} day(s)</div></div>
        <div className="kpi"><div className="k">MoMo gaps</div><div className="v" style={{ color: momoGaps.length ? "#b3261e" : undefined }}>{momoGaps.length}</div><div className="s">{unrecorded ? `${cedi(unrecorded)} received but not recorded` : "day(s) where MoMo didn't match"}</div></div>
      </div>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Day</th><th>Shop</th><th>By</th><th className="num">Counted</th><th className="num">Recorded</th><th className="num">Gap</th><th>Status</th><th>MoMo check</th><th></th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.id}>
            <td>{dateOnly(r.cashup_date)}</td><td>{r.business_name}</td><td>{r.submitted_by_name}</td>
            <td className="num">{cedi(+r.counted_cash + +r.counted_momo)}</td><td className="num">{cedi(+r.expected_cash + +r.expected_momo)}</td>
            <td className="num" style={{ color: r.difference < -0.99 ? "#b3261e" : undefined }}>{r.difference > 0 ? "+" : r.difference < 0 ? "−" : ""}{cedi(Math.abs(r.difference))}</td>
            <td><span className={"badge " + CASHUP_BADGE[r.status][0]}>{CASHUP_BADGE[r.status][1]}</span>{r.owner_note ? <div className="muted">{r.owner_note}</div> : null}</td>
            <td>{r.momo_status ? <span className={"badge " + MOMO_BADGE[r.momo_status][0]}>{MOMO_BADGE[r.momo_status][1]}</span> : <span className="muted">—</span>}
              {r.momo_status && r.momo_status !== "match" && r.momo_check ? <div className="muted" style={{ fontSize: 12 }}>statement {cedi(r.momo_statement_in)} · app {cedi(r.momo_recorded_in)}</div> : null}</td>
            <td><button className="btn small secondary" onClick={() => setOpen(r)}>Details</button></td>
          </tr>)}
          {!rows.length ? <tr><td colSpan={9} className="muted">No cash-ups in {monthLabel(month)} yet.</td></tr> : null}
        </tbody>
      </table></div>
      {open ? <Review c={open} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void load(); }} /> : null}
    </div>
  );
}

function Review({ c, onClose, onDone }: { c: CashUp; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState(c.owner_note ?? ""); const [err, setErr] = useState<string | null>(null);
  async function save(reopen: boolean) {
    if (reopen && !confirm(`Remove this cash-up so ${c.business_name} can be counted again? ${c.submitted_by_name} will be told.`)) return;
    const { error } = await supabase.rpc("review_cash_up", { p_id: c.id, p_note: note, p_reopen: reopen });
    if (error) setErr(error.message); else onDone();
  }
  const Row = ({ k, v }: { k: string; v: React.ReactNode }) => <div className="list-item"><span className="muted">{k}</span><b style={{ textAlign: "right" }}>{v}</b></div>;
  return (
    <Modal title={`${c.business_name} · ${dateOnly(c.cashup_date)}`} onClose={onClose}>
      <Row k="Status" v={<span className={"badge " + CASHUP_BADGE[c.status][0]}>{CASHUP_BADGE[c.status][1]}</span>} />
      <Row k="Cash counted / recorded" v={`${cedi(c.counted_cash)} / ${cedi(c.expected_cash)}`} />
      <Row k="Mobile Money counted / recorded" v={`${cedi(c.counted_momo)} / ${cedi(c.expected_momo)}`} />
      <Row k="Gap" v={(c.difference < 0 ? "−" : c.difference > 0 ? "+" : "") + cedi(Math.abs(c.difference))} />
      <MomoCheck c={c} />
      {c.momo_lines?.length ? <details style={{ margin: "6px 0" }}><summary className="muted">MoMo statement lines they entered ({c.momo_lines.length})</summary>
        {c.momo_lines.map((l, i) => <div key={i} className="list-item"><span>{l.who ?? "—"}</span><b>{cedi(l.amount)}</b></div>)}</details> : null}
      <Row k="Submitted" v={`${c.submitted_by_name} · ${dateTime(c.submitted_at)}`} />
      {c.note ? <Row k="Their note" v={c.note} /> : null}
      <label>Your note</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Explained: change owed" />
      <ErrorBox msg={err} />
      <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
        <button className="btn" onClick={() => save(false)}>Save note</button>
        <button className="btn secondary" onClick={() => save(true)}>Ask them to count again</button>
      </div>
    </Modal>
  );
}
