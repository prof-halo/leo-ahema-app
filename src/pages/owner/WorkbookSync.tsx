import { useEffect, useState } from "react";
import { ErrorBox } from "../../components";
import { supabase } from "../../lib/supabase";

/** Owner page: status of copying app entries into the Excel workbook, and the workbook's sync key. */
export default function WorkbookSync() {
  const [counts, setCounts] = useState<{ waiting: number; copied: number; last: string | null } | null>(null);
  const [hasKey, setHasKey] = useState(false);
  const [key, setKey] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function load() {
    const q = (s: string[]) => supabase.from("transactions").select("id", { count: "exact", head: true }).eq("source", "app").in("sync_status", s);
    const [w, c, l, k] = await Promise.all([
      q(["pending", "failed"]), q(["synced"]),
      supabase.from("transactions").select("last_sync_at").not("last_sync_at", "is", null).order("last_sync_at", { ascending: false }).limit(1),
      supabase.from("app_settings").select("key").eq("key", "workbook_sync_key_hash"),
    ]);
    setCounts({ waiting: w.count ?? 0, copied: c.count ?? 0, last: (l.data?.[0] as { last_sync_at: string } | undefined)?.last_sync_at ?? null });
    setHasKey(!!k.data?.length);
  }
  useEffect(() => { void load(); }, []);

  async function makeKey() {
    if (hasKey && !confirm("Make a new sync key? The old key stops working, so you will need to paste the new one into the workbook.")) return;
    setErr(null);
    const { data, error } = await supabase.rpc("create_workbook_sync_key");
    if (error) return setErr(error.message.includes("function") ? "The workbook sync update has not been added to the database yet." : error.message);
    setKey(data as string); setHasKey(true); setCopied(false);
  }

  return (
    <div>
      <h1>Excel workbook sync</h1>
      <p className="muted">Every entry made in the app or on the website is copied into <b>tblEntries</b> in your workbook when you press <b>Sync from app</b> in Excel (or when the workbook opens, if you chose that). Only your PC copies into the workbook, so staff never edit it directly. Corrections and voids made in the app are applied to the same row.</p>
      <ErrorBox msg={err} />
      <div className="kpis">
        <div className="kpi"><div className="k">Waiting to copy</div><div className="v" style={{ color: counts?.waiting ? "var(--warn)" : undefined }}>{counts?.waiting ?? "–"}</div><div className="s">new or changed app entries</div></div>
        <div className="kpi"><div className="k">Copied to workbook</div><div className="v">{counts?.copied ?? "–"}</div><div className="s">{counts?.last ? `last copy ${new Date(counts.last).toLocaleString("en-GB")}` : "no copies yet"}</div></div>
        <div className="kpi"><div className="k">Sync key</div><div className="v" style={{ fontSize: 18 }}>{hasKey ? "Set" : "Not set"}</div><div className="s">needed once, in the workbook</div></div>
      </div>
      <div className="card">
        <h2>Workbook sync key</h2>
        <p className="muted">The workbook uses this key to read app entries. It can only read entries and mark them as copied; it cannot change or delete anything. It is shown once. If it is lost or leaked, make a new one here.</p>
        {key ? <div className="alert ok" style={{ wordBreak: "break-all" }}>
          <div style={{ fontFamily: "monospace", fontSize: 15, margin: "4px 0 8px" }}>{key}</div>
          <button className="btn small" onClick={() => { void navigator.clipboard?.writeText(key).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy key"}</button>
          <div style={{ marginTop: 6 }}>In Excel, press <b>Sync from app</b>. The first time, it asks for this key; paste it and press OK.</div>
        </div> : null}
        <button className="btn" onClick={makeKey}>{hasKey ? "Make a new key" : "Create sync key"}</button>
      </div>
    </div>
  );
}
