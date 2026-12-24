// The live company profile and ownership register of a business. With shares set up (PATH) it is a share register;
// without shares (LeoPrints, LeoNet Wifi, Ahema Aqua) ownership follows the capital each owner put in.
// Everything comes from one database call (share_register), so all figures on a screen or report belong to the same moment.
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import type { ShDoc } from "./portal";

export type EntryKind = "opening" | "issue" | "allotment" | "transfer" | "correction";
export interface CompanyProfile { registered_name: string | null; registration_no: string | null; incorporated_on: string | null; registered_address: string | null; business_activities: string | null;
  ceo_name: string | null; directors: string[]; company_secretary: string | null; authorized_shares: number | null; nominal_value: number | null; records_reference: string | null;
  version: number; updated_at: string; updated_by: string | null; verified_at: string | null; verified_by: string | null; verified_ref: string | null }
export interface Holder { owner_id: string; full_name: string; is_ceo: boolean; is_me: boolean; shares: number; pct: number; contributed: number; paid_up: number; since: string | null; account: string | null }
export interface ShareEntry { id: string; entry_no: number; reference: string; kind: EntryKind; from_owner: string | null; from_name: string | null; to_owner: string | null; to_name: string | null; shares: number; amount: number; paid_up: number;
  effective_date: string; document_ref: string | null; document_id: string | null; document_title: string | null; note: string | null; reverses: string | null; reversed_by: string | null;
  recorded_by: string | null; recorded_at: string; verified_at: string | null; verified_by: string | null; verified_ref: string | null }
export interface Contribution { id: string; owner_id: string; full_name: string; date: string; amount: number; form: string; details: string | null; reference: string | null; status: string; reversed_reason: string | null; share_ref: string | null;
  verified_at?: string | null; verified_by?: string | null; verified_ref?: string | null }
/** A share change the Company Secretary prepared. It is not on the register until the CEO approves it. */
export interface ShareRequest { id: string; kind: Exclude<EntryKind, "opening">; from_owner: string | null; from_name: string | null; to_owner: string | null; to_name: string | null; shares: number; amount: number; form: string; effective_date: string;
  document_ref: string | null; document_title: string | null; note: string | null; corrects: string | null; status: "pending" | "approved" | "rejected" | "withdrawn"; prepared_by: string; prepared_at: string; mine: boolean;
  decided_by: string | null; decided_at: string | null; decision_note: string | null; entry: string | null }
/** can_manage: records entries directly. can_edit: company profile and documents. can_prepare: the Company Secretary, whose share changes wait for the CEO. */
export interface ShareRegister { can_edit?: boolean; can_prepare?: boolean; requests?: ShareRequest[]; business_id: string; business_name?: string; basis?: "shares" | "capital" | "stated"; brand_group: string; can_manage: boolean; is_ceo: boolean; generated_at: string; version: number; profile: CompanyProfile; issued: number; capital: number;
  holders: Holder[]; transactions: ShareEntry[]; contributions: Contribution[]; documents: ShDoc[] }
export interface MyRegister { business_id: string; name: string; can_manage: boolean }

export const KIND: Record<EntryKind, string> = { opening: "Opening holding", issue: "New issue", allotment: "Allotment", transfer: "Transfer", correction: "Correction" };
export const COMPANY_DOC_KINDS = ["registration", "constitution", "share_document"];
/** What the Company Secretary may upload (the database allows only these). */
export const SECRETARY_DOC_KINDS = [...COMPANY_DOC_KINDS, "minutes", "resolution"];
export const pct2 = (x: number) => (x * 100).toFixed(2) + "%";
export const num = (n: number) => Number(n).toLocaleString("en-GB");

/** Lines that still count: not a correction, and not corrected by one. */
export const liveEntries = (r: ShareRegister) => r.transactions.filter((t) => t.kind !== "correction" && !t.reversed_by);
export const hasShares = (r: ShareRegister) => (r.basis ?? "shares") === "shares";
export const titleOf = (r: ShareRegister) => r.profile.registered_name || r.business_name || "Company";
export const liveCapital = (r: ShareRegister) => r.contributions.filter((c) => c.status !== "reversed");
/** Entries not yet checked against official records: share entries, or capital entries when there are no shares. */
export const unverified = (r: ShareRegister) => (hasShares(r) ? liveEntries(r) : liveCapital(r)).filter((t) => !t.verified_at).length;
export const isProvisional = (r: ShareRegister) => unverified(r) > 0 || !r.profile.verified_at;
export const current = (r: ShareRegister) => r.holders.filter((h) => (hasShares(r) ? h.shares > 0 : h.pct > 0));

export async function fetchRegister(businessId: string): Promise<ShareRegister> {
  const { data, error } = await supabase.rpc("share_register", { p_business: businessId });
  if (error) throw new Error(error.message);
  if (!data) throw new Error("The share register could not be read.");
  return data as ShareRegister;
}

const POLL_MS = 30_000;
let channelNo = 0;
/** The register, kept up to date: a change on any device arrives at once over a live connection, and the page also
 *  checks every 30 seconds and when it comes back into view, in case the connection dropped. */
export function useShareRegister(businessId: string | null | undefined) {
  const [data, setData] = useState<ShareRegister | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [live, setLive] = useState(false);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!businessId) return;
    const n = ++seq.current;
    try { const r = await fetchRegister(businessId); if (n === seq.current) { setData(r); setErr(null); } }
    catch (e) {
      if (n !== seq.current) return;
      const m = (e as Error).message; setErr(m);
      if (/do not have access/i.test(m)) setData(null); // access was removed while the page was open
    }
  }, [businessId]);
  useEffect(() => {
    setData(null); setErr(null); setLive(false);
    if (!businessId) return;
    void reload();
    const ch = supabase.channel(`share-register-${businessId}-${++channelNo}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "share_register_state", filter: `business_id=eq.${businessId}` }, () => void reload())
      .subscribe((s) => { setLive(s === "SUBSCRIBED"); if (s === "SUBSCRIBED") void reload(); });
    const look = () => { if (document.visibilityState === "visible") void reload(); };
    const t = window.setInterval(look, POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => { seq.current++; clearInterval(t); document.removeEventListener("visibilitychange", look); void supabase.removeChannel(ch); };
  }, [businessId, reload]);
  return { data, err, live, reload };
}

/** Which registers this account may open (empty for ordinary staff). */
export function useMyRegisters(userId: string | null | undefined) {
  const [list, setList] = useState<MyRegister[] | null>(null);
  useEffect(() => { setList(null); if (userId) void supabase.rpc("my_share_registers").then(({ data }) => setList((data ?? []) as MyRegister[])); }, [userId]);
  return list;
}
