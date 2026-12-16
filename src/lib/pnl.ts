import { saveFile } from "./saveFile";
// Profit and loss statements per business and for all businesses together.
// Every figure comes from the database function pnl_statement, the same one the shareholder portal and the
// monthly shareholder emails use, so a business never has two different statements for the same period.
import { supabase } from "./supabase";
import { BLACK, COMPANY, GOLD, brandFor, logoDataUrl, pdfFooters, sheetWatermark, pdfLetterhead, pdfSignatures, type Brand } from "./company";

export type PeriodKind = "month" | "quarter" | "year" | "custom";
export interface Period { kind: PeriodKind; from: string; to: string; label: string }
export interface PnlLine { category: string; amounts: number[] } // one amount per column
export interface Pnl { period: Period; columns: string[]; income: PnlLine[]; expense: PnlLine[]; totalIncome: number[]; totalExpense: number[];
  beforeDep: number[]; depreciation: number[]; net: number[]; count: number; brand: Brand }
/** One business's statement exactly as the database returns it. */
export interface PnlRaw { business_id: string | null; from: string; to: string; income: { category: string; amount: number }[]; expense: { category: string; amount: number }[];
  total_income: number; total_expense: number; before_dep: number; depreciation: number; net: number; count: number }
export async function pnlStatement(businessId: string | null, from: string, to: string): Promise<PnlRaw> {
  const { data, error } = await supabase.rpc("pnl_statement", { p_business: businessId, p_from: from, p_to: to });
  if (error) throw new Error(error.message);
  return data as PnlRaw;
}
type BizCol = { id: string | null; name: string; brand_group?: string | null; contact_email?: string | null; contact_phone?: string | null };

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
 * Builds the statement from the database (voided entries excluded, depreciation of capital items included).
 * `businesses` gives the columns; with more than one, an "All businesses" total column is added.
 */
export async function buildPnl(period: Period, businesses: BizCol[]): Promise<Pnl> {
  const raws = await Promise.all(businesses.map((b) => pnlStatement(b.id, period.from, period.to)));
  const single = businesses.length === 1;
  const columns = single ? [businesses[0].name] : [...businesses.map((b) => b.name), "All businesses"];
  const n = columns.length;
  const collect = (key: "income" | "expense") => {
    const m = new Map<string, number[]>();
    raws.forEach((r, i) => r[key].forEach((l) => {
      if (!m.has(l.category)) m.set(l.category, columns.map(() => 0));
      const row = m.get(l.category)!; row[i] += +l.amount; if (!single) row[n - 1] += +l.amount;
    }));
    return [...m.entries()].map(([category, amounts]) => ({ category, amounts: amounts.map(r2) })).sort((x, y) => y.amounts[n - 1] - x.amounts[n - 1]);
  };
  const col = (f: (r: PnlRaw) => number) => { const v = raws.map((r) => r2(+f(r))); return single ? v : [...v, r2(v.reduce((a, x) => a + x, 0))]; };
  return { period, columns, income: collect("income"), expense: collect("expense"),
    totalIncome: col((r) => r.total_income), totalExpense: col((r) => r.total_expense), beforeDep: col((r) => r.before_dep),
    depreciation: col((r) => r.depreciation), net: col((r) => r.net), count: raws.reduce((a, r) => a + +r.count, 0),
    brand: brandFor(single ? businesses[0] : null, !single) };
}
const r2 = (n: number) => Math.round(n * 100) / 100;

export const margin = (net: number, income: number) => (income ? `${((net / income) * 100).toFixed(1)}%` : "—");
const fileName = (p: Pnl, ext: string) => `${p.brand.key === "path" ? "PATHGroup" : p.brand.key === "group" ? "ARLEOSA" : "LeoAhema"}_ProfitLoss_${p.columns.length === 1 ? p.columns[0].replace(/\s+/g, "") : "AllBusinesses"}_${p.period.from}_to_${p.period.to}.${ext}`;
const scopeLabel = (p: Pnl) => (p.columns.length === 1 ? p.columns[0] : "All businesses");

const download = (blob: Blob, name: string) => saveFile(blob, name);

const money = (n: number) => (n < 0 ? "(" : "") + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (n < 0 ? ")" : "");

/** `share` adds a "Your share" line for a shareholder (the statement itself is identical to the CEO's). */
export async function pnlPdf(p: Pnl, share?: { pct: number }) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const wide = p.columns.length > 3;
  const doc = new jsPDF({ orientation: wide ? "landscape" : "portrait", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const z = (n: number) => (n ? money(n) : "–");
  const y0 = await pdfLetterhead(doc, "PROFIT AND LOSS STATEMENT", `${scopeLabel(p)}  |  ${p.period.label}`, undefined, p.brand);
  // Centred title block
  doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30);
  doc.text(`${scopeLabel(p)}: Profit and Loss Statement`, W / 2, y0 + 2, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`For the period ${long(p.period.from)} to ${long(p.period.to)}  ·  Amounts in Ghana cedis (GHS)  ·  ${p.count} transactions`, W / 2, y0 + 16, { align: "center" });
  const nCols = p.columns.length;
  const sect = (t: string) => [{ content: t, colSpan: nCols + 1, styles: { fontStyle: "bold" as const, fillColor: [245, 239, 222] as [number, number, number], textColor: 30, halign: "left" as const } }];
  const bold = (label: string, vals: string[], fill?: [number, number, number], color?: [number, number, number]) =>
    [label, ...vals].map((v, i) => ({ content: v, styles: { fontStyle: "bold" as const, ...(fill ? { fillColor: fill } : {}), ...(color && i ? { textColor: color } : {}) } }));
  const GREEN: [number, number, number] = [17, 113, 63], RED: [number, number, number] = [179, 38, 30];
  const body = [
    sect("REVENUE (INCOME)"),
    ...(p.income.length ? p.income.map((l) => ["      " + l.category, ...l.amounts.map(z)]) : [["      No income recorded", ...p.columns.map(() => "–")]]),
    bold("Total revenue", p.totalIncome.map(money)),
    sect("OPERATING EXPENSES"),
    ...(p.expense.length ? p.expense.map((l) => ["      " + l.category, ...l.amounts.map(z)]) : [["      No expenses recorded", ...p.columns.map(() => "–")]]),
    bold("Total operating expenses", p.totalExpense.map(money)),
    bold("Profit / (loss) before depreciation", p.beforeDep.map(money)),
    ["      Depreciation of equipment", ...p.depreciation.map(z)],
    bold("NET PROFIT / (LOSS)", p.net.map(money), [252, 243, 214]).map((c, i) => (i && p.net[i - 1] !== undefined ? { ...c, styles: { ...c.styles, textColor: p.net[i - 1] < 0 ? RED : GREEN, fontSize: 11 } } : { ...c, styles: { ...c.styles, fontSize: 11 } })),
    ["Profit margin", ...p.net.map((n, i) => margin(n, p.totalIncome[i]))],
    ...(share ? [[`Your share (${(share.pct * 100).toFixed(2)}%)`, ...p.net.map((n) => money(n * share.pct))].map((v, i) => ({ content: v, styles: { fontStyle: "bold" as const, ...(i ? { textColor: p.net[0] < 0 ? RED : GREEN } : {}) } }))] : []),
  ];
  const labelW = wide ? 190 : 250;
  const figW = Math.min(130, (W - 80 - labelW) / nCols);
  const colStyles: Record<number, { halign: "center"; cellWidth: number }> = {}; p.columns.forEach((_, i) => (colStyles[i + 1] = { halign: "center", cellWidth: figW }));
  autoTable(doc, { startY: y0 + 28, head: [["", ...p.columns]], body, theme: "grid", margin: { left: (W - labelW - figW * nCols) / 2, right: (W - labelW - figW * nCols) / 2, bottom: 60 },
    styles: { fontSize: nCols > 2 ? 9 : 10, cellPadding: { top: 5, bottom: 5, left: 6, right: 6 }, lineColor: [225, 225, 225], valign: "middle" },
    headStyles: { fillColor: BLACK, textColor: GOLD, halign: "center", fontStyle: "bold" },
    columnStyles: { 0: { cellWidth: labelW, halign: "left" }, ...colStyles } });
  const H = doc.internal.pageSize.getHeight();
  let y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200) + 14;
  doc.setFont("helvetica", "italic"); doc.setFontSize(8); doc.setTextColor(110);
  doc.text("Losses are shown in brackets. Equipment and shop fit-out are capital, not expenses; equipment is depreciated over its useful life.", W / 2, y, { align: "center" });
  y += 86;
  if (y > H - 90) { doc.addPage(); y = 110; }
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(30); doc.text("Prepared and approved by", 40, y - 50);
  pdfSignatures(doc, y, p.brand);
  pdfFooters(doc, p.brand);
  await saveFile(doc.output("blob"), fileName(p, "pdf"));
}

export async function pnlExcel(p: Pnl) {
  const { default: ExcelJS } = await import("exceljs");
  const brand = p.brand;
  const wb = new ExcelJS.Workbook(); wb.creator = brand.name; wb.created = new Date();
  const ws = wb.addWorksheet("Profit and loss", { views: [{ showGridLines: false }] });
  const n = p.columns.length, last = n + 1;
  ws.columns = [{ width: 38 }, ...p.columns.map(() => ({ width: 20 }))];
  const black = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF0C0C0C" } };
  const gold = { argb: "FFE3B341" }, cream = { argb: "FFEBE1C8" };
  for (let r = 1; r <= 6; r++) { ws.getRow(r).height = r <= 5 ? 18 : 5; for (let c = 1; c <= Math.max(last, 3); c++) ws.getCell(r, c).fill = r === 6 ? { ...black, fgColor: gold } : black; }
  if (brand.logo) { try { const img = wb.addImage({ base64: (await logoDataUrl()).split(",")[1], extension: "png" }); ws.addImage(img, { tl: { col: 0.05, row: 0.1 }, ext: { width: 90, height: 90 } }); } catch { /* optional */ } }
  const put = (addr: string, v: string, font: object) => { ws.getCell(addr).value = v; ws.getCell(addr).font = font; ws.getCell(addr).alignment = { indent: brand.logo ? 9 : 1 }; };
  put("A1", brand.name.toUpperCase(), { bold: true, size: 15, color: gold });
  put("A2", brand.line, { size: 10, color: cream });
  put("A3", [brand.email ? `Email: ${brand.email}` : "", brand.phone ? `Tel: ${brand.phone}` : "", brand.key === "path" ? "" : `CEO: ${COMPANY.ceo}`].filter(Boolean).join("   "), { size: 10, color: cream });
  put("A4", "PROFIT AND LOSS STATEMENT", { bold: true, size: 12, color: gold });
  put("A5", `${scopeLabel(p)}  |  ${p.period.label}  (${p.period.from} to ${p.period.to})`, { size: 10, color: cream });
  ws.addRow([]);
  ws.addRow([`Amounts in Ghana cedis (GH₵). Voided transactions excluded. ${p.count} transactions. Generated ${new Date().toLocaleString("en-GB", { timeZone: "Africa/Accra" })} (Accra time).`]).font = { italic: true, size: 9, color: { argb: "FF666666" } };
  ws.addRow([]);
  const head = ws.addRow(["", ...p.columns]);
  head.eachCell((cell) => { cell.fill = black; cell.font = { bold: true, color: gold }; cell.alignment = { horizontal: "center", vertical: "middle" }; });
  head.height = 20;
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
  const te = block("OPERATING EXPENSES", p.expense, "Total operating expenses", p.totalExpense);
  ws.addRow([]);
  const bd = ws.addRow(["Profit / (loss) before depreciation", ...p.beforeDep.map((v, i) => ({ formula: `${col(i)}${ti}-${col(i)}${te}`, result: v }))]); bd.font = { bold: true };
  const dp = ws.addRow(["   Depreciation of equipment", ...p.depreciation]);
  const nr = ws.addRow(["NET PROFIT / (LOSS)", ...p.net.map((v, i) => ({ formula: `${col(i)}${bd.number}-${col(i)}${dp.number}`, result: v }))]);
  nr.font = { bold: true, size: 12 }; nr.eachCell((cell, c) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFCF3D6" } }; if (c > 1) cell.border = { top: { style: "thin" }, bottom: { style: "double" } }; });
  const mr = ws.addRow(["Profit margin", ...p.net.map((v, i) => ({ formula: `IF(${col(i)}${ti}=0,"",${col(i)}${nr.number}/${col(i)}${ti})`, result: p.totalIncome[i] ? v / p.totalIncome[i] : "" }))]);
  for (let i = 0; i < n; i++) { const c = ws.getColumn(i + 2); c.numFmt = '#,##0.00;[Red](#,##0.00);"-"'; c.alignment = { horizontal: "center" }; mr.getCell(i + 2).numFmt = "0.0%"; }
  ws.addRow([]); ws.addRow([]);
  const [s1, s2] = brand.signatures;
  ws.addRow(["Prepared by: ____________________", "", "Approved by: ____________________"]);
  ws.addRow([`${s1[1] ? s1[1] + ", " : ""}${s1[0]}`, "", `${s2[1] ? s2[1] + ", " : ""}${s2[0]}`]).font = { size: 9, color: { argb: "FF666666" } };
  ws.addRow(["Date: ____ / ____ / ________", "", "Date: ____ / ____ / ________"]).font = { size: 9, color: { argb: "FF666666" } };
  ws.pageSetup = { orientation: n > 4 ? "landscape" : "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9, horizontalCentered: true };
  ws.headerFooter = { oddFooter: `&8${brand.name.replace(/&/g, "&&")}  |  Page &P of &N` };
  if (brand.watermark) await sheetWatermark(wb);
  const buf = await wb.xlsx.writeBuffer();
  await download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName(p, "xlsx"));
}
