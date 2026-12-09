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

export interface PayCommission {
  /** 30% of every project the employee has brought in or written, finished or not. */
  gathered: number; earned: number; pending: number; paid_total: number; owed: number; projects: number;
  /** Commission actually paid in the payslip month. */
  paid_month: number; payments_month: CommissionPayment[];
}

/** Adds each employee's project commission to payroll rows (RLS: staff only get their own projects and payments). */
export async function withCommission<T extends { employee_id: string; month?: string }>(rows: T[], month: string): Promise<(T & { pc: PayCommission })[]> {
  const { supabase } = await import("./supabase");
  const [ps, cp] = await Promise.all([
    supabase.from("project_status").select("*"),
    supabase.from("commission_payments").select("*").order("paid_on"),
  ]);
  const projects = (ps.data as ProjectRow[] | null) ?? []; const pays = (cp.data as CommissionPayment[] | null) ?? [];
  const by = new Map(commissionByStaff(projects, pays).map((s) => [s.employee_id, s]));
  const m0 = month.slice(0, 7);
  return rows.map((r) => {
    const s = by.get(r.employee_id);
    const pm = pays.filter((p) => p.employee_id === r.employee_id && p.paid_on.slice(0, 7) === m0);
    const paidTotal = pays.filter((p) => p.employee_id === r.employee_id).reduce((a, p) => a + +p.amount, 0);
    return { ...r, pc: {
      gathered: s ? s.earned + s.pending : 0, earned: s?.earned ?? 0, pending: s?.pending ?? 0, projects: s?.projects ?? 0,
      paid_total: paidTotal, owed: Math.max(0, (s?.earned ?? 0) - paidTotal),
      paid_month: pm.reduce((a, p) => a + +p.amount, 0), payments_month: pm,
    } };
  });
}
