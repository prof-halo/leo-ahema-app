// Sends phone/browser push notifications (Web Push) for rows in public.notifications.
// GET  ?vapid=1                      -> the public VAPID key browsers need to subscribe (public, safe).
// POST {notification_id} + x-dispatch-secret -> pushes that notification to the user's devices.
//      Called only by the database trigger private.notify_push(); the secret never leaves the server.
// VAPID keys are generated here on first use and stored in private.push_config (service role only).
import { createClient } from "npm:@supabase/supabase-js@2";
import * as webpush from "jsr:@negrel/webpush@0.5.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function cfg(key: string): Promise<string | null> {
  const { data, error } = await admin.rpc("push_config_get", { p_key: key });
  if (error) throw error;
  return (data as string | null) ?? null;
}

let appServer: webpush.ApplicationServer | null = null;
let publicKey = "";
async function server() {
  if (appServer) return appServer;
  let stored = await cfg("vapid_keys");
  if (!stored) {
    const fresh = await webpush.generateVapidKeys({ extractable: true });
    await admin.rpc("push_config_set", { p_key: "vapid_keys", p_value: JSON.stringify(await webpush.exportVapidKeys(fresh)) });
    stored = await cfg("vapid_keys"); // another call may have won the race; always use what is stored
  }
  const keys = await webpush.importVapidKeys(JSON.parse(stored!));
  publicKey = await webpush.exportApplicationServerKey(keys);
  appServer = await webpush.ApplicationServer.new({ contactInformation: "https://nimble-daffodil-48030b.netlify.app", vapidKeys: keys });
  return appServer;
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    if (req.method === "GET") { await server(); return json({ publicKey }); }
    if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

    const secret = await cfg("dispatch_secret");
    if (!secret || !safeEqual(req.headers.get("x-dispatch-secret") ?? "", secret)) return json({ error: "Forbidden" }, 403);
    const { notification_id } = await req.json().catch(() => ({}));
    if (typeof notification_id !== "string") return json({ error: "notification_id required" }, 400);

    const { data: n } = await admin.from("notifications").select("id,user_id,title,body,link").eq("id", notification_id).maybeSingle();
    if (!n) return json({ error: "Not found" }, 404);
    const { data: subs } = await admin.from("push_subscriptions").select("id,endpoint,p256dh,auth").eq("user_id", n.user_id);
    if (!subs?.length) { await admin.from("notifications").update({ push_status: "skip" }).eq("id", n.id); return json({ sent: 0 }); }

    const as = await server();
    const payload = JSON.stringify({ title: n.title, body: n.body ?? "", link: n.link ?? "/", tag: n.id });
    let sent = 0;
    for (const s of subs) {
      try {
        await as.subscribe({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } })
          .pushTextMessage(payload, { urgency: webpush.Urgency.High, ttl: 86400 });
        sent++;
        await admin.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).eq("id", s.id);
      } catch (e) {
        const status = (e as { response?: Response }).response?.status;
        if (status === 404 || status === 410) await admin.from("push_subscriptions").delete().eq("id", s.id); // phone unsubscribed
        else console.error("push failed", status, String(e));
      }
    }
    await admin.from("notifications").update({ push_status: sent ? "sent" : "failed" }).eq("id", n.id);
    return json({ sent, of: subs.length });
  } catch (e) {
    console.error(e);
    return json({ error: String((e as Error).message ?? e) }, 500);
  }
});
