export interface CashUp {
  id: string; business_id: string; business_name: string; cashup_date: string;
  counted_cash: number; counted_momo: number; expected_cash: number; expected_momo: number; difference: number;
  status: "balanced" | "short" | "over"; note: string | null; submitted_by: string; submitted_by_name: string | null; submitted_at: string;
  owner_note: string | null; reviewed_at: string | null;
}
export const accraToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
export const CASHUP_BADGE: Record<CashUp["status"], [string, string]> = { balanced: ["ok", "Balanced"], short: ["bad", "Short"], over: ["warn", "Over"] };
