import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox, Modal } from "../../components";
import { supabase } from "../../lib/supabase";
import { cedi, dateOnly, randomPassword } from "../../lib/format";
import { AssetRegister, DRAW_LABEL, KIND_LABEL, OwnershipTable, ownership, pct, periodResult, today, useOwnersData, type Drawing, type Owner } from "../../lib/owners";
import { ShareValueCard, useShareValue } from "../../lib/shareValue";
import { DividendsAdmin, EditOwner, HistoryAdmin, LinkForm, PortalAdmin } from "./ShareholderAdmin";

export async function adminCall(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("admin-users", { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
  return data;
}

type Tab = "register" | "dividends" | "portal" | "history";
const TAB_LABEL: Record<Tab, string> = { register: "Register & capital", dividends: "Dividends & cash", portal: "Announcements & documents", history: "Activity & history" };
const BIZ_ORDER = ["LeoPrints", "Ahema Aqua", "LeoNet Wifi", "PATH Group Limited"];

/** CEO: each business's shareholders, capital, loans, dividends, portal content and history. Every business is kept separate. */
export default function Owners() {
  const [biz, setBiz] = useState<{ id: string; name: string }[]>([]);
  const [bid, setBid] = useState<string>(() => sessionStorage.getItem("la_owners_biz") ?? "");
  const [tab, setTab] = useState<Tab>("register");
  useEffect(() => { void supabase.from("businesses").select("id, name").then(({ data }) => {
    const l = ((data ?? []) as { id: string; name: string }[]).sort((a, b) => (BIZ_ORDER.indexOf(a.name) + 99 * +!BIZ_ORDER.includes(a.name)) - (BIZ_ORDER.indexOf(b.name) + 99 * +!BIZ_ORDER.includes(b.name)));
    setBiz(l); setBid((x) => (l.some((b) => b.id === x) ? x : (l.find((b) => b.name === "LeoPrints") ?? l[0])?.id ?? ""));
  }); }, []);
  useEffect(() => { if (bid) sessionStorage.setItem("la_owners_biz", bid); }, [bid]);
  const { data, err, reload } = useOwnersData(bid, { txns: false });
  const sv = useShareValue(bid);
  const [modal, setModal] = useState<"owner" | "capital" | "drawing" | "item" | { login: Owner } | { reset: Owner } | { edit: Owner } | { link: Owner } | null>(null);
  const [msg, setMsg] = useState<string | null>(null); const [e2, setE2] = useState<string | null>(null);
  const name = (id: string | null) => data?.owners.find((o) => o.id === id)?.full_name ?? "";
  const bizName = biz.find((b) => b.id === bid)?.name ?? "";
  const [loans, setLoans] = useState<{ id: string; owner_id: string; party: string; amount: number; paid: number; start_date: string; status: string; loan_kind: string | null; description: string | null }[]>([]);
  useEffect(() => { setLoans([]); if (bid) void supabase.from("debts").select("id, owner_id, party, amount, paid, start_date, status, loan_kind, description").eq("business_id", bid).not("owner_id", "is", null).order("start_date").then(({ data }) => setLoans((data ?? []) as typeof loans)); }, [bid, data]);

  async function reverse(table: "owner_capital" | "owner_drawings", id: string, what: string) {
    const reason = prompt(`Reverse this ${what}? The entry stays on record, marked reversed. Reason:`);
    if (!reason?.trim()) return;
    setE2(null);
    const { error } = await supabase.rpc("reverse_owner_entry", { p_table: table, p_id: id, p_reason: reason.trim() });
    if (error) setE2(error.message); else { setMsg(`The ${what} was reversed.`); void reload(); }
  }
  async function toggleActive(o: Owner) {
    setE2(null);
    try { await adminCall({ action: "set_shareholder_active", owner_id: o.id, active: !o.active }); setMsg(`${o.full_name}'s login is now ${o.active ? "blocked" : "active"}.`); void reload(); } catch (x) { setE2((x as Error).message); }
  }

  const r = data ? periodResult(data, "1900-01-01", today()) : null;
  const o = data ? ownership(data) : null;
  const shares = data?.biz?.ownership_basis === "shares";
  const allocPct = data ? data.register.filter((x) => x.status === "active").reduce((a, x) => a + x.pct, 0) : 0;
  const allocShares = data ? data.owners.filter((x) => x.status !== "exited").reduce((a, x) => a + (+(x.shares ?? 0)), 0) : 0;
  const issued = +(data?.biz?.shares_in_issue ?? 0);
  return (
    <div>
      <div className="group-title"><img src="/arleosa-mark.png" alt="" />ARLEOSA GROUP LIMITED – Business Management System</div>
      <h1 style={{ margin: "0 0 4px" }}>Shareholders &amp; capital</h1>
      <div className="biz-tabs" role="tablist" aria-label="Business">{biz.map((b) => <button key={b.id} role="tab" aria-selected={bid === b.id} className={bid === b.id ? "on" : ""} onClick={() => { setBid(b.id); setMsg(null); setE2(null); }}>{b.name}</button>)}</div>
      <div className="period" role="tablist" aria-label="Section" style={{ marginBottom: 10 }}>{(Object.keys(TAB_LABEL) as Tab[]).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{TAB_LABEL[t]}</button>)}</div>
      <ErrorBox msg={err ?? e2} />{msg ? <div className="alert ok">{msg}</div> : null}
      {!data || !r || !o ? <p className="muted">Loading…</p> : tab === "dividends" ? <DividendsAdmin d={data} onChange={reload} /> : tab === "portal" ? <PortalAdmin businessId={bid} bizName={bizName} /> : tab === "history" ? <HistoryAdmin d={data} /> : <>
        <p className="muted" style={{ marginTop: 0 }}>Who owns {bizName}, the capital each shareholder put in, loans, profit shares and equipment. {bizName}'s records are kept apart from every other business. Shareholders sign in and see only the businesses they hold shares in.</p>
        <div className="pay-kpis">
          <div className="pay-kpi"><small>Capital put in</small><b>{cedi(o.total)}</b></div>
          <div className="pay-kpi"><small>Net profit (all time)</small><b className={r.net < 0 ? "amt-out" : "amt-in"}>{cedi(r.net)}</b></div>
          <div className="pay-kpi"><small>Profit shares &amp; dividends paid</small><b>{cedi(data.register.reduce((a, x) => a + x.profit_shares, 0))}</b></div>
          <div className="pay-kpi"><small>Owed to shareholders (loans)</small><b>{cedi(data.register.reduce((a, x) => a + x.loans_to_business, 0))}</b></div>
          <div className="pay-kpi"><small>Assets at book value</small><b>{cedi(o.assetBook)}</b></div>
        </div>
        {sv.v ? <ShareValueCard v={sv.v} /> : <ErrorBox msg={sv.err} />}
        <div className={"alert " + (Math.abs(allocPct - 1) < 0.00001 ? "ok" : "info")} style={{ marginTop: 8 }}>
          {shares ? <>Shares: <b>{allocShares}</b> of <b>{issued}</b> in issue allocated ({(allocPct * 100).toFixed(2)}%).{issued - allocShares > 0 ? ` ${issued - allocShares} shares are unallocated: they belong to no one, so no one's % includes them, and they are left out of dividends until the CEO allocates them.` : " Ownership adds up to 100%."}</>
            : data.biz?.ownership_basis === "stated" ? <>Stated ownership adds up to <b>{(allocPct * 100).toFixed(2)}%</b>.{allocPct < 0.99999 ? " The rest is unallocated and is left out of dividends." : ""}</>
            : <>Ownership follows capital put in, so it always adds up to 100% ({(allocPct * 100).toFixed(2)}%).</>}
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", margin: "8px 0" }}>
          {data.biz?.share_register ? <Link className="btn small" to={`/owner/share-register?b=${data.biz.id}`}>Company &amp; share register</Link> : <><button className="btn small" onClick={() => setModal("capital")}>Add capital</button>{data.biz ? <Link className="btn small secondary" to={`/owner/share-register?b=${data.biz.id}`}>Company profile</Link> : null}</>}
          <button className="btn small" onClick={() => setModal("drawing")}>Record profit share / owner loan</button>
          <button className="btn small secondary" onClick={() => setModal("item")}>Add capital item</button>
          {data.biz?.share_register ? null : <button className="btn small secondary" onClick={() => setModal("owner")}>Add shareholder</button>}
        </div>

        <div className="card" style={{ overflowX: "auto" }}>
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Shareholder register</h2>
          <table className="data">
            <thead><tr><th>Shareholder</th><th>Role</th><th>Status</th>{shares ? <th className="num">Shares</th> : null}<th className="num">Ownership</th><th className="num">Capital</th><th>Can see</th><th></th></tr></thead>
            <tbody>{data.owners.map((ow) => { const g = data.register.find((x) => x.owner_id === ow.id); const perm = (v: boolean | null | undefined, dflt: boolean) => (v ?? dflt);
              const see = [ow.can_view_transactions !== false ? "transactions" : "", ow.can_view_documents !== false ? "documents" : "", perm(ow.can_view_register, data.biz?.share_register || (data.biz?.shareholders_see_register ?? true)) ? "register" : ""].filter(Boolean).join(", ");
              return <tr key={ow.id} style={ow.status === "exited" ? { opacity: .55 } : undefined}><td><b>{ow.full_name}</b>{ow.is_ceo ? <span className="muted"> · CEO</span> : null}</td><td style={{ textTransform: "capitalize" }}>{ow.shareholder_role ?? "ordinary"}</td><td>{ow.status ?? "active"}</td>
                {shares ? <td className="num">{ow.shares ?? "—"}</td> : null}<td className="num"><b>{g ? pct(g.pct) : "—"}</b></td><td className="num">{cedi(g?.capital ?? 0)}</td><td className="muted" style={{ fontSize: 12 }}>{ow.is_ceo ? "everything" : see || "dashboard only"}</td>
                <td><button className="btn small secondary" onClick={() => setModal({ edit: ow })}>Edit</button></td></tr>; })}</tbody>
          </table>
        </div>

        <OwnershipTable d={data} />

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Shareholder logins</h2>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>A shareholder signs in with their login ID and sees only the businesses they hold shares in, read-only. They never see staff pay, attendance or other shareholders' personal details. Someone who holds shares in two businesses can use one login for both: use <b>Use existing login</b>.</p>
          {data.owners.map((ow) => (
            <div key={ow.id} className="list-item" style={{ flexWrap: "wrap", gap: 6 }}>
              <span><b>{ow.full_name}</b>{ow.is_ceo ? <span className="muted"> · CEO (uses the CEO account)</span> : ow.user_id ? <span className="muted"> · login <b>{ow.login_code}</b> · {ow.active ? <span className="badge ok">active</span> : <span className="badge warn">blocked</span>}</span> : <span className="muted"> · no login yet</span>}{ow.is_accountant ? <span className="badge teal" style={{ marginLeft: 6 }}>Chief Accountant</span> : null}</span>
              {ow.is_ceo ? null : ow.user_id ? <span className="acts"><button className="btn small secondary" onClick={() => setModal({ reset: ow })}>Reset password</button> <button className="btn small secondary" onClick={() => toggleActive(ow)}>{ow.active ? "Block login" : "Unblock"}</button></span>
                : <span className="acts"><button className="btn small" onClick={() => setModal({ login: ow })}>Create login</button> <button className="btn small secondary" onClick={() => setModal({ link: ow })}>Use existing login</button></span>}
            </div>))}
        </div>

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Capital contributions</h2>
          {data.capital.slice().reverse().map((c) => (
            <div key={c.id} className="list-item" style={c.status === "reversed" ? { opacity: .5 } : undefined}><span><b>{name(c.owner_id)}</b> · {dateOnly(c.contributed_on)} · {c.kind === "additional_capital" ? "Additional capital" : "Share capital"} · {c.form === "in_kind" ? "In kind" : "Cash"}{c.details && c.details !== "Cash" ? <span className="muted"> · {c.details}</span> : null}{c.reference ? <span className="muted"> · ref {c.reference}</span> : null}
              {c.status === "reversed" ? <div className="muted" style={{ fontSize: 12 }}>Reversed{c.reversed_reason ? `: ${c.reversed_reason}` : ""}</div> : null}</span>
              <span className="acts"><b>{cedi(c.amount)}</b> {c.status !== "reversed" && !data.biz?.share_register ? <button className="btn small secondary" onClick={() => reverse("owner_capital", c.id, "capital entry")}>Reverse</button> : null}</span></div>))}
        </div>

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Shareholder loans &amp; advances to the business</h2>
          {!loans.length ? <p className="muted">None.</p> : loans.map((l) => (
            <div key={l.id} className="list-item"><span><b>{name(l.owner_id) || l.party}</b> · {l.loan_kind === "shareholder_advance" ? "Advance" : "Loan"} · {dateOnly(l.start_date)}{l.description ? <span className="muted"> · {l.description}</span> : null}</span>
              <span className="acts">{cedi(l.amount)} <span className="muted">· repaid {cedi(l.paid)} · owed</span> <b>{cedi(+l.amount - +l.paid)}</b></span></div>))}
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Money a shareholder lent the business. It is a liability (owed back), not capital and not income. Record repayments under Debtors &amp; creditors.</p>
        </div>

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Profit shares &amp; owner loans</h2>
          {data.drawings.length === 0 ? <p className="muted">None yet.</p> : data.drawings.slice().reverse().map((x) => (
            <div key={x.id} className="list-item" style={x.status === "reversed" ? { opacity: .5 } : undefined}><span><b>{DRAW_LABEL[x.kind]}</b> · {name(x.owner_id)} · {dateOnly(x.paid_on)}{x.note ? <span className="muted"> · {x.note}</span> : null}{x.status === "reversed" ? <div className="muted" style={{ fontSize: 12 }}>Reversed{x.reversed_reason ? `: ${x.reversed_reason}` : ""}</div> : null}</span>
              <span className="acts"><b>{cedi(x.amount)}</b> {x.status !== "reversed" ? <button className="btn small secondary" onClick={() => reverse("owner_drawings", x.id, "entry")}>Reverse</button> : null}</span></div>))}
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Profit shares are paid out of profit, so they are not business expenses. For a formal dividend to all shareholders, use Dividends &amp; cash.</p>
        </div>

        <AssetRegister d={data} />
      </>}

      {modal === "owner" ? <OwnerForm businessId={bid} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal === "capital" && data ? <CapitalForm owners={data.owners} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal === "drawing" && data ? <DrawingForm owners={data.owners} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal === "item" ? <ItemForm businessId={bid} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal && typeof modal === "object" && "login" in modal ? <LoginForm owner={modal.login} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); void reload(); }} /> : null}
      {modal && typeof modal === "object" && "link" in modal ? <LinkForm owner={modal.link} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); void reload(); }} /> : null}
      {modal && typeof modal === "object" && "reset" in modal ? <ResetForm owner={modal.reset} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); }} /> : null}
      {modal && typeof modal === "object" && "edit" in modal && data ? <EditOwner owner={modal.edit} d={data} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); void reload(); }} /> : null}
    </div>
  );
}

function OwnerForm({ businessId, onClose, onDone }: { businessId: string; onClose: () => void; onDone: () => void }) {
  const [n, setN] = useState(""); const [phone, setPhone] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (n.trim().length < 2) return setErr("Enter the shareholder's name.");
    const { error } = await supabase.from("business_owners").insert({ business_id: businessId, full_name: n.trim(), phone: phone.trim() || null });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Add shareholder" onClose={onClose}><ErrorBox msg={err} /><label>Full name</label><input value={n} onChange={(e) => setN(e.target.value)} /><label>Phone (optional)</label><input value={phone} onChange={(e) => setPhone(e.target.value)} /><button className="btn block" style={{ marginTop: 10 }} onClick={save}>Save</button></Modal>;
}

function CapitalForm({ owners, onClose, onDone }: { owners: Owner[]; onClose: () => void; onDone: () => void }) {
  const [ow, setOw] = useState(owners[0]?.id ?? ""); const [d, setD] = useState(today()); const [a, setA] = useState(""); const [form, setForm] = useState<"cash" | "in_kind">("cash"); const [det, setDet] = useState(""); const [kind, setKind] = useState<"share_capital" | "additional_capital">("share_capital"); const [ref, setRef] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!(+a > 0)) return setErr("Enter the amount.");
    const { error } = await supabase.from("owner_capital").insert({ owner_id: ow, contributed_on: d, amount: +a, form, kind, reference: ref.trim() || null, details: det.trim() || (form === "cash" ? "Cash" : null) });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Add capital" onClose={onClose}><ErrorBox msg={err} />
    <label>Owner</label><select value={ow} onChange={(e) => setOw(e.target.value)}>{owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>
    <div className="row"><div style={{ flex: 1 }}><label>Date</label><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></div><div style={{ flex: 1 }}><label>Amount (GH₵)</label><input type="number" min="0" step="0.01" value={a} onChange={(e) => setA(e.target.value)} /></div></div>
    <label>Type</label><div className="chips"><button type="button" className={"chip" + (kind === "share_capital" ? " on" : "")} onClick={() => setKind("share_capital")}>Share capital (initial)</button><button type="button" className={"chip" + (kind === "additional_capital" ? " on" : "")} onClick={() => setKind("additional_capital")}>Additional capital</button></div>
    <label>Form</label><div className="chips"><button type="button" className={"chip" + (form === "cash" ? " on" : "")} onClick={() => setForm("cash")}>Cash</button><button type="button" className={"chip" + (form === "in_kind" ? " on" : "")} onClick={() => setForm("in_kind")}>In kind (item brought in)</button></div>
    <label>Details</label><input value={det} onChange={(e) => setDet(e.target.value)} placeholder={form === "cash" ? "e.g. MoMo transfer" : "e.g. printer, valued at…"} />
    <label>Reference (optional)</label><input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="receipt, MoMo or bank reference" />
    <p className="muted" style={{ fontSize: 13 }}>Money a shareholder lends the business is not capital: record it under Debtors &amp; creditors as money we owe. Where ownership follows capital, capital changes each owner's share %. For an item brought in, also add it under Add capital item so it is depreciated.</p>
    <button className="btn block" onClick={save}>Save</button></Modal>;
}

function DrawingForm({ owners, onClose, onDone }: { owners: Owner[]; onClose: () => void; onDone: () => void }) {
  const [ow, setOw] = useState(owners[0]?.id ?? ""); const [d, setD] = useState(today()); const [a, setA] = useState(""); const [kind, setKind] = useState<Drawing["kind"]>("profit_share"); const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!(+a > 0)) return setErr("Enter the amount.");
    const { error } = await supabase.from("owner_drawings").insert({ owner_id: ow, paid_on: d, kind, amount: +a, note: note.trim() || null });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Profit share or owner loan" onClose={onClose}><ErrorBox msg={err} />
    <div className="chips">{(Object.keys(DRAW_LABEL) as Drawing["kind"][]).map((k) => <button key={k} type="button" className={"chip" + (kind === k ? " on" : "")} onClick={() => setKind(k)}>{DRAW_LABEL[k]}</button>)}</div>
    <label>Owner</label><select value={ow} onChange={(e) => setOw(e.target.value)}>{owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>
    <div className="row"><div style={{ flex: 1 }}><label>Date</label><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></div><div style={{ flex: 1 }}><label>Amount (GH₵)</label><input type="number" min="0" step="0.01" value={a} onChange={(e) => setA(e.target.value)} /></div></div>
    <label>Note</label><input value={note} onChange={(e) => setNote(e.target.value)} />
    <button className="btn block" style={{ marginTop: 10 }} onClick={save}>Save</button></Modal>;
}

function ItemForm({ businessId, onClose, onDone }: { businessId: string; onClose: () => void; onDone: () => void }) {
  const [n, setN] = useState(""); const [d, setD] = useState(today()); const [c, setC] = useState(""); const [kind, setKind] = useState("equipment"); const [dep, setDep] = useState(true); const [life, setLife] = useState("36"); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (n.trim().length < 2 || !(+c > 0)) return setErr("Enter the item and its cost.");
    const { error } = await supabase.from("capital_items").insert({ business_id: businessId, name: n.trim(), acquired_on: d, cost: +c, kind, depreciate: dep, life_months: Math.max(1, +life || 36) });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Add capital item" onClose={onClose}><ErrorBox msg={err} />
    <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>For equipment or setup bought with business money, record it here instead of as an expense.</p>
    <label>Item</label><input value={n} onChange={(e) => setN(e.target.value)} placeholder="e.g. 4th printer" />
    <div className="row"><div style={{ flex: 1 }}><label>Date</label><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></div><div style={{ flex: 1 }}><label>Cost (GH₵)</label><input type="number" min="0" step="0.01" value={c} onChange={(e) => setC(e.target.value)} /></div></div>
    <label>Type</label><select value={kind} onChange={(e) => { setKind(e.target.value); setDep(e.target.value === "equipment"); }}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
    <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 8 }}><input type="checkbox" checked={dep} onChange={(e) => setDep(e.target.checked)} style={{ width: "auto" }} /> Depreciate over <input type="number" min="1" value={life} onChange={(e) => setLife(e.target.value)} style={{ width: 70 }} /> months</label>
    <button className="btn block" style={{ marginTop: 10 }} onClick={save}>Save</button></Modal>;
}

function LoginForm({ owner, onClose, onDone }: { owner: Owner; onClose: () => void; onDone: (m: string) => void }) {
  const first = owner.full_name.split(/\s+/)[0].toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const [code, setCode] = useState(`SH-${first}`); const [pw, setPw] = useState(randomPassword()); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    setErr(null); setBusy(true);
    try { await adminCall({ action: "create_shareholder_login", owner_id: owner.id, login_code: code, password: pw }); onDone(`Login created for ${owner.full_name}. Login ID: ${code.toUpperCase()}  Password: ${pw}  (share it privately; they sign in on the same app).`); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  }
  return <Modal title={`Create login for ${owner.full_name}`} onClose={onClose}><ErrorBox msg={err} />
    <label>Login ID</label><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
    <label>Password (at least 8 characters)</label><input value={pw} onChange={(e) => setPw(e.target.value)} />
    <p className="muted" style={{ fontSize: 13 }}>They sign in on the normal sign-in page by typing the Login ID and password. Write the password down now; it is not shown again.</p>
    <button className="btn block" disabled={busy} onClick={save}>{busy ? "Creating…" : "Create login"}</button></Modal>;
}

function ResetForm({ owner, onClose, onDone }: { owner: Owner; onClose: () => void; onDone: (m: string) => void }) {
  const [pw, setPw] = useState(randomPassword()); const [err, setErr] = useState<string | null>(null);
  async function save() {
    try { await supabase.rpc("note_password_change", { p_user: owner.user_id }); await adminCall({ action: "reset_password", user_id: owner.user_id, password: pw }); onDone(`New password for ${owner.full_name} (${owner.login_code}): ${pw}`); } catch (x) { setErr((x as Error).message); }
  }
  return <Modal title={`Reset password: ${owner.full_name}`} onClose={onClose}><ErrorBox msg={err} /><label>New password</label><input value={pw} onChange={(e) => setPw(e.target.value)} /><button className="btn block" style={{ marginTop: 10 }} onClick={save}>Save new password</button></Modal>;
}
