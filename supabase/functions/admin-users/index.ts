// Owner-only account management + one-time owner bootstrap.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function setting(key: string) {
  const { data } = await admin.from("app_settings").select("value").eq("key", key).maybeSingle();
  return data?.value;
}
const codeRe = /^[A-Za-z0-9_-]{2,20}$/;
/** Asks the database whether this login has CEO rights right now (includes the two-step code check when it is on). */
async function ownerByDb(token: string) {
  const c = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${token}` } } });
  const { data, error } = await c.rpc("is_owner");
  return !error && data === true;
}

function checkPassword(p: unknown) {
  if (typeof p !== "string" || p.length < 8) throw new Error("Password must be at least 8 characters.");
  return p;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); }
  const action = String(body.action ?? "");

  try {
    // ---------- one-time owner setup ----------
    if (action === "bootstrap_status") {
      const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "owner");
      return json({ needsOwner: (count ?? 0) === 0, ownerEmailConfigured: !!(await setting("owner_email")) });
    }
    if (action === "bootstrap_owner") {
      const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("role", "owner");
      if ((count ?? 0) > 0) return json({ error: "Owner already set up." }, 403);
      const allowed = String((await setting("owner_email")) ?? "").toLowerCase();
      const email = String(body.email ?? "").trim().toLowerCase();
      if (!allowed || email !== allowed) return json({ error: "This email is not the registered owner email." }, 403);
      const password = checkPassword(body.password);
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw error;
      const { error: pErr } = await admin.from("profiles").insert({
        id: data.user.id, employee_code: "OWNER", full_name: String(body.full_name ?? "Owner").slice(0, 80), role: "owner", position: "Owner",
      });
      if (pErr) { await admin.auth.admin.deleteUser(data.user.id); throw pErr; }
      return json({ ok: true });
    }

    // ---------- everything else: owner only ----------
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: who } = await admin.auth.getUser(jwt);
    if (!who?.user) return json({ error: "Not signed in" }, 401);
    if (!(await ownerByDb(jwt))) return json({ error: "CEO only. If two-step sign-in is on, sign in again and enter your code." }, 403);

    const domain = String((await setting("staff_login_domain")) ?? "staff.leoahema.app");

    if (action === "create_employee") {
      const code = String(body.employee_code ?? "").trim().toUpperCase();
      if (!codeRe.test(code)) throw new Error("Employee ID must be 2-20 letters/numbers.");
      const name = String(body.full_name ?? "").trim();
      if (name.length < 2) throw new Error("Enter the employee's name.");
      const password = checkPassword(body.password);
      const email = `${code.toLowerCase()}@${domain}`;
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { employee_code: code } });
      if (error) throw new Error(error.message.includes("already") ? "That Employee ID already has an account." : error.message);
      const { error: pErr } = await admin.from("profiles").insert({
        id: data.user.id, employee_code: code, full_name: name,
        position: body.position || null, phone: body.phone || null,
        date_employed: body.date_employed || null, employment_status: "Active", role: "employee",
      });
      if (pErr) { await admin.auth.admin.deleteUser(data.user.id); throw pErr; }
      return json({ ok: true, id: data.user.id });
    }

    // Shareholder login (read-only, one business). No staff profile is created, so staff screens stay closed to it.
    if (action === "create_shareholder_login") {
      const ownerId = String(body.owner_id ?? "");
      const code = String(body.login_code ?? "").trim().toUpperCase();
      if (!codeRe.test(code)) throw new Error("Login ID must be 2-20 letters/numbers.");
      const password = checkPassword(body.password);
      const { data: o, error: oErr } = await admin.from("business_owners").select("id, user_id, is_ceo, full_name").eq("id", ownerId).maybeSingle();
      if (oErr || !o) throw new Error("Owner not found.");
      if (o.is_ceo) throw new Error("The CEO already signs in with the CEO account.");
      if (o.user_id) throw new Error("This shareholder already has a login. Use Reset password instead.");
      const { count } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("employee_code", code);
      if ((count ?? 0) > 0) throw new Error("That ID is already used by an employee.");
      const email = `${code.toLowerCase()}@${domain}`;
      const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { login_code: code, shareholder: true } });
      if (error) throw new Error(error.message.includes("already") ? "That login ID is already taken." : error.message);
      const { error: uErr } = await admin.from("business_owners").update({ user_id: data.user.id, login_code: code, active: true }).eq("id", ownerId);
      if (uErr) { await admin.auth.admin.deleteUser(data.user.id); throw uErr; }
      return json({ ok: true, id: data.user.id });
    }

    if (action === "link_shareholder_login") {
      // Same person holds shares in another business: let their existing shareholder login see this one too.
      const ownerId = String(body.owner_id ?? "");
      const code = String(body.login_code ?? "").trim().toUpperCase();
      if (!codeRe.test(code)) throw new Error("Enter their existing login ID.");
      const { data: o } = await admin.from("business_owners").select("id, user_id, is_ceo, business_id").eq("id", ownerId).maybeSingle();
      if (!o) throw new Error("Shareholder not found.");
      if (o.is_ceo) throw new Error("The CEO already signs in with the CEO account.");
      if (o.user_id) throw new Error("This shareholder already has a login.");
      const { data: src } = await admin.from("business_owners").select("user_id, business_id, is_ceo").eq("login_code", code).not("user_id", "is", null).limit(1).maybeSingle();
      if (!src?.user_id || src.is_ceo) throw new Error("No shareholder login with that ID.");
      const { count: emp } = await admin.from("profiles").select("id", { count: "exact", head: true }).eq("id", src.user_id);
      if ((emp ?? 0) > 0) throw new Error("That login belongs to an employee, not a shareholder.");
      if (src.business_id === o.business_id) throw new Error("That login already belongs to a shareholder of this business.");
      const { error } = await admin.from("business_owners").update({ user_id: src.user_id, login_code: code, active: true }).eq("id", ownerId);
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "set_shareholder_active") {
      const ownerId = String(body.owner_id ?? "");
      const active = !!body.active;
      const { data: o } = await admin.from("business_owners").select("user_id, is_ceo").eq("id", ownerId).maybeSingle();
      if (!o?.user_id || o.is_ceo) throw new Error("This shareholder has no login.");
      const { error } = await admin.from("business_owners").update({ active }).eq("id", ownerId);
      if (error) throw error;
      // One login can cover several businesses: only lock the account when no active holding is left.
      const { count } = await admin.from("business_owners").select("id", { count: "exact", head: true }).eq("user_id", o.user_id).eq("active", true);
      const { error: bErr } = await admin.auth.admin.updateUserById(o.user_id, { ban_duration: active || (count ?? 0) > 0 ? "none" : "876000h" });
      if (bErr) throw bErr;
      return json({ ok: true });
    }

    if (action === "reset_password") {
      const id = String(body.user_id ?? "");
      const password = checkPassword(body.password);
      const { error } = await admin.auth.admin.updateUserById(id, { password });
      if (error) throw error;
      return json({ ok: true });
    }

    if (action === "set_active") {
      const id = String(body.user_id ?? "");
      if (id === who.user.id) throw new Error("You cannot deactivate your own account.");
      const active = !!body.active;
      const { error } = await admin.from("profiles").update({ active, employment_status: active ? "Active" : "Left" }).eq("id", id);
      if (error) throw error;
      // block sign-in immediately for deactivated staff
      const { error: bErr } = await admin.auth.admin.updateUserById(id, { ban_duration: active ? "none" : "876000h" });
      if (bErr) throw bErr;
      return json({ ok: true });
    }

    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return json({ error: (e as Error).message ?? String(e) }, 400);
  }
});
