import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi } from "../../lib/format";
import { subStatus, TakePayment, type WifiSub } from "../../lib/wifiSubs";
import { supabase } from "../../lib/supabase";

/** LeoNet Wifi customers: who is paid up, who is due, monthly recurring revenue. */
export default function WifiSubscribers() {
  const [rows, setRows] = useState<WifiSub[]>([]); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<WifiSub> | null>(null); const [pay, setPay] = useState<WifiSub | null>(null);
  const [filter, setFilter] = useState<"all" | "unpaid" | "due">("all"); const [q, setQ] = useState("");
  const load = () => supabase.from("wifi_subscribers").select("*").order("name").then(({ data, error }) => (error ? setErr(error.message) : setRows(data as WifiSub[])));
  useEffect(() => { void load(); }, []);
  const live = rows.filter((r) => r.active);
  const mrr = live.reduce((a, r) => a + +r.monthly_fee, 0);
  const unpaid = live.filter((r) => subStatus(r).unpaid), due = live.filter((r) => subStatus(r).dueSoon);
  const shown = rows.filter((r) => (filter === "all" || (filter === "unpaid" ? subStatus(r).unpaid : subStatus(r).dueSoon)) && (!q || (r.name + " " + (r.phone ?? "") + " " + (r.location ?? "")).toLowerCase().includes(q.toLowerCase())));
  return (
    <div>
      <div className="row"><h1>LeoNet Wifi subscribers</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setEdit({ active: true, monthly_fee: 0 })}>Add subscriber</button></div></div>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10, marginBottom: 14 }}>
        <div className="kpi"><div className="k">Monthly recurring revenue</div><div className="v">{cedi(mrr)}</div><div className="s">{live.length} active subscriber{live.length === 1 ? "" : "s"}</div></div>
        <div className="kpi"><div className="k">Paid up</div><div className="v">{live.length - unpaid.length}</div></div>
        <div className="kpi"><div className="k">Unpaid</div><div className="v" style={{ color: unpaid.length ? "#b3261e" : undefined }}>{unpaid.length}</div><div className="s">{cedi(unpaid.reduce((a, r) => a + +r.monthly_fee, 0))} a month at risk</div></div>
        <div className="kpi"><div className="k">Due in 3 days</div><div className="v">{due.length}</div></div>
      </div>
      <div className="dash-filters" style={{ marginTop: 0 }}>
        <div className="period">{([["all", "All"], ["unpaid", "Unpaid"], ["due", "Due soon"]] as const).map(([k, l]) => <button key={k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}</button>)}</div>
        <input className="seg-select" style={{ width: 220, margin: "0 0 0 auto", padding: "7px 10px" }} placeholder="Search name, phone, place" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Name</th><th>Phone</th><th>Location</th><th>Plan</th><th className="num">Monthly</th><th>Status</th><th></th></tr></thead>
        <tbody>{shown.map((r) => { const st = subStatus(r); return <tr key={r.id} style={!r.active ? { opacity: .5 } : undefined}>
          <td><b>{r.name}</b></td><td>{r.phone ? <a href={`tel:${r.phone}`}>{r.phone}</a> : ""}</td><td>{r.location}</td><td>{r.plan}</td><td className="num">{cedi(r.monthly_fee)}</td>
          <td><span className={"badge " + st.cls}>{st.label}</span></td>
          <td style={{ whiteSpace: "nowrap" }}>{r.active ? <button className="btn small" onClick={() => setPay(r)}>Take payment</button> : null} <button className="btn small secondary" onClick={() => setEdit(r)}>Edit</button></td></tr>; })}
          {!shown.length ? <tr><td colSpan={7} className="muted">{rows.length ? "No one matches." : "No subscribers yet. Add your LeoNet Wifi customers to track renewals."}</td></tr> : null}</tbody>
      </table></div>
      <p className="muted" style={{ fontSize: 13 }}>Every morning at 8 am you get one reminder listing who is unpaid or due within 3 days. Payments taken here are recorded as LeoNet Wifi income automatically.</p>
      {pay ? <TakePayment s={pay} onClose={() => setPay(null)} onDone={(m) => { setPay(null); setMsg(m); void load(); }} /> : null}
      {edit ? <EditSub s={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); void load(); }} /> : null}
    </div>
  );
}

function EditSub({ s, onClose, onDone }: { s: Partial<WifiSub>; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ name: s.name ?? "", phone: s.phone ?? "", location: s.location ?? "", plan: s.plan ?? "", monthly_fee: String(s.monthly_fee ?? ""), start_date: s.start_date ?? new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }), paid_until: s.paid_until ?? "", active: s.active ?? true, note: s.note ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const row = { name: v.name.trim(), phone: v.phone || null, location: v.location || null, plan: v.plan || null, monthly_fee: +v.monthly_fee || 0, start_date: v.start_date, paid_until: v.paid_until || null, active: v.active, note: v.note || null };
    const { error } = s.id ? await supabase.from("wifi_subscribers").update(row).eq("id", s.id) : await supabase.from("wifi_subscribers").insert(row);
    if (error) setErr(error.message); else onDone();
  }
  return (
    <Modal title={s.id ? `Edit ${s.name}` : "Add subscriber"} onClose={onClose}>
      <form onSubmit={save}>
        <div className="row"><div><label>Name</label><input value={v.name} onChange={set("name")} required /></div><div><label>Phone</label><input value={v.phone} onChange={set("phone")} inputMode="tel" /></div></div>
        <div className="row"><div><label>Location</label><input value={v.location} onChange={set("location")} /></div><div><label>Plan</label><input value={v.plan} onChange={set("plan")} placeholder="e.g. Home unlimited" /></div></div>
        <div className="row"><div><label>Monthly fee (GH₵)</label><input type="number" min="0" step="0.01" value={v.monthly_fee} onChange={set("monthly_fee")} required /></div><div><label>Started</label><input type="date" value={v.start_date} onChange={set("start_date")} required /></div></div>
        <label>Already paid up to (leave empty if not)</label><input type="date" value={v.paid_until} onChange={set("paid_until")} />
        <label>Note</label><input value={v.note} onChange={set("note")} />
        <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" style={{ width: "auto" }} checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Active subscriber</label>
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Save</button>
      </form>
    </Modal>
  );
}
