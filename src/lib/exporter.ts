import { supabase } from "./supabase";
import { FLAG_LABELS } from "./format";
import type { AttendanceSession, Transaction } from "./types";
import { BLACK, COMPANY, contactLine, GOLD, logoDataUrl, pdfFooters, sheetWatermark, pdfLetterhead, pdfSignatures } from "./company";

export interface Summary {
  totals: { income: number; expense: number; count: number; flagged: number };
  by_business: { name: string; income: number; expense: number; count: number }[];
  by_day: { day: string; income: number; expense: number }[];
  by_category: { type: string; category: string; amount: number; count: number }[];
  by_payment: { method: string | null; type: string; amount: number }[];
  by_employee: { name: string | null; code: string | null; income: number; expense: number; count: number }[];
  attendance: { name: string; code: string; days: number; hours: number; auto_closed: number; unverified: number; open: number }[];
}
export interface Range { from: string; to: string; businessId: string | null; businessName: string }

const PAGE = 1000;
/** Fetches every row in the range (the API returns at most 1,000 rows per request). */
async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; ; i += PAGE) {
    const { data, error } = await build(i, i + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data as T[]) ?? [];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

export function fetchTransactions(r: Range) {
  return all<Transaction>((a, b) => {
    let q = supabase.from("transactions").select("*").gte("txn_date", r.from).lte("txn_date", r.to).order("txn_date").order("server_received_at");
    if (r.businessId) q = q.eq("business_id", r.businessId);
    return q.range(a, b);
  });
}
export function fetchAttendance(r: Range) {
  return all<AttendanceSession>((a, b) => {
    let q = supabase.from("attendance_sessions").select("*").gte("clock_in_device_at", r.from + "T00:00:00Z").lte("clock_in_device_at", r.to + "T23:59:59Z").order("clock_in_device_at");
    if (r.businessId) q = q.eq("business_id", r.businessId);
    return q.range(a, b);
  });
}

const accra = (s: string | null, opt: Intl.DateTimeFormatOptions) => (s ? new Date(s).toLocaleString("en-GB", { ...opt, timeZone: "Africa/Accra" }) : "");
const t24 = (s: string | null) => accra(s, { hour: "2-digit", minute: "2-digit" });
const d = (s: string | null) => accra(s, { day: "2-digit", month: "2-digit", year: "numeric" });
const hrs = (a: string, b: string | null) => (b ? Math.round(((new Date(b).getTime() - new Date(a).getTime()) / 3600000) * 100) / 100 : null);
const flags = (f: string[]) => f.map((x) => FLAG_LABELS[x] ?? x).join(", ");
const fileTag = (r: Range) => `${r.businessName.replace(/\s+/g, "")}_${r.from}_to_${r.to}`;

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/** Excel workbook. The Transactions sheet keeps the same first 8 columns as tblEntries so rows can be pasted into the workbook. */
export async function exportExcel(r: Range, s: Summary) {
  const [{ default: ExcelJS }, txns, att] = await Promise.all([import("exceljs"), fetchTransactions(r), fetchAttendance(r)]);
  const wb = new ExcelJS.Workbook();
  wb.creator = COMPANY.name; wb.company = COMPANY.name; wb.created = new Date();
  const money = '"GH₵"#,##0.00';
  const head = (ws: import("exceljs").Worksheet) => { const row = ws.getRow(1); row.font = { bold: true, color: { argb: "FFFFFFFF" } }; row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF0C0C0C" } }; row.font = { bold: true, color: { argb: "FFE3B341" } }; ws.views = [{ state: "frozen", ySplit: 1 }]; };

  const sum = wb.addWorksheet("Summary");
  sum.columns = [{ width: 28 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 10 }];
  // Letterhead: logo in A1:A5 on black, company details beside it in gold.
  for (let i = 1; i <= 6; i++) { sum.getRow(i).height = i <= 5 ? 18 : 6; for (let c = 1; c <= 5; c++) sum.getCell(i, c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: i === 6 ? "FFE3B341" : "FF0C0C0C" } }; }
  try {
    const img = wb.addImage({ base64: (await logoDataUrl()).split(",")[1], extension: "png" });
    sum.addImage(img, { tl: { col: 0.15, row: 0.1 }, ext: { width: 110, height: 110 } });
  } catch { /* logo optional */ }
  const gold = { argb: "FFE3B341" }, cream = { argb: "FFEBE1C8" };
  sum.getCell("B1").value = COMPANY.name.toUpperCase(); sum.getCell("B1").font = { bold: true, size: 15, color: gold };
  sum.getCell("B2").value = COMPANY.businesses; sum.getCell("B2").font = { size: 10, color: cream };
  sum.getCell("B3").value = `Email: ${COMPANY.email}   Tel: ${COMPANY.phone}`; sum.getCell("B3").font = { size: 10, color: cream };
  sum.getCell("B4").value = `CEO: ${COMPANY.ceo}`; sum.getCell("B4").font = { size: 10, color: cream };
  sum.getCell("B5").value = `Financial report: ${r.businessName}, ${r.from} to ${r.to}`; sum.getCell("B5").font = { bold: true, size: 11, color: gold };
  sum.addRow([]);
  sum.addRow([`Voided transactions excluded. Generated ${new Date().toLocaleString("en-GB", { timeZone: "Africa/Accra" })} (Accra time).`]).font = { italic: true, size: 9 };
  sum.addRow([]);
  sum.addRow(["Business", "Income", "Expenses", "Net", "Count"]).font = { bold: true };
  for (const b of s.by_business) sum.addRow([b.name, +b.income, +b.expense, b.income - b.expense, b.count]);
  sum.addRow(["Total", +s.totals.income, +s.totals.expense, s.totals.income - s.totals.expense, s.totals.count]).font = { bold: true };
  sum.addRow([]);
  sum.addRow(["Category", "Type", "Amount", "", "Count"]).font = { bold: true };
  for (const c of s.by_category) sum.addRow([c.category, c.type, +c.amount, null, c.count]);
  [2, 3, 4].forEach((c) => (sum.getColumn(c).numFmt = money));

  const ws = wb.addWorksheet("Transactions");
  ws.columns = [
    { header: "Date", key: "date", width: 12 }, { header: "Time Recorded", key: "time", width: 10 }, { header: "Business", key: "biz", width: 14 },
    { header: "Type", key: "type", width: 9 }, { header: "Category", key: "cat", width: 24 }, { header: "Description", key: "desc", width: 34 },
    { header: "Payment Method", key: "pay", width: 15 }, { header: "Amount (GH₵)", key: "amt", width: 13, style: { numFmt: "#,##0.00" } },
    { header: "Transaction ID", key: "ref", width: 18 }, { header: "Employee ID", key: "ecode", width: 11 }, { header: "Employee", key: "ename", width: 18 },
    { header: "Server Received (Accra)", key: "srv", width: 20 }, { header: "Status", key: "status", width: 10 }, { header: "Flags", key: "flags", width: 30 },
  ];
  for (const t of txns) ws.addRow({
    date: new Date(t.txn_date + "T00:00:00Z"), time: t24(t.device_recorded_at ?? t.server_received_at), biz: t.business_name, type: t.type, cat: t.category_name,
    desc: t.description ?? "", pay: t.payment_method_name ?? "", amt: Number(t.amount), ref: t.reference, ecode: t.employee_code ?? "", ename: t.employee_name ?? "",
    srv: `${d(t.server_received_at)} ${t24(t.server_received_at)}`, status: t.status, flags: flags(t.flags),
  });
  ws.getColumn("date").numFmt = "dd/mm/yyyy";
  head(ws); ws.autoFilter = { from: "A1", to: "N1" };

  const wa = wb.addWorksheet("Attendance");
  wa.columns = [
    { header: "Date", key: "date", width: 12 }, { header: "Employee ID", key: "code", width: 11 }, { header: "Employee", key: "name", width: 18 },
    { header: "Business", key: "biz", width: 14 }, { header: "Clock In", key: "in", width: 9 }, { header: "Clock Out", key: "out", width: 9 },
    { header: "Hours", key: "hrs", width: 8 }, { header: "Status", key: "status", width: 14 }, { header: "Clock-out method", key: "method", width: 16 },
    { header: "In verified", key: "ver", width: 11 }, { header: "Distance at clock-in (m)", key: "dist", width: 12 }, { header: "Flags", key: "flags", width: 30 }, { header: "Owner note", key: "note", width: 28 },
  ];
  for (const a of att) wa.addRow({
    date: d(a.clock_in_device_at), code: a.employee_code, name: a.employee_name, biz: a.business_name, in: t24(a.clock_in_device_at), out: t24(a.clock_out_device_at),
    hrs: hrs(a.clock_in_device_at, a.clock_out_device_at), status: a.status, method: a.clock_out_method ?? "", ver: a.clock_in_verified ? "Yes" : "No",
    dist: a.clock_in_distance_m != null ? Math.round(a.clock_in_distance_m) : "", flags: flags(a.flags), note: a.owner_note ?? "",
  });
  head(wa);
  for (const sh of [sum, ws, wa]) sh.headerFooter = { oddFooter: `&8${COMPANY.name}  |  ${contactLine.replace(/&/g, "&&")}  |  Page &P of &N` };

  await sheetWatermark(wb);
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `LeoAhema_${fileTag(r)}.xlsx`);
  return { transactions: txns.length, attendance: att.length };
}

/** PDF summary report with the transaction list. */
export async function exportPdf(r: Range, s: Summary) {
  const [{ jsPDF }, { autoTable }, txns] = await Promise.all([import("jspdf"), import("jspdf-autotable"), fetchTransactions(r)]);
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const c = (n: number) => "GHS " + Number(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const navy = BLACK;
  const y0 = await pdfLetterhead(doc, "FINANCIAL REPORT", `${r.businessName}  |  ${r.from} to ${r.to}`);
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`Voided transactions excluded. Generated ${new Date().toLocaleString("en-GB", { timeZone: "Africa/Accra" })} (Accra time).`, 40, y0);
  doc.setFontSize(12); doc.setTextColor(30); doc.setFont("helvetica", "bold");
  doc.text(`Income ${c(s.totals.income)}    Expenses ${c(s.totals.expense)}    Net ${c(s.totals.income - s.totals.expense)}    Transactions ${s.totals.count}`, 40, y0 + 20);
  doc.setFont("helvetica", "normal");
  autoTable(doc, { startY: y0 + 32, head: [["Business", "Income", "Expenses", "Net", "Count"]], headStyles: { fillColor: navy, textColor: GOLD },
    body: s.by_business.map((b) => [b.name, c(b.income), c(b.expense), c(b.income - b.expense), String(b.count)]), columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" } } });
  autoTable(doc, { head: [["Category", "Type", "Amount", "Count"]], headStyles: { fillColor: navy, textColor: GOLD },
    body: s.by_category.map((x) => [x.category, x.type, c(x.amount), String(x.count)]), columnStyles: { 2: { halign: "right" } } });
  if (s.attendance.length) autoTable(doc, { head: [["Employee", "Days", "Hours", "Auto clock-outs", "Unverified clock-ins"]], headStyles: { fillColor: navy, textColor: GOLD },
    body: s.attendance.map((a) => [`${a.name} (${a.code})`, String(a.days), String(a.hours), String(a.auto_closed), String(a.unverified)]) });
  doc.addPage();
  doc.setFontSize(13); doc.setTextColor(30); doc.text("Transactions", 40, 40);
  autoTable(doc, { startY: 52, margin: { bottom: 44 }, styles: { fontSize: 8 }, headStyles: { fillColor: navy, textColor: GOLD },
    head: [["Date", "Time", "Ref", "Business", "Type", "Category", "Description", "Payment", "Amount", "Employee", "Status"]],
    body: txns.map((t) => [d(t.txn_date + "T12:00:00Z"), t24(t.device_recorded_at ?? t.server_received_at), t.reference, t.business_name, t.type, t.category_name, t.description ?? "", t.payment_method_name ?? "", c(Number(t.amount)), t.employee_name ?? "", t.status]),
    columnStyles: { 8: { halign: "right" } } });
  { // sign-off on the last page
    const H = doc.internal.pageSize.getHeight();
    let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 60) + 70;
    if (y > H - 90) { doc.addPage(); y = 110; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(30); doc.text("Prepared and approved by", 40, y - 44);
    pdfSignatures(doc, y);
  }
  pdfFooters(doc);
  doc.save(`LeoAhema_${fileTag(r)}.pdf`);
  return { transactions: txns.length };
}
