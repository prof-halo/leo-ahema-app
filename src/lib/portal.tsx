// Shareholder portal pieces shared by the CEO pages and the shareholder app:
// announcements and meeting papers, the document repository, and the activity log helper.
import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import { dateOnly } from "./format";

export interface Announcement { id: string; business_id: string; kind: string; title: string; body: string | null; meeting_at: string | null; created_at: string; withdrawn_at: string | null; withdrawn_reason: string | null }
export interface ShDoc { id: string; business_id: string; kind: string; title: string; period_label: string | null; file_path: string; file_name: string | null; mime: string | null; size_bytes: number | null; uploaded_at: string; withdrawn_at: string | null; withdrawn_reason: string | null }

export const ANN_KIND: Record<string, string> = { update: "Business update", expansion: "Expansion plan", investment: "Investment opportunity", financial: "Financial update", meeting_notice: "Meeting notice", agenda: "Meeting agenda", minutes: "Minutes", resolution: "Resolution" };
export const DOC_KIND: Record<string, string> = { annual_report: "Annual report", financial_statement: "Financial statement", business_plan: "Business plan", investment_proposal: "Investment proposal", shareholder_agreement: "Shareholder agreement", minutes: "Minutes", resolution: "Resolution", registration: "Company registration", constitution: "Constitution or regulations", share_document: "Share certificate, transfer or allotment", other: "Other" };

/** Records a shareholder's view or download (does nothing for the CEO). */
export const logEvent = (businessId: string | null | undefined, action: "view" | "download", detail: string) =>
  void supabase.rpc("log_shareholder_event", { p_business: businessId ?? null, p_action: action, p_detail: detail.slice(0, 300) });

export function usePortal(businessId: string | null | undefined) {
  const [ann, setAnn] = useState<Announcement[] | null>(null);
  const [docs, setDocs] = useState<ShDoc[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  async function load() {
    if (!businessId) return;
    const [a, d] = await Promise.all([
      supabase.from("shareholder_announcements").select("*").eq("business_id", businessId).order("created_at", { ascending: false }),
      supabase.from("shareholder_documents").select("*").eq("business_id", businessId).order("uploaded_at", { ascending: false }),
    ]);
    setErr(a.error?.message ?? d.error?.message ?? null);
    setAnn((a.data ?? []) as Announcement[]); setDocs((d.data ?? []) as ShDoc[]);
  }
  useEffect(() => { setAnn(null); setDocs(null); void load(); }, [businessId]);
  return { ann, docs, err, reload: load };
}

export async function openDoc(doc: ShDoc) {
  const { data, error } = await supabase.storage.from("shareholder-docs").createSignedUrl(doc.file_path, 120, { download: doc.file_name ?? true });
  if (error || !data) throw new Error(error?.message ?? "Could not open the document.");
  logEvent(doc.business_id, "download", `Document: ${doc.title}`);
  window.open(data.signedUrl, "_blank", "noopener");
}

const size = (b: number | null) => (b == null ? "" : b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const when = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Accra" });

export function AnnouncementList({ items, actions }: { items: Announcement[]; actions?: (a: Announcement) => React.ReactNode }) {
  if (!items.length) return <p className="muted">No announcements yet.</p>;
  return <>{items.map((a) => (
    <div key={a.id} className="card" style={a.withdrawn_at ? { opacity: .55 } : undefined}>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <div><span className="badge">{ANN_KIND[a.kind] ?? a.kind}</span> <b>{a.title}</b></div>
        <small className="muted">{dateOnly(a.created_at.slice(0, 10))}</small>
      </div>
      {a.meeting_at ? <div style={{ marginTop: 4 }}><b>Meeting:</b> {when(a.meeting_at)} (Accra time)</div> : null}
      {a.body ? <p style={{ whiteSpace: "pre-wrap", marginBottom: 0 }}>{a.body}</p> : null}
      {a.withdrawn_at ? <div className="muted" style={{ fontSize: 12 }}>Withdrawn {dateOnly(a.withdrawn_at.slice(0, 10))}{a.withdrawn_reason ? `: ${a.withdrawn_reason}` : ""}</div> : null}
      {actions ? <div style={{ marginTop: 6 }}>{actions(a)}</div> : null}
    </div>))}</>;
}

export function DocumentList({ items, actions, onError }: { items: ShDoc[]; actions?: (d: ShDoc) => React.ReactNode; onError?: (m: string) => void }) {
  if (!items.length) return <p className="muted">No documents yet.</p>;
  return <div className="card">{items.map((d) => (
    <div key={d.id} className="list-item" style={d.withdrawn_at ? { opacity: .55 } : undefined}>
      <span><b>{d.title}</b> <span className="muted">· {DOC_KIND[d.kind] ?? d.kind}{d.period_label ? ` · ${d.period_label}` : ""} · {dateOnly(d.uploaded_at.slice(0, 10))}{d.size_bytes ? ` · ${size(d.size_bytes)}` : ""}</span>
        {d.withdrawn_at ? <div className="muted" style={{ fontSize: 12 }}>Withdrawn{d.withdrawn_reason ? `: ${d.withdrawn_reason}` : ""}</div> : null}</span>
      <span className="acts"><button className="btn small secondary" onClick={() => openDoc(d).catch((e) => onError?.((e as Error).message))}>⬇ Open</button>{actions ? actions(d) : null}</span>
    </div>))}</div>;
}
