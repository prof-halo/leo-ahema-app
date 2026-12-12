import { useEffect, useState } from "react";
import { ErrorBox, TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { cedi, dateOnly } from "../../lib/format";
import { commissionByStaff, earnedOn, projectStage, type CommissionPayment, type ProjectRow } from "../../lib/projects";
import { supabase } from "../../lib/supabase";

const pct = (a: number, b: number) => (b > 0 ? Math.min(100, (a / b) * 100) : 0);

/** Staff: the project work they brought in or wrote, and their 30% commission. Only their own projects are visible. */
export default function MyProjects() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<ProjectRow[] | null>(null); const [comm, setComm] = useState<CommissionPayment[]>([]); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    supabase.from("project_status").select("*").order("date_agreed", { ascending: false }).then(({ data, error }) => (error ? setErr(error.message) : setRows(data as ProjectRow[])));
    supabase.from("commission_payments").select("*").order("paid_on", { ascending: false }).then(({ data }) => setComm((data as CommissionPayment[]) ?? []));
  }, []);
  const list = rows ?? [];
  const me = commissionByStaff(list, comm).find((s) => s.employee_id === profile?.id)
    ?? { projects: 0, brought: 0, earned: 0, pending: 0, received: 0, paid: comm.reduce((a, c) => a + +c.amount, 0), outstanding: 0 };
  const full = me.earned + me.pending;
  return (
    <>
      <TopBar back="/" />
      <div className="page">
        <h1>My projects &amp; commission</h1>
        <ErrorBox msg={err} />

        <section className="sd-hero">
          <div className="sd-due-k">Commission earned so far</div>
          <div className="sd-due-v">{rows ? cedi(me.earned) : "…"}</div>
          <div style={{ fontSize: 13, opacity: .85 }}>30% of the {cedi(me.received)} clients have paid on your {me.projects} project{me.projects === 1 ? "" : "s"}</div>
          <div className="sd-bar" style={{ background: "rgba(255,255,255,.15)" }}><i style={{ width: `${pct(me.earned, full)}%`, background: "linear-gradient(90deg,#e9c46a,#f4d58d)" }} /></div>
          <div className="sd-chips" style={{ marginTop: 10 }}>
            <span>Paid to you {cedi(me.paid)}</span>
            <span style={{ background: me.outstanding ? "rgba(233,196,106,.3)" : undefined }}>Owed to you {cedi(me.outstanding)}</span>
            <span>Still to come {cedi(me.pending)}</span>
          </div>
        </section>

        <div className="sd-grid">
          <div className="sd-card"><div className="sd-k">Projects</div><div className="sd-v">{me.projects}</div><div className="sd-s">{cedi(me.brought)} of work</div></div>
          <div className="sd-card"><div className="sd-k">Full commission</div><div className="sd-v">{cedi(full)}</div><div className="sd-s">when every client pays in full</div></div>
        </div>

        {list.length ? <h2 style={{ fontSize: 16, margin: "6px 0 10px" }}>Your projects</h2> : null}
        {list.map((r) => {
          const st = projectStage(r); const e = earnedOn(r); const paidPct = pct(+r.paid, +r.amount_charged);
          return (
            <div key={r.id} className="sd-card">
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, alignItems: "flex-start" }}>
                <div style={{ minWidth: 0 }}>
                  <b style={{ fontSize: 16 }}>{r.student_name}</b>
                  <div className="sd-s" style={{ marginTop: 0 }}>{r.project_code} · agreed {dateOnly(r.date_agreed)}</div>
                  {r.topic ? <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{r.topic}</div> : null}
                </div>
                <div style={{ textAlign: "right", flex: "none" }}>
                  <div className="sd-k">You earned</div>
                  <div className="sd-v" style={{ color: e ? "var(--income)" : undefined }}>{cedi(e)}</div>
                  <div className="sd-s" style={{ marginTop: 0 }}>of {cedi(r.commission_pool)}</div>
                </div>
              </div>
              <div className="sd-bar"><i style={{ width: `${paidPct}%` }} /></div>
              <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)", marginTop: 4 }}>
                <span>Client paid {cedi(r.paid)} of {cedi(r.amount_charged)}</span><span>{Math.round(paidPct)}%</span>
              </div>
              <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                <span className={"badge " + (r.payment_status === "Fully paid" ? "ok" : r.payment_status === "Part paid" ? "warn" : "bad")}>{r.payment_status}</span>
                <span className={"badge " + st.cls}>{st.label}</span>
                {+r.commission_paid ? <span className="badge teal">Paid to you {cedi(r.commission_paid)}</span> : null}
              </div>
            </div>);
        })}
        {rows && !list.length ? <div className="card"><p className="muted" style={{ margin: 0 }}>No projects under your name yet. When you bring in a project, tell the CEO so it is added for you.</p></div> : null}

        {comm.length ? <div className="sd-card">
          <h2 style={{ fontSize: 16, margin: "0 0 6px" }}>Commission paid to you</h2>
          {[...comm].reverse().map((c, i) => <div key={c.id} className="list-item"><span>Instalment {i + 1} · {dateOnly(c.paid_on)}{c.payment_method ? ` · ${c.payment_method}` : ""}{c.note ? ` · ${c.note}` : ""}</span><b className="amt-in">{cedi(c.amount)}</b></div>).reverse()}
          <div className="muted" style={{ marginTop: 6 }}>Paid so far {cedi(me.paid)} · owed now {cedi(me.outstanding)}</div>
        </div> : null}

        <p className="muted">You earn 30% of what is charged for each project you bring in or write. It builds up as the client pays: every cedi they pay adds 30 pesewas to your commission. The CEO pays it out from Project work, in one go or in instalments.</p>
      </div>
    </>
  );
}
