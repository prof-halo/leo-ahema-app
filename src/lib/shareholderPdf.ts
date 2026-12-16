// PDFs for the shareholder app: profit & loss for a period and the month-by-month statement.
// Built from the data the shareholder can already read (one business only, enforced by the database).
import { saveFile } from "./saveFile";
import { BLACK, GOLD, brandFor, pdfFooters, pdfLetterhead, pdfSignatures, type Brand } from "./company";
import { ownership, periodResult, today, type OwnersData } from "./owners";
import { buildPnl, pnlPdf } from "./pnl";

const GREEN: [number, number, number] = [27, 127, 75], RED: [number, number, number] = [180, 55, 47];
const GREEN_SOFT: [number, number, number] = [231, 245, 237], RED_SOFT: [number, number, number] = [251, 236, 234];
const long = (s: string) => new Date(s + "T12:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const c = (n: number) => (n < 0 ? "(" : "") + "GHS " + Math.abs(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (n < 0 ? ")" : "");
const pc = (x: number) => (x * 100).toFixed(1) + "%";
type Doc = InstanceType<typeof import("jspdf").jsPDF>;
const lastY = (doc: Doc) => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 200;

export interface ShPeriod { from: string; to: string; label: string }

function signOff(doc: Doc, brand: Brand) {
  const H = doc.internal.pageSize.getHeight();
  let y = lastY(doc) + 90;
  if (y > H - 90) { doc.addPage(); y = 110; }
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(30); doc.text("Prepared and approved by", 40, y - 50);
  pdfSignatures(doc, y, brand);
}

/** Profit and loss statement for one period: exactly the CEO's statement (same database function), plus the shareholder's share. */
export async function shareholderPnlPdf(d: OwnersData, period: ShPeriod, biz: string, ownerId?: string) {
  const mine = ownerId ? ownership(d).rows.find((x) => x.owner.id === ownerId) : undefined;
  const p = await buildPnl({ kind: "custom", ...period }, [d.biz ?? { id: d.owners[0]?.business_id ?? null, name: biz }]);
  await pnlPdf(p, mine ? { pct: mine.pct } : undefined);
}

/** Statement by month, quarter or year (all periods with entries), with totals and the shareholder's position. */
export async function shareholderStatementPdf(d: OwnersData, biz: string, ownerId?: string, periods?: ShPeriod[], kind: "Monthly" | "Quarterly" | "Yearly" = "Monthly") {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a4" });
  const brand = brandFor(d.biz);
  const ms = d.months.filter((m) => m.entries > 0).map((m) => m.month.slice(0, 7));
  const list: ShPeriod[] = periods ?? ms.map((m) => {
    const end = new Date(+m.slice(0, 4), +m.slice(5, 7), 0);
    return { from: `${m}-01`, to: `${m}-${String(end.getDate()).padStart(2, "0")}`, label: new Date(m + "-01T12:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }) };
  });
  const rows = [...list].sort((x, y) => x.from.localeCompare(y.from)).map((p) => ({ label: p.label, ...periodResult(d, p.from, p.to) }));
  const span = rows.length ? (rows.length === 1 ? rows[0].label : `${rows[0].label} – ${rows[rows.length - 1].label}`) : "No entries";
  const y0 = await pdfLetterhead(doc, `${kind.toUpperCase()} STATEMENT`, `${biz}  |  ${span}`, biz, brand);
  doc.setFontSize(9); doc.setTextColor(90);
  doc.text(`Profit and loss for each ${kind === "Monthly" ? "month" : kind === "Quarterly" ? "quarter" : "year"}, as at ${long(today())}. Amounts in Ghana cedis. Same figures as the company's profit and loss statement.`, 40, y0);
  const netCell = (n: number, bold = false) => ({ content: c(n), styles: { textColor: n < 0 ? RED : GREEN, fillColor: n < 0 ? RED_SOFT : GREEN_SOFT, fontStyle: (bold ? "bold" : "normal") as "bold" | "normal" } });
  const t = rows.reduce((a, x) => ({ i: a.i + x.income, e: a.e + x.expenses, dp: a.dp + x.depreciation, n: a.n + x.net }), { i: 0, e: 0, dp: 0, n: 0 });
  const b = (s: string) => ({ content: s, styles: { fontStyle: "bold" as const } });
  autoTable(doc, { startY: y0 + 14, theme: "grid", margin: { bottom: 60 },
    head: [[kind === "Monthly" ? "Month" : kind === "Quarterly" ? "Quarter" : "Year", "Income", "Operating expenses", "Depreciation", "Net profit / (loss)"]],
    body: [...rows.map((x) => [x.label, c(x.income), c(x.expenses), c(x.depreciation), netCell(x.net)]),
      [b("TOTAL"), b(c(t.i)), b(c(t.e)), b(c(t.dp)), netCell(t.n, true)]],
    styles: { fontSize: 9, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD, halign: "center" },
    columnStyles: { 1: { halign: "center" }, 2: { halign: "center" }, 3: { halign: "center" }, 4: { halign: "center" } } });
  const mine = ownerId ? ownership(d).rows.find((x) => x.owner.id === ownerId) : undefined;
  if (mine) {
    autoTable(doc, { startY: lastY(doc) + 18, theme: "grid", margin: { bottom: 60 },
      head: [[{ content: `Your position: ${mine.owner.full_name} (${pc(mine.pct)} of ${biz})`, colSpan: 2 }]],
      body: [["Capital put in", c(mine.contributed)], ["Share of profit (all time)", { content: c(mine.shareOfProfit), styles: { textColor: mine.shareOfProfit < 0 ? RED : GREEN, fontStyle: "bold" as const } }],
        ["Profit shares received", c(mine.profitShares)], [b("Capital position"), b(c(mine.position))]],
      styles: { fontSize: 9.5, cellPadding: 5, lineColor: [225, 225, 225] }, headStyles: { fillColor: BLACK, textColor: GOLD },
      columnStyles: { 0: { cellWidth: 300 }, 1: { halign: "center" } } });
  }
  signOff(doc, brand);
  pdfFooters(doc, brand);
  await saveFile(doc.output("blob"), `${biz.replace(/\s+/g, "")}_${kind}Statement_${today()}.pdf`);
}
