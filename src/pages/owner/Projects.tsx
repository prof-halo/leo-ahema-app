import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { cedi, dateOnly } from "../../lib/format";
import { commissionByStaff, earnedOn, projectStage, type CommissionPayment, type ProjectPayment, type ProjectRow, type StaffCommission } from "../../lib/projects";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { Profile } from "../../lib/types";

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });

/** CEO page: LeoPrints project work, customer payments and each employee's 30% commission. */
export default function Projects() {
  const [rows, setRows] = useState<ProjectRow[]>([]); const [pays, setPays] = useState<ProjectPayment[]>([]); const [comm, setComm] = useState<CommissionPayment[]>([]);
  const [staff, setStaff] = useState<Profile[]>([]);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<Partial<ProjectRow> | null>(null); const [payFor, setPayFor] = useState<ProjectRow | null>(null);
  const [commFor, setCommFor] = useState<StaffCommission | null>(null); const [open, setOpen] = useState<string | null>(null); const [inst, setInst] = useState<string | null>(null);
  const load = () => {
    supabase.from("project_status").select("*").order("date_agreed", { ascending: false }).then(({ data, error }) => (error ? setErr(error.message) : setRows(data as ProjectRow[])));
    supabase.from("project_payments").select("*").order("paid_on").then(({ data }) => setPays((data as ProjectPayment[]) ?? []));
    supabase.from("commission_payments").select("*").order("paid_on").then(({ data }) => setComm((data as CommissionPayment[]) ?? []));
  };
  useEffect(() => { load(); supabase.from("profiles").select("*").eq("role", "employee").order("employee_code").then(({ data }) => setStaff((data as Profile[]) ?? [])); }, []);

  const by = commissionByStaff(rows, comm);
  const sum = (f: (r: ProjectRow) => number) => rows.reduce((a, r) => a + f(r), 0);
  const charged = sum((r) => +r.amount_charged), received = sum((r) => +r.paid), owedByStudents = sum((r) => +r.remaining);
  const earned = by.reduce((a, s) => a + s.earned, 0), pending = by.reduce((a, s) => a + s.pending, 0), paidOut = by.reduce((a, s) => a + s.paid, 0);

  return (
    <div>
      <div className="row"><h1>Project work &amp; commission</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setEdit({ date_agreed: today(), amount_charged: 1600, commission_percent: 30 })}>Add project</button></div></div>
      <p className="muted">LeoPrints project and thesis work. The employee who brings in or writes a project earns 30% of it, <b>as the client pays</b>: every payment received adds 30% of it to their commission earned. The rest is <b>still to come</b> until the client pays in full.</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))", gap: 10, marginBottom: 14 }}>
        <div className="kpi"><div className="k">Projects</div><div className="v">{rows.length}</div><div className="s">{cedi(charged)} charged</div></div>
        <div className="kpi"><div className="k">Received from students</div><div className="v">{cedi(received)}</div><div className="s">{cedi(owedByStudents)} still to collect</div></div>
        <div className="kpi" style={{ borderColor: "#bfe3cd", background: "var(--income-soft)" }}><div className="k">Commission earned so far</div><div className="v" style={{ color: "var(--income)" }}>{cedi(earned)}</div><div className="s">30% of {cedi(received)} received · {cedi(pending)} still to come</div></div>
        <div className="kpi"><div className="k">Owed to staff now</div><div className="v">{cedi(Math.max(0, earned - paidOut))}</div><div className="s">{cedi(paidOut)} paid so far</div></div>
      </div>

      <h2>By employee</h2>
      <div className="table-wrap"><table className="data">
        <thead><tr><th>Employee</th><th className="num">Projects</th><th className="num">Work brought in</th><th className="num">Received from clients</th><th className="num">Commission earned so far</th><th className="num">Still to come</th><th className="num">Paid</th><th className="num">Owed now</th><th></th></tr></thead>
        <tbody>{by.map((s) => <tr key={s.employee_id}><td><b>{s.name}</b> <span className="muted">{s.code}</span></td><td className="num">{s.projects}</td><td className="num">{cedi(s.brought)}</td>
          <td className="num">{cedi(s.received)}</td><td className="num"><b className="amt-in">{cedi(s.earned)}</b></td><td className="num muted">{cedi(s.pending)}</td><td className="num">{cedi(s.paid)}</td><td className="num"><b style={{ color: s.outstanding ? "var(--warn)" : undefined }}>{cedi(s.outstanding)}</b></td>
          <td><div className="acts"><button className="btn small" onClick={() => setCommFor(s)}>Pay commission</button> <button className="btn small secondary" onClick={() => setInst(inst === s.employee_id ? null : s.employee_id)}>Instalments ({comm.filter((c) => c.employee_id === s.employee_id).length})</button></div></td></tr>)}
          {by.filter((s) => s.employee_id === inst).map((s) => { const list = comm.filter((c) => c.employee_id === s.employee_id); let run = 0; return (
            <tr key={"i" + s.employee_id}><td colSpan={9} style={{ background: "var(--bg)" }}>
              <b>{s.name}: commission instalments</b>
              {list.length ? <table className="data" style={{ marginTop: 6 }}><thead><tr><th>#</th><th>Date</th><th>For</th><th>Paid by</th><th>Note</th><th className="num">Amount</th><th className="num">Paid to date</th></tr></thead>
                <tbody>{list.map((c, i) => { run += +c.amount; const pr = rows.find((r) => r.id === c.project_id); return <tr key={c.id}><td>{i + 1}</td><td>{dateOnly(c.paid_on)}</td><td>{pr ? `${pr.student_name} (${pr.project_code})` : "General"}</td><td>{c.payment_method}</td><td>{c.note}</td><td className="num">{cedi(c.amount)}</td><td className="num">{cedi(run)}</td></tr>; })}</tbody></table>
                : <p className="muted" style={{ margin: "6px 0 0" }}>No commission paid yet.</p>}
              <div className="muted" style={{ marginTop: 6 }}>Full commission {cedi(s.earned + s.pending)} · earned so far {cedi(s.earned)} · paid {cedi(s.paid)} · owed now {cedi(s.outstanding)} · balance on all work {cedi(Math.max(0, s.earned + s.pending - s.paid))}</div>
            </td></tr>); })}
          {!by.length ? <tr><td colSpan={9} className="muted">No projects yet.</td></tr> : null}</tbody>
      </table></div>

      <h2 style={{ marginTop: 20 }}>Projects</h2>
      {rows.map((r) => { const st = projectStage(r); const pp = pays.filter((p) => p.project_id === r.id); return (
        <div key={r.id} className="card">
          <div className="row" style={{ alignItems: "flex-start" }}>
            <div><b>{r.student_name}</b> <span className="muted">{r.index_number ? `· ${r.index_number} ` : ""}· {r.project_code}</span>
              <div className="muted" style={{ fontSize: 13 }}>{r.topic}</div>
              <div style={{ marginTop: 4 }}><span className="badge teal">{r.employee_name ?? "No employee"}</span> <span className={"badge " + (r.payment_status === "Fully paid" ? "ok" : r.payment_status === "Part paid" ? "warn" : "bad")}>{r.payment_status}</span> <span className={"badge " + st.cls}>{st.label}</span></div></div>
            <div style={{ flex: "0 0 auto", textAlign: "right" }}><div style={{ fontWeight: 800, fontSize: 18 }}>{cedi(r.paid)} <span className="muted" style={{ fontWeight: 500, fontSize: 13 }}>of {cedi(r.amount_charged)}</span></div>
              <div style={{ fontSize: 13 }}>Commission earned <b className="amt-in">{cedi(earnedOn(r))}</b> <span className="muted">of {cedi(r.commission_pool)} ({+r.commission_percent}%)</span></div>
              {+r.commission_paid ? <div className="muted" style={{ fontSize: 13 }}>Commission paid {cedi(r.commission_paid)} · owed {cedi(Math.max(0, earnedOn(r) - +r.commission_paid))}</div> : null}</div>
          </div>
          <div className="sd-bar" style={{ marginTop: 10 }}><i style={{ width: `${Math.min(100, +r.amount_charged ? (+r.paid / +r.amount_charged) * 100 : 0)}%` }} /></div>
          <div className="muted" style={{ fontSize: 13, marginTop: 6 }}>Agreed {dateOnly(r.date_agreed)}{r.completion_date ? ` · Completed ${dateOnly(r.completion_date)}` : ""}{r.verification_date ? ` · Verified ${dateOnly(r.verification_date)}` : ""}</div>
          {open === r.id ? <div style={{ marginTop: 8 }}>{pp.map((p) => <div key={p.id} className="list-item"><span>{dateOnly(p.paid_on)} · {p.payment_method ?? ""}{p.note ? ` · ${p.note}` : ""}</span><b>{cedi(p.amount)}</b></div>)}{!pp.length ? <p className="muted">No payments yet.</p> : null}</div> : null}
          <div style={{ display: "flex", gap: 6, marginTop: 8, flexWrap: "wrap" }}>
            <button className="btn small" onClick={() => setPayFor(r)} disabled={+r.remaining <= 0}>Record payment</button>
            <button className="btn small secondary" onClick={() => setEdit(r)}>Edit / mark completed</button>
            <button className="btn small secondary" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "Hide payments" : `Payments (${pp.length})`}</button>
          </div>
        </div>); })}
      {edit ? <EditProject it={edit} staff={staff} onClose={() => setEdit(null)} onDone={(m) => { setEdit(null); setMsg(m); load(); }} /> : null}
      {payFor ? <RecordPayment p={payFor} onClose={() => setPayFor(null)} onDone={(m) => { setPayFor(null); setMsg(m); load(); }} /> : null}
      {commFor ? <PayCommission s={commFor} projects={rows.filter((r) => r.employee_id === commFor.employee_id)} paidCount={comm.filter((c) => c.employee_id === commFor.employee_id).length} onClose={() => setCommFor(null)} onDone={(m) => { setCommFor(null); setMsg(m); load(); }} /> : null}
    </div>
  );
}

function EditProject({ it, staff, onClose, onDone }: { it: Partial<ProjectRow>; staff: Profile[]; onClose: () => void; onDone: (m: string) => void }) {
  const [v, setV] = useState({ student_name: it.student_name ?? "", index_number: it.index_number ?? "", topic: it.topic ?? "", nature: it.nature ?? "", amount_charged: String(it.amount_charged ?? ""),
    employee_id: it.employee_id ?? "", commission_percent: String(it.commission_percent ?? 30), date_agreed: it.date_agreed ?? today(), completion_date: it.completion_date ?? "", verification_date: it.verification_date ?? "", note: it.note ?? "" });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof v, x: string) => setV({ ...v, [k]: x });
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null);
    const row = { student_name: v.student_name.trim(), index_number: v.index_number.trim() || null, topic: v.topic.trim() || null, nature: v.nature.trim() || null, amount_charged: +v.amount_charged,
      employee_id: v.employee_id || null, commission_percent: +v.commission_percent || 30, date_agreed: v.date_agreed, completion_date: v.completion_date || null, verification_date: v.verification_date || null, note: v.note.trim() || null };
    if (!(row.amount_charged > 0)) return setErr("Enter the amount charged.");
    const { error } = it.id ? await supabase.from("project_contracts").update(row).eq("id", it.id)
      : await supabase.from("project_contracts").insert({ ...row, project_code: "PRJ-" + (row.index_number ? row.index_number.toUpperCase().replace(/[^A-Z0-9]/g, "") : Date.now().toString(36).toUpperCase()) });
    if (error) return setErr(error.message.includes("project_code") ? "A project with that index number already exists." : error.message);
    onDone(it.id ? "Project updated." : "Project added.");
  }
  return (
    <Modal title={it.id ? `Edit ${it.project_code}` : "Add project"} onClose={onClose}>
      <form onSubmit={save}>
        <div className="row"><div><label>Student / client</label><input value={v.student_name} onChange={(e) => set("student_name", e.target.value)} required /></div>
          <div><label>Index number</label><input value={v.index_number} onChange={(e) => set("index_number", e.target.value)} /></div></div>
        <label>Project topic</label><textarea rows={2} value={v.topic} onChange={(e) => set("topic", e.target.value)} />
        <div className="row"><div><label>Amount charged (GH₵)</label><input type="number" min="1" step="0.01" value={v.amount_charged} onChange={(e) => set("amount_charged", e.target.value)} required /></div>
          <div><label>Date agreed</label><input type="date" value={v.date_agreed} onChange={(e) => set("date_agreed", e.target.value)} required /></div></div>
        <div className="row"><div><label>Employee who brought / wrote it</label><select value={v.employee_id} onChange={(e) => set("employee_id", e.target.value)}><option value="">None</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.full_name} ({s.employee_code})</option>)}</select></div>
          <div><label>Commission %</label><input type="number" min="0" max="100" step="0.5" value={v.commission_percent} onChange={(e) => set("commission_percent", e.target.value)} /></div></div>
        <div className="row"><div><label>Completion date</label><input type="date" value={v.completion_date} onChange={(e) => set("completion_date", e.target.value)} /></div>
          <div><label>Verification date</label><input type="date" value={v.verification_date} onChange={(e) => set("verification_date", e.target.value)} /></div></div>
        <label>Note</label><input value={v.note} onChange={(e) => set("note", e.target.value)} />
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }}>Save</button>
      </form>
    </Modal>
  );
}

function RecordPayment({ p, onClose, onDone }: { p: ProjectRow; onClose: () => void; onDone: (m: string) => void }) {
  const { methods } = useRefData();
  const [amount, setAmount] = useState(String(+p.remaining)); const [date, setDate] = useState(today()); const [method, setMethod] = useState(""); const [note, setNote] = useState("");
  const [asIncome, setAsIncome] = useState(true); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const { error } = await supabase.rpc("record_project_payment", { p_project: p.id, p_amount: +amount, p_paid_on: date, p_method_id: method || null, p_note: note || null, p_as_income: asIncome });
    setBusy(false); if (error) return setErr(error.message);
    onDone(`${cedi(+amount)} from ${p.student_name} recorded${asIncome ? " and added to LeoPrints income" : ""}.`);
  }
  return (
    <Modal title={`Payment from ${p.student_name}`} onClose={onClose}>
      <form onSubmit={save}>
        <p className="muted" style={{ marginTop: 0 }}>{cedi(p.paid)} paid of {cedi(p.amount_charged)} · {cedi(p.remaining)} left</p>
        <div className="row"><div><label>Amount (GH₵)</label><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required /></div>
          <div><label>Date paid</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div></div>
        <label>Paid by</label><div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (method === m.id ? " on" : "")} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div>
        <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. second instalment" />
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10 }}><input type="checkbox" style={{ width: "auto" }} checked={asIncome} onChange={(e) => setAsIncome(e.target.checked)} /> Also record as LeoPrints income (Project Writing)</label>
        <p className="muted" style={{ fontSize: 13 }}>Untick this only if the payment was already recorded as income elsewhere.</p>
        <ErrorBox msg={err} /><button className="btn block" disabled={busy || !method}>{busy ? "Saving…" : "Save payment"}</button>
      </form>
    </Modal>
  );
}

function PayCommission({ s, projects, paidCount, onClose, onDone }: { s: StaffCommission; projects: ProjectRow[]; paidCount: number; onClose: () => void; onDone: (m: string) => void }) {
  const { methods } = useRefData();
  const [amount, setAmount] = useState(""); const [date, setDate] = useState(today()); const [method, setMethod] = useState("");
  const [project, setProject] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    const { error } = await supabase.rpc("pay_commission", { p_employee: s.employee_id, p_amount: +amount, p_paid_on: date, p_method_id: method, p_project: project || null, p_note: note || null });
    setBusy(false); if (error) return setErr(error.message);
    onDone(`Paid ${s.name} ${cedi(+amount)} commission (instalment ${paidCount + 1}). It is recorded as a LeoPrints expense and ${s.name} has been told.`);
  }
  return (
    <Modal title={`Pay commission: ${s.name}`} onClose={onClose}>
      <form onSubmit={save}>
        <p className="muted" style={{ marginTop: 0 }}>Earned so far {cedi(s.earned)} · paid {cedi(s.paid)} · owed now <b>{cedi(s.outstanding)}</b> · still to come {cedi(s.pending)}</p>
        <label>For project (optional)</label><select value={project} onChange={(e) => { setProject(e.target.value); const p = projects.find((x) => x.id === e.target.value); if (p) setAmount(String(Math.max(0, earnedOn(p) - +p.commission_paid))); }}><option value="">General / several</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.student_name} ({p.project_code}): {cedi(Math.max(0, earnedOn(p) - +p.commission_paid))} owed, {cedi(earnedOn(p))} earned of {cedi(p.commission_pool)}</option>)}</select>
        <label>How much now?</label>
        <div className="chips">
          {s.outstanding ? <button type="button" className="chip" onClick={() => setAmount(s.outstanding.toFixed(2))}>All owed ({cedi(s.outstanding)})</button> : null}
          {s.outstanding ? <button type="button" className="chip" onClick={() => setAmount((s.outstanding / 2).toFixed(2))}>Half ({cedi(s.outstanding / 2)})</button> : null}
          <button type="button" className="chip" onClick={() => setAmount("")}>Other amount</button>
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "6px 0 0" }}>Commission can be paid in instalments. Pay any part now and the rest later; each payment is listed under Instalments.</p>
        {+amount > s.outstanding ? <div className="alert warn">This is more than the earned commission owed ({cedi(s.outstanding)}). It will count as an advance.</div> : null}
        {+amount > 0 ? <p style={{ margin: "6px 0 0", fontSize: 14 }}>Instalment no. {paidCount + 1}. Balance after this payment: <b>{cedi(Math.max(0, s.outstanding - +amount))}</b> on earned commission{s.pending ? `, plus ${cedi(s.pending)} still to come as clients pay` : ""}.</p> : null}
        <div className="row"><div><label>Amount (GH₵)</label><input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} required /></div>
          <div><label>Date paid</label><input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></div></div>
        <label>Paid by</label><div className="chips">{methods.map((m) => <button type="button" key={m.id} className={"chip" + (method === m.id ? " on" : "")} onClick={() => setMethod(m.id)}>{m.name}</button>)}</div>
        <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. first instalment" />
        <ErrorBox msg={err} /><button className="btn block" style={{ marginTop: 10 }} disabled={busy || !method || !(+amount > 0)}>{busy ? "Saving…" : "Pay and record"}</button>
      </form>
    </Modal>
  );
}
