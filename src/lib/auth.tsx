import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Profile } from "./types";

interface AuthState { session: Session | null; profile: Profile | null; loading: boolean; error: string | null; refresh: () => Promise<void> }
const Ctx = createContext<AuthState>({ session: null, profile: null, loading: true, error: null, refresh: async () => {} });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(s: Session | null) {
    setSession(s); setError(null);
    if (!s) { setProfile(null); setLoading(false); return; }
    const { data, error } = await supabase.from("profiles").select("*").eq("id", s.user.id).maybeSingle();
    if (error) setError(error.message);
    else if (!data) setError("This login has no staff profile. Ask the owner to set up your account.");
    else if (!data.active) setError("Your account has been deactivated. Please contact the owner.");
    setProfile(data && data.active ? (data as Profile) : null);
    setLoading(false);
  }

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => load(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { void load(s); });
    return () => sub.subscription.unsubscribe();
  }, []);

  return <Ctx.Provider value={{ session, profile, loading, error, refresh: async () => load((await supabase.auth.getSession()).data.session) }}>{children}</Ctx.Provider>;
}
export const useAuth = () => useContext(Ctx);
export const signOut = async () => { try { const g = await import("./geofence"); await g.disableWifiClockIn(); } catch { /* ignore */ } localStorage.removeItem("la_last_activity"); return supabase.auth.signOut(); };

/** Sign everyone out after 15 minutes without touching the app (also checked when the app is reopened).
 *  Phone features (Wi-Fi clock-in, automatic clock-out) keep working; only the screen session ends. */
export const IDLE_MINUTES = 15;
const IDLE_KEY = "la_last_activity";
export function useIdleLogout(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    const limit = IDLE_MINUTES * 60_000;
    const now = () => Date.now();
    const last = () => +(localStorage.getItem(IDLE_KEY) || 0);
    let ended = false;
    const end = () => {
      if (ended) return; ended = true;
      sessionStorage.setItem("la_idle_out", "1");
      localStorage.removeItem(IDLE_KEY);
      void supabase.auth.signOut();
    };
    const check = () => { const l = last(); if (l && now() - l > limit) end(); };
    check(); // reopened after a long break
    if (!ended) localStorage.setItem(IDLE_KEY, String(now()));
    let lastWrite = 0;
    const touch = () => { const t = now(); if (t - lastWrite > 15_000) { lastWrite = t; check(); if (!ended) localStorage.setItem(IDLE_KEY, String(t)); } };
    const evs = ["pointerdown", "keydown", "touchstart", "scroll", "wheel"];
    evs.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const onVis = () => { if (document.visibilityState === "visible") check(); };
    document.addEventListener("visibilitychange", onVis);
    const iv = window.setInterval(check, 30_000);
    return () => { evs.forEach((e) => window.removeEventListener(e, touch)); document.removeEventListener("visibilitychange", onVis); clearInterval(iv); };
  }, [enabled]);
}
