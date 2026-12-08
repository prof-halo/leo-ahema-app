import { useEffect, useState } from "react";
import { dateTime } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";

interface Row { id: number; table_name: string; row_id: string; action: string; actor: string | null; at: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }
const SKIP = new Set(["updated_at", "version", "sync_status", "sync_attempts", "last_sync_at", "last_sync_error"]);

function diff(o: Record<string, unknown> | null, n: Record<string, unknown> | null) {
  if (!o || !n) return null;
  return Object.keys(n).filter((k) => !SKIP.has(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])).map((k) => `${k}: ${JSON.stringify(o[k])} → ${JSON.stringify(n[k])}`);
}

export default function AuditLog() {
  const [rows, setRows] = useState<Row[]>([]);
  const [who, setWho] = useState<Record<string, string>>({});
  const [table, setTable] = useState("transactions");
  const [q, setQ] = useState("");
  useEffect(() => {
    let query = supabase.from("audit_log").select("*").order("at", { ascending: false }).limit(300);
    if (table) query = query.eq("table_name", table);
    query.then(({ data }) => setRows((data as Row[]) ?? []));
    supabase.from("profiles").select("id,full_name").then(({ data }) => setWho(Object.fromEntries(((data as Profile[]) ?? []).map((p) => [p.id, p.full_name]))));
  }, [table]);
  const shown = q ? rows.filter((r) => JSON.stringify(r.new_data ?? r.old_data).toLowerCase().includes(q.toLowerCase())) : rows;
  return (
    <div>
      <h1>Audit trail</h1>
      <p className="muted">Written automatically by the database on every change. It cannot be edited from the app.</p>
      <div className="filters">
        <select value={table} onChange={(e) => setTable(e.target.value)}>
          <option value="transactions">Transactions</option><option value="transaction_corrections">Correction requests</option>
          <option value="profiles">Employees</option><option value="businesses">Businesses</option><option value="categories">Categories</option>
          <option value="payment_methods">Payment methods</option><option value="app_settings">Settings</option><option value="">Everything</option>
        </select>
        <input placeholder="Search (reference, name…)" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <table className="data">
        <thead><tr><th>When</th><th>Who</th><th>What</th><th>Record</th><th>Changes</th></tr></thead>
        <tbody>
          {shown.map((r) => {
            const d = diff(r.old_data, r.new_data); const rec = (r.new_data ?? r.old_data) as Record<string, unknown>;
            return (
              <tr key={r.id}>
                <td>{dateTime(r.at)}</td><td>{r.actor ? who[r.actor] ?? r.actor.slice(0, 8) : "system"}</td><td>{r.table_name} {r.action.toLowerCase()}</td>
                <td>{String(rec?.reference ?? rec?.name ?? rec?.employee_code ?? rec?.key ?? r.row_id)}</td>
                <td style={{ fontSize: 13 }}>{d ? (d.length ? d.map((x) => <div key={x}>{x}</div>) : <span className="muted">no field changes</span>) : r.action === "INSERT" ? <span className="muted">created</span> : null}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
