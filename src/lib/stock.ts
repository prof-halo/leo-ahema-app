import { useEffect } from "react";
export interface StockItem { id: string; business_id: string; business_name: string; name: string; unit: string; unit_cost: number; reorder_level: number; active: boolean; sort_order: number; level: number; pack_unit?: string | null; pack_size?: number | null }
export interface StockMove { id: string; item_id: string; transaction_id?: string | null; kind: "received" | "used" | "sold" | "damaged" | "count"; qty: number; unit_cost: number; level_after: number; note: string | null; moved_on: string; created_by_name: string | null; created_at: string }
export const KIND_LABEL: Record<StockMove["kind"], string> = { received: "Received", used: "Used", sold: "Sold", damaged: "Damaged / lost", count: "Stock count" };
export const num = (n: number | string) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
export const isLow = (i: StockItem) => +i.reorder_level > 0 && +i.level <= +i.reorder_level;
export interface StockHistoryRow { id: string; moved_on: string; item_name: string; unit: string; business_name: string; kind: StockMove["kind"]; qty: number; level_after: number; created_by_name: string | null; note: string | null; created_at: string }

/** Re-runs load every 20 s and whenever the app comes back to the screen, so staff and CEO stock pages stay in step. */
export function useLiveRefresh(load: () => void, ms = 20000) {
  useEffect(() => {
    const t = window.setInterval(() => { if (document.visibilityState === "visible") load(); }, ms);
    const v = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", v); window.addEventListener("focus", v);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", v); window.removeEventListener("focus", v); };
  }, [load, ms]);
}

/** "10 bags (300 sachets)" style text for a level, when the item has a pack size. */
export const packText = (i: Pick<StockItem, "unit" | "pack_unit" | "pack_size">, q: number) => {
  const ps = +(i.pack_size ?? 0);
  if (!i.pack_unit || ps <= 1) return "";
  const packs = Math.floor(Math.abs(q) / ps); const rest = Math.round((Math.abs(q) - packs * ps) * 100) / 100;
  return `${q < 0 ? "−" : ""}${num(packs)} ${i.pack_unit}${packs === 1 ? "" : "s"}${rest ? ` + ${num(rest)}` : ""}`;
};
