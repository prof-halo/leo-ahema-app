// Weekly summary for the CEO: last week's (Mon-Sun, Ghana time) profit, attendance and red flags, as a PDF emailed via Resend.
// POST with x-dispatch-secret (pg_cron, Monday 07:00) or with the CEO's own login token ("Send now" button).
// Needs the RESEND_API_KEY secret. The recipient is app_settings.weekly_report_email.
import { createClient } from "npm:@supabase/supabase-js@2";
import { jsPDF } from "npm:jspdf@4.2.1";
import { autoTable } from "npm:jspdf-autotable@5.0.9";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dispatch-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GOLD: [number, number, number] = [227, 179, 65], BLACK: [number, number, number] = [12, 12, 12];
// This report covers every business, so it carries the parent group's name and mark (same as GROUP_BRAND in src/lib/company.ts).
const GROUP = "ARLEOSA GROUP LIMITED", GROUP_LINE = "LeoPrints  |  Ahema Aqua  |  LeoNet Wifi  |  PATH Group Limited";
const ghs = (n: number) => (n < 0 ? "-" : "") + "GHS " + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const accraDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const addDays = (s: string, n: number) => { const d = new Date(s + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const nice = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function safeEqual(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function allowed(req: Request) {
  const { data: secret } = await admin.rpc("push_config_get", { p_key: "dispatch_secret" });
  const given = req.headers.get("x-dispatch-secret");
  if (given && secret && safeEqual(given, secret as string)) return true;
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return false;
  const { data: p } = await admin.from("profiles").select("role, active").eq("id", u.user.id).maybeSingle();
  return p?.role === "owner" && p.active;
}

async function totals(from: string, to: string) {
  const out: { business_name: string; type: string; amount: number }[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await admin.from("transactions").select("business_name,type,amount").gte("txn_date", from).lte("txn_date", to).neq("status", "voided").range(i, i + 999);
    if (error) throw error; out.push(...(data as typeof out)); if ((data ?? []).length < 1000) break;
  }
  const by: Record<string, { income: number; expense: number }> = {};
  for (const t of out) { by[t.business_name] ??= { income: 0, expense: 0 }; by[t.business_name][t.type === "Income" ? "income" : "expense"] += +t.amount; }
  const all = Object.values(by).reduce((a, b) => ({ income: a.income + b.income, expense: a.expense + b.expense }), { income: 0, expense: 0 });
  return { by, all, count: out.length };
}

async function build(from: string, to: string) {
  const prevFrom = addDays(from, -7), prevTo = addDays(to, -7);
  const [cur, prev] = await Promise.all([totals(from, to), totals(prevFrom, prevTo)]);
  const { data: att } = await admin.from("attendance_sessions").select("employee_name,clock_in_device_at,clock_out_device_at,status,clock_out_method,flags")
    .gte("clock_in_device_at", from + "T00:00:00Z").lte("clock_in_device_at", to + "T23:59:59Z");
  const staff: Record<string, { days: Set<string>; hours: number; auto: number; nightly: number }> = {};
  for (const a of att ?? []) {
    const s = (staff[a.employee_name] ??= { days: new Set(), hours: 0, auto: 0, nightly: 0 });
    s.days.add(accraDate(new Date(a.clock_in_device_at)));
    if (a.clock_out_device_at) s.hours += (new Date(a.clock_out_device_at).getTime() - new Date(a.clock_in_device_at).getTime()) / 36e5;
    if (a.clock_out_method === "auto_geofence") s.auto++; if (a.clock_out_method === "auto_nightly") s.nightly++;
  }
  // Red flags
  const flags: string[] = [];
  const today = accraDate();
  const { count: flagged } = await admin.from("transactions").select("id", { count: "exact", head: true }).eq("status", "flagged");
  if (flagged) flags.push(`${flagged} transaction(s) flagged for review.`);
  const { count: corr } = await admin.from("transaction_corrections").select("id", { count: "exact", head: true }).eq("status", "pending");
  if (corr) flags.push(`${corr} correction request(s) waiting for you.`);
  const { data: cu } = await admin.from("cash_ups").select("business_name,cashup_date,difference,status").gte("cashup_date", from).lte("cashup_date", to).neq("status", "balanced");
  for (const c of cu ?? []) flags.push(`Cash-up ${c.status} at ${c.business_name} on ${nice(c.cashup_date)}: ${ghs(+c.difference)}.`);
  const { data: low } = await admin.from("stock_levels").select("name,unit,level,reorder_level,active").eq("active", true);
  for (const s of (low ?? []).filter((s) => +s.reorder_level > 0 && +s.level <= +s.reorder_level)) flags.push(`Low stock: ${s.name} (${s.level} ${s.unit}).`);
  const { data: subs } = await admin.from("wifi_subscribers").select("name,paid_until,start_date,monthly_fee").eq("active", true);
  const unpaid = (subs ?? []).filter((s) => !s.paid_until || s.paid_until < today);
  if (unpaid.length) flags.push(`${unpaid.length} LeoNet Wifi subscriber(s) unpaid: ${unpaid.slice(0, 8).map((s) => s.name).join(", ")}${unpaid.length > 8 ? "…" : ""}.`);
  const { data: debts } = await admin.from("debts").select("party,amount,paid,due_date,direction").eq("status", "open").lt("due_date", today);
  for (const d of debts ?? []) flags.push(`Overdue ${d.direction === "owed_to_us" ? "debt owed to us" : "payment we owe"}: ${d.party} ${ghs(+d.amount - +d.paid)} (due ${nice(d.due_date)}).`);
  const { count: leave } = await admin.from("leave_requests").select("id", { count: "exact", head: true }).eq("status", "pending");
  if (leave) flags.push(`${leave} leave request(s) waiting for you.`);
  for (const [n, s] of Object.entries(staff)) if (s.nightly) flags.push(`${n} forgot to clock out ${s.nightly} time(s) (closed at 11 pm).`);

  // PDF
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  doc.setFillColor(...BLACK); doc.rect(0, 0, W, 78, "F"); doc.setFillColor(...GOLD); doc.rect(0, 78, W, 3, "F");
  try { // ARLEOSA mark on a white tile (the logo is navy and gold on white)
    const res = await fetch("https://leo-ahema-ventures.pages.dev/arleosa-mark.png"); if (!res.ok) throw new Error("no logo");
    const img = new Uint8Array(await res.arrayBuffer());
    doc.setFillColor(255, 255, 255); doc.roundedRect(24, 7, 64, 64, 8, 8, "F"); doc.addImage(img, "PNG", 26, 9, 60, 60);
  } catch { /* logo optional */ }
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text(GROUP, 100, 32);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(235, 225, 200); doc.text(GROUP_LINE, 100, 48); doc.text("leoventures24@gmail.com  |  0538181363", 100, 61);
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text("WEEKLY SUMMARY", W - 30, 34, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(235, 225, 200); doc.text(`${nice(from)} - ${nice(to)}`, W - 30, 52, { align: "right" });
  doc.setTextColor(30); doc.setFontSize(12); doc.setFont("helvetica", "bold");
  const net = cur.all.income - cur.all.expense, pnet = prev.all.income - prev.all.expense;
  doc.text(`Profit ${ghs(net)}   (previous week ${ghs(pnet)})`, 40, 108);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  doc.text(`Income ${ghs(cur.all.income)}   Expenses ${ghs(cur.all.expense)}   ${cur.count} transactions`, 40, 124);
  const names = [...new Set([...Object.keys(cur.by), ...Object.keys(prev.by)])].sort();
  autoTable(doc, { startY: 136, head: [["Business", "Income", "Expenses", "Profit", "Previous week profit"]], headStyles: { fillColor: BLACK, textColor: GOLD }, styles: { fontSize: 9 },
    body: [...names.map((n) => { const c = cur.by[n] ?? { income: 0, expense: 0 }, p = prev.by[n] ?? { income: 0, expense: 0 }; return [n, ghs(c.income), ghs(c.expense), ghs(c.income - c.expense), ghs(p.income - p.expense)]; }),
      ["All businesses", ghs(cur.all.income), ghs(cur.all.expense), ghs(net), ghs(pnet)]],
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } } });
  autoTable(doc, { head: [["Employee", "Days worked", "Hours", "Auto clock-outs", "Forgot to clock out"]], headStyles: { fillColor: BLACK, textColor: GOLD }, styles: { fontSize: 9 },
    body: Object.entries(staff).sort().map(([n, s]) => [n, String(s.days.size), s.hours.toFixed(1), String(s.auto), String(s.nightly)]) });
  let y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 24;
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.text("Needs your attention", 40, y); y += 16;
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5);
  for (const f of flags.length ? flags : ["Nothing needs your attention. Well done."]) {
    const lines = doc.splitTextToSize("•  " + f, W - 80); if (y + lines.length * 12 > H - 50) { doc.addPage(); y = 50; }
    doc.text(lines, 40, y); y += lines.length * 12 + 2;
  }
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(110); doc.text(`${GROUP}  |  Generated ${new Date().toLocaleString("en-GB", { timeZone: "Africa/Accra" })}`, 30, H - 18); doc.text(`Page ${i} of ${n}`, W - 30, H - 18, { align: "right" }); }
  const pdf = doc.output("arraybuffer");
  return { pdf: new Uint8Array(pdf), net, pnet, income: cur.all.income, expense: cur.all.expense, flags, staffCount: Object.keys(staff).length };
}

function b64(u: Uint8Array) { let s = ""; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  try {
    if (!(await allowed(req))) return json({ error: "Forbidden" }, 403);
    const body0 = await req.json().catch(() => ({})) as { dry?: boolean };
    if (body0.dry) { // build only, to check the report without emailing
      const t = accraDate(); const dw = (new Date(t + "T12:00:00Z").getUTCDay() + 6) % 7; const f = addDays(t, -dw - 7);
      const r = await build(f, addDays(f, 6)); return json({ ok: true, from: f, pdf_bytes: r.pdf.length, net: r.net, flags: r.flags });
    }
    const key = Deno.env.get("RESEND_API_KEY");
    const { data: setting } = await admin.from("app_settings").select("value").eq("key", "weekly_report_email").maybeSingle();
    const to = typeof setting?.value === "string" ? setting.value : null;
    if (!key) return json({ error: "RESEND_API_KEY secret is not set in Supabase." }, 400);
    if (!to) return json({ error: "No weekly_report_email set." }, 400);
    // Last full week, Monday to Sunday, Ghana time.
    const today = accraDate(); const dow = (new Date(today + "T12:00:00Z").getUTCDay() + 6) % 7;
    const from = addDays(today, -dow - 7), to2 = addDays(from, 6);
    const r = await build(from, to2);
    const html = `<div style="font-family:Arial,sans-serif;color:#111">
      <h2 style="margin:0 0 4px">${GROUP}: weekly summary</h2><div style="color:#666">${nice(from)} to ${nice(to2)}</div>
      <p style="font-size:18px"><b>Profit ${ghs(r.net)}</b> <span style="color:#666">(previous week ${ghs(r.pnet)})</span><br>Income ${ghs(r.income)} · Expenses ${ghs(r.expense)}</p>
      <h3>Needs your attention</h3><ul>${(r.flags.length ? r.flags : ["Nothing needs your attention. Well done."]).map((f) => `<li>${f.replace(/</g, "&lt;")}</li>`).join("")}</ul>
      <p>The full summary is attached as a PDF. Open the app: <a href="https://leo-ahema-ventures.pages.dev/owner">leo-ahema-ventures.pages.dev</a></p></div>`;
    const res = await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${GROUP} <onboarding@resend.dev>`, to: [to], subject: `${GROUP}: weekly summary ${nice(from)} - ${nice(to2)}: profit ${ghs(r.net)}`, html,
        attachments: [{ filename: `ARLEOSA_Weekly_${from}_to_${to2}.pdf`, content: b64(r.pdf) }] }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return json({ error: "Email service refused the message", detail: body }, 502);
    return json({ ok: true, to, from, to_date: to2, flags: r.flags.length, id: (body as { id?: string }).id });
  } catch (e) { return json({ error: String((e as Error).message ?? e) }, 500); }
});
