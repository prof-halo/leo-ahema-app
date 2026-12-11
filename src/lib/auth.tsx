import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Profile } from "./types";

/** A business shareholder's login (read-only, one business, no staff profile). */
export interface Shareholder { id: string; business_id: string; full_name: string; login_code: string | null; business_name?: string }
interface AuthState { session: Session | null; profile: Profile | null; shareholder: Shareholder | null; loading: boolean; error: string | null; refresh: () => Promise<void> }
const Ctx = createContext<AuthState>({ session: null, profile: null, shareholder: null, loading: true, error: null, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [shareholder, setShareholder] = useState<Shareholder | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(s: Session | null) {
    setSession(s); setError(null);
    if (!s) { setProfile(null); setShareholder(null); setLoading(false); return; }
    const { data, error } = await supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle();
    let sh: Shareholder | null = null;
    if (!error && !data) {
      const r = await supabase.from("business_owners").select("id, business_id, full_name, login_code, active, businesses(name)").eq("user_id", s.user.id).maybeSingle();
      const row = r.data as (Shareholder & { active: boolean; businesses?: { name: string } | null }) | null;
      if (row?.active) sh = { id: row.id, business_id: row.business_id, full_name: row.full_name, login_code: row.login_code, business_name: row.businesses?.name };
    }
    setShareholder(sh);
    if (error) setError(error.message);
    else if (!data && sh) { /* shareholder login */ }
    else if (!data) setError("This login has no staff profile. Ask the owner to set up your account.");
    else if (!data.active) setError("Your account has been deactivated. Please contact the owner.");
    setProfile(data && data.active ? (data as Profile) : null);
    const nm = (data && data.active ? (data as Profile).full_name : sh?.full_name) || "";
    if (nm) localStorage.setItem("la_last_name", nm); // for the "Welcome back" and signed-out screens
    setLoading(false);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { void load(s); });
    return () => sub.subscription.unsubscribe();
  }, []);

  return <Ctx.Provider value={{ session, profile, shareholder, loading, error, refresh: async () => load((await supabase.auth.getSession()).data.session) }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
export const signOut = async () => { try { const g = await import("./geofence"); await g.disableWifiClockIn(); } catch { /* ignore */ } localStorage.removeItem("la_last_activity"); sessionStorage.setItem("la_signed_out", "1"); sessionStorage.setItem("la_signed_out_at", String(Date.now())); return supabase.auth.signOut(); };

/** Sign everyone out after 15 minutes without touching the app (also checked when the app is reopened).
 *  Phone features (Wi-Fi clock-in, automatic clock-out) keep working; only the screen session ends. */
export const IDLE_MINUTES = 15;
const IDLE_KEY = "la_last_activity";
export function useIdleLogout(enabled: boolean) {
  const [warn, setWarn] = useState(false);
  const [stay, setStay] = useState<() => void>(() => () => {});
  useEffect(() => {
    if (!enabled) { setWarn(false); return; }
    const limit = IDLE_MINUTES * 60_000;
    const warnAt = limit - 60_000;
    const now = () => Date.now();
    const last = () => +(localStorage.getItem(IDLE_KEY) || 0);
    let ended = false;
    const end = () => {
      if (ended) return; ended = true;
      setWarn(false);
      sessionStorage.setItem("la_idle_out", "1");
      sessionStorage.setItem("la_signed_out_at", String(Date.now()));
      localStorage.removeItem(IDLE_KEY);
      void supabase.auth.signOut();
    };
    const check = () => {
      const l = last(); if (!l) return;
      const idle = now() - l;
      if (idle > limit) end(); else setWarn(idle > warnAt);
    };
    check(); // reopened after a long break
    let lastWrite = 0;
    const mark = (t: number) => { lastWrite = t; localStorage.setItem(IDLE_KEY, String(t)); setWarn(false); };
    if (!ended) mark(now());
    const touch = () => { const t = now(); if (t - lastWrite > 15_000) { check(); if (!ended) mark(t); } };
    setStay(() => () => { check(); if (!ended) mark(now()); });
    const evs = ["pointerdown", "keydown", "touchstart", "scroll", "wheel"];
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    const iv = window.setInterval(check, 5_000);
    return () => { evs.forEach((e) => window.removeEventListener(e, touch)); document.removeEventListener("visibilitychange", onVis); clearInterval(iv); };
  }, [enabled]);
  return { warn, stay };
}

/** "You'll be signed out in 1 minute" bar with a Stay signed in button. */
export function IdleWarning() {
  const { session } = useAuth();
  const { warn, stay } = useIdleLogout(!!session);
  if (!warn) return null;
  return (
    <div className="idle-warn" role="alertdialog" aria-live="assertive">
      <span>You'll be signed out in 1 minute because there's been no activity.</span>
      <button className="btn" onClick={() => stay()}>Stay signed in</button>
    </div>
  );
}
