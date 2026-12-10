import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ErrorBox } from "../components";
import { cedi } from "./format";
import { monthLabel, monthStart, paidStatus, usePaidThrough, type Pay, type SalaryPayment } from "./payroll";
import { withCommission } from "./projects";
import { supabase } from "./supabase";

const BUCKET = "staff-photos";
const photoPath = (id: string) => `${id}/passport.jpg`;

/** Signed (private) URL for a staff member's passport photo, or null when none is uploaded. */
export function usePhotoUrl(id?: string | null, version?: string | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!id || !version) { setUrl(null); return; }
    void supabase.storage.from(BUCKET).createSignedUrl(photoPath(id), 3600).then(({ data }) => setUrl(data?.signedUrl ? data.signedUrl + "&v=" + encodeURIComponent(version) : null));
  }, [id, version]);
  return url;
}

/** Crops the picked image to passport shape (35 x 45) and shrinks it to 420 x 540 JPEG before upload. */
async function toPassport(file: File): Promise<Blob> {
  const img = await createImageBitmap(file);
  const W = 420, H = 540, want = W / H;
  let sw = img.width, sh = img.height;
  if (sw / sh > want) sw = Math.round(sh * want); else sh = Math.round(sw / want);
  const sx = Math.round((img.width - sw) / 2), sy = Math.round((img.height - sh) / 2);
  const c = document.createElement("canvas"); c.width = W; c.height = H;
  c.getContext("2d")!.drawImage(img, sx, sy, sw, sh, 0, 0, W, H);
  return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("Could not read the picture"))), "image/jpeg", 0.85));
}

export function PassportPhoto({ id, version, size = 96, editable = false, onChange }: { id: string; version?: string | null; size?: number; editable?: boolean; onChange?: (v: string | null) => void }) {
  const url = usePhotoUrl(id, version);
  const inp = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null);
  const [view, setView] = useState(false);
  async function pick(f?: File) {
    if (!f) return;
    setErr(null); setBusy(true);
    try {
      if (!f.type.startsWith("image/")) throw new Error("Please choose a photo.");
      const blob = await toPassport(f);
      const up = await supabase.storage.from(BUCKET).upload(photoPath(id), blob, { upsert: true, contentType: "image/jpeg" });
      if (up.error) throw up.error;
      const { data, error } = await supabase.rpc("set_my_photo", { p_clear: false });
      if (error) throw error;
      onChange?.(data as string);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false); if (inp.current) inp.current.value = "";
  }
  const h = Math.round(size * 45 / 35);
  return (
    <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
      <div style={{ width: size, height: h, borderRadius: 10, overflow: "hidden", background: "var(--line)", display: "grid", placeItems: "center", border: "2px solid var(--gold, #c9a227)" }}>
        {url ? <img src={url} alt="Passport photo" title="View photo" onClick={() => setView(true)} style={{ width: "100%", height: "100%", objectFit: "cover", cursor: "zoom-in" }} /> : <span className="muted" style={{ fontSize: 12, textAlign: "center", padding: 4 }}>No photo</span>}
      </div>
      {url ? <button type="button" className="btn small secondary" onClick={() => setView(true)}>View photo</button> : null}
      {view && url ? (
        <div className="modal-bg" onClick={() => setView(false)} role="dialog" aria-label="Photo" style={{ zIndex: 1000 }}>
          <div onClick={(e) => e.stopPropagation()} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: 12, maxWidth: "100%" }}>
            <img src={url} alt="Passport photo, full size" style={{ maxWidth: "min(92vw, 420px)", maxHeight: "80vh", width: "auto", height: "auto", borderRadius: 12, border: "3px solid var(--gold, #c9a227)", background: "#fff" }} />
            <button type="button" className="btn small" onClick={() => setView(false)}>Close</button>
          </div>
        </div>
      ) : null}
      {editable ? <>
        <input ref={inp} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => void pick(e.target.files?.[0])} />
        <button className="btn small secondary" disabled={busy} onClick={() => inp.current?.click()}>{busy ? "Uploading…" : url ? "Change photo" : "Upload passport photo"}</button>
        <ErrorBox msg={err} />
      </> : null}
    </div>
  );
}

interface Sess { clock_in_server_at: string; clock_out_server_at: string | null }

/** Employee dashboard: what is due to them today (salary, commission, bonus), attendance and their photo. */
export function MyDashboard({ profile }: { profile: { id: string; full_name: string; employee_code: string; position: string | null; photo_updated_at?: string | null } }) {
  const month = monthStart();
  const prev = (() => { const d = new Date(month + "T12:00:00"); d.setMonth(d.getMonth() - 1); return monthStart(d); })();
  const [cur, setCur] = useState<Pay | null>(null); const [last, setLast] = useState<Pay | null>(null);
  const [paid, setPaid] = useState<SalaryPayment[]>([]); const [sess, setSess] = useState<Sess[]>([]);
  const [photo, setPhoto] = useState(profile.photo_updated_at ?? null); const [err, setErr] = useState<string | null>(null);
  const paidThrough = usePaidThrough();
  useEffect(() => {
    void (async () => {
      const [a, b, sp, ss] = await Promise.all([
        supabase.rpc("payroll_month", { p_month: month, p_employee: profile.id }),
        supabase.rpc("payroll_month", { p_month: prev, p_employee: profile.id }),
        supabase.from("salary_payments").select("*").eq("employee_id", profile.id).in("month", [month, prev]),
        supabase.from("attendance_sessions").select("clock_in_server_at, clock_out_server_at").eq("employee_id", profile.id),
      ]);
      if (a.error) return setErr(a.error.message);
      const c = (a.data as Pay[])[0]; setCur(c ? (await withCommission([c], month))[0] : null);
      setLast(((b.data as Pay[] | null) ?? [])[0] ?? null);
      setPaid((sp.data as SalaryPayment[] | null) ?? []); setSess((ss.data as Sess[] | null) ?? []);
    })();
  }, [profile.id]);

  const st = cur ? paidStatus(cur, paid.filter((x) => x.month.slice(0, 7) === month.slice(0, 7)), paidThrough) : null;
  const salaryDue = cur && st ? Math.max(0, +cur.net_pay - st.paid) : 0;
  const lastSt = last && +last.salary ? paidStatus(last, paid.filter((x) => x.month.slice(0, 7) === prev.slice(0, 7)), paidThrough) : null;
  const lastDue = last && lastSt ? Math.max(0, +last.net_pay - lastSt.paid) : 0;
  const c = cur?.pc;
  const bonus = +(cur?.bonus ?? 0);
  const totalDue = salaryDue + lastDue + (c?.owed ?? 0);
  const days = new Set(sess.map((s) => new Date(s.clock_in_server_at).toLocaleDateString("en-CA", { timeZone: "Africa/Accra" }))).size;
  const hours = sess.reduce((a, s) => a + (s.clock_out_server_at ? (new Date(s.clock_out_server_at).getTime() - new Date(s.clock_in_server_at).getTime()) / 3.6e6 : 0), 0);
  const now = new Date();
  const today = now.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const hr = +now.toLocaleString("en-GB", { hour: "numeric", hour12: false, timeZone: "Africa/Accra" });
  const greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
  const mon = monthLabel(month).split(" ")[0];
  const earned = +(cur?.earned_salary ?? cur?.salary ?? 0), full = +(cur?.salary ?? 0);
  const pctEarned = full ? Math.min(100, (earned / full) * 100) : 0;
  const onTime = cur ? Math.max(0, cur.present - cur.late_days) : 0;
  const att = cur ? [
    { k: "On time", v: onTime, c: "var(--income)" }, { k: "Late", v: cur.late_days, c: "#d69e2e" },
    { k: "Absent", v: cur.absent, c: "var(--expense)" }, { k: "Excused", v: cur.excused, c: "var(--teal)" },
  ] : [];
  const attTotal = att.reduce((a, x) => a + x.v, 0);

  return (
    <div className="sd">
      <section className="sd-hero">
        <div className="sd-hero-top">
          <PassportPhoto id={profile.id} version={photo} size={76} editable onChange={setPhoto} />
          <div style={{ minWidth: 0 }}>
            <div className="sd-greet">{greet},</div>
            <div className="sd-name">{profile.full_name}</div>
            <div className="sd-sub">{profile.employee_code}{profile.position ? ` · ${profile.position}` : ""}</div>
          </div>
        </div>
        <div className="sd-due">
          <div className="sd-due-k">Due to you as at {today}</div>
          <div className="sd-due-v">{cur ? cedi(totalDue) : "…"}</div>
          <div className="sd-chips">
            <span>Salary {cedi(salaryDue + lastDue)}</span><span>Commission {cedi(c?.owed ?? 0)}</span>{bonus ? <span>Bonus {cedi(bonus)} incl.</span> : null}
          </div>
        </div>
      </section>
      <ErrorBox msg={err} />

      <Link to="/my-pay" className="sd-card">
        <div className="sd-row"><span className="sd-ico" style={{ background: "#e7f5ed", color: "var(--income)" }}>₵</span>
          <div style={{ flex: 1 }}><div className="sd-k">{mon} salary earned so far</div><div className="sd-v">{cedi(earned)} <small>of {cedi(full)}</small></div></div></div>
        <div className="sd-bar"><i style={{ width: pctEarned + "%" }} /></div>
        <div className="sd-s">{cur ? `${cur.days_counted ?? 0} of ${cur.working_days} working days · ${cedi(cur.daily_rate)} a day` : ""}
          {st?.paid ? ` · ${cedi(st.paid)} paid` : ""}{cur && +cur.total_deductions ? ` · ${cedi(cur.total_deductions)} deducted` : ""}</div>
        {cur?.attendance_status === "pending" ? <div className="sd-note">{cedi(cur.proposed_attendance_deduction ?? 0)} attendance deduction is waiting for the CEO's review</div> : null}
        {lastDue ? <div className="sd-note">{monthLabel(prev)}: {cedi(lastDue)} still due ({lastSt?.label})</div> : null}
      </Link>

      <div className="sd-grid">
        <Link to="/projects" className="sd-card">
          <span className="sd-ico" style={{ background: "#efe9fb", color: "#6b46c1" }}>📚</span>
          <div className="sd-k">Commission owed</div><div className="sd-v">{cedi(c?.owed ?? 0)}</div>
          <div className="sd-s">{cedi(c?.gathered ?? 0)} gathered · {cedi(c?.pending ?? 0)} pending · {cedi(c?.paid_total ?? 0)} paid</div>
        </Link>
        <Link to="/my-pay" className="sd-card">
          <span className="sd-ico" style={{ background: "#fdf3d7", color: "#9a6200" }}>★</span>
          <div className="sd-k">Bonus this month</div><div className="sd-v">{cedi(bonus)}</div>
          <div className="sd-s">{bonus ? "Given by the CEO" : "At the CEO's discretion"}</div>
        </Link>
      </div>

      <Link to="/attendance" className="sd-card">
        <div className="sd-row"><span className="sd-ico" style={{ background: "var(--teal-soft)", color: "var(--teal)" }}>⏱</span>
          <div style={{ flex: 1 }}><div className="sd-k">Attendance in {mon}</div><div className="sd-v">{cur ? cur.present : "…"} <small>day{cur?.present === 1 ? "" : "s"} present</small></div></div>
          <div style={{ textAlign: "right" }}><div className="sd-k">All time</div><div className="sd-v" style={{ fontSize: 18 }}>{days} <small>days</small></div><div className="sd-s">{Math.round(hours * 10) / 10} h clocked</div></div></div>
        {attTotal ? <div className="sd-stack">{att.filter((x) => x.v).map((x) => <i key={x.k} style={{ flex: x.v, background: x.c }} title={`${x.k}: ${x.v}`} />)}</div> : <div className="sd-bar" />}
        <div className="sd-legend">{att.map((x) => <span key={x.k}><b style={{ background: x.c }} />{x.k} {x.v}</span>)}</div>
      </Link>
    </div>
  );
}
