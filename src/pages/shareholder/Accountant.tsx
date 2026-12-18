// Chief Accountant pages inside the shareholder app. Read-only: the database grants this login SELECT on its
// own business's books (is_accountant_for). The only write is review_expense (approve/reject a staff expense request).
import { useEffect, useMemo, useState } from "react";
import { ErrorBox } from "../../components";
import { cedi, dateOnly } from "../../lib/format";
import { supabase } from "../../lib/supabase";
import { saveFile } from "../../lib/saveFile";
import { buildPnl, customPeriod, monthPeriod, pnlExcel, quarterPeriod, yearPeriod, type Period } from "../../lib/pnl";
import { pct, today, type OwnersData } from "../../lib/owners";

interface FullTxn { id: string; reference: string; txn_date: string; type: "Income" | "Expense"; category_name: string | null; description: string | null; payment_method_name: string | null; amount: number;
  employee_name: string | null; status: string; flags: string[] | null; review_note: string | null; customer_name: string | null; server_received_at: string; source: string }

export const ReadOnlyNote = () => <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Chief Accountant view: you can see and download everything for this business, but you cannot add, change or remove anything. The one thing you can do is approve or reject staff expense requests.</p>;

const STATUS_LABEL: Record<string, string> = { submitted: "OK", flagged: "Flagged", corrected: "Corrected", voided: "Voided" };
const monthStr = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

/** Every transaction of the business, including voided and corrected ones, with Excel export and P&L workbooks. */
export function AcctBooks({ d, biz }: { d: OwnersData; biz: string }) {
  const bid = d.biz?.id ?? "";
  const [rows, setRows] = useState<FullTxn[] | null>(null); const [err, setErr] = useState<string | null>(null);
  const [from, setFrom] = useState(""); const [to, setTo] = useState("");
  const [type, setType] = useState<"" | "Income" | "Expense">(""); const [st, setSt] = useState(""); const [q, setQ] = useState("");
  useEffect(() => {
    setRows(null);
    void (async () => {
      const out: FullTxn[] = [];
      for (let i = 0; ; i += 1000) {
        const r = await supabase.from("transactions").select("id, reference, txn_date, type, category_name, description, payment_method_name, amount, employee_name, status, flags, review_note, customer_name, server_received_at, source")
          .eq("business_id", bid).order("txn_date", { ascending: false }).order("server_received_at", { ascending: false }).range(i, i + 999);
        if (r.error) { setErr(r.error.message); break; }
        out.push(...(r.data as FullTxn[])); if ((r.data ?? []).length < 1000) break;
      }
      setRows(out);
    })();
  }, [bid]);
  const shown = useMemo(() => (rows ?? []).filter((t) => (!from || t.txn_date >= from) && (!to || t.txn_date <= to) && (!type || t.type === type) && (!st || t.status === st)
    && (!q || `${t.reference} ${t.category_name} ${t.description} ${t.employee_name} ${t.customer_name}`.toLowerCase().includes(q.toLowerCase()))), [rows, from, to, type, st, q]);
  const live = shown.filter((t) => t.status !== "voided");
  const inc = live.filter((t) => t.type === "Income").reduce((a, t) => a + +t.amount, 0), exp = live.filter((t) => t.type === "Expense").reduce((a, t) => a + +t.amount, 0);
  const [busy, setBusy] = useState(false);
  async function excel() {
    setBusy(true);
    try {
      const { default: ExcelJS } = await import("exceljs");
      const wb = new ExcelJS.Workbook(); const ws = wb.addWorksheet("Transactions");
      ws.columns = [{ header: "Date", width: 12 }, { header: "Reference", width: 18 }, { header: "Type", width: 9 }, { header: "Category", width: 28 }, { header: "Description", width: 40 }, { header: "Customer", width: 20 },
        { header: "Payment method", width: 15 }, { header: "Amount (GH₵)", width: 14 }, { header: "Recorded by", width: 22 }, { header: "Status", width: 11 }, { header: "Review note", width: 30 }];
      ws.getRow(1).font = { bold: true }; ws.views = [{ state: "frozen", ySplit: 1 }];
      for (const t of shown) ws.addRow([t.txn_date, t.reference, t.type, t.category_name ?? "", t.description ?? "", t.customer_name ?? "", t.payment_method_name ?? "", +t.amount, t.employee_name ?? (t.source === "workbook_import" ? "Imported books" : ""), STATUS_LABEL[t.status] ?? t.status, t.review_note ?? ""]);
      ws.getColumn(8).numFmt = "#,##0.00";
      ws.addRow([]); ws.addRow(["", "", "", "Income (not voided)", "", "", "", Math.round(inc * 100) / 100]); ws.addRow(["", "", "", "Expenses (not voided)", "", "", "", Math.round(exp * 100) / 100]);
      await saveFile(new Blob([await wb.xlsx.writeBuffer()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${biz.replace(/[^A-Za-z0-9]+/g, "_")}_transactions_${from || "start"}_to_${to || today()}.xlsx`);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return (
    <div>
      <h1>{biz} books</h1>
      <ReadOnlyNote />
      <ErrorBox msg={err} />
      <PnlDownloads d={d} />
      <div className="pay-filters" style={{ marginBottom: 8, flexWrap: "wrap" }}>
        <label className="muted" style={{ fontSize: 12 }}>From <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="muted" style={{ fontSize: 12 }}>To <input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <select value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="">Income and expenses</option><option value="Income">Income only</option><option value="Expense">Expenses only</option></select>
        <select value={st} onChange={(e) => setSt(e.target.value)}><option value="">Any status</option><option value="submitted">OK</option><option value="flagged">Flagged</option><option value="corrected">Corrected</option><option value="voided">Voided</option></select>
        <input placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 200 }} />
        <button className="btn small secondary" disabled={busy || !shown.length} onClick={() => void excel()}>{busy ? "Preparing…" : "⬇ Excel"}</button>
      </div>
      <div className="pay-kpis"><div className="pay-kpi"><small>Income</small><b className="amt-in">{cedi(inc)}</b></div><div className="pay-kpi"><small>Expenses</small><b className="amt-out">{cedi(exp)}</b></div>
        <div className="pay-kpi"><small>Difference</small><b className={inc - exp < 0 ? "amt-out" : "amt-in"}>{cedi(inc - exp)}</b></div><div className="pay-kpi"><small>Entries (incl. voided)</small><b>{shown.length}</b></div></div>
      <div className="card" style={{ overflowX: "auto" }}>
        {!rows ? <p className="muted">Loading…</p> : !shown.length ? <p className="muted">No entries.</p> : (
          <table className="data"><thead><tr><th>Date</th><th>Reference</th><th>Category / description</th><th>Method</th><th className="num">Amount</th><th>Recorded by</th><th>Status</th></tr></thead>
            <tbody>{shown.map((t) => (
              <tr key={t.id} style={{ opacity: t.status === "voided" ? .55 : 1, textDecoration: t.status === "voided" ? "line-through" : undefined }}>
                <td>{dateOnly(t.txn_date)}</td><td style={{ fontSize: 12 }}>{t.reference}</td>
                <td><b>{t.category_name}</b>{t.description ? <div className="muted" style={{ fontSize: 12 }}>{t.description}</div> : null}{t.review_note ? <div className="muted" style={{ fontSize: 12 }}>Note: {t.review_note}</div> : null}</td>
                <td>{t.payment_method_name}</td>
                <td className={"num " + (t.type === "Income" ? "amt-in" : "amt-out")}>{t.type === "Expense" ? "−" : ""}{cedi(t.amount)}</td>
                <td style={{ fontSize: 12 }}>{t.employee_name ?? (t.source === "workbook_import" ? "Imported books" : "")}</td>
                <td><span className={"badge " + (t.status === "submitted" ? "ok" : t.status === "voided" ? "" : "warn")}>{STATUS_LABEL[t.status] ?? t.status}</span></td>
              </tr>))}</tbody></table>)}
      </div>
    </div>
  );
}

/** Profit and loss as an Excel workbook for a month, quarter, year or custom period. */
function PnlDownloads({ d }: { d: OwnersData }) {
  const [kind, setKind] = useState<"month" | "quarter" | "year" | "custom">("month");
  const [m, setM] = useState(monthStr()); const [y, setY] = useState(new Date().getFullYear()); const [qtr, setQtr] = useState(Math.floor(new Date().getMonth() / 3) + 1);
  const [from, setFrom] = useState(`${new Date().getFullYear()}-01-01`); const [to, setTo] = useState(today());
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  async function go() {
    if (!d.biz) return;
    setBusy(true); setErr(null);
    try {
      const p: Period = kind === "month" ? monthPeriod(+m.slice(0, 4), +m.slice(5, 7)) : kind === "quarter" ? quarterPeriod(y, qtr) : kind === "year" ? yearPeriod(y) : customPeriod(from, to);
      await pnlExcel(await buildPnl(p, [d.biz]));
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const years = Array.from({ length: 4 }, (_, i) => new Date().getFullYear() - i);
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Profit and loss in Excel</h2>
      <ErrorBox msg={err} />
      <div className="pay-filters" style={{ flexWrap: "wrap" }}>
        <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="month">Month</option><option value="quarter">Quarter</option><option value="year">Year</option><option value="custom">Custom dates</option></select>
        {kind === "month" ? <input type="month" value={m} onChange={(e) => setM(e.target.value)} /> : null}
        {kind === "quarter" || kind === "year" ? <select value={y} onChange={(e) => setY(+e.target.value)}>{years.map((x) => <option key={x}>{x}</option>)}</select> : null}
        {kind === "quarter" ? <select value={qtr} onChange={(e) => setQtr(+e.target.value)}>{[1, 2, 3, 4].map((x) => <option key={x} value={x}>Q{x}</option>)}</select> : null}
        {kind === "custom" ? <><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></> : null}
        <button className="btn small" disabled={busy} onClick={() => void go()}>{busy ? "Preparing…" : "⬇ P&L Excel"}</button>
      </div>
      <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>PDF statements are under Statements &amp; PDFs. Voided entries are left out of every statement.</p>
    </div>
  );
}

interface Debt { id: string; direction: "owed_to_us" | "we_owe"; party: string; phone: string | null; description: string | null; amount: number; paid: number; start_date: string; due_date: string | null; status: string; note: string | null; loan_kind: string | null }
interface DebtPay { id: string; debt_id: string; amount: number; paid_on: string; note: string | null }

/** Debtors and creditors of the business, with every payment against them. */
export function AcctDebts({ d, biz }: { d: OwnersData; biz: string }) {
  const bid = d.biz?.id ?? "";
  const [debts, setDebts] = useState<Debt[] | null>(null); const [pays, setPays] = useState<DebtPay[]>([]); const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      const r = await supabase.from("debts").select("*").eq("business_id", bid).order("start_date", { ascending: false });
      if (r.error) { setErr(r.error.message); setDebts([]); return; }
      const ds = r.data as Debt[]; setDebts(ds);
      if (ds.length) { const p = await supabase.from("debt_payments").select("id, debt_id, amount, paid_on, note").in("debt_id", ds.map((x) => x.id)).order("paid_on"); setPays((p.data ?? []) as DebtPay[]); }
    })();
  }, [bid]);
  const block = (dir: Debt["direction"], title: string) => {
    const list = (debts ?? []).filter((x) => x.direction === dir);
    const out = list.filter((x) => x.status === "open").reduce((a, x) => a + (+x.amount - +x.paid), 0);
    return (
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}><h2 style={{ fontSize: 16, margin: 0 }}>{title}</h2><b>Outstanding {cedi(out)}</b></div>
        {!list.length ? <p className="muted">None recorded.</p> : list.map((x) => (
          <div key={x.id} className="list-item" style={{ alignItems: "flex-start" }}>
            <span><b>{x.party}</b>{x.loan_kind ? <span className="badge" style={{ marginLeft: 6 }}>{x.loan_kind === "shareholder_loan" ? "Shareholder loan" : "Shareholder advance"}</span> : null}
              <div className="muted" style={{ fontSize: 12 }}>{dateOnly(x.start_date)}{x.due_date ? ` · due ${dateOnly(x.due_date)}` : ""}{x.description ? ` · ${x.description}` : ""}{x.note ? ` · ${x.note}` : ""}</div>
              {pays.filter((p) => p.debt_id === x.id).map((p) => <div key={p.id} className="muted" style={{ fontSize: 12 }}>Paid {cedi(p.amount)} on {dateOnly(p.paid_on)}{p.note ? ` · ${p.note}` : ""}</div>)}</span>
            <span style={{ textAlign: "right" }}><b>{cedi(+x.amount - +x.paid)}</b><div className="muted" style={{ fontSize: 12 }}>of {cedi(x.amount)}</div><span className={"badge " + (x.status === "settled" ? "ok" : x.status === "open" ? "warn" : "")}>{x.status}</span></span>
          </div>))}
      </div>
    );
  };
  return (
    <div>
      <h1>{biz} debtors &amp; creditors</h1>
      <ReadOnlyNote />
      <ErrorBox msg={err} />
      {!debts ? <p className="muted">Loading…</p> : <>{block("owed_to_us", "Owed to the business (debtors)")}{block("we_owe", "The business owes (creditors and loans)")}</>}
    </div>
  );
}

interface ExpReq { id: string; employee_name: string | null; category_name: string | null; description: string | null; payment_method_name: string | null; amount: number; status: string; review_note: string | null; created_at: string; reviewed_at: string | null }

/** Staff expense requests for the business. The accountant may approve or reject pending ones (owner decision, Dec 18). */
export function AcctExpenses({ d, biz }: { d: OwnersData; biz: string }) {
  const bid = d.biz?.id ?? "";
  const [rows, setRows] = useState<ExpReq[] | null>(null); const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({}); const [busy, setBusy] = useState("");
  const load = () => supabase.from("expense_requests").select("id, employee_name, category_name, description, payment_method_name, amount, status, review_note, created_at, reviewed_at").eq("business_id", bid).order("created_at", { ascending: false })
    .then(({ data, error }) => { setErr(error?.message ?? null); setRows((data ?? []) as ExpReq[]); });
  useEffect(() => { void load(); }, [bid]);
  async function review(r: ExpReq, ok: boolean) {
    if (!confirm(`${ok ? "Approve" : "Reject"} ${cedi(r.amount)} for ${r.category_name} from ${r.employee_name}?${ok ? " It will be recorded in the books." : ""}`)) return;
    setBusy(r.id); setErr(null); setMsg(null);
    const { error } = await supabase.rpc("review_expense", { p_id: r.id, p_approve: ok, p_note: notes[r.id]?.trim() || null });
    setBusy("");
    if (error) return setErr(error.message);
    setMsg(ok ? "Approved and recorded. The staff member and the CEO have been notified." : "Rejected. The staff member and the CEO have been notified.");
    await load();
  }
  const pending = (rows ?? []).filter((x) => x.status === "pending"), done = (rows ?? []).filter((x) => x.status !== "pending");
  return (
    <div>
      <h1>{biz} expense requests</h1>
      <ReadOnlyNote />
      <p className="muted" style={{ fontSize: 13 }}>Large staff expenses wait for approval before they enter the books. You or the CEO can approve or reject them.</p>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Waiting for approval</h2>
        {!rows ? <p className="muted">Loading…</p> : !pending.length ? <p className="muted">Nothing waiting.</p> : pending.map((x) => (
          <div key={x.id} className="list-item" style={{ flexWrap: "wrap", gap: 6 }}>
            <span style={{ flex: "1 1 240px" }}><b>{cedi(x.amount)}</b> · {x.category_name} <span className="muted">· {x.employee_name}</span>
              <div className="muted" style={{ fontSize: 12 }}>{dateOnly(x.created_at)}{x.payment_method_name ? ` · ${x.payment_method_name}` : ""}{x.description ? ` · ${x.description}` : ""}</div></span>
            <span className="acts" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              <input placeholder="Note (optional)" value={notes[x.id] ?? ""} onChange={(e) => setNotes({ ...notes, [x.id]: e.target.value })} style={{ maxWidth: 180 }} />
              <button className="btn small" disabled={!!busy} onClick={() => void review(x, true)}>Approve</button>
              <button className="btn small secondary" disabled={!!busy} onClick={() => void review(x, false)}>Reject</button></span>
          </div>))}
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Decided</h2>
        {!rows ? <p className="muted">Loading…</p> : !done.length ? <p className="muted">None yet.</p> : done.map((x) => (
          <div key={x.id} className="list-item"><span><b>{x.category_name}</b> <span className="muted">· {x.employee_name}</span><div className="muted" style={{ fontSize: 12 }}>{dateOnly(x.created_at)}{x.description ? ` · ${x.description}` : ""}{x.review_note ? ` · note: ${x.review_note}` : ""}</div></span>
            <span><b>{cedi(x.amount)}</b> <span className={"badge " + (x.status === "approved" ? "ok" : "")}>{x.status}</span></span></div>))}
      </div>
    </div>
  );
}

interface Decl { id: string; period_from: string; period_to: string; accounting_profit: number; cash_available: number; total_pool: number; allocated_pct: number; declared_on: string; status: string; resolution: string | null; cancel_reason: string | null }
interface Alloc { id: string; declaration_id: string; owner_id: string; pct: number; amount: number }
interface DivPay { id: string; allocation_id: string; paid_on: string; amount: number; method: string | null; reference: string | null; status: string; reversed_reason: string | null }
interface Cash { id: string; as_of: string; cash: number; bank: number; momo: number; note: string | null }

/** Every dividend (including ones not yet approved), each shareholder's share and payments, and the cash balance history. */
export function AcctDividends({ d, biz }: { d: OwnersData; biz: string }) {
  const bid = d.biz?.id ?? "";
  const [decls, setDecls] = useState<Decl[] | null>(null); const [allocs, setAllocs] = useState<Alloc[]>([]); const [pays, setPays] = useState<DivPay[]>([]); const [cash, setCash] = useState<Cash[]>([]);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    void (async () => {
      const [a, c] = await Promise.all([supabase.from("dividend_declarations").select("*").eq("business_id", bid).order("declared_on", { ascending: false }), supabase.from("business_cash_balances").select("*").eq("business_id", bid).order("as_of", { ascending: false })]);
      setErr(a.error?.message ?? c.error?.message ?? null);
      const ds = (a.data ?? []) as Decl[]; setCash((c.data ?? []) as Cash[]);
      const al = ds.length ? ((await supabase.from("dividend_allocations").select("*").in("declaration_id", ds.map((x) => x.id))).data ?? []) as Alloc[] : [];
      setAllocs(al);
      setPays(al.length ? ((await supabase.from("dividend_payments").select("*").in("allocation_id", al.map((x) => x.id)).order("paid_on")).data ?? []) as DivPay[] : []);
      setDecls(ds);
    })();
  }, [bid]);
  const name = (id: string) => d.register.find((r) => r.owner_id === id)?.full_name ?? "Shareholder";
  return (
    <div>
      <h1>{biz} dividends &amp; cash</h1>
      <ReadOnlyNote />
      <ErrorBox msg={err} />
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Cash, bank and MoMo balances</h2>
        {!cash.length ? <p className="muted">No balance recorded yet.</p> : cash.map((c) => (
          <div key={c.id} className="list-item"><span>{dateOnly(c.as_of)} <span className="muted" style={{ fontSize: 12 }}>· cash {cedi(c.cash)} · bank {cedi(c.bank)} · MoMo {cedi(c.momo)}{c.note ? ` · ${c.note}` : ""}</span></span><b>{cedi(+c.cash + +c.bank + +c.momo)}</b></div>))}
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Dividends</h2>
        {!decls ? <p className="muted">Loading…</p> : !decls.length ? <p className="muted">No dividends yet.</p> : decls.map((x) => {
          const al = allocs.filter((a) => a.declaration_id === x.id);
          return (
            <div key={x.id} className="card" style={{ background: "#fbfaf6", opacity: x.status === "cancelled" ? .6 : 1 }}>
              <b>{cedi(x.total_pool)}</b> for {dateOnly(x.period_from)} – {dateOnly(x.period_to)} <span className={"badge " + (x.status === "approved" ? "ok" : x.status === "cancelled" ? "" : "warn")}>{x.status === "declared" ? "waiting for CEO approval" : x.status}</span>
              <div className="muted" style={{ fontSize: 12 }}>Declared {dateOnly(x.declared_on)} · accounting profit {cedi(x.accounting_profit)} · cash confirmed {cedi(x.cash_available)} · {(+x.allocated_pct * 100).toFixed(2)}% allocated{x.resolution ? ` · ${x.resolution}` : ""}{x.cancel_reason ? ` · cancelled: ${x.cancel_reason}` : ""}</div>
              <table className="data" style={{ marginTop: 6 }}><thead><tr><th>Shareholder</th><th className="num">%</th><th className="num">Amount</th><th className="num">Paid</th></tr></thead>
                <tbody>{al.map((a) => { const ps = pays.filter((p) => p.allocation_id === a.id); const paid = ps.filter((p) => p.status === "paid").reduce((s, p) => s + +p.amount, 0);
                  return <tr key={a.id}><td>{name(a.owner_id)}{ps.map((p) => <div key={p.id} className="muted" style={{ fontSize: 12, textDecoration: p.status === "reversed" ? "line-through" : undefined }}>{dateOnly(p.paid_on)} · {cedi(p.amount)}{p.method ? ` · ${p.method}` : ""}{p.reference ? ` · ${p.reference}` : ""}{p.status === "reversed" ? ` (reversed: ${p.reversed_reason ?? ""})` : ""}</div>)}</td>
                    <td className="num">{pct(+a.pct)}</td><td className="num">{cedi(a.amount)}</td><td className="num">{cedi(paid)}</td></tr>; })}</tbody></table>
            </div>);
        })}
      </div>
    </div>
  );
}
