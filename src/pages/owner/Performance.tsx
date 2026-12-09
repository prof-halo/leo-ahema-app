import { useEffect, useState } from "react";
import { ErrorBox } from "../../components";
import { cedi } from "../../lib/format";
import { monthLabel, monthStart, type Pay } from "../../lib/payroll";
import { supabase } from "../../lib/supabase";

interface Row {
  id: string; name: string; code: string;
  sales: number; entries: number; flagged: number; corrections: number;
  present: number; late: number; lateMin: number; absent: number; excused: number; hours: number; forgot: number;
  cashups: number; balanced: number; shortTotal: number; overTotal: number;
}
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) + "%" : "–");
const endOf = (m: string) => { const d = new Date(m + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); };

/** Each employee's month: sales, attendance, lateness and cash-up accuracy, from the same records as payroll. */
export default function Performance() {
  const [month, setMonth] = useState(monthStart());
  const [rows, setRows] = useState<Row[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const shift = (n: number) => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() + n); setMonth(monthStart(d)); };

  useEffect(() => {
    setRows(null); setErr(null);
    const to = endOf(month);
    (async () => {
      const [pay, tx, cu, at, co] = await Promise.all([
        supabase.rpc("payroll_month", { p_month: month, p_employee: null }),
        supabase.from("transactions").select("employee_id,type,amount,status").gte("txn_date", month).lte("txn_date", to).not("employee_id", "is", null).limit(5000),
        supabase.from("cash_ups").select("submitted_by,status,difference").gte("cashup_date", month).lte("cashup_date", to),
        supabase.from("attendance_sessions").select("employee_id,clock_in_device_at,clock_out_device_at,clock_out_method").gte("clock_in_device_at", month + "T00:00:00Z").lte("clock_in_device_at", to + "T23:59:59Z").limit(5000),
        supabase.from("transaction_corrections").select("requested_by,created_at").gte("created_at", month + "T00:00:00Z").lte("created_at", to + "T23:59:59Z"),
      ]);
      const e = pay.error ?? tx.error ?? cu.error ?? at.error ?? co.error; if (e) return setErr(e.message);
      const out: Row[] = (pay.data as Pay[]).map((p) => ({ id: p.employee_id, name: p.name, code: p.code, sales: 0, entries: 0, flagged: 0, corrections: 0,
        present: p.present, late: p.late_days, lateMin: p.late_minutes, absent: p.absent, excused: p.excused, hours: 0, forgot: 0, cashups: 0, balanced: 0, shortTotal: 0, overTotal: 0 }));
      const by = new Map(out.map((r) => [r.id, r]));
      for (const t of (tx.data ?? []) as { employee_id: string; type: string; amount: number; status: string }[]) {
        const r = by.get(t.employee_id); if (!r || t.status === "voided") continue;
        r.entries++; if (t.type === "Income") r.sales += +t.amount; if (t.status === "flagged") r.flagged++;
      }
      for (const c of (cu.data ?? []) as { submitted_by: string; status: string; difference: number }[]) {
        const r = by.get(c.submitted_by); if (!r) continue;
        r.cashups++; if (c.status === "balanced") r.balanced++; else if (+c.difference < 0) r.shortTotal += -c.difference; else r.overTotal += +c.difference;
      }
      for (const a of (at.data ?? []) as { employee_id: string; clock_in_device_at: string; clock_out_device_at: string | null; clock_out_method: string | null }[]) {
        const r = by.get(a.employee_id); if (!r) continue;
        if (a.clock_out_device_at) r.hours += (new Date(a.clock_out_device_at).getTime() - new Date(a.clock_in_device_at).getTime()) / 36e5;
        if (a.clock_out_method === "auto_nightly") r.forgot++;
      }
      for (const c of (co.data ?? []) as { requested_by: string }[]) { const r = by.get(c.requested_by); if (r) r.corrections++; }
      setRows(out.sort((a, b) => b.sales - a.sales));
    })().catch((x) => setErr(String(x)));
  }, [month]);

  const top = rows?.length ? Math.max(...rows.map((r) => r.sales)) : 0;
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ margin: 0 }}>Staff performance</h1>
        <div className="row" style={{ alignItems: "center", flex: "0 0 auto" }}>
          <button className="btn small secondary" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <b style={{ minWidth: 130, textAlign: "center" }}>{monthLabel(month)}</b>
          <button className="btn small secondary" onClick={() => shift(1)} aria-label="Next month">›</button>
        </div>
      </div>
      <p className="muted">Sales are the income each person recorded. Attendance and lateness use the same rules as payroll (counted from 9 Dec 2026). A cash-up is accurate when the count matched what the app expected.</p>
      <ErrorBox msg={err} />
      {!rows && !err ? <p className="muted">Loading…</p> : null}
      <div className="perf-grid">
        {rows?.map((r) => {
          const days = r.present + r.late + r.absent;
          return (
            <div key={r.id} className="card perf">
              <div className="row" style={{ alignItems: "baseline" }}><div><b style={{ fontSize: 17 }}>{r.name}</b> <span className="muted">{r.code}</span></div>
                <div style={{ flex: "0 0 auto", textAlign: "right" }}><div className="muted" style={{ fontSize: 12 }}>Sales recorded</div><b style={{ fontSize: 20 }}>{cedi(r.sales)}</b></div></div>
              <div className="tbar" title="Compared with the top seller this month"><div className="fill" style={{ width: top ? `${(r.sales / top) * 100}%` : "0%", background: "#1b998b" }} /></div>
              <dl className="perf-stats">
                <div><dt>Days on time</dt><dd>{r.present}<small> of {days || 0}</small></dd></div>
                <div><dt>Late days</dt><dd className={r.late ? "warn" : ""}>{r.late}{r.lateMin ? <small> ({r.lateMin} min)</small> : null}</dd></div>
                <div><dt>Absent</dt><dd className={r.absent ? "bad" : ""}>{r.absent}{r.excused ? <small> +{r.excused} excused</small> : null}</dd></div>
                <div><dt>Hours worked</dt><dd>{r.hours.toFixed(1)}</dd></div>
                <div><dt>Cash-up accuracy</dt><dd className={r.cashups && r.balanced < r.cashups ? "warn" : ""}>{pct(r.balanced, r.cashups)}<small> {r.cashups ? `${r.balanced} of ${r.cashups}` : "none"}</small></dd></div>
                <div><dt>Cash short</dt><dd className={r.shortTotal ? "bad" : ""}>{cedi(r.shortTotal)}</dd></div>
                <div><dt>Entries</dt><dd>{r.entries}{r.flagged ? <small> · {r.flagged} flagged</small> : null}</dd></div>
                <div><dt>Corrections asked</dt><dd>{r.corrections}</dd></div>
                <div><dt>Forgot to clock out</dt><dd className={r.forgot ? "warn" : ""}>{r.forgot}</dd></div>
              </dl>
            </div>
          );
        })}
      </div>
    </div>
  );
}
