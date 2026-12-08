import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;
if (!url || !key) throw new Error("Missing Supabase settings (VITE_SUPABASE_URL / VITE_SUPABASE_PUBLISHABLE_KEY)");

export const supabase = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
export const STAFF_DOMAIN = (import.meta.env.VITE_STAFF_LOGIN_DOMAIN as string) || "staff.leoahema.app";
export const staffEmail = (code: string) => `${code.trim().toLowerCase()}@${STAFF_DOMAIN}`;

export async function adminCall<T = unknown>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke("admin-users", { body: { action, ...payload } });
  if (error) {
    let msg = error.message;
    try { const ctx = (error as { context?: Response }).context; if (ctx) { const j = await ctx.json(); if (j?.error) msg = j.error; } } catch { /* ignore */ }
    throw new Error(msg);
  }
  if ((data as { error?: string })?.error) throw new Error((data as { error: string }).error);
  return data as T;
}
