import { useState } from "react";
import { ErrorBox, Modal } from "../../components";
import { getFix } from "../../lib/location";
import { supabase } from "../../lib/supabase";
import { useRefData } from "../../lib/useRef";
import type { Business } from "../../lib/types";
import ProfitLoss from "./ProfitLoss";

const blank: Partial<Business> = { name: "", active: true, latitude: null, longitude: null, geofence_radius_m: 100, grace_minutes: 10, opening_time: "08:00", closing_time: "18:00", late_after_minutes: 15, sort_order: 10 };

export default function Businesses() {
  const { businesses, reload } = useRefData(true);
  const [edit, setEdit] = useState<Partial<Business> | null>(null);
  const [pnlScope, setPnlScope] = useState("");
  const showPnl = (id: string) => { setPnlScope(id); document.getElementById("pnl")?.scrollIntoView({ behavior: "smooth" }); };
  return (
    <div>
      <div className="row"><h1>Businesses</h1><div style={{ flex: "0 0 auto" }}><button className="btn" onClick={() => setEdit({ ...blank })}>Add business</button></div></div>
      <p className="muted">Names must match the Business column in the Excel workbook exactly. Location and radius are used for attendance and automatic clock-out.</p>
      <table className="data">
        <thead><tr><th>Name</th><th>Location</th><th className="num">Radius</th><th className="num">Grace</th><th>Hours</th><th>Late after</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {businesses.map((b) => (
            <tr key={b.id}>
              <td><b>{b.name}</b></td>
              <td>{b.latitude != null ? <a href={`https://maps.google.com/?q=${b.latitude},${b.longitude}`} target="_blank" rel="noreferrer">{b.latitude.toFixed(5)}, {b.longitude!.toFixed(5)}</a> : <span className="badge warn">Not set</span>}</td>
              <td className="num">{b.geofence_radius_m} m</td><td className="num">{b.grace_minutes} min</td>
              <td>{b.opening_time?.slice(0, 5) ?? "?"}–{b.closing_time?.slice(0, 5) ?? "?"}</td><td>{b.late_after_minutes} min</td>
              <td><span className={"badge " + (b.active ? "ok" : "bad")}>{b.active ? "Active" : "Inactive"}</span></td>
              <td style={{ whiteSpace: "nowrap" }}><button className="btn small" onClick={() => showPnl(b.id)}>Profit &amp; loss</button> <button className="btn small secondary" onClick={() => setEdit(b)}>Edit</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ marginTop: 18 }}><ProfitLoss businesses={businesses} scope={pnlScope} setScope={setPnlScope} /></div>
      {edit ? <EditBusiness b={edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); reload(); }} /> : null}
    </div>
  );
}

function EditBusiness({ b, onClose, onDone }: { b: Partial<Business>; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState({ ...b, latitude: b.latitude ?? "", longitude: b.longitude ?? "" } as Record<string, unknown>);
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [fixMsg, setFixMsg] = useState<string | null>(null);
  const s = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setV({ ...v, [k]: e.target.value });

  async function here() {
    setFixMsg("Getting GPS…");
    const f = await getFix(15000);
    if (!f) return setFixMsg("Could not get a location. Allow location access and try outside or near a window.");
    setV({ ...v, latitude: f.latitude.toFixed(6), longitude: f.longitude.toFixed(6) });
    setFixMsg(`Location captured (accuracy about ${Math.round(f.accuracy)} m).`);
  }
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    const num = (x: unknown) => (x === "" || x == null ? null : Number(x));
    const row = {
      name: String(v.name).trim(), active: v.active === true || v.active === "true",
      latitude: num(v.latitude), longitude: num(v.longitude), geofence_radius_m: Number(v.geofence_radius_m), grace_minutes: Number(v.grace_minutes),
      opening_time: v.opening_time || null, closing_time: v.closing_time || null, late_after_minutes: Number(v.late_after_minutes), sort_order: Number(v.sort_order ?? 10),
    };
    const q = b.id ? supabase.from("businesses").update(row).eq("id", b.id) : supabase.from("businesses").insert(row);
    const { error } = await q; setBusy(false);
    if (error) setErr(error.message.includes("unique") ? "A business with that name already exists." : error.message); else onDone();
  }
  return (
    <Modal title={b.id ? `Edit ${b.name}` : "Add business"} onClose={onClose}>
      <form onSubmit={save}>
        <label>Name (exactly as in the workbook)</label><input value={String(v.name ?? "")} onChange={s("name")} required />
        {b.id && v.name !== b.name ? <div className="alert warn">Renaming will not rename past transactions or the workbook sheet. Only do this if the workbook is renamed too.</div> : null}
        <label>Workplace location</label>
        <div className="row"><input placeholder="Latitude" value={String(v.latitude)} onChange={s("latitude")} /><input placeholder="Longitude" value={String(v.longitude)} onChange={s("longitude")} /></div>
        <button type="button" className="btn small secondary" style={{ marginTop: 8 }} onClick={here}>Use my current location</button>
        {fixMsg ? <div className="muted">{fixMsg}</div> : null}
        <div className="row">
          <div><label>Geofence radius (m)</label><input type="number" min={30} max={2000} value={String(v.geofence_radius_m)} onChange={s("geofence_radius_m")} /></div>
          <div><label>Grace period (min)</label><input type="number" min={1} max={120} value={String(v.grace_minutes)} onChange={s("grace_minutes")} /></div>
        </div>
        <div className="row">
          <div><label>Opens</label><input type="time" value={String(v.opening_time ?? "").slice(0, 5)} onChange={s("opening_time")} /></div>
          <div><label>Closes</label><input type="time" value={String(v.closing_time ?? "").slice(0, 5)} onChange={s("closing_time")} /></div>
          <div><label>Late after (min)</label><input type="number" min={0} value={String(v.late_after_minutes)} onChange={s("late_after_minutes")} /></div>
        </div>
        <label>Status</label>
        <select value={String(v.active)} onChange={(e) => setV({ ...v, active: e.target.value === "true" })}><option value="true">Active</option><option value="false">Inactive (hidden from staff)</option></select>
        <ErrorBox msg={err} />
        <button className="btn block" disabled={busy}>Save</button>
      </form>
    </Modal>
  );
}
