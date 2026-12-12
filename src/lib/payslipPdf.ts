import { saveFile } from "./saveFile";
import { monthLabel, monthStart, type Pay } from "./payroll";
import { BLACK, COMPANY, GOLD, pdfFooters, pdfLetterhead, pdfSignatures } from "./company";

// The built-in PDF fonts have no cedi sign, so PDFs use "GHS".
const money = (v: number | string) => "GHS " + Number(v || 0).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const STATUS: Record<string, string> = { present: "On time", late: "Late", absent: "Absent", excused: "Excused", not_yet: "Today" };
const KIND: Record<string, string> = { bonus: "Bonus", overtime: "Overtime", allowance: "Allowance (one-off)", advance: "Salary advance repaid", deduction: "Other deduction", excused_day: "Excused day", cancelled: "Salary cancelled by CEO" };
const PAY_ST: Record<string, string> = { paid: "PAID", partial: "PARTIALLY PAID", pending: "PENDING", failed: "FAILED", none: "NOTHING DUE" };
const fmtDate = (d?: string | null) => (d ? new Date(d.length > 10 ? d : d + "T12:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Africa/Accra" }) : "");
const fmtDay = (d: string) => new Date(d + "T12:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", timeZone: "UTC" });

type Doc = import("jspdf").jsPDF;
type AT = typeof import("jspdf-autotable").autoTable;

async function drawSlip(doc: Doc, autoTable: AT, p: Pay, month: string, compact = false) {
  const finished = month < monthStart();
  const W = doc.internal.pageSize.getWidth();
  const y0 = await pdfLetterhead(doc, "PAYSLIP", monthLabel(month));
  doc.setTextColor(30);
  const fs = compact ? 8.5 : 9.5, pad = compact ? 2 : 3;
  const run = p.run?.status === "approved" ? "Approved CEO" : finished ? "Not yet approved" : "Month in progress (figures so far)";
  // Employee information (from the employee's profile).
  autoTable(doc, {
    startY: y0, theme: "plain", styles: { fontSize: fs, cellPadding: compact ? 1.5 : 2 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 92 }, 1: { cellWidth: 170 }, 2: { fontStyle: "bold", cellWidth: 92 } },
    body: [
      ["Employee", p.name, "Employee ID", p.code],
      ["Department", p.department || "Not recorded", "Job title", p.position || "Not recorded"],
      ["Business unit", p.business_unit || "All businesses", "Payslip no.", p.payslip_no ?? `LAV-${month.slice(0, 4)}${month.slice(5, 7)}-${p.code}`],
      ["Pay period", monthLabel(month) + (finished ? "" : " (so far)"), "Payroll status", run],
      ["Attendance", { content: `${p.working_days} working days (one day = ${money(p.daily_rate)})   |   Present ${p.present}   |   Late ${p.late_days}${p.late_minutes ? ` (${p.late_minutes} min)` : ""}   |   Absent ${p.absent}   |   Excused ${p.excused}`, colSpan: 3 }],
    ],
  });

  const earned = +(p.earned_salary ?? p.salary);
  const earn: [string, string][] = p.earned_salary !== undefined && +p.earned_salary !== +p.salary
    ? [[`Basic salary earned: ${p.days_counted} of ${p.working_days} working days x ${money(p.daily_rate)} (monthly ${money(p.salary)})`, money(earned)]]
    : [["Basic salary", money(p.salary)]];
  if (+(p.transport_allowance ?? 0)) earn.push(["Transport allowance", money(p.transport_allowance!)]);
  if (+(p.communication_allowance ?? 0)) earn.push(["Communication allowance", money(p.communication_allowance!)]);
  if (+(p.other_allowance ?? 0)) earn.push(["Other allowances", money(p.other_allowance!)]);
  if (+(p.overtime ?? 0)) earn.push(["Overtime", money(p.overtime!)]);
  if (+p.bonus) earn.push(["Bonus (at the CEO's discretion)", money(p.bonus)]);
  const ded: [string, string][] = [];
  const prop = +(p.proposed_attendance_deduction ?? 0), st = p.attendance_status ?? "none";
  if (prop || p.attendance_review) {
    const why = [+p.absence_deduction ? `absence ${p.absent} day${p.absent === 1 ? "" : "s"}` : "", +p.lateness_deduction ? `lateness ${p.late_minutes} min` : ""].filter(Boolean).join(", ");
    const label = st === "pending" ? `Attendance (${why}): proposed ${money(prop)}, awaiting CEO approval` : st === "waived" ? `Attendance (${why}): waived by CEO` : `Attendance (${why}), approved by CEO${p.attendance_review?.note ? `: ${p.attendance_review.note}` : ""}`;
    ded.push([label, money(p.attendance_deduction ?? 0)]);
  }
  if (+p.other_deductions) ded.push(["Other authorised deductions (CEO)", money(p.other_deductions)]);
  for (const a of p.adjustments.filter((x) => x.kind === "cancelled")) ded.push([`Salary cancelled by CEO${a.work_date ? ` (${fmtDay(a.work_date)})` : ""}: ${a.note ?? ""}`, money(a.amount)]);
  if (+(p.advance_deduction ?? 0)) ded.push(["Salary advance repaid", money(p.advance_deduction!)]);
  if (!ded.length) ded.push(["No deductions", money(0)]);
  const grossTotal = +(p.gross_earnings ?? earned + +(p.bonus || 0));

  autoTable(doc, {
    head: [["Earnings", "Amount"]], headStyles: { fillColor: BLACK, textColor: GOLD }, styles: { fontSize: fs, cellPadding: pad }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
    body: [...earn, [{ content: "Total earnings", styles: { fontStyle: "bold" } }, { content: money(grossTotal), styles: { fontStyle: "bold" } }]],
  });
  autoTable(doc, {
    head: [["Deductions", "Amount"]], headStyles: { fillColor: [150, 60, 30] }, styles: { fontSize: fs, cellPadding: pad }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
    body: [...ded, [{ content: "Total deductions", styles: { fontStyle: "bold" } }, { content: money(p.total_deductions), styles: { fontStyle: "bold" } }]],
  });
  autoTable(doc, {
    theme: "plain", styles: { fontSize: compact ? 12 : 13, fontStyle: "bold", cellPadding: compact ? 4 : 5, fillColor: [250, 243, 222] }, columnStyles: { 1: { halign: "right", cellWidth: 160 } },
    body: [[finished ? "NET PAY" : "NET PAY SO FAR", money(p.net_pay)]],
  });

  // Payment information: only what has actually been recorded; PAID only when confirmed payments cover the net pay.
  const pays = (p.payments ?? []).filter((x) => x.status === "paid");
  const tried = (p.payments ?? []).filter((x) => x.status !== "paid");
  const uniq = (a: (string | null | undefined)[]) => [...new Set(a.filter(Boolean))].join(", ");
  const status = p.payment_status ?? (pays.length ? "paid" : "pending");
  const stLine = PAY_ST[status] + (status === "partial" ? ` (balance ${money(p.balance ?? 0)})` : "") + (tried.some((x) => x.status === "failed") && status !== "paid" ? " - a payment attempt failed" : "");
  autoTable(doc, {
    head: [[{ content: "Payment information", colSpan: 4 }]], headStyles: { fillColor: [120, 85, 40], textColor: [255, 255, 255] },
    theme: "plain", styles: { fontSize: compact ? 8 : 8.5, cellPadding: compact ? 1.5 : 2 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 92 }, 1: { cellWidth: 170 }, 2: { fontStyle: "bold", cellWidth: 92 } },
    body: [
      ["Payment method", uniq(pays.map((x) => x.payment_method)) || "Not paid yet", "Payment status", stLine],
      ["Payment date", uniq(pays.map((x) => fmtDate(x.paid_on))) || "-", "Amount paid", `${money(p.paid_total ?? pays.reduce((a, x) => a + +x.amount, 0))} of ${money(p.net_pay)}`],
      ["Transaction ref.", uniq(pays.map((x) => x.external_reference || x.reference)) || "-", pays.some((x) => x.acknowledgement) ? "Cash received by" : "", uniq(pays.map((x) => x.acknowledgement))],
    ],
  });

  if (p.pc && (p.pc.gathered || p.pc.paid_total || p.pc.earned_so_far)) {
    const c = p.pc;
    autoTable(doc, {
      head: [["Project commission (30% of project work, paid separately)", "Amount"]], headStyles: { fillColor: [40, 110, 70] }, styles: { fontSize: compact ? 8 : 9, cellPadding: compact ? 2 : 3 }, columnStyles: { 1: { halign: "right", cellWidth: 120 } },
      body: [
        ...(compact ? [] : c.payments_month.map((x) => [`Paid ${fmtDay(x.paid_on)}${x.payment_method ? ` (${x.payment_method})` : ""}${x.note ? ` - ${x.note}` : ""}`, money(x.amount)])),
        [{ content: "Commission paid this month", styles: { fontStyle: "bold" } }, { content: money(c.paid_month), styles: { fontStyle: "bold" } }],
        [{ content: `Commission earned so far (30% of ${money(c.received ?? 0)} paid by clients; ${money(c.earned_month ?? 0)} this month)`, styles: { fontStyle: "bold" } }, { content: money(c.earned_so_far ?? 0), styles: { fontStyle: "bold" } }],
        [`Full value if all paid: ${c.projects} project${c.projects === 1 ? "" : "s"} (${money(c.earned)} earned, ${money(c.pending)} awaiting completion)`, money(c.gathered)],
        ["Commission paid to date / still owed", `${money(c.paid_total)} / ${money(c.owed)}`],
      ],
    });
    if (c.paid_month) autoTable(doc, {
      theme: "plain", styles: { fontSize: compact ? 10 : 12, fontStyle: "bold", cellPadding: compact ? 3 : 5, fillColor: [250, 243, 222] }, columnStyles: { 1: { halign: "right", cellWidth: 160 } },
      body: [["TOTAL RECEIVED (SALARY + COMMISSION)", money(+p.net_pay + c.paid_month)]],
    });
  }

  if (!compact) {
    const adj = p.adjustments.filter((a) => a.note || a.kind !== "excused_day");
    if (adj.length) autoTable(doc, {
      margin: { bottom: 200 }, head: [["Adjustment", "Date / amount", "Note"]], headStyles: { fillColor: [90, 100, 115] }, styles: { fontSize: 8.5, cellPadding: 2.5 },
      body: adj.map((a) => [KIND[a.kind] ?? a.kind, a.work_date ? fmtDay(a.work_date) : money(a.amount), a.note ?? ""]),
    });
    const marked = p.days.filter((d) => d.status !== "present");
    if (marked.length) autoTable(doc, {
      margin: { bottom: 200 }, head: [["Day", "Status", "Clock-in", "Deduction"]], headStyles: { fillColor: [90, 100, 115] }, styles: { fontSize: 8.5, cellPadding: 2.5 }, columnStyles: { 3: { halign: "right" } },
      body: marked.map((d) => [fmtDay(d.date), STATUS[d.status] + (d.late_minutes ? ` ${d.late_minutes} min` : ""), d.clock_in ?? "", +d.deduction ? money(d.deduction) : ""]),
    });
  }

  const H = doc.internal.pageSize.getHeight();
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(110);
  doc.text(doc.splitTextToSize("Attendance deductions are proposed by the app (one day = monthly salary / working days; absence = one day unless excused; lateness after the grace period is pro-rated, at most half a day) and only apply once verified and approved by the CEO. Bonuses are at the CEO's discretion. Commission is 30% of project work only and is paid separately.", W - 80), 40, H - 190);
  // Employee acknowledgement (one line, above the two management signatures).
  doc.setFontSize(8); doc.setTextColor(60);
  doc.text("Employee acknowledgement - I have received the net pay shown above.   Signature: __________________   Date: ___ / ___ / ______", 40, H - 150, { maxWidth: W - 80 });
  pdfSignatures(doc, H - 102);
  doc.setFontSize(7.5); doc.setTextColor(110);
  doc.text(`Generated ${new Date().toLocaleString("en-GB")} from the ${COMPANY.name} app.`, 40, H - 44);
}

/** Draws one payslip, falling back to the compact version if the full one would need a second page. */
async function drawOnePage(jsPDF: typeof import("jspdf").jsPDF, autoTable: AT, p: Pay, month: string) {
  const trial = new jsPDF({ unit: "pt", format: "a4" });
  await drawSlip(trial, autoTable, p, month, false);
  return trial.getNumberOfPages() > 1;
}

async function libs() {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { jsPDF, autoTable };
}

const slug = (s: string) => s.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** One employee's payslip as a PDF download. */
export async function downloadPayslip(p: Pay, month: string) {
  const { jsPDF, autoTable } = await libs();
  const compact = await drawOnePage(jsPDF, autoTable, p, month);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  await drawSlip(doc, autoTable, p, month, compact);
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `Payslip-${slug(p.code)}-${slug(p.name)}-${month.slice(0, 7)}.pdf`);
}

/** Every employee's payslip for the month, one page each, in a single PDF. */
export async function downloadAllPayslips(rows: Pay[], month: string) {
  const { jsPDF, autoTable } = await libs();
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  for (let i = 0; i < rows.length; i++) { const compact = await drawOnePage(jsPDF, autoTable, rows[i], month); if (i) doc.addPage(); await drawSlip(doc, autoTable, rows[i], month, compact); }
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `Payslips-all-staff-${month.slice(0, 7)}.pdf`);
}
