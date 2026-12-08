import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { Business, Category, PaymentMethod } from "./types";

const CACHE = "la_refdata_v1";
interface RefData { businesses: Business[]; categories: Category[]; methods: PaymentMethod[] }

/** Businesses, categories and payment methods; cached so the form also works offline. */
export function useRefData(includeInactive = false) {
  const cached: RefData | null = (() => { try { return JSON.parse(localStorage.getItem(CACHE) || "null"); } catch { return null; } })();
  const [data, setData] = useState<RefData>(cached ?? { businesses: [], categories: [], methods: [] });
  const [loading, setLoading] = useState(!cached);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    (async () => {
      const [b, c, m] = await Promise.all([
        supabase.from("businesses").select("*").order("sort_order").order("name"),
        supabase.from("categories").select("*").order("type").order("sort_order").order("name"),
        supabase.from("payment_methods").select("*").order("sort_order").order("name"),
      ]);
      if (!b.error && !c.error && !m.error) {
        const d = { businesses: b.data as Business[], categories: c.data as Category[], methods: m.data as PaymentMethod[] };
        setData(d); localStorage.setItem(CACHE, JSON.stringify(d));
      }
      setLoading(false);
    })();
  }, [version]);
  const f = <T extends { active: boolean }>(xs: T[]) => (includeInactive ? xs : xs.filter((x) => x.active));
  return { businesses: f(data.businesses), categories: f(data.categories), methods: f(data.methods), loading, reload: () => setVersion((v) => v + 1) };
}
