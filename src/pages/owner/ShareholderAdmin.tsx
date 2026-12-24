// CEO tools for one business's shareholders: edit a shareholder (with reason and effective date),
// link an existing login, dividends (declare -> approve -> pay, reversals only), cash balances,
// announcements and documents, and the activity and change history.
import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { supabase } from "../../lib/supabase";
import { cedi, dateOnly } from "../../lib/format";
import { pct, today, type Owner, type OwnersData } from "../../lib/owners";
import { pnlStatement } from "../../lib/pnl";
import { ANN_KIND, AnnouncementList, DOC_KIND, DocumentList, usePortal, type Announcement, type ShDoc } from "../../lib/portal";
import { adminCall } from "./Owners";

type Tri = "" | "yes" | "no";
const toTri = (v: boolean | null | undefined): Tri => (v == null ? "" : v ? "yes" : "no");
const fromTri = (t: Tri) => (t === "" ? null : t === "yes");

export function EditOwner({ owner, d, onClose, onDone }: { owner: Owner; d: OwnersData; onClose: () => void; onDone: (m: string) => void }) {
  const basis = d.biz?.ownership_basis ?? "capital";
  const [shares, setShares] = useState(owner.shares == null ? "" : String(owner.shares));
  const [opct, setOpct] = useState(owner.ownership_pct == null ? "" : String(owner.ownership_pct));
  const [status, setStatus] = useState(owner.status ?? "active");
  const [eff, setEff] = useState(today()); const [reason, setReason] = useState("");
  const [role, setRole] = useState(owner.shareholder_role ?? "ordinary");
  const [email, setEmail] = useState(owner.email ?? ""); const [phone, setPhone] = useState(owner.phone ?? "");
  const [inv, setInv] = useState(owner.invested_on ?? ""); const [notes, setNotes] = useState(owner.notes ?? "");
  const [pt, setPt] = useState<Tri>(owner.can_view_transactions === false ? "no" : "yes"); const [pd, setPd] = useState<Tri>(owner.can_view_documents === false ? "no" : "yes"); const [pr, setPr] = useState<Tri>(toTri(owner.can_view_register));
  const [mail, setMail] = useState(owner.email_statements ?? true);
  const [acct, setAcct] = useState(!!owner.is_accountant); const [sec, setSec] = useState(!!owner.is_secretary);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const num = (s: string) => (s.trim() === "" ? null : +s);
  const ownChanged = num(shares) !== (owner.shares == null ? null : +owner.shares) || num(opct) !== (owner.ownership_pct == null ? null : +owner.ownership_pct) || status !== (owner.status ?? "active");
  async function save() {
    setErr(null);
    if (email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return setErr("Check the email address.");
    if (ownChanged && reason.trim().length < 3) return setErr("Give a reason for the ownership change (it is kept in the history).");
    setBusy(true);
    try {
      if (ownChanged) {
        const { error } = await supabase.rpc("set_ownership", { p_owner: owner.id, p_shares: num(shares), p_pct: num(opct), p_status: status, p_effective: eff, p_reason: reason.trim(), p_doc: null });
        if (error) throw new Error(error.message);
      }
      const { error } = await supabase.from("business_owners").update({ shareholder_role: role, email: email.trim() || null, phone: phone.trim() || null, invested_on: inv || null, notes: notes.trim() || null,
        can_view_transactions: pt !== "no", can_view_documents: pd !== "no", can_view_register: fromTri(pr), email_statements: mail, ...(acct !== !!owner.is_accountant ? { is_accountant: acct } : {}), ...(sec !== !!owner.is_secretary ? { is_secretary: sec } : {}) }).eq("id", owner.id);
      if (error) throw new Error(error.message);
      onDone(`${owner.full_name} updated.`);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  const triSel = (v: Tri, set: (t: Tri) => void, dflt?: string) => <select value={v} onChange={(e) => set(e.target.value as Tri)}>{dflt ? <option value="">Business default ({dflt})</option> : null}<option value="yes">Yes</option><option value="no">No</option></select>;
  return (
    <Modal title={`Edit ${owner.full_name}`} onClose={onClose}>
      <ErrorBox msg={err} />
      <div className="row">
        <div style={{ flex: 1 }}><label>Role</label><select value={role} onChange={(e) => setRole(e.target.value as typeof role)}><option value="ordinary">Ordinary shareholder</option><option value="major">Major shareholder</option><option value="director">Director</option></select></div>
        <div style={{ flex: 1 }}><label>Status</label><select value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="active">Active</option><option value="inactive">Inactive (no access)</option><option value="exited">Exited</option></select></div>
      </div>
      {basis === "shares" && d.biz?.share_register ? <p className="muted" style={{ fontSize: 13 }}>Holds {owner.shares ?? 0} of {d.biz.shares_in_issue} shares. Shares change only through Company &amp; share register, where each issue, transfer or correction is kept on record.</p> : basis === "shares" ? <><label>Shares held (of {d.biz?.shares_in_issue ?? "?"} in issue)</label><input type="number" min="0" step="1" value={shares} onChange={(e) => setShares(e.target.value)} /></> : null}
      {basis === "stated" ? <><label>Ownership %</label><input type="number" min="0" max="100" step="0.0001" value={opct} onChange={(e) => setOpct(e.target.value)} /></> : null}
      {basis === "capital" ? <p className="muted" style={{ fontSize: 13 }}>In this business ownership follows the capital each shareholder put in, so the % changes when capital is added or reversed.</p> : null}
      {ownChanged ? <div className="row"><div style={{ flex: 1 }}><label>Effective date</label><input type="date" value={eff} onChange={(e) => setEff(e.target.value)} /></div><div style={{ flex: 2 }}><label>Reason for the change</label><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. share transfer agreed at AGM" /></div></div> : null}
      <div className="row"><div style={{ flex: 1 }}><label>Email (for monthly statements)</label><input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div><div style={{ flex: 1 }}><label>Phone</label><input value={phone} onChange={(e) => setPhone(e.target.value)} /></div></div>
      <label>Date invested</label><input type="date" value={inv} onChange={(e) => setInv(e.target.value)} />
      <label>Notes (CEO only)</label><input value={notes} onChange={(e) => setNotes(e.target.value)} />
      <h3 style={{ fontSize: 14, margin: "12px 0 4px" }}>What they can see</h3>
      <div className="row"><div style={{ flex: 1 }}><label>Transactions</label>{triSel(pt, setPt)}</div><div style={{ flex: 1 }}><label>Documents</label>{triSel(pd, setPd)}</div><div style={{ flex: 1 }}><label>Other shareholders</label>{triSel(pr, setPr, d.biz?.share_register ? "share register only" : d.biz?.shareholders_see_register === false ? "no" : "yes")}</div></div>
      <p className="muted" style={{ fontSize: 12 }}>{d.biz?.share_register ? "By default a shareholder reads the company profile and share register but not other shareholders' loans or dividends; \"No\" hides the register too. " : null}"Other shareholders" shows names and % only, never phone, Ghana Card, address or date of birth. Dashboard, statements, dividends and announcements are always visible to an active shareholder.</p>
      {owner.is_ceo ? null : <><h3 style={{ fontSize: 14, margin: "12px 0 4px" }}>Company office in {d.biz?.name ?? "this business"}</h3>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontWeight: 400 }}><input type="checkbox" checked={acct} onChange={(e) => setAcct(e.target.checked)} style={{ width: "auto", marginTop: 3 }} /><span><b>Chief Accountant</b>: sees all the books and approves or rejects staff expense requests. Changes nothing else.</span></label>
        <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontWeight: 400 }}><input type="checkbox" checked={sec} onChange={(e) => setSec(e.target.checked)} style={{ width: "auto", marginTop: 3 }} /><span><b>Company Secretary</b>: edits the company profile, uploads company documents and prepares share changes, which wait for your approval.</span></label></>}
      <label style={{ display: "flex", gap: 8, alignItems: "center" }}><input type="checkbox" checked={mail} onChange={(e) => setMail(e.target.checked)} style={{ width: "auto" }} /> Email the monthly profit and loss statement</label>
      <button className="btn block" style={{ marginTop: 10 }} disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>
    </Modal>
  );
}

export function LinkForm({ owner, onClose, onDone }: { owner: Owner; onClose: () => void; onDone: (m: string) => void }) {
  const [code, setCode] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    setErr(null); setBusy(true);
    try { await adminCall({ action: "link_shareholder_login", owner_id: owner.id, login_code: code.trim().toUpperCase() }); onDone(`${owner.full_name} now uses login ${code.trim().toUpperCase()} for this business too. They pick the business in their menu.`); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return <Modal title={`Use an existing login for ${owner.full_name}`} onClose={onClose}><ErrorBox msg={err} />
    <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Only for the same person who already has a shareholder login for another business. They keep their password and see both businesses, each kept separate.</p>
    <label>Their existing login ID</label><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="e.g. SH-EDMUND" />
    <button className="btn block" style={{ marginTop: 10 }} disabled={busy || code.trim().length < 3} onClick={save}>{busy ? "Linking…" : "Link login"}</button></Modal>;
}

/* ------------------------------- Dividends and cash ------------------------------- */
interface Decl { id: string; period_from: string; period_to: string; accounting_profit: number; cash_available: number; total_pool: number; allocated_pct: number; declared_on: string; status: string; resolution: string | null; note: string | null; cancel_reason: string | null; approved_at: string | null }
interface Alloc { id: string; declaration_id: string; owner_id: string; pct: number; amount: number }
interface Pay { id: string; allocation_id: string; paid_on: string; amount: number; method: string | null; reference: string | null; status: string; reversed_reason: string | null }
interface Cash { id: string; as_of: string; cash: number; bank: number; momo: number; note: string | null }

export function DividendsAdmin({ d, onChange }: { d: OwnersData; onChange: () => void }) {
  const bid = d.biz?.id ?? "";
  const [decls, setDecls] = useState<Decl[]>([]); const [allocs, setAllocs] = useState<Alloc[]>([]); const [pays, setPays] = useState<Pay[]>([]); const [cash, setCash] = useState<Cash[]>([]);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [modal, setModal] = useState<"declare" | "cash" | { pay: Alloc } | null>(null);
  async function load() {
    const [a, c] = await Promise.all([supabase.from("dividend_declarations").select("*").eq("business_id", bid).order("declared_on", { ascending: false }), supabase.from("business_cash_balances").select("*").eq("business_id", bid).order("as_of", { ascending: false })]);
    const ds = (a.data ?? []) as Decl[]; setDecls(ds); setCash((c.data ?? []) as Cash[]);
    const al = ds.length ? ((await supabase.from("dividend_allocations").select("*").in("declaration_id", ds.map((x) => x.id))).data ?? []) as Alloc[] : [];
    setAllocs(al);
    setPays(al.length ? ((await supabase.from("dividend_payments").select("*").in("allocation_id", al.map((x) => x.id)).order("paid_on")).data ?? []) as Pay[] : []);
    setErr(a.error?.message ?? c.error?.message ?? null);
  }
  useEffect(() => { void load(); }, [bid]);
  const name = (id: string) => d.owners.find((o) => o.id === id)?.full_name ?? "";
  const rpc = async (fn: string, args: Record<string, unknown>, ok: string) => { setErr(null); const { error } = await supabase.rpc(fn, args); if (error) setErr(error.message); else { setMsg(ok); await load(); onChange(); } };
  const latest = cash[0];
  return (
    <div>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Cash, bank and MoMo balance</h2>
        <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>Shareholders see the latest balance you record here. Profit on paper is not the same as cash in hand: dividends can only be paid from cash you confirm is available.</p>
        {latest ? <div className="pay-kpis"><div className="pay-kpi"><small>Cash</small><b>{cedi(latest.cash)}</b></div><div className="pay-kpi"><small>Bank</small><b>{cedi(latest.bank)}</b></div><div className="pay-kpi"><small>MoMo</small><b>{cedi(latest.momo)}</b></div><div className="pay-kpi"><small>Total at {dateOnly(latest.as_of)}</small><b>{cedi(+latest.cash + +latest.bank + +latest.momo)}</b></div></div> : <p className="muted">No balance recorded yet.</p>}
        <button className="btn small" onClick={() => setModal("cash")}>Record balance</button>
        {cash.length > 1 ? <details style={{ marginTop: 6 }}><summary>Earlier balances</summary>{cash.slice(1).map((c) => <div key={c.id} className="list-item"><span>{dateOnly(c.as_of)}{c.note ? <span className="muted"> · {c.note}</span> : null}</span><b>{cedi(+c.cash + +c.bank + +c.momo)}</b></div>)}</details> : null}
      </div>
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}><h2 style={{ fontSize: 16, margin: 0 }}>Dividends</h2><button className="btn small" onClick={() => setModal("declare")}>Declare a dividend</button></div>
        <p className="muted" style={{ fontSize: 13 }}>Nothing is paid automatically. 1) Declare: the app records the period's accounting profit, the cash you confirm, and splits the amount by each shareholder's %. 2) Approve. 3) Record each payment as it is made. Mistakes are corrected by cancelling or reversing, never deleting.</p>
        {!decls.length ? <p className="muted">No dividends yet.</p> : decls.map((x) => {
          const al = allocs.filter((a) => a.declaration_id === x.id);
          return (
            <div key={x.id} className="card" style={{ background: "#fbfaf6", opacity: x.status === "cancelled" ? .6 : 1 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                <div><b>{cedi(x.total_pool)}</b> for {dateOnly(x.period_from)} – {dateOnly(x.period_to)} <span className={"badge " + (x.status === "approved" ? "ok" : x.status === "cancelled" ? "" : "warn")}>{x.status}</span>
                  <div className="muted" style={{ fontSize: 12 }}>Declared {dateOnly(x.declared_on)} · accounting profit {cedi(x.accounting_profit)} · cash confirmed {cedi(x.cash_available)} · {(+x.allocated_pct * 100).toFixed(2)}% allocated{x.resolution ? ` · ${x.resolution}` : ""}{x.cancel_reason ? ` · cancelled: ${x.cancel_reason}` : ""}</div></div>
                <span className="acts">
                  {x.status === "declared" ? <button className="btn small" onClick={() => { if (confirm(`Approve this dividend of ${cedi(x.total_pool)}? Shareholders will see it and payments can then be recorded.`)) void rpc("approve_dividend", { p_id: x.id }, "Dividend approved."); }}>Approve</button> : null}{" "}
                  {x.status !== "cancelled" && !pays.some((p) => al.some((a) => a.id === p.allocation_id) && p.status === "paid") ? <button className="btn small secondary" onClick={() => { const r = prompt("Cancel this dividend? Reason:"); if (r?.trim()) void rpc("cancel_dividend", { p_id: x.id, p_reason: r.trim() }, "Dividend cancelled."); }}>Cancel</button> : null}
                </span>
              </div>
              <table className="data" style={{ marginTop: 6 }}><thead><tr><th>Shareholder</th><th className="num">%</th><th className="num">Amount</th><th className="num">Paid</th><th></th></tr></thead>
                <tbody>{al.map((a) => { const ps = pays.filter((p) => p.allocation_id === a.id); const paid = ps.filter((p) => p.status === "paid").reduce((s, p) => s + +p.amount, 0);
                  return <tr key={a.id}><td>{name(a.owner_id)}{ps.map((p) => <div key={p.id} className="muted" style={{ fontSize: 12, textDecoration: p.status === "reversed" ? "line-through" : undefined }}>{dateOnly(p.paid_on)} · {cedi(p.amount)}{p.method ? ` · ${p.method}` : ""}{p.reference ? ` · ${p.reference}` : ""}{p.status === "reversed" ? ` (reversed: ${p.reversed_reason ?? ""})` : <> · <a href="#" onClick={(e) => { e.preventDefault(); const r = prompt("Reverse this payment? Reason:"); if (r?.trim()) void rpc("reverse_dividend_payment", { p_id: p.id, p_reason: r.trim() }, "Payment reversed."); }}>reverse</a></>}</div>)}</td>
                    <td className="num">{pct(+a.pct)}</td><td className="num">{cedi(a.amount)}</td><td className="num">{cedi(paid)}</td>
                    <td>{x.status === "approved" && paid < +a.amount - 0.005 ? <button className="btn small secondary" onClick={() => setModal({ pay: a })}>Record payment</button> : null}</td></tr>; })}</tbody></table>
            </div>);
        })}
      </div>
      {modal === "declare" ? <DeclareForm bid={bid} latestCash={latest ? +latest.cash + +latest.bank + +latest.momo : null} onClose={() => setModal(null)} onDone={async () => { setModal(null); setMsg("Dividend declared. Check the split, then approve it."); await load(); }} /> : null}
      {modal === "cash" ? <CashForm bid={bid} onClose={() => setModal(null)} onDone={async () => { setModal(null); setMsg("Balance recorded."); await load(); }} /> : null}
      {modal && typeof modal === "object" ? <PayForm alloc={modal.pay} who={name(modal.pay.owner_id)} due={+modal.pay.amount - pays.filter((p) => p.allocation_id === modal.pay.id && p.status === "paid").reduce((s, p) => s + +p.amount, 0)} onClose={() => setModal(null)} onDone={async () => { setModal(null); setMsg("Payment recorded."); await load(); onChange(); }} /> : null}
    </div>
  );
}

function DeclareForm({ bid, latestCash, onClose, onDone }: { bid: string; latestCash: number | null; onClose: () => void; onDone: () => void }) {
  const y = new Date().getFullYear();
  const [from, setFrom] = useState(`${y}-01-01`); const [to, setTo] = useState(today());
  const [cashAv, setCashAv] = useState(latestCash != null ? String(latestCash) : ""); const [pool, setPool] = useState(""); const [res, setRes] = useState(""); const [note, setNote] = useState("");
  const [profit, setProfit] = useState<number | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { setProfit(null); if (from <= to) void pnlStatement(bid, from, to).then((r) => setProfit(+r.net)).catch(() => setProfit(null)); }, [bid, from, to]);
  async function save() {
    setErr(null);
    if (!(+pool > 0)) return setErr("Enter the dividend amount.");
    if (!(+cashAv >= +pool)) return setErr("The dividend cannot be more than the cash confirmed as available.");
    if (profit != null && +pool > profit && !confirm(`The amount is more than the accounting profit for this period (${cedi(profit)}). Declare anyway (paid from earlier retained profit)?`)) return;
    setBusy(true);
    const { error } = await supabase.rpc("declare_dividend", { p_business: bid, p_from: from, p_to: to, p_cash_available: +cashAv, p_pool: +pool, p_resolution: res, p_note: note });
    setBusy(false); if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Declare a dividend" onClose={onClose}><ErrorBox msg={err} />
    <div className="row"><div style={{ flex: 1 }}><label>Profit period from</label><input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></div><div style={{ flex: 1 }}><label>to</label><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></div></div>
    <div className="alert info" style={{ margin: "8px 0" }}>Accounting profit for this period (after depreciation): <b>{profit == null ? "…" : cedi(profit)}</b></div>
    <div className="row"><div style={{ flex: 1 }}><label>Cash actually available (GH₵)</label><input type="number" min="0" step="0.01" value={cashAv} onChange={(e) => setCashAv(e.target.value)} /></div><div style={{ flex: 1 }}><label>Dividend to pay out (GH₵)</label><input type="number" min="0" step="0.01" value={pool} onChange={(e) => setPool(e.target.value)} /></div></div>
    <label>Resolution / meeting reference</label><input value={res} onChange={(e) => setRes(e.target.value)} placeholder="e.g. Board resolution 2026/04" />
    <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} />
    <p className="muted" style={{ fontSize: 13 }}>The amount is split by each active shareholder's % today. Unallocated shares get nothing. It is not paid until you approve it and record each payment.</p>
    <button className="btn block" disabled={busy} onClick={save}>{busy ? "Saving…" : "Declare (not yet approved)"}</button></Modal>;
}

function PayForm({ alloc, who, due, onClose, onDone }: { alloc: Alloc; who: string; due: number; onClose: () => void; onDone: () => void }) {
  const [a, setA] = useState(String(Math.round(due * 100) / 100)); const [d, setD] = useState(today()); const [m, setM] = useState("MoMo"); const [ref, setRef] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!(+a > 0)) return setErr("Enter the amount.");
    const { error } = await supabase.rpc("record_dividend_payment", { p_allocation: alloc.id, p_amount: +a, p_paid_on: d, p_method: m, p_reference: ref, p_note: note });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title={`Dividend payment to ${who}`} onClose={onClose}><ErrorBox msg={err} />
    <p className="muted" style={{ marginTop: 0 }}>Still due: <b>{cedi(due)}</b></p>
    <div className="row"><div style={{ flex: 1 }}><label>Amount (GH₵)</label><input type="number" min="0" step="0.01" value={a} onChange={(e) => setA(e.target.value)} /></div><div style={{ flex: 1 }}><label>Date paid</label><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></div></div>
    <div className="row"><div style={{ flex: 1 }}><label>Method</label><select value={m} onChange={(e) => setM(e.target.value)}><option>MoMo</option><option>Bank</option><option>Cash</option></select></div><div style={{ flex: 1 }}><label>Reference</label><input value={ref} onChange={(e) => setRef(e.target.value)} /></div></div>
    <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} />
    <button className="btn block" style={{ marginTop: 10 }} onClick={save}>Record payment</button></Modal>;
}

function CashForm({ bid, onClose, onDone }: { bid: string; onClose: () => void; onDone: () => void }) {
  const [d, setD] = useState(today()); const [c, setC] = useState(""); const [b, setB] = useState(""); const [m, setM] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    const { error } = await supabase.from("business_cash_balances").upsert({ business_id: bid, as_of: d, cash: +c || 0, bank: +b || 0, momo: +m || 0, note: note.trim() || null }, { onConflict: "business_id,as_of" });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Record cash, bank and MoMo balance" onClose={onClose}><ErrorBox msg={err} />
    <label>As at</label><input type="date" value={d} onChange={(e) => setD(e.target.value)} />
    <div className="row"><div style={{ flex: 1 }}><label>Cash</label><input type="number" step="0.01" value={c} onChange={(e) => setC(e.target.value)} /></div><div style={{ flex: 1 }}><label>Bank</label><input type="number" step="0.01" value={b} onChange={(e) => setB(e.target.value)} /></div><div style={{ flex: 1 }}><label>MoMo</label><input type="number" step="0.01" value={m} onChange={(e) => setM(e.target.value)} /></div></div>
    <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} />
    <button className="btn block" style={{ marginTop: 10 }} onClick={save}>Save</button></Modal>;
}

/* ------------------------------- Announcements and documents ------------------------------- */
export function PortalAdmin({ businessId, bizName }: { businessId: string; bizName: string }) {
  const { ann, docs, err, reload } = usePortal(businessId);
  const [e2, setE2] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [modal, setModal] = useState<"ann" | "doc" | null>(null);
  async function withdraw(table: "shareholder_announcements" | "shareholder_documents", x: Announcement | ShDoc) {
    const r = prompt("Withdraw this from shareholders? It stays on record. Reason:"); if (!r?.trim()) return;
    const { error } = await supabase.from(table).update({ withdrawn_at: new Date().toISOString(), withdrawn_reason: r.trim() }).eq("id", x.id);
    if (error) setE2(error.message); else { setMsg("Withdrawn."); void reload(); }
  }
  return (
    <div>
      <ErrorBox msg={err ?? e2} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}><h2 style={{ margin: 0 }}>Announcements &amp; meetings</h2><button className="btn small" onClick={() => setModal("ann")}>New announcement</button></div>
      <p className="muted" style={{ fontSize: 13 }}>Seen only by {bizName} shareholders.</p>
      {!ann ? <p className="muted">Loading…</p> : <AnnouncementList items={ann} actions={(a) => (a.withdrawn_at ? null : <button className="btn small secondary" onClick={() => withdraw("shareholder_announcements", a)}>Withdraw</button>)} />}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap", marginTop: 16 }}><h2 style={{ margin: 0 }}>Documents</h2><button className="btn small" onClick={() => setModal("doc")}>Upload document</button></div>
      <p className="muted" style={{ fontSize: 13 }}>Stored privately. Each download is logged.</p>
      {!docs ? <p className="muted">Loading…</p> : <DocumentList items={docs} onError={setE2} actions={(d) => (d.withdrawn_at ? null : <> <button className="btn small secondary" onClick={() => withdraw("shareholder_documents", d)}>Withdraw</button></>)} />}
      {modal === "ann" ? <AnnForm bid={businessId} onClose={() => setModal(null)} onDone={() => { setModal(null); setMsg("Announcement posted."); void reload(); }} /> : null}
      {modal === "doc" ? <DocForm bid={businessId} onClose={() => setModal(null)} onDone={() => { setModal(null); setMsg("Document uploaded."); void reload(); }} /> : null}
    </div>
  );
}

function AnnForm({ bid, onClose, onDone }: { bid: string; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState("update"); const [title, setTitle] = useState(""); const [body, setBody] = useState(""); const [at, setAt] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (title.trim().length < 3) return setErr("Give it a title.");
    const { error } = await supabase.from("shareholder_announcements").insert({ business_id: bid, kind, title: title.trim(), body: body.trim() || null, meeting_at: at ? new Date(at + ":00Z").toISOString() : null });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="New announcement" onClose={onClose}><ErrorBox msg={err} />
    <label>Type</label><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(ANN_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    <label>Title</label><input value={title} onChange={(e) => setTitle(e.target.value)} />
    {["meeting_notice", "agenda"].includes(kind) ? <><label>Meeting date and time (Accra / GMT)</label><input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></> : null}
    <label>Message</label><textarea rows={6} value={body} onChange={(e) => setBody(e.target.value)} />
    <button className="btn block" style={{ marginTop: 10 }} onClick={save}>Post to shareholders</button></Modal>;
}

export function DocForm({ bid, kinds, onClose, onDone }: { bid: string; kinds?: string[]; onClose: () => void; onDone: () => void }) {
  const [kind, setKind] = useState(kinds?.[0] ?? "financial_statement"); const [title, setTitle] = useState(""); const [period, setPeriod] = useState(""); const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    if (!file) return setErr("Choose a file."); if (title.trim().length < 3) return setErr("Give it a title.");
    if (file.size > 20e6) return setErr("The file is over 20 MB.");
    setBusy(true); setErr(null);
    const path = `${bid}/${Date.now()}-${file.name.replace(/[^\w.-]+/g, "_")}`;
    const up = await supabase.storage.from("shareholder-docs").upload(path, file, { contentType: file.type || undefined, upsert: false });
    if (up.error) { setBusy(false); return setErr(up.error.message); }
    const { error } = await supabase.from("shareholder_documents").insert({ business_id: bid, kind, title: title.trim(), period_label: period.trim() || null, file_path: path, file_name: file.name, mime: file.type || null, size_bytes: file.size });
    setBusy(false); if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Upload a document for shareholders" onClose={onClose}><ErrorBox msg={err} />
    <label>Type</label><select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(DOC_KIND).filter(([k]) => !kinds || kinds.includes(k)).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    <label>Title</label><input value={title} onChange={(e) => setTitle(e.target.value)} />
    <label>Period (optional)</label><input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="e.g. 2026" />
    <label>File (PDF, Excel, Word or image, up to 20 MB)</label><input type="file" accept=".pdf,.xlsx,.xls,.xlsm,.docx,.doc,.csv,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
    <button className="btn block" style={{ marginTop: 10 }} disabled={busy} onClick={save}>{busy ? "Uploading…" : "Upload"}</button></Modal>;
}

/* ------------------------------- Activity and history ------------------------------- */
interface Change { id: string; owner_id: string; old_pct: number | null; new_pct: number | null; old_shares: number | null; new_shares: number | null; old_status: string | null; new_status: string | null; effective_date: string; reason: string | null; changed_at: string }
interface Access { id: number; user_id: string; action: string; detail: string | null; at: string }
interface Sent { id: string; month: string; owner_id: string; email: string | null; status: string; error: string | null; sent_at: string }
interface Audit { id: number; table_name: string; action: string; at: string; old_data: Record<string, unknown> | null; new_data: Record<string, unknown> | null }
const TABLE_LABEL: Record<string, string> = { business_owners: "Shareholder", owner_capital: "Capital", owner_drawings: "Profit share / owner loan", capital_items: "Capital item", dividend_declarations: "Dividend", dividend_allocations: "Dividend split", business_cash_balances: "Cash balance", shareholder_announcements: "Announcement", shareholder_documents: "Document", ownership_changes: "Ownership change", share_transactions: "Share entry", company_profiles: "Company profile", share_register_admins: "Company administrator", share_change_requests: "Prepared share change" };
const at = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Accra" });

export function HistoryAdmin({ d }: { d: OwnersData }) {
  const bid = d.biz?.id ?? "";
  const [changes, setChanges] = useState<Change[]>([]); const [access, setAccess] = useState<Access[]>([]); const [sent, setSent] = useState<Sent[]>([]); const [audit, setAudit] = useState<Audit[]>([]);
  const [err, setErr] = useState<string | null>(null); const [msg, setMsg] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const ids = d.owners.map((o) => o.id);
  async function load() {
    const [c, a, s] = await Promise.all([
      supabase.from("ownership_changes").select("*").eq("business_id", bid).order("changed_at", { ascending: false }).limit(100),
      supabase.from("shareholder_access_log").select("*").eq("business_id", bid).order("at", { ascending: false }).limit(200),
      supabase.from("statement_emails").select("*").eq("business_id", bid).order("sent_at", { ascending: false }).limit(100),
    ]);
    setChanges((c.data ?? []) as Change[]); setAccess((a.data ?? []) as Access[]); setSent((s.data ?? []) as Sent[]);
    const or = [`new_data->>business_id.eq.${bid}`, `old_data->>business_id.eq.${bid}`, ...(ids.length ? [`new_data->>owner_id.in.(${ids.join(",")})`, `old_data->>owner_id.in.(${ids.join(",")})`] : [])].join(",");
    const au = await supabase.from("audit_log").select("id, table_name, action, at, old_data, new_data").in("table_name", Object.keys(TABLE_LABEL)).or(or).order("at", { ascending: false }).limit(150);
    setAudit((au.data ?? []) as Audit[]);
    setErr(c.error?.message ?? a.error?.message ?? s.error?.message ?? au.error?.message ?? null);
  }
  useEffect(() => { void load(); }, [bid]);
  const byUser = (u: string) => d.owners.find((o) => o.user_id === u)?.full_name ?? "Shareholder";
  const byOwner = (id: string) => d.owners.find((o) => o.id === id)?.full_name ?? "";
  async function send(dry: boolean) {
    setBusy(true); setErr(null); setMsg(null);
    const { data, error } = await supabase.functions.invoke("monthly-statements", { body: { business_id: bid, dry } });
    setBusy(false);
    if (error) { let m = error.message; try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) m = j.error; } catch { /* keep */ } setErr(m); return; }
    const r = data as { month?: string; sent?: number; skipped?: number; failed?: number; would_send?: { name: string; email: string }[] };
    setMsg(dry ? `Preview for ${r.month}: ${r.would_send?.length ?? 0} shareholder(s) would get an email${r.would_send?.length ? ": " + r.would_send.map((x) => `${x.name} <${x.email}>`).join(", ") : ""}.` : `Sent ${r.sent ?? 0}, skipped ${r.skipped ?? 0}, failed ${r.failed ?? 0} for ${r.month}.`);
    void load();
  }
  const diff = (a: Audit) => {
    const o = a.old_data ?? {}, n = a.new_data ?? {};
    const keys = Object.keys(a.action === "INSERT" ? n : a.action === "DELETE" ? o : n).filter((k) => !["id", "created_at", "updated_at", "business_id", "owner_id", "profile_updated_at"].includes(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k]));
    return keys.slice(0, 6).map((k) => a.action === "UPDATE" ? `${k}: ${fmt(o[k])} → ${fmt(n[k])}` : `${k}: ${fmt(n[k] ?? o[k])}`).join(" · ");
  };
  return (
    <div>
      <ErrorBox msg={err} />{msg ? <div className="alert ok">{msg}</div> : null}
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Monthly statement emails</h2>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>On the 1st of each month at 7 am, every active shareholder with an email (and emails switched on) gets last month's profit and loss statement for this business as a PDF, sent from the company Gmail. The statement is the same one in the app.</p>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}><button className="btn small secondary" disabled={busy} onClick={() => send(true)}>Preview who gets it</button><button className="btn small" disabled={busy} onClick={() => { if (confirm("Email last month's statement to this business's shareholders now? Anyone already sent this month is skipped.")) void send(false); }}>Send last month's now</button></div>
        {sent.length ? <table className="data" style={{ marginTop: 8 }}><thead><tr><th>Month</th><th>Shareholder</th><th>Email</th><th>Result</th></tr></thead><tbody>{sent.map((x) => <tr key={x.id}><td>{x.month.slice(0, 7)}</td><td>{byOwner(x.owner_id)}</td><td>{x.email ?? "—"}</td><td><span className={"badge " + (x.status === "sent" ? "ok" : "warn")}>{x.status}</span>{x.error ? <span className="muted"> {x.error}</span> : null}</td></tr>)}</tbody></table> : <p className="muted">No statements emailed yet.</p>}
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Ownership changes</h2>
        {!changes.length ? <p className="muted">No changes recorded.</p> : changes.map((c) => <div key={c.id} className="list-item"><span><b>{byOwner(c.owner_id)}</b> · effective {dateOnly(c.effective_date)} · {c.old_shares !== c.new_shares ? `shares ${c.old_shares ?? "—"} → ${c.new_shares ?? "—"} · ` : ""}{c.old_pct !== c.new_pct ? `% ${c.old_pct ?? "—"} → ${c.new_pct ?? "—"} · ` : ""}{c.old_status !== c.new_status ? `${c.old_status ?? "—"} → ${c.new_status} · ` : ""}<span className="muted">{c.reason}</span></span><small className="muted">{at(c.changed_at)}</small></div>)}
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Shareholder sign-ins and downloads</h2>
        {!access.length ? <p className="muted">No activity yet.</p> : <table className="data"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>{access.map((x) => <tr key={x.id}><td>{at(x.at)}</td><td>{byUser(x.user_id)}</td><td>{x.action === "login" ? "Signed in" : x.action === "download" ? `Downloaded ${x.detail ?? ""}` : `Viewed ${x.detail ?? ""}`}</td></tr>)}</tbody></table>}
      </div>
      <div className="card" style={{ overflowX: "auto" }}>
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Audit trail</h2>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>Every change to this business's shareholder records: who, when, and before → after. Records are never deleted; corrections show as reversals.</p>
        {!audit.length ? <p className="muted">Nothing yet.</p> : <table className="data"><thead><tr><th>When</th><th>Record</th><th>Change</th><th>Details</th></tr></thead><tbody>{audit.map((a) => <tr key={a.id}><td style={{ whiteSpace: "nowrap" }}>{at(a.at)}</td><td>{TABLE_LABEL[a.table_name] ?? a.table_name}</td><td>{a.action === "INSERT" ? "Added" : a.action === "UPDATE" ? "Edited" : a.action}</td><td style={{ fontSize: 12 }}>{diff(a)}</td></tr>)}</tbody></table>}
      </div>
    </div>
  );
}
const fmt = (v: unknown) => (v == null ? "—" : typeof v === "object" ? JSON.stringify(v).slice(0, 40) : String(v).slice(0, 60));
