// Nightly backup of all business data to the CEO's Dropbox (an app folder only this app can see).
//  POST {action:"start"}  (CEO login)        -> Dropbox sign-in link to connect the account
//  GET  ?code=&state=     (Dropbox redirect)  -> stores the long-lived refresh token (private.push_config)
//  POST {action:"run"}    (CEO login or x-dispatch-secret from pg_cron) -> writes /backups/<date>.json + transactions CSV
// Needs secrets DROPBOX_APP_KEY and DROPBOX_APP_SECRET.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dispatch-secret", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });
const page = (msg: string, s = 200) => new Response(`<!doctype html><meta name=viewport content="width=device-width"><body style="font-family:Arial;padding:30px;text-align:center"><h2>${msg.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`)}</h2><p><a href="https://leo-ahema-ventures.pages.dev/owner/backups">Back to the app</a></p>`, { status: s, headers: { "Content-Type": "text/html; charset=utf-8" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const KEY = Deno.env.get("DROPBOX_APP_KEY"), SECRET = Deno.env.get("DROPBOX_APP_SECRET");
const REDIRECT = `${Deno.env.get("SUPABASE_URL")}/functions/v1/backup-dropbox`;
// Core tables always backed up. Every other table the database exposes is found automatically
// (from the REST API's table list), so new features are covered without editing this file.
const TABLES = ["businesses", "categories", "payment_methods", "profiles", "transactions", "transaction_corrections", "attendance_sessions", "attendance_corrections",
  "payroll_adjustments", "salary_payments", "cash_ups", "stock_items", "stock_movements", "wifi_subscribers", "wifi_payments", "debts", "debt_payments",
  "sales_targets", "leave_requests", "employee_wifi", "app_settings"];

async function allTables(): Promise<string[]> {
  const found = new Set(TABLES);
  try {
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Accept: "application/openapi+json" } });
    if (r.ok) {
      const spec = await r.json();
      for (const path of Object.keys(spec.paths ?? {})) { const n = path.replace(/^\//, ""); if (n && !n.startsWith("rpc/") && !n.includes("/")) found.add(n); }
    }
  } catch { /* fall back to the core list */ }
  return [...found].sort();
}

const cfg = async (k: string) => ((await admin.rpc("push_config_get", { p_key: k })).data as string | null) ?? null;
const setCfg = (k: string, v: string) => admin.rpc("private_config_put", { p_key: k, p_value: v });
function safeEqual(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function isOwner(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data: u } = await admin.auth.getUser(token);
  if (!u?.user) return false;
  const { data: p } = await admin.from("profiles").select("role, active").eq("id", u.user.id).maybeSingle();
  return p?.role === "owner" && !!p.active;
}
async function isCron(req: Request) { const s = await cfg("dispatch_secret"); const g = req.headers.get("x-dispatch-secret"); return !!(s && g && safeEqual(g, s)); }

async function accessToken() {
  const refresh = await cfg("dropbox_refresh_token");
  if (!refresh) throw new Error("Dropbox is not connected yet.");
  const r = await fetch("https://api.dropboxapi.com/oauth2/token", { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: KEY!, client_secret: SECRET! }) });
  const b = await r.json(); if (!r.ok) throw new Error("Dropbox sign-in failed: " + (b.error_description ?? b.error ?? r.status));
  return b.access_token as string;
}
async function upload(token: string, path: string, content: string) {
  const r = await fetch("https://content.dropboxapi.com/2/files/upload", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/octet-stream", "Dropbox-API-Arg": JSON.stringify({ path, mode: "overwrite", mute: true }) }, body: new TextEncoder().encode(content) });
  if (!r.ok) throw new Error(`Dropbox upload failed (${r.status}): ${await r.text()}`);
  return r.json();
}
async function dump(table: string) {
  const out: unknown[] = [];
  for (let i = 0; ; i += 1000) { const { data, error } = await admin.from(table).select("*").range(i, i + 999); if (error) throw new Error(`${table}: ${error.message}`); out.push(...data); if (data.length < 1000) break; }
  return out;
}
const csv = (rows: Record<string, unknown>[]) => { if (!rows.length) return ""; const cols = Object.keys(rows[0]); const q = (v: unknown) => { const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; return [cols.join(","), ...rows.map((r) => cols.map((c) => q(r[c])).join(","))].join("\n"); };

async function run() {
  const token = await accessToken();
  const data: Record<string, unknown[]> = {}; const counts: Record<string, number> = {};
  const errors: Record<string, string> = {};
  for (const t of await allTables()) {
    try { data[t] = await dump(t); counts[t] = data[t].length; }
    catch (e) { if (TABLES.includes(t)) throw e; errors[t] = (e as Error).message; }
  }
  // Sign-in accounts (ids, emails, staff IDs, last sign-in). Passwords can never be exported.
  const users: unknown[] = [];
  for (let page = 1; ; page++) {
    const { data: u, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) { errors["auth.users"] = error.message; break; }
    users.push(...u.users.map((x) => ({ id: x.id, email: x.email, phone: x.phone, created_at: x.created_at, last_sign_in_at: x.last_sign_in_at, user_metadata: x.user_metadata })));
    if (u.users.length < 1000) break;
  }
  data["auth_users"] = users; counts["auth_users"] = users.length;
  const date = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
  const file = JSON.stringify({ app: "Leo-Ahema Ventures", made_at: new Date().toISOString(), counts, errors, data });
  await upload(token, `/backups/${date}/leo-ahema-backup-${date}.json`, file);
  await upload(token, `/backups/${date}/transactions-${date}.csv`, csv(data.transactions as Record<string, unknown>[]));
  const info = { at: new Date().toISOString(), date, size_kb: Math.round(file.length / 1024), tables: Object.keys(counts).length, counts, ...(Object.keys(errors).length ? { errors } : {}) };
  await admin.from("app_settings").upsert({ key: "last_backup", value: info, updated_at: new Date().toISOString() });
  return info;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (!KEY || !SECRET) return req.method === "GET" ? page("Dropbox keys are not set in Supabase yet.", 400) : json({ error: "DROPBOX_APP_KEY and DROPBOX_APP_SECRET secrets are not set in Supabase." }, 400);
    const url = new URL(req.url);
    if (req.method === "GET") {
      const code = url.searchParams.get("code"), state = url.searchParams.get("state");
      const want = await cfg("dropbox_oauth_state");
      if (!code || !state || !want || !safeEqual(state, want)) return page("This Dropbox link has expired. Start again from the app.", 400);
      await setCfg("dropbox_oauth_state", "");
      const r = await fetch("https://api.dropboxapi.com/oauth2/token", { method: "POST", body: new URLSearchParams({ code, grant_type: "authorization_code", client_id: KEY, client_secret: SECRET, redirect_uri: REDIRECT }) });
      const b = await r.json();
      if (!r.ok || !b.refresh_token) return page("Dropbox did not connect: " + (b.error_description ?? b.error ?? r.status), 400);
      await setCfg("dropbox_refresh_token", b.refresh_token);
      try { await run(); return page("Dropbox is connected, and the first backup has been saved."); } catch (e) { return page("Dropbox is connected, but the first backup failed: " + (e as Error).message); }
    }
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
    const { action } = await req.json().catch(() => ({}));
    if (action === "start") {
      if (!(await isOwner(req))) return json({ error: "Forbidden" }, 403);
      const state = crypto.randomUUID(); await setCfg("dropbox_oauth_state", state);
      const link = `https://www.dropbox.com/oauth2/authorize?${new URLSearchParams({ client_id: KEY, response_type: "code", token_access_type: "offline", redirect_uri: REDIRECT, state })}`;
      return json({ url: link });
    }
    if (action === "run") {
      if (!(await isOwner(req)) && !(await isCron(req))) return json({ error: "Forbidden" }, 403);
      return json({ ok: true, ...(await run()) });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) { return json({ error: String((e as Error).message ?? e) }, 500); }
});
