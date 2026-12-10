// Company details and letterhead used on payslips, reports and exports.
export const COMPANY = {
  name: "Leo-Ahema Ventures",
  businesses: "LeoPrints  |  LeoNet Wifi  |  Ahema Aqua",
  email: "leoventures24@gmail.com",
  phone: "0538181363",
  ceo: "Stanley Appiah Essuman",
  accountant: "Arshan Leo Jnr",
};
export const GOLD: [number, number, number] = [227, 179, 65];
export const BLACK: [number, number, number] = [12, 12, 12];
export const contactLine = `Email: ${COMPANY.email}   |   Tel: ${COMPANY.phone}   |   CEO: ${COMPANY.ceo}`;

let cache: Promise<string> | null = null;
/** The full logo (lion + name, gold on black) as a PNG data URL. */
export function logoDataUrl(): Promise<string> {
  cache ??= fetch("/logo.png").then((r) => r.blob()).then((b) => new Promise<string>((ok, bad) => {
    const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = bad; fr.readAsDataURL(b);
  }));
  return cache;
}

type Doc = import("jspdf").jsPDF;

// Faint lion-head watermark (gold, ~9% strength, transparent background) for every document.
let wmCache: Promise<string> | null = null; let wmReady: string | null = null;
export function watermarkDataUrl(): Promise<string> {
  wmCache ??= fetch("/watermark.png").then((r) => r.blob()).then((b) => new Promise<string>((ok, bad) => {
    const fr = new FileReader(); fr.onload = () => { wmReady = String(fr.result); ok(wmReady); }; fr.onerror = bad; fr.readAsDataURL(b);
  }));
  return wmCache;
}
/** Puts the faint lion head in the middle of every page. Uses the preloaded image, so call watermarkDataUrl() first (pdfLetterhead does). */
export function pdfWatermark(doc: Doc) {
  if (!wmReady) return;
  const n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const size = Math.min(W, H) * 0.62;
  for (let i = 1; i <= n; i++) { doc.setPage(i); try { doc.addImage(wmReady, "PNG", (W - size) / 2, (H - size) / 2 + 20, size, size, "lion-watermark", "FAST"); } catch { /* optional */ } }
}

/** Black letterhead band with the logo, company name, contacts and a document title on the right. Returns the y to start content at. */
export async function pdfLetterhead(doc: Doc, title: string, subtitle: string, businessesLine: string = COMPANY.businesses): Promise<number> {
  try { await watermarkDataUrl(); } catch { /* watermark optional */ }
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...BLACK); doc.rect(0, 0, W, 84, "F");
  doc.setFillColor(...GOLD); doc.rect(0, 84, W, 3, "F");
  try { doc.addImage(await logoDataUrl(), "PNG", 28, 6, 72, 72); } catch { /* logo optional */ }
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(17);
  doc.text(COMPANY.name.toUpperCase(), 110, 32);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(235, 225, 200);
  doc.text(businessesLine, 110, 48);
  doc.text(`${COMPANY.email}   |   ${COMPANY.phone}`, 110, 62);
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(14);
  doc.text(title, W - 30, 36, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(235, 225, 200);
  doc.text(subtitle, W - 30, 54, { align: "right" });
  doc.setTextColor(30);
  return 106;
}

/** Contact line and page numbers at the bottom of every page. Call once, after all content. */
export function pdfFooters(doc: Doc) {
  pdfWatermark(doc);
  const n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.8); doc.line(30, H - 30, W - 30, H - 30);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
    doc.text(`${COMPANY.name}   |   ${contactLine}`, 30, H - 18);
    doc.text(`Page ${i} of ${n}`, W - 30, H - 18, { align: "right" });
  }
}

/** Two signature blocks: Chief Accountant (left) and the CEO (right). `y` is the signature line. */
export function pdfSignatures(doc: Doc, y: number) {
  const W = doc.internal.pageSize.getWidth();
  const blocks: [number, string, string][] = [[40, "Chief Accountant", COMPANY.accountant], [W - 250, "Chief Executive Officer", COMPANY.ceo]];
  for (const [x, role, name] of blocks) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
    doc.text("Signature", x, y - 26);
    doc.setDrawColor(120); doc.setLineWidth(0.6); doc.line(x, y, x + 210, y);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(30);
    doc.text(name, x, y + 13);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90);
    doc.text(`${role}, ${COMPANY.name}`, x, y + 25);
    doc.text("Date: ____ / ____ / ________", x, y + 37);
  }
}

/** Faint lion head as the background of every sheet in an Excel workbook (Excel shows sheet backgrounds on screen). */
export async function sheetWatermark(wb: import("exceljs").Workbook) {
  try {
    const b = await (await fetch("/watermark-sheet.png")).blob();
    const url = await new Promise<string>((ok, bad) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = bad; fr.readAsDataURL(b); });
    const id = wb.addImage({ base64: url.split(",")[1], extension: "png" });
    wb.worksheets.forEach((ws) => ws.addBackgroundImage(id));
  } catch { /* watermark optional */ }
}
