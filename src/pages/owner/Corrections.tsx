import { useEffect, useState } from "react";
import { cedi, dateTime } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { Correction, Profile, Transaction } from "../../lib/types";
import { ReviewModal } from "./Transactions";

export default function Corrections() {
  const lists = useRefData(true);
  const [rows, setRows] = useState<Correction[]>([]);
  const [txns, setTxns] = useState<Record<string, Transaction>>({});
  const [staff, setStaff] = useState<Record<string, Profile>>({});
  const [open, setOpen] = useState<Correction | null>(null);
  const [show, setShow] = useState<"pending" | "all">("pending");

  async function load() {
    let q = supabase.from("transaction_corrections").select("*").order("created_at", { ascending: false });
    if (show === "pending") q = q.eq("status", "pending");
    const { data } = await q; const cs = (data as Correction[]) ?? []; setRows(cs);
    const ids = Array.from(new Set(cs.map((c) => c.transaction_id)));
    if (ids.length) { const { data: t } = await supabase.from("transactions").select("*").in("id", ids); setTxns(Object.fromEntries(((t as Transaction[]) ?? []).map((x) => [x.id, x]))); }
    const { data: p } = await supabase.from("profiles").select("*"); setStaff(Object.fromEntries(((p as Profile[]) ?? []).map((x) => [x.id, x])));
  }
  useEffect(() => { void load(); }, [show]);

  return (
    <div>
      <h1>Correction requests</h1>
      <div className="chips" style={{ marginBottom: 12 }}>
        <button className={"chip" + (show === "pending" ? " on" : "")} onClick={() => setShow("pending")}>Waiting</button>
        <button className={"chip" + (show === "all" ? " on" : "")} onClick={() => setShow("all")}>All</button>
      </div>
      <table className="data">
        <thead><tr><th>Requested</th><th>By</th><th>Transaction</th><th>Reason</th><th>Proposed</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.length === 0 ? <tr><td colSpan={7} className="muted">Nothing here.</td></tr> : rows.map((c) => {
            const t = txns[c.transaction_id];
            return (
              <tr key={c.id}>
                <td>{dateTime(c.created_at)}</td><td>{staff[c.requested_by]?.full_name}</td>
                <td>{t ? <>{t.reference}<div className="muted">{t.business_name} · {t.category_name} · {cedi(t.amount)}</div></> : ""}</td>
                <td>{c.reason}</td><td>{c.proposed && (c.proposed as { amount?: number }).amount != null ? `Amount ${cedi((c.proposed as { amount: number }).amount)}` : ""}</td>
                <td><span className={"badge " + (c.status === "pending" ? "warn" : c.status === "approved" ? "ok" : "bad")}>{c.status}</span>{c.review_note ? <div className="muted">{c.review_note}</div> : null}</td>
                <td>{c.status === "pending" && t ? <button className="btn small" onClick={() => setOpen(c)}>Review</button> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {open && txns[open.transaction_id] ? (
        <ReviewModal t={txns[open.transaction_id]} correctionId={open.id} proposed={open.proposed} lists={lists}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); void load(); }} />
      ) : null}
    </div>
  );
}
