// PDFs for the shareholder app: profit & loss for a period and the month-by-month statement.
// Built from the data the shareholder can already read (one business only, enforced by the database).
import { saveFile } from "./saveFile";
import { BLACK, GOLD, pdfFooters, pdfLetterhead, pdfSignatures } from "./company";
import { ownership, periodResult, today, type OwnersData } from "./owners";

const GREEN: [number, number, number] = [27, 127, 75], RED: [number, number, number] = [180, 55, 47];
const GREEN_SOFT: [number, number, number] = [231, 245, 237], RED_SOFT: [number, number, number] = [251, 236, 234];
const long = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const c = (n: number) => (n < 0 ? "(" : "") + "GHS " + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (n < 0 ? ")" : "");
const pc = (x: number) => (x * 100).toFixed(1) + "%";
const live = (t: OwnersData["txns"][number]) => t.status !== "voided";
type Doc = InstanceType<typeof import("jspdf").jsPDF>;
const lastY = (doc: Doc) => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200;

export interface ShPeriod { from: string; to: string; label: string }

function signOff(doc: Doc) {
  const H = doc.internal.pageSize.getHeight();
  let y = lastY(doc) + 90;
  if (y > H - 90) { doc.addPage(); y = 110; }
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(30); doc.text("Prepared and approved by", 40, y - 50);
  pdfSignatures(doc, y);
}

/** Profit and loss statement for one period, with depreciation and the shareholder's share. */
export async function shareholderPnlPdf(d: OwnersData, period: ShPeriod, biz: string, ownerId?: string) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const r = periodResult(d, period.from, period.to);
  const inP = d.txns.filter((t) => live(t) && t.txn_date >= period.from && t.txn_date <= period.to);
  const byCat = (type: "Income" | "Expense") => {
    const m = new Map<string, number>();
    for (const t of inP.filter((x) => x.type === type)) m.set(t.category_name || "Uncategorised", (m.get(t.category_name || "Uncategorised") ?? 0) + +t.amount);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  };
  const mine = ownerId ? ownership(d).rows.find((x) => x.owner.id === ownerId) : undefined;
  const y0 = await pdfLetterhead(doc, "PROFIT AND LOSS STATEMENT", `${biz}  |  ${period.label}`, biz);
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`For the period ${long(period.from)} to ${long(period.to)}. Amounts in Ghana cedis. Voided entries excluded. ${r.count} transactions.`, 40, y0);
  doc.text("Shop fit-out and equipment are capital (not expenses); equipment is depreciated over 3 years.", 40, y0 + 12);
  const sect = (t: string) => [{ content: t, colSpan: 2, styles: { fontStyle: "bold" as const, fillColor: [245, 239, 222] as [number, number, number], textColor: 30 } }];
  const bold = (a: string, b: string) => [{ content: a, styles: { fontStyle: "bold" as const } }, { content: b, styles: { fontStyle: "bold" as const } }];
  const inc = byCat("Income"), exp = byCat("Expense");
  const loss = r.net < 0;
  const netRow = [loss ? "NET LOSS" : "NET PROFIT", c(r.net)].map((v) => ({ content: v, styles: { fontStyle: "bold" as const, fontSize: 11, fillColor: loss ? RED_SOFT : GREEN_SOFT, textColor: loss ? RED : GREEN } }));
  const body = [
    sect("REVENUE (INCOME)"),
    ...(inc.length ? inc.map(([k, v]) => ["   " + k, c(v)]) : [["   No income recorded", ""]]),
    bold("Total revenue", c(r.income)),
    sect("OPERATING EXPENSES"),
    ...(exp.length ? exp.map(([k, v]) => ["   " + k, c(v)]) : [["   No expenses recorded", ""]]),
    bold("Total operating expenses", c(r.expenses)),
    bold("Profit before depreciation", c(r.beforeDep)),
    ["   Depreciation of equipment", c(r.depreciation)],
    netRow,
    ["Profit margin", r.income ? pc(r.net / r.income) : "—"],
    ...(mine ? [[`Your share (${pc(mine.pct)})`, c(r.net * mine.pct)].map((v) => ({ content: v, styles: { fontStyle: "bold" as const, textColor: (loss ? RED : GREEN) } }))] : []),
  ];
  autoTable(doc, { startY: y0 + 24, head: [["", biz]], body, theme: "grid", margin: { bottom: 60 },
    styles: { fontSize: 9.5, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD, halign: "right" },
    columnStyles: { 0: { cellWidth: 300 }, 1: { halign: "right" } } });
  signOff(doc);
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `${biz.replace(/\s+/g, "")}_ProfitLoss_${period.from}_to_${period.to}.pdf`);
}

/** Statement by month, quarter or year (all periods with entries), with totals and the shareholder's position. */
export async function shareholderStatementPdf(d: OwnersData, biz: string, ownerId?: string, periods?: ShPeriod[], kind: "Monthly" | "Quarterly" | "Yearly" = "Monthly") {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const ms = Array.from(new Set(d.txns.filter(live).map((t) => t.txn_date.slice(0, 7)))).sort();
  const list: ShPeriod[] = periods ?? ms.map((m) => {
    const end = new Date(+m.slice(0, 4), +m.slice(5, 7), 0);
    return { from: `${m}-01`, to: `${m}-${String(end.getDate()).padStart(2, "0")}`, label: new Date(m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }) };
  });
  const rows = [...list].sort((x, y) => x.from.localeCompare(y.from)).map((p) => ({ label: p.label, ...periodResult(d, p.from, p.to) }));
  const span = rows.length ? (rows.length === 1 ? rows[0].label : `${rows[0].label} – ${rows[rows.length - 1].label}`) : "No entries";
  const y0 = await pdfLetterhead(doc, `${kind.toUpperCase()} STATEMENT`, `${biz}  |  ${span}`, biz);
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`Profit and loss for each ${kind === "Monthly" ? "month" : kind === "Quarterly" ? "quarter" : "year"}, as at ${long(today())}. Amounts in Ghana cedis. Voided entries excluded; capital items depreciated.`, 40, y0);
  const netCell = (n: number, bold = false) => ({ content: c(n), styles: { textColor: n < 0 ? RED : GREEN, fillColor: n < 0 ? RED_SOFT : GREEN_SOFT, fontStyle: (bold ? "bold" : "normal") as "bold" | "normal" } });
  const t = rows.reduce((a, x) => ({ i: a.i + x.income, e: a.e + x.expenses, dp: a.dp + x.depreciation, n: a.n + x.net }), { i: 0, e: 0, dp: 0, n: 0 });
  const b = (s: string) => ({ content: s, styles: { fontStyle: "bold" as const } });
  autoTable(doc, { startY: y0 + 14, theme: "grid", margin: { bottom: 60 },
    head: [[kind === "Monthly" ? "Month" : kind === "Quarterly" ? "Quarter" : "Year", "Income", "Operating expenses", "Depreciation", "Net profit / (loss)"]],
    body: [...rows.map((x) => [x.label, c(x.income), c(x.expenses), c(x.depreciation), netCell(x.net)]),
      [b("TOTAL"), b(c(t.i)), b(c(t.e)), b(c(t.dp)), netCell(t.n, true)]],
    styles: { fontSize: 9, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD },
    columnStyles: { 1: { halign: "right" }, 2: { halign: "right" }, 3: { halign: "right" }, 4: { halign: "right" } } });
  const mine = ownerId ? ownership(d).rows.find((x) => x.owner.id === ownerId) : undefined;
  if (mine) {
    autoTable(doc, { startY: lastY(doc) + 18, theme: "grid", margin: { bottom: 60 },
      head: [[{ content: `Your position: ${mine.owner.full_name} (${pc(mine.pct)} of ${biz})`, colSpan: 2 }]],
      body: [["Capital put in", c(mine.contributed)], ["Share of profit (all time)", { content: c(mine.shareOfProfit), styles: { textColor: mine.shareOfProfit < 0 ? RED : GREEN, fontStyle: "bold" as const } }],
        ["Profit shares received", c(mine.profitShares)], [b("Capital position"), b(c(mine.position))]],
      styles: { fontSize: 9.5, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD },
      columnStyles: { 0: { cellWidth: 300 }, 1: { halign: "right" } } });
  }
  signOff(doc);
  pdfFooters(doc);
  await saveFile(doc.output("blob"), `${biz.replace(/\s+/g, "")}_${kind}Statement_${today()}.pdf`);
}
