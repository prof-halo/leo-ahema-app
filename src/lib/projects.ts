// LeoPrints project work: contracts, payments and the staff's 30% commission.
export interface ProjectRow {
  id: string; project_code: string; date_agreed: string; student_name: string; index_number: string | null; topic: string | null; nature: string | null;
  amount_charged: number; employee_id: string | null; employee_name: string | null; employee_code: string | null; commission_percent: number;
  completion_date: string | null; verification_date: string | null; note: string | null;
  paid: number; remaining: number; commission_pool: number; commission_earned_flag: boolean; payment_status: string; commission_paid: number;
}
export interface ProjectPayment { id: string; project_id: string; paid_on: string; amount: number; payment_method: string | null; note: string | null }
export interface CommissionPayment { id: string; employee_id: string; project_id: string | null; paid_on: string; amount: number; payment_method: string | null; note: string | null }

export interface StaffCommission { employee_id: string; name: string; code: string | null; projects: number; earned: number; pending: number; paid: number; outstanding: number; brought: number }

/** Commission is earned only when a project is fully paid, completed and verified. */
export function commissionByStaff(rows: ProjectRow[], paid: CommissionPayment[]): StaffCommission[] {
  const m = new Map<string, StaffCommission>();
  for (const r of rows) {
    if (!r.employee_id) continue;
    const s = m.get(r.employee_id) ?? { employee_id: r.employee_id, name: r.employee_name ?? "", code: r.employee_code, projects: 0, earned: 0, pending: 0, paid: 0, outstanding: 0, brought: 0 };
    s.projects++; s.brought += +r.amount_charged;
    if (r.commission_earned_flag) s.earned += +r.commission_pool; else s.pending += +r.commission_pool;
    m.set(r.employee_id, s);
  }
  for (const p of paid) { const s = m.get(p.employee_id); if (s) s.paid += +p.amount; }
  for (const s of m.values()) s.outstanding = Math.max(0, s.earned - s.paid);
  return [...m.values()].sort((a, b) => b.brought - a.brought);
}

export function projectStage(r: ProjectRow): { cls: string; label: string } {
  if (r.commission_earned_flag) return { cls: "ok", label: "Done: commission earned" };
  if (r.completion_date && !r.verification_date) return { cls: "warn", label: "Completed, awaiting verification" };
  if (r.completion_date) return { cls: "warn", label: "Completed, awaiting full payment" };
  return { cls: "", label: "In progress" };
}
