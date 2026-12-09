import { saveFile } from "./saveFile";
import { monthLabel, monthStart, type Pay } from "./payroll";
import { BLACK, COMPANY, GOLD, pdfFooters, pdfLetterhead, pdfSignatures } from "./company";

// The built-in PDF fonts have no cedi sign, so PDFs use "GHS".
const money = (v: number | string) => "GHS " + Number(v || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS: Record<string, string> = { present: "On time", late: "Late", absent: "Absent", excused: "Excused", not_yet: "Today" };
const KIND: Record<string, string> = { bonus: "Bonus", deduction: "Other deduction", excused_day: "Excused day", cancelled: "Salary cancelled by CEO" };
const fmtDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });

type Doc = import("jspdf").jsPDF;
type AT = typeof import("jspdf-autotable").autoTable;

async function drawSlip(doc: Doc, autoTable: AT, p: Pay, month: string) {
  const finished = month < monthStart();
  const W = doc.internal.pageSize.getWidth();
  const y0 = await pdfLetterhead(doc, "PAYSLIP", monthLabel(month));
  doc.setTextColor(30);
  autoTable(doc, {
    startY: y0, theme: "plain", styles: { fontSize: 9.5, cellPadding: 2 }, columnStyles: { 0: { fontStyle: "bold", cellWidth: 120 } },
    body: [["Employee", p.name], ["Employee ID", p.code], ["Pay period", monthLabel(month) + (finished ? "" : " (month not finished, figures so far)")],
      ["Working days", `${p.working_days} (one day = ${money(p.daily_rate)})`],
      ["Attendance", `Present ${p.present}, late ${p.late_days}${p.late_minutes ? ` (${p.late_minutes} min)` : ""}, absent ${p.absent}, excused ${p.excused}`]],
  });

  const earn: [string, string][] = p.earned_salary !== undefined && +p.earned_salary !== +p.salary
    ? [[`Salary earned so far: ${p.days_counted} of ${p.working_days} working days x ${money(p.daily_rate)} (monthly salary ${money(p.salary)})`, money(p.earned_salary)]]
    : [["Monthly salary", money(p.salary)]];
  if (+p.bonus) earn.push(["Bonus (at the CEO's discretion)", money(p.bonus)]);
  const ded: [string, string][] = [];
  const prop = +(p.proposed_attendance_deduction ?? 0), st = p.attendance_status ?? "none";
  if (prop || p.attendance_review) {
    const why = [+p.absence_deduction ? `absence ${p.absent} day${p.absent === 1 ? "" : "s"}` : "", +p.lateness_deduction ? `lateness ${p.late_minutes} min` : ""].filter(Boolean).join(", ");
    const label = st === "pending" ? `Attendance (${why}): proposed ${money(prop)}, awaiting CEO approval` : st === "waived" ? `Attendance (${why}): waived by CEO` : `Attendance (${why}), approved by CEO${p.attendance_review?.note ? `: ${p.attendance_review.note}` : ""}`;
    ded.push([label, money(p.attendance_deduction ?? 0)]);
  }
  if (+p.other_deductions) ded.push(["Other deductions (CEO)", money(p.other_deductions)]);
  for (const a of p.adjustments.filter((x) => x.kind === "cancelled")) ded.push([`Salary cancelled by CEO${a.work_date ? ` (${fmtDay(a.work_date)})` : ""}: ${a.note ?? ""}`, money(a.amount)]);
  if (!ded.length) ded.push(["No deductions", money(0)]);
  const grossTotal = +(p.earned_salary ?? p.salary) + +(p.bonus || 0);

  autoTable(doc, {
    head: [["Earnings", "Amount"]], headStyles: { fillColor: BLACK, textColor: GOLD }, styles: { fontSize: 9.5, cellPadding: 3 }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
    body: [...earn, [{ content: "Total earnings", styles: { fontStyle: "bold" } }, { content: money(grossTotal), styles: { fontStyle: "bold" } }]],
  });
  autoTable(doc, {
    head: [["Deductions", "Amount"]], headStyles: { fillColor: [150, 60, 30] }, styles: { fontSize: 9.5, cellPadding: 3 }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
    body: [...ded, [{ content: "Total deductions", styles: { fontStyle: "bold" } }, { content: money(p.total_deductions), styles: { fontStyle: "bold" } }]],
  });
  autoTable(doc, {
    theme: "plain", styles: { fontSize: 13, fontStyle: "bold", cellPadding: 5, fillColor: [250, 243, 222] }, columnStyles: { 1: { halign: "right", cellWidth: 160 } },
    body: [[finished ? "NET PAY" : "NET PAY SO FAR", money(p.net_pay)]],
  });

  if (p.pc && (p.pc.gathered || p.pc.paid_total)) {
    const c = p.pc;
    autoTable(doc, {
      head: [["Project commission (30% of project work)", "Amount"]], headStyles: { fillColor: [40, 110, 70] }, styles: { fontSize: 9.5, cellPadding: 3 }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
      body: [
        ...c.payments_month.map((x) => [`Paid ${fmtDay(x.paid_on)}${x.payment_method ? ` (${x.payment_method})` : ""}${x.note ? ` - ${x.note}` : ""}`, money(x.amount)]),
        [{ content: "Commission paid this month", styles: { fontStyle: "bold" } }, { content: money(c.paid_month), styles: { fontStyle: "bold" } }],
        [`Gathered so far: ${c.projects} project${c.projects === 1 ? "" : "s"} (${money(c.earned)} earned, ${money(c.pending)} awaiting completion)`, money(c.gathered)],
        ["Commission paid to date / still owed", `${money(c.paid_total)} / ${money(c.owed)}`],
      ],
    });
    if (c.paid_month) autoTable(doc, {
      theme: "plain", styles: { fontSize: 12, fontStyle: "bold", cellPadding: 5, fillColor: [250, 243, 222] }, columnStyles: { 1: { halign: "right", cellWidth: 160 } },
      body: [["TOTAL RECEIVED (SALARY + COMMISSION)", money(+p.net_pay + c.paid_month)]],
    });
  }

  const adj = p.adjustments.filter((a) => a.note || a.kind !== "excused_day");
  if (adj.length) autoTable(doc, {
    margin: { bottom: 180 }, head: [["Adjustment", "Date / amount", "Note"]], headStyles: { fillColor: [90, 100, 115] }, styles: { fontSize: 8.5, cellPadding: 2.5 },
    body: adj.map((a) => [KIND[a.kind] ?? a.kind, a.work_date ? fmtDay(a.work_date) : money(a.amount), a.note ?? ""]),
  });
  const marked = p.days.filter((d) => d.status !== "present");
  if (marked.length) autoTable(doc, {
    margin: { bottom: 180 }, head: [["Day", "Status", "Clock-in", "Deduction"]], headStyles: { fillColor: [90, 100, 115] }, styles: { fontSize: 8.5, cellPadding: 2.5 }, columnStyles: { 3: { halign: "right" } },
    body: marked.map((d) => [fmtDay(d.date), STATUS[d.status] + (d.late_minutes ? ` ${d.late_minutes} min` : ""), d.clock_in ?? "", +d.deduction ? money(d.deduction) : ""]),
  });

  const H = doc.internal.pageSize.getHeight();
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(110);
  doc.text(doc.splitTextToSize("Attendance deductions are proposed by the app (one day = monthly salary / working days; absence = one day unless excused; lateness after the grace period is pro-rated, at most half a day) and only apply once verified and approved by the CEO. Bonuses are at the CEO's discretion. Commission is 30% of project work only and is paid separately.", W - 80), 40, H - 170);
  pdfSignatures(doc, H - 102);
  doc.setFontSize(7.5); doc.setTextColor(110);
  doc.text(`Generated ${new Date().toLocaleString("en-GB")} from the ${COMPANY.name} app.`, 40, H - 44);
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
  await drawSlip(doc, autoTable, p, month);
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `Payslip-${slug(p.code)}-${slug(p.name)}-${month.slice(0, 7)}.pdf`);
}

/** Every employee's payslip for the month, one page each, in a single PDF. */
export async function downloadAllPayslips(rows: Pay[], month: string) {
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  for (let i = 0; i < rows.length; i++) { if (i) doc.addPage(); await drawSlip(doc, autoTable, rows[i], month); }
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `Payslips-all-staff-${month.slice(0, 7)}.pdf`);
}
