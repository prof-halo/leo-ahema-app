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
        {url ? <img src={url} alt="Passport photo" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span className="muted" style={{ fontSize: 12, textAlign: "center", padding: 4 }}>No photo</span>}
      </div>
      {editable ? <>
        <input ref={inp} type="file" accept="image/*" style={{ display: "none" }} onChange={(e) => void pick(e.target.files?.[0])} />
        <button className="btn small secondary" disabled={busy} onClick={() => inp.current?.click()}>{busy ? "Uploading…" : url ? "Change photo" : "Upload passport photo"}</button>
        <ErrorBox msg={err} />
      </> : null}
    </div>
  );
}

interface Sess { clock_in_server_at: string; clock_out_server_at: string | null }

/** Employee dashboard summary: what is due to them today (salary, commission, bonus) and their attendance. */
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
  const today = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  return (
    <div>
      <div className="card" style={{ display: "flex", gap: 14, alignItems: "center", flexWrap: "wrap" }}>
        <PassportPhoto id={profile.id} version={photo} size={84} editable onChange={setPhoto} />
        <div style={{ flex: 1, minWidth: 160 }}>
          <div style={{ fontSize: 20, fontWeight: 800 }}>{profile.full_name}</div>
          <div className="muted">{profile.employee_code}{profile.position ? ` · ${profile.position}` : ""}</div>
          <div style={{ marginTop: 8 }}><span className="muted">Due to you as at {today}</span><div style={{ fontSize: 26, fontWeight: 800 }}>{cedi(totalDue)}</div>
            <span className="muted" style={{ fontSize: 12 }}>salary + commission owed{bonus ? ", bonus included in salary" : ""}</span></div>
        </div>
      </div>
      <ErrorBox msg={err} />
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10, margin: "10px 0" }}>
        <Link to="/my-pay" className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="k">Salary due ({monthLabel(month).split(" ")[0]} so far)</div><div className="v">{cedi(salaryDue)}</div>
          <div className="s">{cur ? `Pay so far ${cedi(cur.net_pay)}${st?.paid ? `, ${cedi(st.paid)} paid` : ""}` : "…"}</div>
          {cur && cur.attendance_status === "pending" ? <div className="s">{cedi(cur.proposed_attendance_deduction ?? 0)} deduction awaiting CEO</div> : null}
        </Link>
        {lastDue ? <Link to="/my-pay" className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="k">{monthLabel(prev)} still due</div><div className="v">{cedi(lastDue)}</div><div className="s">{lastSt?.label}</div></Link> : null}
        <Link to="/projects" className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="k">Commission owed now</div><div className="v">{cedi(c?.owed ?? 0)}</div>
          <div className="s">{cedi(c?.gathered ?? 0)} gathered · {cedi(c?.pending ?? 0)} pending · {cedi(c?.paid_total ?? 0)} paid</div></Link>
        <Link to="/my-pay" className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="k">Bonus this month</div><div className="v">{cedi(bonus)}</div><div className="s">{bonus ? "Given by the CEO" : "At the CEO's discretion"}</div></Link>
        <Link to="/attendance" className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="k">Attendance ({monthLabel(month).split(" ")[0]})</div>
          <div className="v">{cur ? cur.present : "…"} <span style={{ fontSize: 14, fontWeight: 500 }}>day{cur?.present === 1 ? "" : "s"} present</span></div>
          <div className="s">{cur ? `Late ${cur.late_days} · Absent ${cur.absent} · Excused ${cur.excused}` : ""}</div></Link>
        <Link to="/attendance" className="kpi" style={{ textDecoration: "none", color: "inherit" }}>
          <div className="k">Total attendance (all time)</div><div className="v">{days} <span style={{ fontSize: 14, fontWeight: 500 }}>days</span></div>
          <div className="s">{Math.round(hours * 10) / 10} hours clocked</div></Link>
      </div>
    </div>
  );
}
