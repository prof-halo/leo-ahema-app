import { useEffect, useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { supabase } from "../../lib/supabase";
import { cedi, dateOnly, randomPassword } from "../../lib/format";
import { AssetRegister, DRAW_LABEL, KIND_LABEL, OwnershipTable, ownership, periodResult, today, useOwnersData, type Drawing, type Owner } from "../../lib/owners";

async function adminCall(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke("admin-users", { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as { context?: Response }).context?.json(); if (j?.error) msg = j.error; } catch { /* keep message */ }
    throw new Error(msg);
  }
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
  return data;
}

/** CEO: owners of a business, their capital and profit shares, capital items, and shareholder logins. */
export default function Owners() {
  const [biz, setBiz] = useState<{ id: string; name: string }[]>([]);
  const [bid, setBid] = useState<string>("");
  useEffect(() => { void supabase.from("businesses").select("id, name").order("name").then(({ data }) => {
    const l = (data ?? []) as { id: string; name: string }[]; setBiz(l); setBid((l.find((b) => b.name === "LeoPrints") ?? l[0])?.id ?? "");
  }); }, []);
  const { data, err, reload } = useOwnersData(bid);
  const [modal, setModal] = useState<"owner" | "capital" | "drawing" | "item" | { login: Owner } | { reset: Owner } | null>(null);
  const [msg, setMsg] = useState<string | null>(null); const [e2, setE2] = useState<string | null>(null);
  const name = (id: string | null) => data?.owners.find((o) => o.id === id)?.full_name ?? "";
  const bizName = biz.find((b) => b.id === bid)?.name ?? "";

  async function del(table: string, id: string, what: string) {
    if (!confirm(`Delete this ${what}?`)) return;
    const { error } = await supabase.from(table).delete().eq("id", id);
    if (error) setE2(error.message); else void reload();
  }
  async function toggleActive(o: Owner) {
    setE2(null);
    try { await adminCall({ action: "set_shareholder_active", owner_id: o.id, active: !o.active }); setMsg(`${o.full_name}'s login is now ${o.active ? "blocked" : "active"}.`); void reload(); } catch (x) { setE2((x as Error).message); }
  }

  const r = data ? periodResult(data, "1900-01-01", today()) : null;
  const o = data ? ownership(data) : null;
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h1 style={{ margin: 0 }}>Owners &amp; capital</h1>
        <select value={bid} onChange={(e) => setBid(e.target.value)} style={{ width: "auto" }}>{biz.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
      </div>
      <p className="muted">Who owns {bizName || "the business"}, the capital each owner put in, profit shares paid out, and setup items and equipment. Shareholders can sign in and see only {bizName || "their business"}.</p>
      <ErrorBox msg={err ?? e2} />{msg ? <div className="alert ok">{msg}</div> : null}
      {!data || !r || !o ? <p className="muted">Loading…</p> : <>
        <div className="pay-kpis">
          <div className="pay-kpi"><small>Capital put in</small><b>{cedi(o.total)}</b></div>
          <div className="pay-kpi"><small>Net profit (all time)</small><b className={r.net < 0 ? "amt-out" : "amt-in"}>{cedi(r.net)}</b></div>
          <div className="pay-kpi"><small>Profit shares paid</small><b>{cedi(data.drawings.filter((x) => x.kind === "profit_share").reduce((a, x) => a + +x.amount, 0))}</b></div>
          <div className="pay-kpi"><small>Assets at book value</small><b>{cedi(o.assetBook)}</b></div>
        </div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap", margin: "8px 0" }}>
          <button className="btn small" onClick={() => setModal("capital")}>Add capital</button>
          <button className="btn small" onClick={() => setModal("drawing")}>Record profit share / owner loan</button>
          <button className="btn small secondary" onClick={() => setModal("item")}>Add capital item</button>
          <button className="btn small secondary" onClick={() => setModal("owner")}>Add owner</button>
        </div>
        <OwnershipTable d={data} />

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Shareholder logins</h2>
          <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>A shareholder signs in with their login ID (like an Employee ID) and sees only {bizName}: dashboard, transactions, monthly statement and ownership. They cannot change anything or see other businesses, staff pay or attendance.</p>
          {data.owners.map((ow) => (
            <div key={ow.id} className="list-item" style={{ flexWrap: "wrap", gap: 6 }}>
              <span><b>{ow.full_name}</b>{ow.is_ceo ? <span className="muted"> · CEO (uses the CEO account)</span> : ow.user_id ? <span className="muted"> · login <b>{ow.login_code}</b> · {ow.active ? <span className="badge ok">active</span> : <span className="badge warn">blocked</span>}</span> : <span className="muted"> · no login yet</span>}</span>
              {ow.is_ceo ? null : ow.user_id ? <span className="acts"><button className="btn small secondary" onClick={() => setModal({ reset: ow })}>Reset password</button> <button className="btn small secondary" onClick={() => toggleActive(ow)}>{ow.active ? "Block login" : "Unblock"}</button></span>
                : <button className="btn small" onClick={() => setModal({ login: ow })}>Create login</button>}
            </div>))}
        </div>

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Capital contributions</h2>
          {data.capital.slice().reverse().map((c) => (
            <div key={c.id} className="list-item"><span><b>{name(c.owner_id)}</b> · {dateOnly(c.contributed_on)} · {c.form === "in_kind" ? "In kind" : "Cash"}{c.details && c.details !== "Cash" ? <span className="muted"> · {c.details}</span> : null}</span><span className="acts"><b>{cedi(c.amount)}</b> <button className="btn small secondary" onClick={() => del("owner_capital", c.id, "capital entry")}>Delete</button></span></div>))}
        </div>

        <div className="card">
          <h2 style={{ fontSize: 16, marginTop: 0 }}>Profit shares &amp; owner loans</h2>
          {data.drawings.length === 0 ? <p className="muted">None yet.</p> : data.drawings.slice().reverse().map((x) => (
            <div key={x.id} className="list-item"><span><b>{DRAW_LABEL[x.kind]}</b> · {name(x.owner_id)} · {dateOnly(x.paid_on)}{x.note ? <span className="muted"> · {x.note}</span> : null}</span><span className="acts"><b>{cedi(x.amount)}</b> <button className="btn small secondary" onClick={() => del("owner_drawings", x.id, "entry")}>Delete</button></span></div>))}
          <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Profit shares are paid out of profit, so they are not business expenses. Record them here, not under Record entry.</p>
        </div>

        <AssetRegister d={data} />
      </>}

      {modal === "owner" ? <OwnerForm businessId={bid} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal === "capital" && data ? <CapitalForm owners={data.owners} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal === "drawing" && data ? <DrawingForm owners={data.owners} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal === "item" ? <ItemForm businessId={bid} onClose={() => setModal(null)} onDone={() => { setModal(null); void reload(); }} /> : null}
      {modal && typeof modal === "object" && "login" in modal ? <LoginForm owner={modal.login} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); void reload(); }} /> : null}
      {modal && typeof modal === "object" && "reset" in modal ? <ResetForm owner={modal.reset} onClose={() => setModal(null)} onDone={(m) => { setModal(null); setMsg(m); }} /> : null}
    </div>
  );
}

function OwnerForm({ businessId, onClose, onDone }: { businessId: string; onClose: () => void; onDone: () => void }) {
  const [n, setN] = useState(""); const [phone, setPhone] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (n.trim().length < 2) return setErr("Enter the owner's name.");
    const { error } = await supabase.from("business_owners").insert({ business_id: businessId, full_name: n.trim(), phone: phone.trim() || null });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Add owner" onClose={onClose}><ErrorBox msg={err} /><label>Full name</label><input value={n} onChange={(e) => setN(e.target.value)} /><label>Phone (optional)</label><input value={phone} onChange={(e) => setPhone(e.target.value)} /><button className="btn block" style={{ marginTop: 10 }} onClick={save}>Save</button></Modal>;
}

function CapitalForm({ owners, onClose, onDone }: { owners: Owner[]; onClose: () => void; onDone: () => void }) {
  const [ow, setOw] = useState(owners[0]?.id ?? ""); const [d, setD] = useState(today()); const [a, setA] = useState(""); const [form, setForm] = useState<"cash" | "in_kind">("cash"); const [det, setDet] = useState(""); const [err, setErr] = useState<string | null>(null);
  async function save() {
    if (!(+a > 0)) return setErr("Enter the amount.");
    const { error } = await supabase.from("owner_capital").insert({ owner_id: ow, contributed_on: d, amount: +a, form, details: det.trim() || (form === "cash" ? "Cash" : null) });
    if (error) setErr(error.message); else onDone();
  }
  return <Modal title="Add capital" onClose={onClose}><ErrorBox msg={err} />
    <label>Owner</label><select value={ow} onChange={(e) => setOw(e.target.value)}>{owners.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}</select>
    <div className="row"><div style={{ flex: 1 }}><label>Date</label><input type="date" value={d} onChange={(e) => setD(e.target.value)} /></div><div style={{ flex: 1 }}><label>Amount (GH₵)</label><input type="number" min="0" step="0.01" value={a} onChange={(e) => setA(e.target.value)} /></div></div>
    <label>Form</label><div className="chips"><button type="button" className={"chip" + (form === "cash" ? " on" : "")} onClick={() => setForm("cash")}>Cash</button><button type="button" className={"chip" + (form === "in_kind" ? " on" : "")} onClick={() => setForm("in_kind")}>In kind (item brought in)</button></div>
    <label>Details</label><input value={det} onChange={(e) => setDet(e.target.value)} placeholder={form === "cash" ? "e.g. MoMo transfer" : "e.g. printer, valued at…"} />
    <p className="muted" style={{ fontSize: 13 }}>Capital changes each owner's share %. For an item brought in, also add it under Add capital item so it is depreciated.</p>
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
