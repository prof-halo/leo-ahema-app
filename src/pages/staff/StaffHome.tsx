import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { TopBar } from "../../components";
import { useAuth } from "../../lib/auth";
import { flush, onQueueChange, pending } from "../../lib/queue";
import { PushToggle } from "../../lib/push";
import { MyWifiCard } from "../../lib/wifi";
import { cedi } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { commissionByStaff, type CommissionPayment, type ProjectRow, type StaffCommission } from "../../lib/projects";

/** Home card: the employee's own project commission so far (RLS limits rows to their own projects). */
function MyCommissionCard({ id }: { id?: string }) {
  const [c, setC] = useState<StaffCommission | null>(null);
  useEffect(() => { if (!id) return; void Promise.all([supabase.from("project_status").select("*"), supabase.from("commission_payments").select("*")]).then(([a, b]) => {
    const paid = (b.data as CommissionPayment[] | null) ?? [];
    setC(commissionByStaff((a.data as ProjectRow[] | null) ?? [], paid).find((s) => s.employee_id === id) ?? null);
  }); }, [id]);
  if (!c) return null;
  return (
    <Link to="/projects" className="card" style={{ display: "block", textDecoration: "none", color: "inherit" }}>
      <b>📚 My project commission (30%)</b>
      <div style={{ fontSize: 24, fontWeight: 800, margin: "4px 0" }}>{cedi(c.earned + c.pending)} <span className="muted" style={{ fontSize: 13, fontWeight: 400 }}>gathered from {c.projects} project{c.projects === 1 ? "" : "s"}</span></div>
      <div className="muted" style={{ fontSize: 13 }}>Pending {cedi(c.pending)} · Earned {cedi(c.earned)} · Paid {cedi(c.paid)} · Owed to you {cedi(c.outstanding)}</div>
    </Link>
  );
}

export default function StaffHome() {
  const { profile } = useAuth();
  const [queued, setQueued] = useState(pending().length);
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const off = onQueueChange(() => setQueued(pending().length));
    const on = () => setOnline(navigator.onLine);
    window.addEventListener("online", on); window.addEventListener("offline", on);
    void flush();
    return () => { off(); window.removeEventListener("online", on); window.removeEventListener("offline", on); };
  }, []);
  return (
    <>
      <TopBar />
      <div className="page">
        <h1>Hello, {profile?.full_name.split(" ")[0]}</h1>
        {!online ? <div className="alert warn">You are offline. Transactions will be saved on this phone and sent when you are back online.</div> : null}
        {queued > 0 ? <div className="alert warn">{queued} transaction{queued > 1 ? "s" : ""} waiting to send. <Link to="/my-transactions">View</Link></div> : null}
        <PushToggle compact light />
        <div className="grid-actions">
          <Link className="action income" to="/record/income"><span className="ico">＋</span>Record Income</Link>
          <Link className="action expense" to="/record/expense"><span className="ico">－</span>Record Expense</Link>
          <Link className="action plain" to="/attendance"><span className="ico">⏱</span>Clock In / Clock Out</Link>
          <Link className="action plain" to="/attendance"><span className="ico">📅</span>My Attendance History</Link>
          <Link className="action plain" to="/cash-up"><span className="ico">🧮</span>Cash-up</Link>
          <Link className="action plain" to="/my-pay"><span className="ico">₵</span>My Pay This Month</Link>
          <Link className="action plain" to="/projects"><span className="ico">📚</span>My Projects &amp; Commission</Link>
          <Link className="action plain" to="/stock"><span className="ico">📦</span>Stock</Link>
          <Link className="action plain" to="/wifi"><span className="ico">📶</span>Wifi Customers</Link>
          <Link className="action plain" to="/leave"><span className="ico">🗓</span>Leave &amp; Excuses</Link>
          <Link className="action plain" to="/my-transactions"><span className="ico">☰</span>My Transactions</Link>
        </div>
        <div style={{ marginTop: 14 }}><MyCommissionCard id={profile?.id} />
        <MyWifiCard /></div>
        <p className="muted center" style={{ marginTop: 24 }}><Link to="/privacy">Privacy and location notice</Link></p>
      </div>
    </>
  );
}
