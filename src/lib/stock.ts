export interface StockItem { id: string; business_id: string; business_name: string; name: string; unit: string; unit_cost: number; reorder_level: number; active: boolean; sort_order: number; level: number }
export interface StockMove { id: string; item_id: string; kind: "received" | "used" | "sold" | "damaged" | "count"; qty: number; unit_cost: number; level_after: number; note: string | null; moved_on: string; created_by_name: string | null; created_at: string }
export const KIND_LABEL: Record<StockMove["kind"], string> = { received: "Received", used: "Used", sold: "Sold", damaged: "Damaged / lost", count: "Stock count" };
export const num = (n: number | string) => Number(n).toLocaleString("en-GB", { maximumFractionDigits: 2 });
export const isLow = (i: StockItem) => +i.reorder_level > 0 && +i.level <= +i.reorder_level;
