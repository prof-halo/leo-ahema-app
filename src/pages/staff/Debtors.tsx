import { useEffect, useState } from "react";
import { ErrorBox, Modal, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { cedi, dateOnly } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { CustomerBalance } from "../../lib/customerPay";

export interface DebtorRow {
  source: "debt" | "project" | "delivery"; item_id: string; customer_id: string | null; party: string; phone: string | null;
  description: string | null; business_name: string | null; amount: number; paid: number; outstanding: number;
  since: string | null; due_date: string | null; recorded_by: string | null;
}
const KIND: Record<DebtorRow["source"], [string, string]> = { debt: ["", "Credit / part-payment"], project: ["teal", "Project work"], delivery: ["warn", "Delivery"] };
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

/** Staff view of everyone who owes the business: how much is left and who recorded it. */
export default function StaffDebtors() {
  const [rows, setRows] = useState<DebtorRow[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState(""); const [mine, setMine] = useState(false);
  const [pay, setPay] = useState<DebtorRow | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const me = useAuth().profile?.full_name ?? "";
  const load = () => supabase.rpc("debtors_list").then(({ data, error }) => { if (error) setErr(error.message); else setRows(((data as DebtorRow[]) ?? []).sort((a, b) => +b.outstanding - +a.outstanding)); });
  useEffect(() => { void load(); }, []);
  const shown = (rows ?? []).filter((r) => (!mine || r.recorded_by === me) && (!q || [r.party, r.phone, r.description, r.recorded_by].join(" ").toLowerCase().includes(q.toLowerCase())));
  const total = shown.reduce((a, r) => a + +r.outstanding, 0);
  const people = new Set(shown.map((r) => (r.customer_id ?? r.party.toLowerCase()))).size;
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>Debtors</h1>
        <p className="muted" style={{ marginTop: 0 }}>Everyone who still owes the business, and who recorded it.</p>
        <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
        <div className="kpi" style={{ marginBottom: 12 }}><div className="k">Owed to the business{mine ? " (recorded by me)" : ""}</div>
          <div className="v" style={{ color: "#b3261e" }}>{cedi(total)}</div><div className="s">{people} {people === 1 ? "person" : "people"} · {shown.length} {shown.length === 1 ? "item" : "items"}</div></div>
        <input placeholder="Search name, phone or officer" value={q} onChange={(e) => setQ(e.target.value)} />
        <label style={{ display: "flex", gap: 8, alignItems: "center", fontWeight: 500 }}><input type="checkbox" style={{ width: "auto" }} checked={mine} onChange={(e) => setMine(e.target.checked)} /> Only the ones I recorded</label>
        <div className="card" style={{ marginTop: 10 }}>
          {rows === null ? <p className="muted">Loading…</p> : null}
          {shown.map((r) => { const late = r.due_date && r.due_date < today(); return (
            <div key={r.source + r.item_id} className="list-item" style={{ alignItems: "flex-start", gap: 10 }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b>{r.party}</b> <span className={"badge " + KIND[r.source][0]}>{KIND[r.source][1]}</span>
                {r.phone ? <div className="muted" style={{ fontSize: 13 }}><a href={`tel:${r.phone}`}>{r.phone}</a></div> : null}
                {r.description ? <div style={{ fontSize: 13 }}>{r.description}</div> : null}
                <div className="muted" style={{ fontSize: 12 }}>
                  {r.business_name ? r.business_name + " · " : ""}{r.since ? "since " + dateOnly(r.since) : ""}
                  {r.due_date ? <> · <span className={late ? "badge bad" : ""}>{late ? "Overdue, was due " : "due "}{dateOnly(r.due_date)}</span></> : null}
                </div>
                <div style={{ fontSize: 12 }}>Recorded by: <b>{r.recorded_by ?? "—"}</b></div>
              </span>
              <span style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                <b style={{ color: "#b3261e" }}>{cedi(r.outstanding)}</b>
                {+r.paid > 0 ? <div className="muted" style={{ fontSize: 12 }}>of {cedi(r.amount)}</div> : null}
                {r.customer_id ? <div><button className="btn small" style={{ marginTop: 6 }} onClick={() => setPay(r)}>Receive payment</button></div> : null}
              </span>
            </div>); })}
          {rows !== null && !shown.length ? <p className="muted">{q || mine ? "No debtors match." : "Nobody owes the business right now."}</p> : null}
        </div>
      </div>
      {pay && pay.customer_id ? <Modal title={`Payment from ${pay.party}`} onClose={() => setPay(null)}>
        <CustomerBalance customer={{ id: pay.customer_id, name: pay.party }} onPaid={(m) => { setMsg(m); void load(); }} />
      </Modal> : null}
    </>
  );
}
