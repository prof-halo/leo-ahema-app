// Monthly profit and loss statement for each shareholder, emailed as a PDF from the company Gmail.
// Figures come from the database function pnl_statement, the same one the CEO's and shareholders' screens use.
// POST with x-dispatch-secret (pg_cron, 1st of the month 07:00) or with the CEO's own login token ("Send now").
// Body (all optional): { month: "YYYY-MM" (default: last month, Ghana time), business_id, dry: true (list recipients, send nothing) }
// Needs the GMAIL_USER and GMAIL_APP_PASSWORD secrets (a Google app password; port 465).
import { createClient } from "npm:@supabase/supabase-js@2";
import { jsPDF } from "npm:jspdf@4.2.1";
import { autoTable } from "npm:jspdf-autotable@5.0.9";
import nodemailer from "npm:nodemailer@6.9.16";
import { Buffer } from "node:buffer";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dispatch-secret", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GOLD: [number, number, number] = [227, 179, 65], BLACK: [number, number, number] = [12, 12, 12], CREAM: [number, number, number] = [235, 225, 200];
const GREEN: [number, number, number] = [17, 113, 63], RED: [number, number, number] = [179, 38, 30];
const money = (n: number) => (n < 0 ? "(" : "") + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (n < 0 ? ")" : "");
const ghs = (n: number) => (n < 0 ? "-" : "") + "GHS " + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const accraDate = (d = new Date()) => d.toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const LEO_LINE = "LeoPrints  |  Ahema Aqua  |  LeoNet Wifi";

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

interface Biz { id: string; name: string; brand_group: string | null; brand_name: string | null; contact_email: string | null; contact_phone: string | null }
interface Pnl { income: { category: string; amount: number }[]; expense: { category: string; amount: number }[]; total_income: number; total_expense: number; before_dep: number; depreciation: number; net: number; count: number }

const logos: Record<string, string | null> = {};
async function siteImage(file: string, mime: string) {
  if (file in logos) return logos[file];
  try { const r = await fetch(`https://leo-ahema-ventures.pages.dev/${file}`); logos[file] = r.ok ? `data:${mime};base64,` + Buffer.from(await r.arrayBuffer()).toString("base64") : null; } catch { logos[file] = null; }
  return logos[file];
}

async function pdf(b: Biz, p: Pnl, label: string, from: string, to: string, who: string, pct: number) {
  const path = b.brand_group === "path";
  const brand = path ? "PATH GROUP LIMITED" : (b.brand_name ?? "Leo-Ahema Ventures").toUpperCase();
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  doc.setFillColor(...BLACK); doc.rect(0, 0, W, 84, "F"); doc.setFillColor(...GOLD); doc.rect(0, 84, W, 3, "F");
  const img = path ? await siteImage("path-logo.jpg", "image/jpeg") : await siteImage("logo.png", "image/png");
  const x = img ? 120 : 40;
  if (img) { try { doc.addImage(img, path ? "JPEG" : "PNG", 30, 8, 70, 70); } catch { /* optional */ } }
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(17); doc.text(brand, x, 32);
  doc.setTextColor(...CREAM); doc.setFont("helvetica", "normal"); doc.setFontSize(9);
  doc.text(path ? "Business Management System" : LEO_LINE, x, 48);
  const contact = [b.contact_email ?? (path ? "" : "leoventures24@gmail.com"), b.contact_phone ?? (path ? "" : "0538181363")].filter(Boolean).join("   |   ");
  if (contact) doc.text(contact, x, 61);
  doc.setTextColor(30); doc.setFont("helvetica", "bold"); doc.setFontSize(13);
  doc.text(`${b.name}: Profit and Loss Statement`, W / 2, 116, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`${label}  ·  ${from} to ${to}  ·  Amounts in Ghana cedis (GHS)  ·  ${p.count} transactions`, W / 2, 130, { align: "center" });
  const sect = (t: string) => [{ content: t, colSpan: 2, styles: { fontStyle: "bold" as const, fillColor: [245, 239, 222] as [number, number, number], halign: "left" as const } }];
  const bold = (a: string, v: string, color?: [number, number, number]) => [{ content: a, styles: { fontStyle: "bold" as const } }, { content: v, styles: { fontStyle: "bold" as const, ...(color ? { textColor: color } : {}) } }];
  const body = [
    sect("REVENUE (INCOME)"),
    ...(p.income.length ? p.income.map((l) => ["      " + l.category, money(+l.amount)]) : [["      No income recorded", "–"]]),
    bold("Total revenue", money(+p.total_income)),
    sect("OPERATING EXPENSES"),
    ...(p.expense.length ? p.expense.map((l) => ["      " + l.category, money(+l.amount)]) : [["      No expenses recorded", "–"]]),
    bold("Total operating expenses", money(+p.total_expense)),
    bold("Profit / (loss) before depreciation", money(+p.before_dep)),
    ["      Depreciation of equipment", +p.depreciation ? money(+p.depreciation) : "–"],
    bold("NET PROFIT / (LOSS)", money(+p.net), +p.net < 0 ? RED : GREEN),
    ["Profit margin", +p.total_income ? `${((+p.net / +p.total_income) * 100).toFixed(1)}%` : "—"],
    bold(`Your share (${(pct * 100).toFixed(2)}%)`, money(+p.net * pct), +p.net < 0 ? RED : GREEN),
  ];
  const lw = 300, fw = 150, m = (W - lw - fw) / 2;
  autoTable(doc, { startY: 142, head: [["", b.name]], body, theme: "grid", margin: { left: m, right: m, bottom: 60 },
    styles: { fontSize: 10, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD, halign: "center" },
    columnStyles: { 0: { cellWidth: lw }, 1: { cellWidth: fw, halign: "center" } } });
  const y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 400) + 16;
  doc.setFont("helvetica", "italic"); doc.setFontSize(8); doc.setTextColor(110);
  doc.text(`Prepared for ${who}. Losses are shown in brackets. This is the same statement shown in the app.`, W / 2, y, { align: "center" });
  const n = doc.getNumberOfPages();
  for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(140); doc.setFont("helvetica", "normal"); doc.text(`${brand}  ·  Generated ${accraDate()}  ·  Page ${i} of ${n}`, W / 2, H - 24, { align: "center" }); }
  return Buffer.from(doc.output("arraybuffer"));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (!(await allowed(req))) return json({ error: "Not allowed" }, 403);
    const body = await req.json().catch(() => ({})) as { month?: string; business_id?: string; dry?: boolean };
    const t = accraDate();
    let y = +t.slice(0, 4), mo = +t.slice(5, 7) - 1; if (mo === 0) { mo = 12; y--; }
    if (body.month && /^\d{4}-\d{2}$/.test(body.month)) { y = +body.month.slice(0, 4); mo = +body.month.slice(5, 7); }
    const from = `${y}-${String(mo).padStart(2, "0")}-01`;
    const to = `${y}-${String(mo).padStart(2, "0")}-${String(new Date(Date.UTC(y, mo, 0)).getUTCDate()).padStart(2, "0")}`;
    const label = `${MONTHS[mo - 1]} ${y}`;

    let q = admin.from("businesses").select("id, name, brand_group, brand_name, contact_email, contact_phone");
    if (body.business_id) q = q.eq("id", body.business_id);
    const { data: bizs, error: bErr } = await q; if (bErr) throw bErr;

    const user = Deno.env.get("GMAIL_USER"), pass = Deno.env.get("GMAIL_APP_PASSWORD");
    if (!body.dry && (!user || !pass)) return json({ error: "Email is not set up yet: add the GMAIL_USER and GMAIL_APP_PASSWORD secrets in Supabase." }, 400);
    const mailer = body.dry ? null : nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user, pass } });

    let sent = 0, skipped = 0, failed = 0; const would: { business: string; name: string; email: string }[] = []; const errors: string[] = [];
    for (const b of (bizs ?? []) as Biz[]) {
      const { data: owners } = await admin.from("business_owners").select("id, full_name, email, email_statements, status, active").eq("business_id", b.id).eq("status", "active");
      const list = (owners ?? []).filter((o) => o.active && o.email_statements !== false && o.email && /@/.test(o.email));
      if (!list.length) continue;
      const { data: done } = await admin.from("statement_emails").select("owner_id").eq("month", from).eq("business_id", b.id).eq("status", "sent");
      const already = new Set((done ?? []).map((x) => x.owner_id));
      const { data: reg } = await admin.rpc("business_ownership", { p_business: b.id });
      const pctOf = new Map(((reg ?? []) as { owner_id: string; pct: number }[]).map((r) => [r.owner_id, +r.pct]));
      const { data: p, error: pErr } = await admin.rpc("pnl_statement", { p_business: b.id, p_from: from, p_to: to }); if (pErr) throw pErr;
      const pnl = p as Pnl;
      const brand = b.brand_group === "path" ? "PATH Group Limited" : (b.brand_name ?? "Leo-Ahema Ventures");
      for (const o of list) {
        if (already.has(o.id)) { skipped++; continue; }
        if (body.dry) { would.push({ business: b.name, name: o.full_name, email: o.email! }); continue; }
        try {
          const pct = pctOf.get(o.id) ?? 0;
          const file = await pdf(b, pnl, label, from, to, o.full_name, pct);
          const net = +pnl.net, first = o.full_name.split(/\s+/)[0];
          await mailer!.sendMail({
            from: `"${brand}" <${user}>`, to: o.email!, subject: `${b.name}: profit and loss statement for ${label}`,
            text: `Dear ${first},\n\nAttached is the profit and loss statement of ${b.name} for ${label}.\n\nRevenue: ${ghs(+pnl.total_income)}\nOperating expenses: ${ghs(+pnl.total_expense)}\nDepreciation: ${ghs(+pnl.depreciation)}\nNet ${net < 0 ? "loss" : "profit"}: ${ghs(Math.abs(net))}\nYour share (${(pct * 100).toFixed(2)}%): ${ghs(net * pct)}\n\nYou can see the full figures any time in the app. Please do not reply with passwords or personal details.\n\n${brand}`,
            html: `<p>Dear ${first},</p><p>Attached is the profit and loss statement of <b>${b.name}</b> for <b>${label}</b>.</p><table style="border-collapse:collapse;font-family:Arial,sans-serif;font-size:14px">${[["Revenue", ghs(+pnl.total_income)], ["Operating expenses", ghs(+pnl.total_expense)], ["Depreciation", ghs(+pnl.depreciation)], [`Net ${net < 0 ? "loss" : "profit"}`, ghs(Math.abs(net))], [`Your share (${(pct * 100).toFixed(2)}%)`, ghs(net * pct)]].map(([k, v], i) => `<tr><td style="padding:4px 16px 4px 0;${i >= 3 ? "font-weight:bold" : ""}">${k}</td><td style="padding:4px 0;text-align:center;${i >= 3 ? `font-weight:bold;color:${net < 0 ? "#b3261e" : "#11713f"}` : ""}">${v}</td></tr>`).join("")}</table><p>You can see the full figures any time in the app.</p><p>${brand}</p>`,
            attachments: [{ filename: `${b.name.replace(/\s+/g, "")}_ProfitLoss_${from.slice(0, 7)}.pdf`, content: file, contentType: "application/pdf" }],
          });
          await admin.from("statement_emails").upsert({ month: from, business_id: b.id, owner_id: o.id, email: o.email, status: "sent", error: null, sent_at: new Date().toISOString() }, { onConflict: "month,owner_id" });
          sent++;
        } catch (e) {
          failed++; const msg = (e as Error).message?.slice(0, 300) ?? "failed"; errors.push(`${o.full_name}: ${msg}`);
          await admin.from("statement_emails").upsert({ month: from, business_id: b.id, owner_id: o.id, email: o.email, status: "failed", error: msg, sent_at: new Date().toISOString() }, { onConflict: "month,owner_id" });
        }
      }
    }
    return json({ ok: true, month: label, sent, skipped, failed, errors, ...(body.dry ? { would_send: would } : {}) });
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 500);
  }
});
