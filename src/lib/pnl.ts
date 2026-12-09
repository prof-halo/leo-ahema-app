// Profit and loss statements per business and for all businesses together.
import { fetchTransactions } from "./exporter";
import { BLACK, COMPANY, contactLine, GOLD, logoDataUrl, pdfFooters, sheetWatermark, pdfLetterhead, pdfSignatures } from "./company";

export type PeriodKind = "month" | "quarter" | "year" | "custom";
export interface Period { kind: PeriodKind; from: string; to: string; label: string }
export interface PnlLine { category: string; amounts: number[] } // one amount per column
export interface Pnl { period: Period; columns: string[]; income: PnlLine[]; expense: PnlLine[]; totalIncome: number[]; totalExpense: number[]; net: number[]; count: number }

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m is 1-12
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const long = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function monthPeriod(y: number, m: number): Period {
  return { kind: "month", from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${lastDay(y, m)}`, label: `${MONTHS[m - 1]} ${y}` };
}
export function quarterPeriod(y: number, q: number): Period {
  const m1 = (q - 1) * 3 + 1, m3 = m1 + 2;
  return { kind: "quarter", from: `${y}-${pad(m1)}-01`, to: `${y}-${pad(m3)}-${lastDay(y, m3)}`, label: `Q${q} ${y} (${MONTHS[m1 - 1].slice(0, 3)}–${MONTHS[m3 - 1].slice(0, 3)})` };
}
export function yearPeriod(y: number): Period {
  return { kind: "year", from: `${y}-01-01`, to: `${y}-12-31`, label: `Year ${y}` };
}
export function customPeriod(from: string, to: string): Period {
  return { kind: "custom", from, to, label: `${long(from)} – ${long(to)}` };
}

/**
 * Builds the statement from the transactions in the period (voided ones excluded).
 * `businesses` gives the columns; with more than one, an "All businesses" total column is added.
 */
export async function buildPnl(period: Period, businesses: { id: string | null; name: string }[]): Promise<Pnl> {
  const single = businesses.length === 1 ? businesses[0] : null;
  const txns = (await fetchTransactions({ from: period.from, to: period.to, businessId: single?.id ?? null, businessName: single?.name ?? "All businesses" }))
    .filter((t) => t.status !== "voided" && (!single?.id || t.business_id === single.id));
  const columns = single ? [single.name] : [...businesses.map((b) => b.name), "All businesses"];
  const colOf = (bizName: string) => (single ? 0 : businesses.findIndex((b) => b.name === bizName));
  const maps = { Income: new Map<string, number[]>(), Expense: new Map<string, number[]>() };
  for (const t of txns) {
    const m = maps[t.type]; if (!m) continue;
    const key = t.category_name || "Uncategorised";
    if (!m.has(key)) m.set(key, columns.map(() => 0));
    const row = m.get(key)!, amt = Number(t.amount), c = colOf(t.business_name);
    if (c >= 0) row[c] += amt;
    if (!single) row[columns.length - 1] += amt; // total column counts every business, even one not in the list
  }
  const lines = (m: Map<string, number[]>) => [...m.entries()].map(([category, amounts]) => ({ category, amounts: amounts.map(r2) }))
    .sort((a, b) => b.amounts[b.amounts.length - 1] - a.amounts[a.amounts.length - 1]);
  const income = lines(maps.Income), expense = lines(maps.Expense);
  const sum = (ls: PnlLine[]) => columns.map((_, i) => r2(ls.reduce((a, l) => a + l.amounts[i], 0)));
  const totalIncome = sum(income), totalExpense = sum(expense);
  return { period, columns, income, expense, totalIncome, totalExpense, net: totalIncome.map((x, i) => r2(x - totalExpense[i])), count: txns.length };
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export const margin = (net: number, income: number) => (income ? `${((net / income) * 100).toFixed(1)}%` : "—");
const fileName = (p: Pnl, ext: string) => `LeoAhema_ProfitLoss_${p.columns.length === 1 ? p.columns[0].replace(/\s+/g, "") : "AllBusinesses"}_${p.period.from}_to_${p.period.to}.${ext}`;
const scopeLabel = (p: Pnl) => (p.columns.length === 1 ? p.columns[0] : "All businesses");

function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export async function pnlPdf(p: Pnl) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const wide = p.columns.length > 4;
  const doc = new jsPDF({ orientation: wide ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const c = (n: number) => (n < 0 ? "(" : "") + "GHS " + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (n < 0 ? ")" : "");
  const z = (n: number) => (n ? c(n) : "–");
  const y0 = await pdfLetterhead(doc, "PROFIT AND LOSS STATEMENT", `${scopeLabel(p)}  |  ${p.period.label}`);
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`For the period ${long(p.period.from)} to ${long(p.period.to)}. Amounts in Ghana cedis. Voided transactions excluded. ${p.count} transactions.`, 40, y0);
  const sect = (t: string) => [{ content: t, colSpan: p.columns.length + 1, styles: { fontStyle: "bold" as const, fillColor: [245, 239, 222] as [number, number, number], textColor: 30 } }];
  const bold = (label: string, vals: string[], fill?: [number, number, number]) =>
    [label, ...vals].map((v) => ({ content: v, styles: { fontStyle: "bold" as const, ...(fill ? { fillColor: fill } : {}) } }));
  const body = [
    sect("REVENUE (INCOME)"),
    ...(p.income.length ? p.income.map((l) => ["   " + l.category, ...l.amounts.map(z)]) : [["   No income recorded", ...p.columns.map(() => "")]]),
    bold("Total revenue", p.totalIncome.map(c)),
    sect("EXPENSES"),
    ...(p.expense.length ? p.expense.map((l) => ["   " + l.category, ...l.amounts.map(z)]) : [["   No expenses recorded", ...p.columns.map(() => "")]]),
    bold("Total expenses", p.totalExpense.map(c)),
    bold("NET PROFIT / (LOSS)", p.net.map(c), [252, 243, 214]),
    ["Profit margin", ...p.net.map((n, i) => margin(n, p.totalIncome[i]))],
  ];
  const colStyles: Record<number, { halign: "right" }> = {}; p.columns.forEach((_, i) => (colStyles[i + 1] = { halign: "right" }));
  autoTable(doc, { startY: y0 + 14, head: [["", ...p.columns]], body, theme: "grid", margin: { bottom: 60 },
    styles: { fontSize: p.columns.length > 2 ? 8.5 : 9.5, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD, halign: "right" },
    columnStyles: { 0: { cellWidth: p.columns.length > 2 ? 140 : 220 }, ...colStyles } });
  const H = doc.internal.pageSize.getHeight();
  let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200) + 90;
  if (y > H - 90) { doc.addPage(); y = 110; }
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(30); doc.text("Prepared and approved by", 40, y - 50);
  pdfSignatures(doc, y);
  pdfFooters(doc);
  doc.save(fileName(p, "pdf"));
}

export async function pnlExcel(p: Pnl) {
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook(); wb.creator = COMPANY.name; wb.created = new Date();
  const ws = wb.addWorksheet("Profit and loss", { views: [{ showGridLines: false }] });
  const n = p.columns.length, last = n + 1;
  ws.columns = [{ width: 34 }, ...p.columns.map(() => ({ width: 18 }))];
  const black = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF0C0C0C" } };
  const gold = { argb: "FFE3B341" }, cream = { argb: "FFEBE1C8" };
  for (let r = 1; r <= 6; r++) { ws.getRow(r).height = r <= 5 ? 18 : 5; for (let c = 1; c <= Math.max(last, 3); c++) ws.getCell(r, c).fill = r === 6 ? { ...black, fgColor: gold } : black; }
  try { const img = wb.addImage({ base64: (await logoDataUrl()).split(",")[1], extension: "png" }); ws.addImage(img, { tl: { col: 0.05, row: 0.1 }, ext: { width: 90, height: 90 } }); } catch { /* optional */ }
  const put = (addr: string, v: string, font: object) => { ws.getCell(addr).value = v; ws.getCell(addr).font = font; ws.getCell(addr).alignment = { indent: 9 }; };
  put("A1", COMPANY.name.toUpperCase(), { bold: true, size: 15, color: gold });
  put("A2", COMPANY.businesses, { size: 10, color: cream });
  put("A3", `Email: ${COMPANY.email}   Tel: ${COMPANY.phone}   CEO: ${COMPANY.ceo}`, { size: 10, color: cream });
  put("A4", "PROFIT AND LOSS STATEMENT", { bold: true, size: 12, color: gold });
  put("A5", `${scopeLabel(p)}  |  ${p.period.label}  (${p.period.from} to ${p.period.to})`, { size: 10, color: cream });
  ws.addRow([]);
  ws.addRow([`Amounts in Ghana cedis (GH₵). Voided transactions excluded. ${p.count} transactions. Generated ${new Date().toLocaleString("en-GB", { timeZone: "Africa/Accra" })} (Accra time).`]).font = { italic: true, size: 9, color: { argb: "FF666666" } };
  ws.addRow([]);
  const head = ws.addRow(["", ...p.columns]);
  head.eachCell((cell) => { cell.fill = black; cell.font = { bold: true, color: gold }; cell.alignment = { horizontal: "right" }; });
  const col = (i: number) => String.fromCharCode(66 + i); // B, C, ...
  const section = (t: string) => { const r = ws.addRow([t]); r.font = { bold: true }; for (let c = 1; c <= last; c++) r.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF5EFDE" } }; };
  const block = (title: string, lines: PnlLine[], totalLabel: string, totals: number[]) => {
    section(title);
    const first = ws.rowCount + 1;
    for (const l of lines) ws.addRow(["   " + l.category, ...l.amounts]);
    const lastR = ws.rowCount;
    const tr = ws.addRow([totalLabel, ...totals.map((v, i) => (lines.length ? { formula: `SUM(${col(i)}${first}:${col(i)}${lastR})`, result: v } : 0))]);
    tr.font = { bold: true }; tr.eachCell((cell, c) => { if (c > 1) cell.border = { top: { style: "thin" } }; });
    return tr.number;
  };
  const ti = block("REVENUE (INCOME)", p.income, "Total revenue", p.totalIncome);
  ws.addRow([]);
  const te = block("EXPENSES", p.expense, "Total expenses", p.totalExpense);
  ws.addRow([]);
  const nr = ws.addRow(["NET PROFIT / (LOSS)", ...p.net.map((v, i) => ({ formula: `${col(i)}${ti}-${col(i)}${te}`, result: v }))]);
  nr.font = { bold: true, size: 12 }; nr.eachCell((cell, c) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFCF3D6" } }; if (c > 1) cell.border = { top: { style: "thin" }, bottom: { style: "double" } }; });
  const mr = ws.addRow(["Profit margin", ...p.net.map((v, i) => ({ formula: `IF(${col(i)}${ti}=0,"",${col(i)}${nr.number}/${col(i)}${ti})`, result: p.totalIncome[i] ? v / p.totalIncome[i] : "" }))]);
  for (let i = 0; i < n; i++) { ws.getColumn(i + 2).numFmt = '#,##0.00;[Red](#,##0.00);"-"'; mr.getCell(i + 2).numFmt = "0.0%"; }
  ws.addRow([]); ws.addRow([]);
  ws.addRow(["Prepared by: ____________________", "", "Approved by: ____________________"]);
  ws.addRow(["Chief Accountant", "", `${COMPANY.ceo}, CEO`]).font = { size: 9, color: { argb: "FF666666" } };
  ws.addRow(["Date: ____ / ____ / ________", "", "Date: ____ / ____ / ________"]).font = { size: 9, color: { argb: "FF666666" } };
  ws.pageSetup = { orientation: n > 4 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
  ws.headerFooter = { oddFooter: `&8${COMPANY.name}  |  ${contactLine.replace(/&/g, "&&")}  |  Page &P of &N` };
  await sheetWatermark(wb);
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName(p, "xlsx"));
}
