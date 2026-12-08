import { monthLabel, monthStart, type Pay } from "./payroll";

// The built-in PDF fonts have no cedi sign, so PDFs use "GHS".
const money = (v: number | string) => "GHS " + Number(v || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const navy: [number, number, number] = [23, 43, 77];
const STATUS: Record<string, string> = { present: "On time", late: "Late", absent: "Absent", excused: "Excused", not_yet: "Today" };
const KIND: Record<string, string> = { bonus: "Bonus", commission: "Extra commission", deduction: "Deduction", excused_day: "Excused day" };
const fmtDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });

type Doc = import("jspdf").jsPDF;
type AT = typeof import("jspdf-autotable").autoTable;

function drawSlip(doc: Doc, autoTable: AT, p: Pay, month: string) {
  const finished = month < monthStart();
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...navy); doc.rect(0, 0, W, 64, "F");
  doc.setTextColor(255); doc.setFont("helvetica", "bold"); doc.setFontSize(16);
  doc.text("Leo-Ahema Ventures", 40, 30);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10);
  doc.text("LeoPrints  |  LeoNet Wifi  |  Ahema Aqua", 40, 48);
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.text("PAYSLIP", W - 40, 30, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.text(monthLabel(month), W - 40, 48, { align: "right" });

  doc.setTextColor(30);
  autoTable(doc, {
    startY: 84, theme: "plain", styles: { fontSize: 10, cellPadding: 3 }, columnStyles: { 0: { fontStyle: "bold", cellWidth: 120 } },
    body: [["Employee", p.name], ["Employee ID", p.code], ["Pay period", monthLabel(month) + (finished ? "" : " (month not finished, figures so far)")],
      ["Working days", `${p.working_days} (one day = ${money(p.daily_rate)})`],
      ["Attendance", `Present ${p.present}, late ${p.late_days}${p.late_minutes ? ` (${p.late_minutes} min)` : ""}, absent ${p.absent}, excused ${p.excused}`]],
  });

  const earn: [string, string][] = [["Monthly salary", money(p.salary)]];
  if (+p.commission) earn.push([`Commission${+p.commission_percent ? ` (${+p.commission_percent}% of ${money(p.sales)} sales)` : ""}`, money(p.commission)]);
  if (+p.bonus) earn.push(["Bonus", money(p.bonus)]);
  const ded: [string, string][] = [];
  if (+p.absence_deduction) ded.push([`Absence (${p.absent} day${p.absent === 1 ? "" : "s"} x ${money(p.daily_rate)})`, money(p.absence_deduction)]);
  if (+p.lateness_deduction) ded.push([`Lateness (${p.late_days} day${p.late_days === 1 ? "" : "s"}, ${p.late_minutes} min)`, money(p.lateness_deduction)]);
  if (+p.other_deductions) ded.push(["Other deductions", money(p.other_deductions)]);
  if (!ded.length) ded.push(["No deductions", money(0)]);
  const grossTotal = +p.salary + +p.commission + +p.bonus;

  autoTable(doc, {
    head: [["Earnings", "Amount"]], headStyles: { fillColor: navy }, styles: { fontSize: 10 }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
    body: [...earn, [{ content: "Total earnings", styles: { fontStyle: "bold" } }, { content: money(grossTotal), styles: { fontStyle: "bold" } }]],
  });
  autoTable(doc, {
    head: [["Deductions", "Amount"]], headStyles: { fillColor: [150, 60, 30] }, styles: { fontSize: 10 }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
    body: [...ded, [{ content: "Total deductions", styles: { fontStyle: "bold" } }, { content: money(p.total_deductions), styles: { fontStyle: "bold" } }]],
  });
  autoTable(doc, {
    theme: "plain", styles: { fontSize: 13, fontStyle: "bold", cellPadding: 6, fillColor: [234, 241, 250] }, columnStyles: { 1: { halign: "right", cellWidth: 160 } },
    body: [[finished ? "NET PAY" : "NET PAY SO FAR", money(p.net_pay)]],
  });

  const adj = p.adjustments.filter((a) => a.note || a.kind !== "excused_day");
  if (adj.length) autoTable(doc, {
    head: [["Adjustment", "Date / amount", "Note"]], headStyles: { fillColor: [90, 100, 115] }, styles: { fontSize: 9 },
    body: adj.map((a) => [KIND[a.kind] ?? a.kind, a.work_date ? fmtDay(a.work_date) : money(a.amount), a.note ?? ""]),
  });
  const marked = p.days.filter((d) => d.status !== "present");
  if (marked.length) autoTable(doc, {
    head: [["Day", "Status", "Clock-in", "Deduction"]], headStyles: { fillColor: [90, 100, 115] }, styles: { fontSize: 9 }, columnStyles: { 3: { halign: "right" } },
    body: marked.map((d) => [fmtDay(d.date), STATUS[d.status] + (d.late_minutes ? ` ${d.late_minutes} min` : ""), d.clock_in ?? "", +d.deduction ? money(d.deduction) : ""]),
  });

  const H = doc.internal.pageSize.getHeight();
  doc.setFontSize(8); doc.setTextColor(110);
  doc.text(doc.splitTextToSize("One working day = monthly salary / working days in the month. A missed working day costs one day's pay unless excused. Lateness after the grace period costs its share of a day's pay, capped at half a day. Deductions never exceed the salary.", W - 80), 40, H - 46);
  doc.text(`Generated ${new Date().toLocaleString("en-GB")} from the Leo-Ahema app.`, 40, H - 24);
}

async function libs() {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { jsPDF, autoTable };
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** One employee's payslip as a PDF download. */
export async function downloadPayslip(p: Pay, month: string) {
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  drawSlip(doc, autoTable, p, month);
  doc.save(`Payslip-${slug(p.code)}-${slug(p.name)}-${month.slice(0, 7)}.pdf`);
}

/** Every employee's payslip for the month, one page each, in a single PDF. */
export async function downloadAllPayslips(rows: Pay[], month: string) {
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  rows.forEach((p, i) => { if (i) doc.addPage(); drawSlip(doc, autoTable, p, month); });
  doc.save(`Payslips-all-staff-${month.slice(0, 7)}.pdf`);
}
