import { MOMO_BADGE, type CashUp } from "./cashup";
import { cedi } from "./format";

/** The MoMo part of a cash-up: statement against MoMo sales recorded, and any payment that didn't match. */
export function MomoCheck({ c }: { c: CashUp }) {
  if (!c.momo_status || !c.momo_check) return null;
  const k = c.momo_check; const [cls, label] = MOMO_BADGE[c.momo_status];
  return (
    <div className="momo-result">
      <div className="list-item"><span className="muted">MoMo check</span><span className={"badge " + cls}>{label}</span></div>
      <div className="list-item"><span className="muted">{k.itemised ? "MoMo statement / MoMo sales recorded" : "MoMo entered / MoMo recorded"}</span><b>{cedi(c.momo_statement_in)} / {cedi(c.momo_recorded_in)}</b></div>
      {k.not_recorded.length ? <div className="alert error" style={{ marginTop: 8 }}>
        <b>On the statement but not recorded as a sale:</b>
        {k.not_recorded.map((l, i) => <div key={i}>{cedi(l.amount)}{l.who ? ` from ${l.who}` : ""}</div>)}
        <div style={{ fontSize: 13, marginTop: 4 }}>Record each of these as a Mobile Money sale, or explain it to the CEO.</div>
      </div> : null}
      {k.not_on_statement.length ? <div className="alert warn" style={{ marginTop: 8 }}>
        <b>Recorded as MoMo but not on the statement:</b>
        {k.not_on_statement.map((l) => <div key={l.reference}>{l.reference} · {cedi(l.amount)}{l.who ? ` · ${l.who}` : ""}</div>)}
        <div style={{ fontSize: 13, marginTop: 4 }}>Check the payment method was right, or whether the money went to another number.</div>
      </div> : null}
    </div>
  );
}
