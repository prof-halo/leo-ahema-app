export type TxnType = "Income" | "Expense";
export interface Business {
  id: string; name: string; active: boolean; latitude: number | null; longitude: number | null;
  geofence_radius_m: number; grace_minutes: number; opening_time: string | null; closing_time: string | null;
  late_after_minutes: number; sort_order: number;
  brand_group?: "leo_ahema" | "path"; brand_name?: string | null; ownership_basis?: "capital" | "shares" | "stated";
  shares_in_issue?: number | null; shareholders_see_register?: boolean; contact_email?: string | null; contact_phone?: string | null;
}
export interface Category { id: string; name: string; type: TxnType; active: boolean; sort_order: number; brand_group?: string }
export interface PaymentMethod { id: string; name: string; active: boolean; sort_order: number }
export interface Profile {
  id: string; employee_code: string; full_name: string; position: string | null; employment_status: string;
  date_employed: string | null; phone: string | null; role: "owner" | "employee"; active: boolean; created_at: string;
  monthly_salary?: number | string; commission_percent?: number | string;
  photo_updated_at?: string | null;
  department?: string | null; business_unit_id?: string | null;
  transport_allowance?: number | string; communication_allowance?: number | string; other_allowance?: number | string;
  email?: string | null; index_number?: string | null; ghana_card?: string | null; date_of_birth?: string | null; address?: string | null;
  emergency_name?: string | null; emergency_phone?: string | null; profile_updated_at?: string | null;
}
export interface Transaction {
  id: string; reference: string; client_key: string; employee_id: string | null; employee_code: string | null; employee_name: string | null;
  business_id: string; business_name: string; type: TxnType; category_id: string | null; category_name: string; description: string | null;
  payment_method_id: string | null; payment_method_name: string | null; amount: number; txn_date: string;
  device_recorded_at: string | null; server_received_at: string; latitude: number | null; longitude: number | null; gps_accuracy_m: number | null;
  status: "submitted" | "flagged" | "corrected" | "voided" | "pending_approval"; flags: string[]; review_note: string | null; version: number;
  sync_status: "pending" | "synced" | "failed" | "skip"; source: string;
  items?: { id: string; name: string; unit: string; qty: number; price: number; total: number }[] | null; customer_name?: string | null;
}
export interface Correction {
  id: string; transaction_id: string; requested_by: string; reason: string; proposed: Record<string, unknown>;
  status: "pending" | "approved" | "rejected"; review_note: string | null; created_at: string; reviewed_at: string | null;
}
export interface AttendanceSession {
  id: string; employee_id: string; employee_code: string; employee_name: string; business_id: string; business_name: string;
  clock_in_device_at: string; clock_in_server_at: string; clock_in_lat: number | null; clock_in_lng: number | null; clock_in_accuracy_m: number | null;
  clock_in_distance_m: number | null; clock_in_verified: boolean;
  clock_out_device_at: string | null; clock_out_server_at: string | null; clock_out_lat: number | null; clock_out_lng: number | null;
  clock_out_method: "manual" | "auto_geofence" | "auto_nightly" | "owner" | null; status: "open" | "closed" | "auto_closed" | "corrected";
  pending_exit_at: string | null; auto_clockout_due_at: string | null; geofence_active: boolean; flags: string[];
  correction_reason: string | null; owner_note: string | null;
  left_early_at?: string | null; early_leave_reason?: string | null; early_leave_reason_at?: string | null;
}
export interface AttendanceCorrection {
  id: string; session_id: string; requested_by: string; reason: string; proposed_clock_out: string | null;
  status: "pending" | "approved" | "rejected"; review_note: string | null; created_at: string;
}
export interface Notice { id: string; kind: string; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string }
export interface PriceItem { id: string; business_id: string; category_id: string; name: string; unit: string; price: number; active: boolean; sort_order: number; stock_item_id?: string | null; stock_qty?: number | null; stock_items?: { name: string; unit: string } | null }
export interface ExpenseRequest {
  id: string; employee_id: string; employee_name: string | null; business_name: string; category_name: string; description: string | null;
  payment_method_name: string; amount: number; device_recorded_at: string; flags: string[]; status: "pending" | "approved" | "rejected";
  review_note: string | null; reviewed_at: string | null; created_at: string;
}
