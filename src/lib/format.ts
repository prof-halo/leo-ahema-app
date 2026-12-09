export const cedi = (n: number | string | null | undefined) =>
  "GH₵" + Number(n ?? 0).toLocaleString("en-GH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dateTime = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Accra" }) : "";
export const dateOnly = (s: string | null | undefined) =>
  s ? new Date(s + (s.length === 10 ? "T00:00:00Z" : "")).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "";
export const FLAG_LABELS: Record<string, string> = {
  not_clocked_in: "Not clocked in",
  no_location: "No location",
  late_upload: "Uploaded late",
  device_clock_ahead: "Phone clock wrong",
  outside_workplace: "Outside workplace",
  low_gps_accuracy: "Weak GPS",
  workplace_location_not_set: "Workplace location not set",
  late_arrival: "Late arrival",
  early_departure: "Early departure",
  clock_out_no_location: "Clock-out without location",
  auto_clock_out: "Auto clock-out",
  nightly_clock_out: "Clocked out at 11 pm",
};
export const hoursBetween = (a: string, b: string | null) => {
  const ms = (b ? new Date(b).getTime() : Date.now()) - new Date(a).getTime();
  const m = Math.max(0, Math.round(ms / 60000));
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
};
export const timeOnly = (s: string | null | undefined) =>
  s ? new Date(s).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Accra" }) : "";
export function newKey(): string {
  if (crypto?.randomUUID) return crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16));
}
export function randomPassword(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
  const a = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(a, (x) => chars[x % chars.length]).join("");
}
