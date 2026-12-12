// LeoPrints project work: contracts, payments and the staff's 30% commission.
export interface ProjectRow {
  id: string; project_code: string; date_agreed: string; student_name: string; index_number: string | null; topic: string | null; nature: string | null;
  amount_charged: number; employee_id: string | null; employee_name: string | null; employee_code: string | null; commission_percent: number;
  completion_date: string | null; verification_date: string | null; note: string | null;
  paid: number; remaining: number; commission_pool: number; commission_earned_flag: boolean; payment_status: string; commission_paid: number;
}
export interface ProjectPayment { id: string; project_id: string; paid_on: string; amount: number; payment_method: string | null; note: string | null }
export interface CommissionPayment { id: string; employee_id: string; project_id: string | null; paid_on: string; amount: number; payment_method: string | null; note: string | null }

export interface StaffCommission { employee_id: string; name: string; code: string | null; projects: number; earned: number; pending: number; paid: number; outstanding: number; brought: number; received: number; finished: number }

/** Commission earned on one project so far: its % of what the client has actually paid (never more than the price). */
export const earnedOn = (r: ProjectRow) => Math.round(Math.min(+r.paid, +r.amount_charged) * +r.commission_percent) / 100;

/** Commission is earned as clients pay: 30% of every cedi received. "pending" is the rest of the 30% still to be paid by clients. */
export function commissionByStaff(rows: ProjectRow[], paid: CommissionPayment[]): StaffCommission[] {
  const m = new Map<string, StaffCommission>();
  for (const r of rows) {
    if (!r.employee_id) continue;
    const s = m.get(r.employee_id) ?? { employee_id: r.employee_id, name: r.employee_name ?? "", code: r.employee_code, projects: 0, earned: 0, pending: 0, paid: 0, outstanding: 0, brought: 0, received: 0, finished: 0 };
    const e = earnedOn(r);
    s.projects++; s.brought += +r.amount_charged; s.received += Math.min(+r.paid, +r.amount_charged);
    s.earned += e; s.pending += Math.max(0, +r.commission_pool - e); if (r.commission_earned_flag) s.finished++;
    m.set(r.employee_id, s);
  }
  for (const p of paid) { const s = m.get(p.employee_id); if (s) s.paid += +p.amount; }
  for (const s of m.values()) s.outstanding = Math.max(0, s.earned - s.paid);
  return [...m.values()].sort((a, b) => b.brought - a.brought);
}

export function projectStage(r: ProjectRow): { cls: string; label: string } {
  if (r.commission_earned_flag) return { cls: "ok", label: "Done: fully paid and verified" };
  if (r.completion_date && !r.verification_date) return { cls: "warn", label: "Completed, awaiting verification" };
  if (r.completion_date) return { cls: "warn", label: "Completed, awaiting full payment" };
  return { cls: "", label: "In progress" };
}

export interface PayCommission {
  /** 30% of every project the employee has brought in or written, whether clients have paid yet or not. */
  gathered: number; earned: number; pending: number; paid_total: number; owed: number; projects: number;
  /** Commission actually paid in the payslip month. */
  paid_month: number; payments_month: CommissionPayment[];
  /** Commission earned so far = 30% of the money clients have actually paid on the employee's projects. */
  received: number; earned_so_far: number;
  /** Part of earned_so_far that comes from client payments made in the payslip month. */
  received_month: number; earned_month: number;
}

/** Commission earned from client payments: each payment (capped at the project price) times the project's commission %. */
export function earnedFromPayments(projects: ProjectRow[], pays: ProjectPayment[], month?: string) {
  const out = new Map<string, { received: number; earned: number; received_month: number; earned_month: number }>();
  const byProject = new Map(projects.map((p) => [p.id, p]));
  const left = new Map(projects.map((p) => [p.id, +p.amount_charged]));
  const m0 = month?.slice(0, 7);
  for (const x of [...pays].sort((a, b) => a.paid_on.localeCompare(b.paid_on))) {
    const p = byProject.get(x.project_id); if (!p?.employee_id) continue;
    const amt = Math.max(0, Math.min(+x.amount, left.get(p.id) ?? 0)); left.set(p.id, (left.get(p.id) ?? 0) - amt);
    const com = Math.round(amt * +p.commission_percent) / 100;
    const s = out.get(p.employee_id) ?? { received: 0, earned: 0, received_month: 0, earned_month: 0 };
    s.received += amt; s.earned += com;
    if (m0 && x.paid_on.slice(0, 7) === m0) { s.received_month += amt; s.earned_month += com; }
    out.set(p.employee_id, s);
  }
  return out;
}

/** Adds each employee's project commission to payroll rows (RLS: staff only get their own projects and payments). */
export async function withCommission<T extends { employee_id: string; month?: string }>(rows: T[], month: string): Promise<(T & { pc: PayCommission })[]> {
  const { supabase } = await import("./supabase");
  const [ps, cp, pp] = await Promise.all([
    supabase.from("project_status").select("*"),
    supabase.from("commission_payments").select("*").order("paid_on"),
    supabase.from("project_payments").select("*").order("paid_on"),
  ]);
  const projects = (ps.data as ProjectRow[] | null) ?? []; const pays = (cp.data as CommissionPayment[] | null) ?? [];
  const by = new Map(commissionByStaff(projects, pays).map((s) => [s.employee_id, s]));
  const m0 = month.slice(0, 7);
  const fromPay = earnedFromPayments(projects, (pp.data as ProjectPayment[] | null) ?? [], month);
  return rows.map((r) => {
    const s = by.get(r.employee_id); const fp = fromPay.get(r.employee_id);
    const pm = pays.filter((p) => p.employee_id === r.employee_id && p.paid_on.slice(0, 7) === m0);
    const paidTotal = pays.filter((p) => p.employee_id === r.employee_id).reduce((a, p) => a + +p.amount, 0);
    return { ...r, pc: {
      gathered: s ? s.earned + s.pending : 0, earned: s?.earned ?? 0, pending: s?.pending ?? 0, projects: s?.projects ?? 0,
      paid_total: paidTotal, owed: Math.max(0, (s?.earned ?? 0) - paidTotal),
      paid_month: pm.reduce((a, p) => a + +p.amount, 0), payments_month: pm,
      received: fp?.received ?? 0, earned_so_far: fp?.earned ?? 0, received_month: fp?.received_month ?? 0, earned_month: fp?.earned_month ?? 0,
    } };
  });
}
