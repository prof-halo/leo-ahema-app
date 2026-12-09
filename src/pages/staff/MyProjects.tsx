import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { cedi, dateOnly } from "../../lib/format";
import { commissionByStaff, projectStage, type CommissionPayment, type ProjectRow } from "../../lib/projects";
import { supabase } from "../../lib/supabase";

/** Staff: the project work they brought in or wrote, and their 30% commission. Only their own projects are visible. */
export default function MyProjects() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<ProjectRow[]>([]); const [comm, setComm] = useState<CommissionPayment[]>([]); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    supabase.from("project_status").select("*").order("date_agreed", { ascending: false }).then(({ data, error }) => (error ? setErr(error.message) : setRows(data as ProjectRow[])));
    supabase.from("commission_payments").select("*").order("paid_on", { ascending: false }).then(({ data }) => setComm((data as CommissionPayment[]) ?? []));
  }, []);
  const me = commissionByStaff(rows, comm).find((s) => s.employee_id === profile?.id) ?? { projects: 0, brought: 0, earned: 0, pending: 0, paid: comm.reduce((a, c) => a + +c.amount, 0), outstanding: 0 };
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>My projects &amp; commission</h1>
        <p className="muted" style={{ marginTop: -6 }}>You earn 30% of what is charged for each project you bring in or write. It is paid once the project is fully paid by the student, completed and verified.</p>
        <ErrorBox msg={err} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 12 }}>
          <div className="kpi"><div className="k">Projects</div><div className="v">{me.projects}</div><div className="s">{cedi(me.brought)} of work</div></div>
          <div className="kpi"><div className="k">Waiting to be earned</div><div className="v">{cedi(me.pending)}</div><div className="s">projects not finished yet</div></div>
          <div className="kpi"><div className="k">Earned</div><div className="v">{cedi(me.earned)}</div><div className="s">{cedi(me.paid)} paid to you</div></div>
          <div className="kpi"><div className="k">Owed to you now</div><div className="v">{cedi(me.outstanding)}</div></div>
        </div>
        {rows.map((r) => { const st = projectStage(r); return (
          <div key={r.id} className="card">
            <b>{r.student_name}</b> <span className="muted">· {r.project_code}</span>
            {r.topic ? <div className="muted" style={{ fontSize: 13 }}>{r.topic}</div> : null}
            <div style={{ marginTop: 6 }}><span className={"badge " + (r.payment_status === "Fully paid" ? "ok" : r.payment_status === "Part paid" ? "warn" : "bad")}>{r.payment_status}: {cedi(r.paid)} of {cedi(r.amount_charged)}</span> <span className={"badge " + st.cls}>{st.label}</span></div>
            <div className="list-item" style={{ borderBottom: 0 }}><span className="muted">Agreed {dateOnly(r.date_agreed)}</span><span>Your commission <b>{cedi(r.commission_pool)}</b>{+r.commission_paid ? <><br /><span className="muted" style={{ fontSize: 13 }}>Paid {cedi(r.commission_paid)} · balance {cedi(Math.max(0, +r.commission_pool - +r.commission_paid))}</span></> : null}</span></div>
          </div>); })}
        {!rows.length ? <div className="card"><p className="muted" style={{ margin: 0 }}>No projects under your name yet. When you bring in a project, tell the CEO so it is added for you.</p></div> : null}
        {comm.length ? <div className="card"><h2 style={{ fontSize: 16, marginTop: 0 }}>Commission paid to you (instalments)</h2>
          {[...comm].reverse().map((c, i) => <div key={c.id} className="list-item"><span>Instalment {i + 1} · {dateOnly(c.paid_on)} · {c.payment_method}{c.note ? ` · ${c.note}` : ""}</span><b>{cedi(c.amount)}</b></div>).reverse()}
          <div className="muted" style={{ marginTop: 6 }}>Paid so far {cedi(me.paid)} · owed now {cedi(me.outstanding)}{me.pending ? ` · ${cedi(me.pending)} still pending` : ""}</div></div> : null}
      </div>
    </>
  );
}
