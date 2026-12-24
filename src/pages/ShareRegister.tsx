// Live company profile and shareholder register: the same page for the CEO, an authorised administrator, the Company Secretary and shareholders.
// What each person may do is decided by the database; buttons here only follow what it answers.
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { ErrorBox, Modal } from "../components";
import { supabase } from "../lib/supabase";
import { cedi, dateOnly, dateTime, newKey } from "../lib/format";
import { today } from "../lib/owners";
import { DocumentList, logEvent } from "../lib/portal";
import { COMPANY_DOC_KINDS, KIND, SECRETARY_DOC_KINDS, current, hasShares, isProvisional, liveCapital, liveEntries, num, pct2, titleOf, unverified, useShareRegister, type Contribution, type EntryKind, type Holder, type MyRegister, type ShareEntry, type ShareRegister, type ShareRequest } from "../lib/shareRegister";
import { NOTICE, shareRegisterExcel, shareRegisterPdf, statusText } from "../lib/shareRegisterReports";
import { DocForm } from "./owner/ShareholderAdmin";

type Tab = "dashboard" | "profile" | "history" | "capital" | "access";
type EntryType = "issue" | "allotment" | "transfer";
type Dialog = { entry: EntryType } | { correct: ShareEntry } | { reverse: { id: string; text: string } } | { verify: "profile" | "register" } | { decide: ShareRequest; approve: boolean } | { withdraw: ShareRequest } | "capital" | "profile" | "doc" | "setup" | null;

/** The register page for someone who can open several (the CEO, or an administrator): pick the business at the top. */
export function RegisterSwitcher({ list, group = false }: { list: MyRegister[]; group?: boolean }) {
  const [q, setQ] = useSearchParams();
  const at = list.find((x) => x.business_id === q.get("b")) ?? list[0];
  return <ShareRegisterPage key={at.business_id} businessId={at.business_id} group={group} picker={list.length > 1 ? <div className="chips" style={{ marginBottom: 14 }} role="group" aria-label="Business">{list.map((x) => <button key={x.business_id} type="button" aria-pressed={x.business_id === at.business_id} className={"chip" + (x.business_id === at.business_id ? " on" : "")} onClick={() => setQ({ b: x.business_id }, { replace: true })}>{x.name}</button>)}</div> : null} />;
}

export default function ShareRegisterPage({ businessId, group = false, picker }: { businessId: string; group?: boolean; picker?: ReactNode }) {
  const { data: r, err, live, reload } = useShareRegister(businessId);
  const [tab, setTab] = useState<Tab>("dashboard");
  const [dlg, setDlg] = useState<Dialog>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [e2, setE2] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const close = () => setDlg(null);
  const done = (m: string) => { setDlg(null); setMsg(m); setE2(null); void reload(); };
  async function report(kind: "PDF" | "Excel") {
    setBusy(kind); setE2(null);
    try { logEvent(businessId, "download", `Share register ${kind}`); await (kind === "PDF" ? shareRegisterPdf : shareRegisterExcel)(businessId); }
    catch (x) { setE2((x as Error).message); } finally { setBusy(""); }
  }
  if (!r) return <div className="reg">{picker}{err ? <ErrorBox msg={err} /> : <p className="muted">Loading…</p>}</div>;
  const m = r.can_manage; const edit = r.can_edit ?? m; const prep = !!r.can_prepare; const sh = hasShares(r);
  const tabs: [Tab, string][] = [["dashboard", sh ? "Shareholders" : "Owners"], ["profile", "Company profile"], ...(sh ? [["history", "Share history"] as [Tab, string]] : []), ["capital", sh ? "Capital" : "Capital history"], ...(r.is_ceo ? [["access", "Who can manage"] as [Tab, string]] : [])];
  return (
    <div className="reg">
      {group ? <div className="group-title"><img src="/arleosa-mark.png" alt="" />ARLEOSA GROUP LIMITED – Business Management System</div> : null}
      {picker}
      <div className="sh-head">
        <div className="reg-title"><img src={r.brand_group === "path" ? "/path-mark.png" : "/logo.png"} alt="" /><div><h1 style={{ margin: 0 }}>{titleOf(r)}</h1>
          <p className="muted" style={{ margin: 0 }}>Company profile and {sh ? "shareholder" : "ownership"} register <span className={"badge " + (live ? "ok" : "")}>{live ? "● live" : "checks every 30 seconds"}</span>{m ? null : <span className={"badge " + (prep ? "teal" : "")}>{prep ? "Company Secretary" : "read-only"}</span>}</p></div></div>
        <div className="sh-head-r">
          <button className="btn small secondary" disabled={!!busy} onClick={() => void report("PDF")}>{busy === "PDF" ? "Preparing…" : "⬇ PDF report"}</button>
          <button className="btn small secondary" disabled={!!busy} onClick={() => void report("Excel")}>{busy === "Excel" ? "Preparing…" : "⬇ Excel report"}</button>
        </div>
      </div>
      <div className={"alert " + (isProvisional(r) ? "warn" : "ok")}><b>{statusText(r)}</b><div style={{ fontSize: 13 }}>{NOTICE}</div>
        {r.is_ceo && unverified(r) ? <button className="btn small secondary" style={{ marginTop: 8 }} onClick={() => setDlg({ verify: "register" })}>Mark {sh ? "share" : "capital"} entries as verified</button> : null}</div>
      <ErrorBox msg={err ?? e2} />{msg ? <div className="alert ok" role="status">{msg}</div> : null}
      <div className="period" role="tablist" aria-label="Section" style={{ marginBottom: 12 }}>{tabs.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
      {m && !sh && tab !== "profile" && tab !== "access" ? <div className="reg-actions">
        <button className="btn small" onClick={() => setDlg("capital")}>Add capital</button>
        {r.is_ceo ? <button className="btn small secondary" onClick={() => setDlg("setup")}>Set up shares</button> : null}
        {r.is_ceo ? <Link className="btn small secondary" to="/owner/owners">Add an owner</Link> : null}
      </div> : null}
      {m && sh && tab !== "profile" && tab !== "access" ? <div className="reg-actions">
        <button className="btn small" onClick={() => setDlg({ entry: "issue" })}>Issue new shares</button>
        <button className="btn small" onClick={() => setDlg({ entry: "transfer" })}>Transfer or sell shares</button>
        <button className="btn small secondary" onClick={() => setDlg({ entry: "allotment" })}>Record an allotment</button>
        <button className="btn small secondary" onClick={() => setDlg("capital")}>Add capital without shares</button>
      </div> : null}

      {prep && sh && tab !== "profile" ? <><div className="reg-actions">
        <button className="btn small" onClick={() => setDlg({ entry: "issue" })}>Prepare a share issue</button>
        <button className="btn small" onClick={() => setDlg({ entry: "transfer" })}>Prepare a transfer</button>
        <button className="btn small secondary" onClick={() => setDlg({ entry: "allotment" })}>Prepare an allotment</button>
      </div><p className="muted" style={{ fontSize: 13, marginTop: 0 }}>What you prepare goes to the CEO. The register changes only when the CEO approves it.</p></> : null}
      {tab !== "profile" && tab !== "access" ? <Requests r={r} onDecide={(q, approve) => setDlg({ decide: q, approve })} onWithdraw={(q) => setDlg({ withdraw: q })} /> : null}

      {tab === "dashboard" ? <Dashboard r={r} onHistory={() => setTab(sh ? "history" : "capital")} /> : null}
      {tab === "profile" ? <Profile r={r} onEdit={() => setDlg("profile")} onVerify={() => setDlg({ verify: "profile" })} onDoc={() => setDlg("doc")} onError={setE2} /> : null}
      {tab === "history" ? <History r={r} onCorrect={(t) => setDlg({ correct: t })} /> : null}
      {tab === "capital" ? <Capital r={r} onReverse={(id, text) => setDlg({ reverse: { id, text } })} /> : null}
      {tab === "access" && r.is_ceo ? <Access businessId={businessId} /> : null}

      {dlg === "setup" ? <SetupForm r={r} onClose={close} onDone={done} /> : null}
      {dlg === "profile" ? <ProfileForm r={r} onClose={close} onDone={done} /> : null}
      {dlg === "capital" ? <CapitalForm r={r} onClose={close} onDone={done} /> : null}
      {dlg === "doc" ? <DocForm bid={businessId} kinds={m ? COMPANY_DOC_KINDS : SECRETARY_DOC_KINDS} onClose={close} onDone={() => done("Document uploaded. The owners of this business can open it.")} /> : null}
      {dlg && typeof dlg === "object" && "entry" in dlg ? <EntryForm r={r} kind={dlg.entry} onClose={close} onDone={done} /> : null}
      {dlg && typeof dlg === "object" && "correct" in dlg ? <CorrectForm r={r} t={dlg.correct} onClose={close} onDone={done} /> : null}
      {dlg && typeof dlg === "object" && "decide" in dlg ? <DecideForm r={r} q={dlg.decide} approve={dlg.approve} onClose={close} onDone={done} /> : null}
      {dlg && typeof dlg === "object" && "withdraw" in dlg ? <WithdrawForm q={dlg.withdraw} onClose={close} onDone={done} /> : null}
      {dlg && typeof dlg === "object" && "reverse" in dlg ? <ReverseForm item={dlg.reverse} onClose={close} onDone={done} /> : null}
      {dlg && typeof dlg === "object" && "verify" in dlg ? <VerifyForm r={r} scope={dlg.verify} onClose={close} onDone={done} /> : null}
    </div>
  );
}

/* ------------------------------- Dashboard ------------------------------- */
const COLORS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2"]; // checked for colour-blind separation in this order
const OTHER = "#8a94a3";

/** Each shareholder keeps the same colour as long as they are on the register, whatever their rank. */
function useColors(r: ShareRegister) {
  return useMemo(() => {
    const first = new Map<string, number>();
    for (const t of r.transactions) for (const id of [t.from_owner, t.to_owner]) if (id) first.set(id, Math.min(first.get(id) ?? 1e9, t.entry_no));
    if (!hasShares(r)) r.contributions.slice().reverse().forEach((c, i) => { if (!first.has(c.owner_id)) first.set(c.owner_id, i); });
    const order = [...first.entries()].sort((a, b) => a[1] - b[1]).map(([id]) => id);
    return (id: string) => { const i = order.indexOf(id); return i >= 0 && i < COLORS.length ? COLORS[i] : OTHER; };
  }, [r]);
}

function Dashboard({ r, onHistory }: { r: ShareRegister; onHistory: () => void }) {
  const color = useColors(r); const hs = current(r); const sh = hasShares(r); const past = r.holders.filter((h) => !hs.includes(h));
  const [sel, setSel] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const at = hs.find((h) => h.owner_id === (hover ?? sel)) ?? null;
  const moved = sh && (hs.some((h) => Math.abs(h.paid_up - h.contributed) > 0.004) || past.length > 0);
  return (
    <>
      <div className="sh-tiles">
        <div className="sh-tile"><small>{sh ? "Shareholders" : "Owners with capital"}</small><b>{hs.length}</b></div>
        <div className="sh-tile"><small>Shares in issue</small><b>{sh ? num(r.issued) : "Not set up"}</b>{sh ? null : <span className="muted" style={{ fontSize: 11 }}>ownership follows capital</span>}{r.profile.authorized_shares ? <span className="muted" style={{ fontSize: 11 }}>of {num(r.profile.authorized_shares)} authorised</span> : null}</div>
        <div className="sh-tile"><small>Capital contributed</small><b>{cedi(r.capital)}</b><span className="muted" style={{ fontSize: 11 }}>loans not included</span></div>
        <div className="sh-tile"><small>{sh ? "Share entries" : "Capital entries"}</small><b>{sh ? r.transactions.length : r.contributions.length}</b><span className="muted" style={{ fontSize: 11 }}>{unverified(r) ? `${unverified(r)} not verified` : (sh ? r.transactions : r.contributions).length ? "all verified" : "none yet"}</span></div>
      </div>
      <div className="card">
        <h2 style={{ fontSize: 16, marginTop: 0 }}>Who owns {sh ? "the company" : titleOf(r)}</h2>
        {!hs.length ? <p>No owner capital is recorded for {titleOf(r)} yet, so there is no ownership to show. Money lent to the business is a loan and is not counted here.{r.is_ceo ? " Use “Add capital” if you put money in as the owner." : ""}</p> : <>
        <div className="reg-bar" role="group" aria-label="Ownership by shareholder. Choose a part for details.">
          {hs.map((h) => <button key={h.owner_id} type="button" aria-pressed={sel === h.owner_id} aria-label={`${h.full_name}: ${sh ? `${num(h.shares)} shares` : cedi(h.contributed)}, ${pct2(h.pct)}`} style={{ flexGrow: h.pct * 1000, background: color(h.owner_id) }} className={at && at.owner_id !== h.owner_id ? "dim" : ""}
            onMouseEnter={() => setHover(h.owner_id)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(h.owner_id)} onBlur={() => setHover(null)} onClick={() => setSel((s) => (s === h.owner_id ? null : h.owner_id))} />)}
        </div>
        <div className="reg-detail" aria-live="polite">{at ? <><i style={{ background: color(at.owner_id) }} /><b>{at.full_name}</b> owns <b>{pct2(at.pct)}</b>: {sh ? <>{num(at.shares)} of {num(r.issued)} shares, with {cedi(at.paid_up)} paid up on them. On the register since {dateOnly(at.since)}.</> : <>{cedi(at.contributed)} of {cedi(r.capital)} capital, first paid in on {dateOnly(at.since)}.</>}</> : <span className="muted">Point at or tap a colour, or a name below, to see that owner.</span>}</div>
        <div className="table-wrap"><table className="data">
          <thead><tr><th>{sh ? "Shareholder" : "Owner"}</th>{sh ? <th className="num">Shares</th> : null}<th className="num">Ownership</th><th className="num">Capital contributed</th>{moved ? <th className="num">Paid up on shares held</th> : null}{r.can_manage ? <th>App account</th> : null}</tr></thead>
          <tbody>{[...hs, ...past].map((h) => <tr key={h.owner_id} className={at?.owner_id === h.owner_id ? "reg-on" : ""} onMouseEnter={() => setHover(h.owner_id)} onMouseLeave={() => setHover(null)} onClick={() => h.pct > 0 && setSel((s) => (s === h.owner_id ? null : h.owner_id))}>
            <td><i className="reg-dot" style={{ background: h.pct > 0 ? color(h.owner_id) : "transparent" }} /><b>{h.full_name}</b>{h.is_ceo ? <span className="muted"> · CEO</span> : null}{h.is_me ? <span className="badge teal" style={{ marginLeft: 6 }}>you</span> : null}{h.pct > 0 ? null : <span className="muted"> · {sh ? "no shares now" : "no capital now"}</span>}</td>
            {sh ? <td className="num">{num(h.shares)}</td> : null}<td className="num"><b>{pct2(h.pct)}</b></td><td className="num">{cedi(h.contributed)}</td>{moved ? <td className="num">{cedi(h.paid_up)}</td> : null}
            {r.can_manage ? <td>{h.account ? <span className="badge ok">{h.account}</span> : <span className="badge">not linked</span>}</td> : null}</tr>)}
            <tr><td><b>Total</b></td>{sh ? <td className="num"><b>{num(r.issued)}</b></td> : null}<td className="num"><b>{hs.length ? "100%" : "0%"}</b></td><td className="num"><b>{cedi(r.capital)}</b></td>{moved ? <td className="num"><b>{cedi(r.holders.reduce((a, h) => a + h.paid_up, 0))}</b></td> : null}{r.can_manage ? <td /> : null}</tr></tbody>
        </table></div>
        <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>Ownership is {sh ? "shares held ÷ shares in issue" : "capital put in ÷ total capital, because no shares have been set up"}. Each line is rounded, so the lines can add up to 0.01 more or less than 100%.{moved ? " When shares are sold, the capital paid up on them moves with the shares; “capital contributed” stays with the person who paid the company." : ""}{r.is_ceo ? " Create or link a login under Shareholders & capital." : ""}</p></>}
      </div>
      <div className="card">
        {sh ? <><div className="reg-cardhead"><h2 style={{ fontSize: 16, margin: 0 }}>Recent share transactions</h2><button className="btn small secondary" onClick={onHistory}>Full history</button></div>
        {r.transactions.slice(0, 5).map((t) => <EntryLine key={t.id} t={t} brief />)}</> : <>
          <div className="reg-cardhead"><h2 style={{ fontSize: 16, margin: 0 }}>Recent capital entries</h2><button className="btn small secondary" onClick={onHistory}>Full history</button></div>
          {r.contributions.length ? r.contributions.slice(0, 5).map((c) => <CapitalLine key={c.id} c={c} shares={false} />) : <p className="muted">None recorded.</p>}</>}
      </div>
    </>
  );
}

function what(t: ShareEntry): ReactNode {
  const s = `${num(t.shares)} share${t.shares === 1 ? "" : "s"}`;
  if (t.kind === "transfer") return <><b>{t.from_name}</b> to <b>{t.to_name}</b>: {s}</>;
  if (t.kind === "correction") return <>Reverses {t.reverses}: {s} back from <b>{t.from_name}</b> to <b>{t.to_name ?? "the company (cancelled)"}</b></>;
  return <><b>{t.to_name}</b>: {s}</>;
}
function EntryLine({ t, action, brief }: { t: ShareEntry; action?: ReactNode; brief?: boolean }) {
  return (
    <div className="list-item reg-entry" style={t.reversed_by ? { opacity: .65 } : undefined}>
      <span><span className={"badge " + (t.kind === "transfer" ? "teal" : t.kind === "correction" ? "bad" : "")}>{KIND[t.kind]}</span> {what(t)}
        <div className="muted" style={{ fontSize: 13 }}>{t.reference} · effective {dateOnly(t.effective_date)} · {t.kind === "transfer" ? (t.amount ? `price between them ${cedi(t.amount)}` : "no price recorded") : t.kind === "correction" ? "" : t.amount ? `${cedi(t.amount)} paid to the company` : "nothing paid"}{t.kind === "correction" ? "" : " · "}document: {[t.document_ref, t.document_title].filter(Boolean).join(" / ") || "none given"}</div>
        {t.note && !brief ? <div className="muted" style={{ fontSize: 13 }}>{t.note}</div> : null}
        <div className="muted" style={{ fontSize: 12 }}>Recorded by {t.recorded_by ?? "unknown"}, {dateTime(t.recorded_at)}</div>
        {t.reversed_by ? <span className="badge bad">corrected by {t.reversed_by}</span> : null}{t.verified_at ? <span className="badge ok" title={`By ${t.verified_by}, ${dateTime(t.verified_at)}`}>verified: {t.verified_ref}</span> : t.kind !== "correction" && !t.reversed_by ? <span className="badge warn">provisional</span> : null}</span>
      {action ? <span>{action}</span> : null}
    </div>);
}

function History({ r, onCorrect }: { r: ShareRegister; onCorrect: (t: ShareEntry) => void }) {
  const [who, setWho] = useState(""); const [kind, setKind] = useState("");
  const list = r.transactions.filter((t) => (!who || t.from_owner === who || t.to_owner === who) && (!kind || t.kind === kind));
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Complete share movement history</h2>
      <p className="muted" style={{ marginTop: 0 }}>Entries are never edited or removed. A mistake is followed by a correction that reverses it, and both stay here.</p>
      <div className="filters"><select aria-label="Shareholder" value={who} onChange={(e) => setWho(e.target.value)}><option value="">All shareholders</option>{r.holders.map((h) => <option key={h.owner_id} value={h.owner_id}>{h.full_name}</option>)}</select>
        <select aria-label="Type" value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All types</option>{(Object.keys(KIND) as EntryKind[]).map((k) => <option key={k} value={k}>{KIND[k]}</option>)}</select></div>
      {list.length ? list.map((t) => <EntryLine key={t.id} t={t} action={(r.can_manage || r.can_prepare) && t.kind !== "correction" && !t.reversed_by ? <button className="btn small secondary" onClick={() => onCorrect(t)}>{r.can_manage ? "Correct" : "Prepare correction"}</button> : null} />) : <p className="muted">No entries match.</p>}
    </div>
  );
}

function Capital({ r, onReverse }: { r: ShareRegister; onReverse: (id: string, text: string) => void }) {
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Capital contributions: {cedi(r.capital)}</h2>
      <p className="muted" style={{ marginTop: 0 }}>Money or items owners put in. Loans are owed back, so they are kept apart and never counted here.</p>
      {r.contributions.length ? r.contributions.map((c) => <CapitalLine key={c.id} c={c} shares={hasShares(r)} action={r.can_manage && c.status !== "reversed" && !c.share_ref ? <button className="btn small secondary" onClick={() => onReverse(c.id, `${c.full_name}, ${cedi(c.amount)}`)}>Reverse</button> : null} />) : <p className="muted">None recorded.</p>}
    </div>
  );
}
function CapitalLine({ c, shares, action }: { c: Contribution; shares: boolean; action?: ReactNode }) {
  const off = c.status === "reversed";
  return <div className="list-item" style={off ? { opacity: .6 } : undefined}><span><b>{c.full_name}</b> · {dateOnly(c.date)} · {c.form === "in_kind" ? "in kind" : "cash"}{shares ? ` · ${c.share_ref ? `for shares (${c.share_ref})` : "no shares issued"}` : ""}
    <div className="muted" style={{ fontSize: 13 }}>{[c.reference ? `ref ${c.reference}` : "no reference", c.details].filter(Boolean).join(" · ")}</div>{off ? <div className="muted" style={{ fontSize: 12 }}>Reversed: {c.reversed_reason}</div> : shares ? null : c.verified_at ? <span className="badge ok">verified: {c.verified_ref}</span> : <span className="badge warn">provisional</span>}</span>
    <span style={{ textAlign: "right" }}><b style={off ? { textDecoration: "line-through" } : undefined}>{cedi(c.amount)}</b>{action ? <div>{action}</div> : null}</span></div>;
}

/* ------------------------------- Company profile ------------------------------- */
function Profile({ r, onEdit, onVerify, onDoc, onError }: { r: ShareRegister; onEdit: () => void; onVerify: () => void; onDoc: () => void; onError: (m: string) => void }) {
  const p = r.profile; const none = <span className="muted">Not provided</span>;
  const rows: [string, ReactNode][] = [["Registered company name", p.registered_name], ["Registration number", p.registration_no], ["Incorporation date", dateOnly(p.incorporated_on)], ["Registered address", p.registered_address], ["Business activities", p.business_activities],
    ["Chief Executive Officer", p.ceo_name], ["Directors", p.directors.join(", ")], ["Company secretary", p.company_secretary], ["Authorised shares", p.authorized_shares != null ? num(p.authorized_shares) : ""], ["Shares in issue", hasShares(r) ? `${num(r.issued)} (from the share register)` : "No shares set up"],
    ["Nominal value per share", p.nominal_value != null ? cedi(p.nominal_value) : ""], ["Where the official records are kept", p.records_reference]];
  const company = r.documents.filter((d) => COMPANY_DOC_KINDS.includes(d.kind)), others = r.documents.filter((d) => !COMPANY_DOC_KINDS.includes(d.kind));
  return (
    <>
      <div className="card">
        <div className="reg-cardhead"><h2 style={{ fontSize: 16, margin: 0 }}>Company details {p.verified_at ? <span className="badge ok">verified</span> : <span className="badge warn">provisional</span>}</h2>
          <span className="row" style={{ gap: 6 }}>{r.is_ceo && !p.verified_at ? <button className="btn small secondary" onClick={onVerify}>Mark as verified</button> : null}{r.can_edit ?? r.can_manage ? <button className="btn small" onClick={onEdit}>Edit profile</button> : null}</span></div>
        <dl className="reg-dl">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || none}</dd></div>)}</dl>
        <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>{p.verified_at ? `Checked against ${p.verified_ref} by ${p.verified_by}, ${dateTime(p.verified_at)}.` : "Not yet checked against official company records."} Last changed by {p.updated_by ?? "unknown"}, {dateTime(p.updated_at)}.</p>
      </div>
      <div className="card">
        <div className="reg-cardhead"><h2 style={{ fontSize: 16, margin: 0 }}>Registration documents and supporting records</h2>{r.can_edit ?? r.can_manage ? <button className="btn small" onClick={onDoc}>Upload document</button> : null}</div>
        {company.length ? <DocumentList items={company} onError={onError} /> : <p className="muted">No company documents uploaded yet.</p>}
        {others.length ? <details><summary>Other shareholder documents ({others.length})</summary><DocumentList items={others} onError={onError} /></details> : null}
      </div>
    </>
  );
}

function ProfileForm({ r, onClose, onDone }: { r: ShareRegister; onClose: () => void; onDone: (m: string) => void }) {
  const [start] = useState(r.profile); // edits are checked against the version that was open, not one that arrived meanwhile
  const [f, setF] = useState({ registered_name: start.registered_name ?? "", registration_no: start.registration_no ?? "", incorporated_on: start.incorporated_on ?? "", registered_address: start.registered_address ?? "", business_activities: start.business_activities ?? "", ceo_name: start.ceo_name ?? "",
    directors: start.directors.join("\n"), company_secretary: start.company_secretary ?? "", authorized_shares: start.authorized_shares?.toString() ?? "", nominal_value: start.nominal_value?.toString() ?? "", records_reference: start.records_reference ?? "" });
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function save() {
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("save_company_profile", { p_business: r.business_id, p_data: { ...f, directors: f.directors.split("\n") }, p_version: start.version });
    setBusy(false); if (error) setErr(error.message); else onDone("Company profile saved.");
  }
  return <Modal title="Edit company profile" onClose={onClose}><ErrorBox msg={err} />
    <p className="muted" style={{ marginTop: 0 }}>Leave anything you cannot confirm empty: it shows as “Not provided”. Saving marks the profile provisional until it is verified again.</p>
    <L t="Registered company name"><input value={f.registered_name} onChange={set("registered_name")} /></L>
    <div className="row"><L t="Registration number"><input value={f.registration_no} onChange={set("registration_no")} /></L><L t="Incorporation date"><input type="date" max={today()} value={f.incorporated_on} onChange={set("incorporated_on")} /></L></div>
    <L t="Registered address"><textarea rows={2} value={f.registered_address} onChange={set("registered_address")} /></L>
    <L t="Business activities"><textarea rows={2} value={f.business_activities} onChange={set("business_activities")} /></L>
    <L t="Chief Executive Officer"><input value={f.ceo_name} onChange={set("ceo_name")} /></L>
    <L t="Directors (one on each line)"><textarea rows={3} value={f.directors} onChange={set("directors")} /></L>
    <L t="Company secretary"><input value={f.company_secretary} onChange={set("company_secretary")} /></L>
    <div className="row"><L t="Authorised shares"><input type="number" min="1" step="1" value={f.authorized_shares} onChange={set("authorized_shares")} /></L><L t="Nominal value per share (GH₵)"><input type="number" min="0" step="0.01" value={f.nominal_value} onChange={set("nominal_value")} /></L></div>
    <L t="Where the official records are kept"><input value={f.records_reference} onChange={set("records_reference")} placeholder="e.g. company file, solicitor's office" /></L>
    <button className="btn block" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save profile"}</button></Modal>;
}
const L = ({ t, children }: { t: string; children: ReactNode }) => <label style={{ minWidth: 0 }}>{t}<div style={{ marginTop: 6, fontWeight: 400 }}>{children}</div></label>;

/* ------------------------------- Recording ------------------------------- */
const TITLES: Record<EntryType, [string, string]> = {
  issue: ["Issue new shares", "The company creates new shares and someone pays for them. Shares in issue go up, so everyone else's percentage goes down a little."],
  allotment: ["Record an allotment", "New shares given to a named person under a company decision, whether paid for or not. Shares in issue go up."],
  transfer: ["Transfer or sell shares", "Existing shares move from one person to another. Shares in issue stay the same."],
};
/** What the holdings will be after the entry (the database works it out again when saving). */
export function preview(holders: Pick<Holder, "owner_id" | "full_name" | "shares">[], issued: number, kind: EntryType, from: string, to: string, newName: string, n: number) {
  const total = kind === "transfer" ? issued : issued + n;
  const rows = holders.map((h) => ({ name: h.full_name, before: h.shares, after: h.shares + (h.owner_id === to ? n : 0) - (kind === "transfer" && h.owner_id === from ? n : 0) }));
  if (to === "new") rows.push({ name: newName.trim() || "New shareholder", before: 0, after: n });
  return { total, rows: rows.filter((x) => x.before || x.after).map((x) => ({ ...x, pctBefore: issued ? x.before / issued : 0, pctAfter: total ? x.after / total : 0 })) };
}

function PreviewTable({ pv, issued, lead }: { pv: ReturnType<typeof preview>; issued: number; lead: string }) {
  return <div className="reg-preview"><b>{lead}: {num(pv.total)} shares in issue{pv.total === issued ? " (no change)" : ` (now ${num(issued)})`}</b>
    <table className="data"><tbody>{pv.rows.map((x) => <tr key={x.name}><td>{x.name}</td><td className="num">{num(x.before)}{x.after !== x.before ? ` → ${num(x.after)}` : ""}</td><td className="num">{pct2(x.pctBefore)}{pct2(x.pctAfter) !== pct2(x.pctBefore) ? ` → ${pct2(x.pctAfter)}` : ""}</td></tr>)}</tbody></table></div>;
}

function EntryForm({ r, kind, onClose, onDone }: { r: ShareRegister; kind: EntryType; onClose: () => void; onDone: (m: string) => void }) {
  const hs = current(r); const par = r.profile.nominal_value; const prep = !!r.can_prepare;
  const [from, setFrom] = useState(""); const [to, setTo] = useState(""); const [name, setName] = useState(""); const [n, setN] = useState(""); const [amt, setAmt] = useState(""); const [touched, setTouched] = useState(false);
  const [form, setForm] = useState("cash"); const [eff, setEff] = useState(today()); const [ref, setRef] = useState(""); const [docId, setDocId] = useState(""); const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  // Same details = same key, so a double tap or a retry after a lost connection is saved once.
  const key = useMemo(newKey, [from, to, name, n, amt, form, eff, ref, docId, note]);
  const shares = +n; const okN = /^\d+$/.test(n) && shares > 0; const seller = hs.find((h) => h.owner_id === from);
  const tooMany = kind === "transfer" && seller && okN && shares > seller.shares;
  const setShares = (v: string) => { setN(v); if (kind === "issue" && !touched && par) setAmt(/^\d+$/.test(v) ? String(Math.round(+v * par * 100) / 100) : ""); };
  const pv = okN && to && !tooMany && (kind !== "transfer" || from) ? preview(r.holders, r.issued, kind, from, to, name, shares) : null;
  async function save() {
    setErr(null);
    if (kind === "transfer" && !from) return setErr("Choose who is transferring the shares.");
    if (!to) return setErr("Choose who receives the shares.");
    if (to === "new" && name.trim().length < 3) return setErr("Enter the new shareholder's full name.");
    if (!okN) return setErr("Enter a whole number of shares, 1 or more.");
    if (tooMany) return setErr(`${seller!.full_name} holds ${num(seller!.shares)} shares.`);
    if (kind === "issue" && amt.trim() === "") return setErr("Enter the amount paid to the company, or 0.");
    setBusy(true);
    const entry = { p_business: r.business_id, p_kind: kind, p_from: kind === "transfer" ? from : null, p_to: to === "new" ? null : to, p_new_name: to === "new" ? name : null, p_shares: shares, p_effective: eff, p_amount: +amt || 0, p_form: form, p_doc_ref: ref, p_doc_id: docId || null, p_note: note, p_key: key };
    const { data, error } = prep ? await supabase.rpc("prepare_share_change", { ...entry, p_corrects: null }) : await supabase.rpc("record_share_entry", entry);
    setBusy(false); if (error) setErr(error.message); else if (prep) onDone("Sent to the CEO for approval. The register has not changed yet."); else onDone(`Saved as ${data as string}. Everyone's shares and percentages are updated.`);
  }
  return <Modal title={TITLES[kind][0]} onClose={onClose}><p className="muted" style={{ marginTop: 0 }}>{TITLES[kind][1]}</p>
    {kind === "transfer" ? <L t="From (seller)"><select value={from} onChange={(e) => { setFrom(e.target.value); if (e.target.value === to) setTo(""); }}><option value="">Choose…</option>{hs.map((h) => <option key={h.owner_id} value={h.owner_id}>{h.full_name} ({num(h.shares)} shares)</option>)}</select></L> : null}
    <L t={kind === "transfer" ? "To (buyer)" : "Shares go to"}><select value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{r.holders.filter((h) => kind !== "transfer" || h.owner_id !== from).map((h) => <option key={h.owner_id} value={h.owner_id}>{h.full_name}</option>)}<option value="new">+ New shareholder</option></select></L>
    {to === "new" ? <L t="New shareholder's full name"><input value={name} onChange={(e) => setName(e.target.value)} /></L> : null}
    <div className="row"><L t="Number of shares"><input type="number" inputMode="numeric" min="1" step="1" max={seller?.shares} value={n} onChange={(e) => setShares(e.target.value)} /></L><L t="Effective date"><input type="date" max={today()} value={eff} onChange={(e) => setEff(e.target.value)} /></L></div>
    {tooMany ? <div className="alert error">{seller!.full_name} holds {num(seller!.shares)} shares.</div> : null}
    <div className="row"><L t={kind === "transfer" ? "Price between them (GH₵, optional)" : "Paid to the company (GH₵)"}><input type="number" min="0" step="0.01" value={amt} onChange={(e) => { setAmt(e.target.value); setTouched(true); }} /></L>
      {kind !== "transfer" ? <L t="Paid in"><select value={form} onChange={(e) => setForm(e.target.value)}><option value="cash">Cash, bank or MoMo</option><option value="in_kind">In kind (item or work)</option></select></L> : null}</div>
    <L t="Document reference"><input value={ref} onChange={(e) => setRef(e.target.value)} placeholder={kind === "transfer" ? "e.g. transfer form no. 3" : "e.g. board resolution 2026/04"} /></L>
    {r.documents.length ? <L t="Uploaded document (optional)"><select value={docId} onChange={(e) => setDocId(e.target.value)}><option value="">None</option>{r.documents.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</select></L> : null}
    <L t="Note (shareholders can read it)"><input value={note} onChange={(e) => setNote(e.target.value)} /></L>
    {pv ? <PreviewTable pv={pv} issued={r.issued} lead={prep ? "If the CEO approves" : "After this entry"} /> : null}
    <ErrorBox msg={err} />
    <button className="btn block" disabled={busy || !!tooMany} onClick={() => void save()}>{prep ? (busy ? "Sending…" : "Send to the CEO for approval") : busy ? "Saving…" : "Save to the register"}</button>
    <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>{kind === "transfer" ? "The price is between the two people; it is not company income or capital." : "The amount is recorded as share capital. If it was lent, not paid for shares, record it under Debtors & creditors instead."} {prep ? "You can withdraw it until the CEO decides." : "A saved entry cannot be edited, only corrected."}</p></Modal>;
}

function CapitalForm({ r, onClose, onDone }: { r: ShareRegister; onClose: () => void; onDone: (m: string) => void }) {
  const [ow, setOw] = useState(""); const [a, setA] = useState(""); const [d, setD] = useState(today()); const [form, setForm] = useState("cash"); const [ref, setRef] = useState(""); const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const key = useMemo(newKey, [ow, a, d, form, ref, note]); const sh = hasShares(r); const noCeo = r.is_ceo && !r.holders.some((h) => h.is_ceo);
  async function save() {
    setErr(null); if (!ow) return setErr("Choose the shareholder."); if (!(+a > 0)) return setErr("Enter the amount.");
    setBusy(true);
    const entry = { p_business: r.business_id, p_amount: +a, p_date: d, p_form: form, p_doc_ref: ref, p_note: note, p_key: key };
    const { error } = ow === "ceo" ? await supabase.rpc("record_ceo_capital", entry) : await supabase.rpc("record_capital_contribution", { ...entry, p_owner: ow });
    setBusy(false); if (error) setErr(error.message); else onDone(sh ? "Capital contribution recorded. Shares and percentages have not changed." : "Capital contribution recorded. Everyone's percentage is updated.");
  }
  return <Modal title={sh ? "Add capital without shares" : "Add capital"} onClose={onClose}><p className="muted" style={{ marginTop: 0 }}>{sh ? "For money an owner puts in without receiving new shares. If they receive shares, use “Issue new shares”." : "For money or items an owner puts in. Ownership follows capital, so every owner's percentage is worked out again."} If it must be paid back, it is a loan: record it under Debtors &amp; creditors.</p>
    <L t={sh ? "Shareholder" : "Owner"}><select value={ow} onChange={(e) => setOw(e.target.value)}><option value="">Choose…</option>{noCeo ? <option value="ceo">{r.profile.ceo_name ?? "CEO"} (CEO)</option> : null}{r.holders.map((h) => <option key={h.owner_id} value={h.owner_id}>{h.full_name}</option>)}</select></L>
    <div className="row"><L t="Amount (GH₵)"><input type="number" min="0" step="0.01" value={a} onChange={(e) => setA(e.target.value)} /></L><L t="Date"><input type="date" max={today()} value={d} onChange={(e) => setD(e.target.value)} /></L></div>
    <L t="Paid in"><select value={form} onChange={(e) => setForm(e.target.value)}><option value="cash">Cash, bank or MoMo</option><option value="in_kind">In kind (item or work)</option></select></L>
    <L t="Document reference"><input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="receipt, MoMo or bank reference" /></L><L t="Note"><input value={note} onChange={(e) => setNote(e.target.value)} /></L>
    <ErrorBox msg={err} /><button className="btn block" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save contribution"}</button></Modal>;
}

function CorrectForm({ r, t, onClose, onDone }: { r: ShareRegister; t: ShareEntry; onClose: () => void; onDone: (m: string) => void }) {
  const [why, setWhy] = useState(""); const [ref, setRef] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [key] = useState(newKey); const prep = !!r.can_prepare;
  async function save() {
    setErr(null); if (why.trim().length < 5) return setErr("Give the reason for the correction."); setBusy(true);
    const { data, error } = prep ? await supabase.rpc("prepare_share_change", { p_business: r.business_id, p_kind: "correction", p_from: null, p_to: null, p_new_name: null, p_shares: null, p_effective: null, p_amount: null, p_form: null, p_doc_ref: ref, p_doc_id: null, p_note: why, p_corrects: t.id, p_key: key })
      : await supabase.rpc("correct_share_entry", { p_id: t.id, p_reason: why, p_doc_ref: ref, p_key: key });
    setBusy(false); if (error) setErr(error.message); else if (prep) onDone(`The correction of ${t.reference} was sent to the CEO for approval.`); else onDone(`${t.reference} was corrected by ${data as string}. If it should be replaced, record the right entry now.`);
  }
  return <Modal title={`Correct ${t.reference}`} onClose={onClose}><p style={{ marginTop: 0 }}>{what(t)}, effective {dateOnly(t.effective_date)}.</p>
    <p className="muted">{prep ? "If the CEO approves, this" : "This"} adds a line that reverses the entry from the same date{t.kind !== "transfer" && t.amount ? `, and reverses the ${cedi(t.amount)} of capital paid for it` : ""}. The original stays in the history. Then record the right entry, if there is one.</p>
    <L t="Reason (stays on the register)"><textarea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></L><L t="Document reference"><input value={ref} onChange={(e) => setRef(e.target.value)} /></L>
    <ErrorBox msg={err} /><button className="btn block danger" disabled={busy} onClick={() => void save()}>{prep ? (busy ? "Sending…" : "Send to the CEO for approval") : busy ? "Saving…" : "Record the correction"}</button></Modal>;
}

/* ------------------------------- Prepared by the Company Secretary, decided by the CEO ------------------------------- */
const R_STATUS: Record<ShareRequest["status"], [string, string]> = { pending: ["warn", "waiting for the CEO"], approved: ["ok", "approved"], rejected: ["bad", "rejected"], withdrawn: ["", "withdrawn"] };
function asked(q: ShareRequest): ReactNode {
  const s = `${num(q.shares)} share${q.shares === 1 ? "" : "s"}`;
  if (q.kind === "correction") return <>Reverse {q.corrects}: {s} back from <b>{q.from_name}</b> to <b>{q.to_name ?? "the company (cancelled)"}</b></>;
  if (q.kind === "transfer") return <><b>{q.from_name}</b> to <b>{q.to_name}</b>: {s}</>;
  return <><b>{q.to_name}</b>{q.to_owner ? "" : " (new shareholder)"}: {s}</>;
}
const askedDetail = (q: ShareRequest) => [`effective ${dateOnly(q.effective_date)}`, q.kind === "correction" ? "" : q.kind === "transfer" ? (q.amount ? `price between them ${cedi(q.amount)}` : "no price given") : q.amount ? `${cedi(q.amount)} paid to the company${q.form === "in_kind" ? " in kind" : ""}` : "nothing paid",
  `document: ${[q.document_ref, q.document_title].filter(Boolean).join(" / ") || "none given"}`].filter(Boolean).join(" · ");

function Requests({ r, onDecide, onWithdraw }: { r: ShareRegister; onDecide: (q: ShareRequest, approve: boolean) => void; onWithdraw: (q: ShareRequest) => void }) {
  const all = r.requests ?? []; const wait = all.filter((q) => q.status === "pending"), past = all.filter((q) => q.status !== "pending");
  if (!all.length) return null;
  const line = (q: ShareRequest) => <div key={q.id} className="list-item reg-entry"><span><span className={"badge " + (q.kind === "transfer" ? "teal" : q.kind === "correction" ? "bad" : "")}>{KIND[q.kind]}</span> {asked(q)}
    <div className="muted" style={{ fontSize: 13 }}>{askedDetail(q)}</div>{q.note ? <div className="muted" style={{ fontSize: 13 }}>{q.note}</div> : null}
    <div className="muted" style={{ fontSize: 12 }}>Prepared by {q.prepared_by}, {dateTime(q.prepared_at)}</div>
    {q.status === "pending" ? null : <><span className={"badge " + R_STATUS[q.status][0]}>{R_STATUS[q.status][1]}{q.entry ? ` as ${q.entry}` : ""}</span>{q.decision_note ? <span className="muted" style={{ fontSize: 13 }}> {q.decision_note}</span> : null}</>}</span>
    {q.status !== "pending" ? null : r.is_ceo ? <span className="row" style={{ gap: 6, flex: "0 0 auto" }}><button className="btn small" onClick={() => onDecide(q, true)}>Approve</button><button className="btn small secondary" onClick={() => onDecide(q, false)}>Reject</button></span>
      : q.mine && r.can_prepare ? <button className="btn small secondary" onClick={() => onWithdraw(q)}>Withdraw</button> : null}</div>;
  return <div className="card"><h2 style={{ fontSize: 16, marginTop: 0 }}>{r.is_ceo ? "Share changes waiting for your approval" : "Share changes waiting for the CEO"} ({wait.length})</h2>
    {wait.length ? <><p className="muted" style={{ marginTop: 0 }}>Not on the register yet. Other shareholders cannot see these.</p>{wait.map(line)}</> : <p className="muted">Nothing waiting.</p>}
    {past.length ? <details><summary>Earlier decisions ({past.length})</summary>{past.map(line)}</details> : null}</div>;
}

function DecideForm({ r, q, approve, onClose, onDone }: { r: ShareRegister; q: ShareRequest; approve: boolean; onClose: () => void; onDone: (m: string) => void }) {
  const [note, setNote] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const pv = q.kind === "correction" ? null : preview(r.holders, r.issued, q.kind, q.from_owner ?? "", q.to_owner ?? "new", q.to_name ?? "", q.shares);
  async function save() {
    setErr(null); if (!approve && !note.trim()) return setErr("Tell the secretary why it is rejected."); setBusy(true);
    const { data, error } = await supabase.rpc("review_share_change", { p_id: q.id, p_approve: approve, p_note: note });
    setBusy(false); if (error) setErr(error.message); else onDone(approve ? `Approved and saved as ${data as string}. Everyone's shares and percentages are updated.` : `Rejected. ${q.prepared_by} can see your reason.`);
  }
  return <Modal title={approve ? "Approve this share change" : "Reject this share change"} onClose={onClose}><p style={{ marginTop: 0 }}><b>{KIND[q.kind]}.</b> {asked(q)}</p>
    <p className="muted">{askedDetail(q)}. Prepared by {q.prepared_by}.{q.note ? ` “${q.note}”` : ""}</p>
    {approve && pv ? <PreviewTable pv={pv} issued={r.issued} lead="After you approve" /> : null}
    <L t={approve ? "Note to the secretary (optional)" : "Reason (the secretary sees it)"}><input value={note} onChange={(e) => setNote(e.target.value)} /></L>
    <ErrorBox msg={err} /><button className={"btn block" + (approve ? "" : " danger")} disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : approve ? "Approve and save to the register" : "Reject"}</button>
    {approve ? <p className="muted" style={{ fontSize: 13, marginBottom: 0 }}>A saved entry cannot be edited, only corrected.</p> : null}</Modal>;
}

function WithdrawForm({ q, onClose, onDone }: { q: ShareRequest; onClose: () => void; onDone: (m: string) => void }) {
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); const { error } = await supabase.rpc("withdraw_share_change", { p_id: q.id });
    setBusy(false); if (error) setErr(error.message); else onDone("Withdrawn. The CEO will not be asked to approve it.");
  }
  return <Modal title="Withdraw this share change" onClose={onClose}><p style={{ marginTop: 0 }}>{asked(q)}</p><p className="muted">The register has not changed. You can prepare a new one afterwards.</p><ErrorBox msg={err} /><button className="btn block danger" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Withdraw"}</button></Modal>;
}

function ReverseForm({ item, onClose, onDone }: { item: { id: string; text: string }; onClose: () => void; onDone: (m: string) => void }) {
  const [why, setWhy] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function save() {
    setErr(null); if (!why.trim()) return setErr("Give the reason."); setBusy(true);
    const { error } = await supabase.rpc("reverse_owner_entry", { p_table: "owner_capital", p_id: item.id, p_reason: why.trim() });
    setBusy(false); if (error) setErr(error.message); else onDone("The contribution was reversed. It stays on record.");
  }
  return <Modal title="Reverse a capital contribution" onClose={onClose}><p style={{ marginTop: 0 }}>{item.text}</p><L t="Reason (stays on record)"><textarea rows={2} value={why} onChange={(e) => setWhy(e.target.value)} /></L><ErrorBox msg={err} /><button className="btn block danger" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Reverse"}</button></Modal>;
}

function VerifyForm({ r, scope, onClose, onDone }: { r: ShareRegister; scope: "profile" | "register"; onClose: () => void; onDone: (m: string) => void }) {
  const [seen] = useState(r); // only what was on screen when the form opened is verified
  const [ref, setRef] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const sh = hasShares(seen); const list = sh ? liveEntries(seen).filter((t) => !t.verified_at).map((t) => ({ id: t.id, text: <>{t.reference}: {what(t)}, {dateOnly(t.effective_date)}</> }))
    : liveCapital(seen).filter((c) => !c.verified_at).map((c) => ({ id: c.id, text: <><b>{c.full_name}</b>: {cedi(c.amount)}, {dateOnly(c.date)}</> }));
  async function save() {
    setErr(null); if (ref.trim().length < 3) return setErr("Say which official record you checked against."); setBusy(true);
    const { error } = await supabase.rpc("verify_company_records", { p_business: seen.business_id, p_scope: scope, p_reference: ref, p_upto: scope === "profile" ? seen.profile.version : sh ? Math.max(...seen.transactions.map((t) => t.entry_no)) : seen.version });
    setBusy(false); if (error) setErr(error.message); else onDone(scope === "profile" ? "Company profile marked as verified." : sh ? "Share entries marked as verified." : "Capital entries marked as verified.");
  }
  return <Modal title={scope === "profile" ? "Verify the company profile" : sh ? "Verify the share entries" : "Verify the capital entries"} onClose={onClose}>
    <p style={{ marginTop: 0 }}>Only do this after comparing {scope === "profile" ? "every detail" : sh ? "each entry, its shares and its date" : "each entry, its amount and its date"} with an official company record. It cannot be undone{scope === "profile" ? ", but editing the profile makes it provisional again" : ""}.</p>
    {scope === "register" ? <ul style={{ paddingLeft: 18 }}>{list.map((t) => <li key={t.id}>{t.text}</li>)}</ul> : null}
    <L t="Official record you checked"><input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. certificate of incorporation, register of members" /></L>
    <ErrorBox msg={err} /><button className="btn block" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "I have checked them: mark as verified"}</button></Modal>;
}

/** CEO only: opens the share register of a business that has none, from the numbers the CEO enters. */
function SetupForm({ r, onClose, onDone }: { r: ShareRegister; onClose: () => void; onDone: (m: string) => void }) {
  const owners = r.holders.some((h) => h.is_ceo) ? r.holders : [{ owner_id: "ceo", full_name: r.profile.ceo_name ?? "CEO", pct: 0, contributed: 0 }, ...r.holders];
  const [n, setN] = useState<Record<string, string>>({}); const [par, setPar] = useState(""); const [eff, setEff] = useState(""); const [ref, setRef] = useState(""); const [sure, setSure] = useState(false);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const good = (v?: string) => !!v && /^\d+$/.test(v) && +v > 0; const all = owners.every((o) => good(n[o.owner_id])); const total = owners.reduce((t, o) => t + (good(n[o.owner_id]) ? +n[o.owner_id] : 0), 0);
  async function save() {
    setErr(null); if (!all) return setErr("Enter a whole number of shares, 1 or more, for every owner."); if (!eff) return setErr("Enter the date the shares were issued."); if (!sure) return setErr("Tick the box to confirm.");
    setBusy(true);
    const { error } = await supabase.rpc("start_share_register", { p_business: r.business_id, p_lines: owners.map((o) => (o.owner_id === "ceo" ? { ceo: true, shares: +n.ceo } : { owner_id: o.owner_id, shares: +n[o.owner_id] })), p_nominal: par ? +par : null, p_effective: eff, p_doc_ref: ref });
    setBusy(false); if (error) setErr(error.message); else onDone(`Shares are set up: ${num(total)} in issue. You can now record issues and transfers.`);
  }
  return <Modal title={`Set up shares for ${titleOf(r)}`} onClose={onClose}><p className="muted" style={{ marginTop: 0 }}>Only do this if {titleOf(r)} is a company with shares. Copy the numbers from its official documents. After this, ownership follows shares instead of capital.</p>
    <table className="data"><thead><tr><th>Owner</th><th className="num">Capital</th><th className="num">Shares</th><th className="num">Ownership</th></tr></thead><tbody>{owners.map((o) => <tr key={o.owner_id}><td>{o.full_name}</td><td className="num">{cedi(o.contributed)}</td>
      <td className="num"><input type="number" inputMode="numeric" min="1" step="1" style={{ width: 100, textAlign: "right" }} aria-label={`Shares of ${o.full_name}`} value={n[o.owner_id] ?? ""} onChange={(e) => setN({ ...n, [o.owner_id]: e.target.value })} /></td>
      <td className="num">{pct2(o.pct)}{all ? ` → ${pct2(+n[o.owner_id] / total)}` : ""}</td></tr>)}<tr><td><b>Total</b></td><td className="num"><b>{cedi(r.capital)}</b></td><td className="num"><b>{num(total)}</b></td><td /></tr></tbody></table>
    <div className="row"><L t="Date the shares were issued"><input type="date" max={today()} value={eff} onChange={(e) => setEff(e.target.value)} /></L><L t="Nominal value per share (GH₵, if any)"><input type="number" min="0" step="0.01" value={par} onChange={(e) => setPar(e.target.value)} /></L></div>
    <L t="Document reference"><input value={ref} onChange={(e) => setRef(e.target.value)} placeholder="e.g. company regulations, form 3" /></L>
    <label style={{ display: "flex", gap: 8, alignItems: "flex-start", marginTop: 12 }}><input type="checkbox" style={{ width: "auto" }} checked={sure} onChange={(e) => setSure(e.target.checked)} /><span>I checked these numbers. Future profit sharing and value per share will follow them, and this cannot be switched back.</span></label>
    <ErrorBox msg={err} /><button className="btn block" disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Set up shares"}</button></Modal>;
}

/* ------------------------------- Who can manage (CEO only) ------------------------------- */
interface Account { user_id: string; full_name: string; account: string; is_admin: boolean; is_accountant: boolean }
function Access({ businessId }: { businessId: string }) {
  const [list, setList] = useState<Account[] | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [pick, setPick] = useState("");
  const load = async () => { const { data, error } = await supabase.rpc("share_admin_accounts", { p_business: businessId }); if (error) setErr(error.message); else setList((data ?? []) as Account[]); };
  useEffect(() => { void load(); }, [businessId]);
  async function set(u: Account, on: boolean) {
    if (!confirm(on ? `Let ${u.full_name} record issues, transfers, corrections and profile changes for this company? You will be told about each entry.${u.is_accountant ? " This account is currently view-only by your earlier decision." : ""}` : `Remove ${u.full_name}'s management access?`)) return;
    setBusy(true); setErr(null);
    const { error } = await supabase.rpc("set_share_admin", { p_business: businessId, p_user: u.user_id, p_on: on });
    setBusy(false); setPick(""); if (error) setErr(error.message); await load();
  }
  const admins = (list ?? []).filter((x) => x.is_admin), rest = (list ?? []).filter((x) => !x.is_admin); const chosen = rest.find((x) => x.user_id === pick);
  return (
    <div className="card">
      <h2 style={{ fontSize: 16, marginTop: 0 }}>Authorised company administrators</h2>
      <p className="muted" style={{ marginTop: 0 }}>You always have full access. Anyone you add here can keep the profile and register, but only you can mark records as verified or add administrators. The Company Secretary is different: they prepare share changes for your approval, and you switch that on under Shareholders &amp; capital, Edit. Signed-in shareholders can read; other staff see nothing.</p>
      <ErrorBox msg={err} />
      {!list ? <p className="muted">Loading…</p> : <>{admins.length ? admins.map((a) => <div key={a.user_id} className="list-item"><span><b>{a.full_name}</b> <span className="muted">· {a.account}</span></span><button className="btn small secondary" disabled={busy} onClick={() => void set(a, false)}>Remove</button></div>) : <p>Nobody else can manage the register.</p>}
        <div className="row" style={{ marginTop: 10 }}><select aria-label="Account to authorise" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Choose an account…</option>{rest.map((a) => <option key={a.user_id} value={a.user_id}>{a.full_name} · {a.account}{a.is_accountant ? " · Chief Accountant (view-only)" : ""}</option>)}</select>
          <button className="btn small" style={{ flex: "0 0 auto" }} disabled={busy || !chosen} onClick={() => chosen && void set(chosen, true)}>Authorise</button></div></>}
    </div>
  );
}
