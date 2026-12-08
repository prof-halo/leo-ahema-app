import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cedi } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import type { Transaction } from "../../lib/types";

export default function Overview() {
  const [rows, setRows] = useState<Transaction[]>([]);
  const [pendingCorr, setPendingCorr] = useState(0);
  useEffect(() => {
    const since = new Date(); since.setDate(1);
    supabase.from("transactions").select("*").neq("status", "voided").gte("txn_date", since.toISOString().slice(0, 10)).then(({ data }) => setRows((data as Transaction[]) ?? []));
    supabase.from("transaction_corrections").select("id", { count: "exact", head: true }).eq("status", "pending").then(({ count }) => setPendingCorr(count ?? 0));
  }, []);
  const biz = Array.from(new Set(rows.map((r) => r.business_name))).sort();
  const sum = (f: (r: Transaction) => boolean) => rows.filter(f).reduce((a, r) => a + Number(r.amount), 0);
  const flagged = rows.filter((r) => r.status === "flagged").length;
  const inc = sum((r) => r.type === "Income"), exp = sum((r) => r.type === "Expense");
  return (
    <div>
      <h1>This month</h1>
      <p className="muted">Recorded through the app since the 1st. Full dashboards with charts and exports come in Phase 4.</p>
      <div className="row" style={{ alignItems: "stretch" }}>
        <div className="card"><div className="muted">Income</div><div className="amt-in" style={{ fontSize: 24 }}>{cedi(inc)}</div></div>
        <div className="card"><div className="muted">Expenses</div><div className="amt-out" style={{ fontSize: 24 }}>{cedi(exp)}</div></div>
        <div className="card"><div className="muted">Net</div><div style={{ fontSize: 24, fontWeight: 700 }}>{cedi(inc - exp)}</div></div>
        <div className="card"><div className="muted">Transactions</div><div style={{ fontSize: 24, fontWeight: 700 }}>{rows.length}</div></div>
      </div>
      {flagged || pendingCorr ? (
        <div className="alert warn">
          {flagged ? <><Link to="/owner/transactions?status=flagged">{flagged} flagged transaction{flagged > 1 ? "s" : ""}</Link> to review. </> : null}
          {pendingCorr ? <><Link to="/owner/corrections">{pendingCorr} correction request{pendingCorr > 1 ? "s" : ""}</Link> waiting.</> : null}
        </div>
      ) : null}
      <div className="card">
        <h2>By business</h2>
        <table className="data">
          <thead><tr><th>Business</th><th className="num">Income</th><th className="num">Expenses</th><th className="num">Net</th><th className="num">Count</th></tr></thead>
          <tbody>
            {biz.length === 0 ? <tr><td colSpan={5} className="muted">No transactions this month yet.</td></tr> : biz.map((b) => {
              const i = sum((r) => r.business_name === b && r.type === "Income"), e = sum((r) => r.business_name === b && r.type === "Expense");
              return <tr key={b}><td>{b}</td><td className="num amt-in">{cedi(i)}</td><td className="num amt-out">{cedi(e)}</td><td className="num">{cedi(i - e)}</td><td className="num">{rows.filter((r) => r.business_name === b).length}</td></tr>;
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
