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
export const signOut = async () => { try { const g = await import("./geofence"); await g.disableWifiClockIn(); } catch { /* ignore */ } return supabase.auth.signOut(); };
