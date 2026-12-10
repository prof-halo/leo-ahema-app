export interface CashUp {
  id: string; business_id: string; business_name: string; cashup_date: string;
  counted_cash: number; counted_momo: number; expected_cash: number; expected_momo: number; difference: number;
  status: "balanced" | "short" | "over"; note: string | null; submitted_by: string; submitted_by_name: string | null; submitted_at: string;
  owner_note: string | null; reviewed_at: string | null;
  momo_lines?: { amount: number; who: string | null }[] | null; momo_recorded_in?: number | null; momo_statement_in?: number | null;
  momo_status?: "match" | "unrecorded" | "missing" | "mismatch" | null;
  momo_check?: { gap: number; itemised: boolean; not_recorded: { amount: number; who: string | null }[]; not_on_statement: { reference: string; amount: number; who: string | null }[] } | null;
}
export const accraToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Accra" });
export const CASHUP_BADGE: Record<CashUp["status"], [string, string]> = { balanced: ["ok", "Balanced"], short: ["bad", "Short"], over: ["warn", "Over"] };
export const MOMO_BADGE: Record<string, [string, string]> = {
  match: ["ok", "MoMo matches"], unrecorded: ["bad", "MoMo not recorded"], missing: ["warn", "MoMo missing"], mismatch: ["bad", "MoMo mismatch"],
};
