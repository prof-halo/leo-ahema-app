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

/** Parent group shown on the CEO's own screens. */
export const GROUP = { name: "ARLEOSA GROUP LIMITED", tagline: "Business Management System" };

/** Identity printed on a document. Leo-Ahema Ventures (lion logo) for LeoPrints, LeoNet Wifi and Ahema Aqua;
 *  PATH Group Limited for PATH; ARLEOSA for documents that cover several businesses. */
export interface Brand {
  key: "leo_ahema" | "path" | "group";
  name: string; line: string; email: string | null; phone: string | null;
  logo: boolean; watermark: boolean;
  signatures: [string, string | null][]; // [role, name]
}
export const LEO_BRAND: Brand = { key: "leo_ahema", name: COMPANY.name, line: COMPANY.businesses, email: COMPANY.email, phone: COMPANY.phone, logo: true, watermark: true,
  signatures: [["Chief Accountant", COMPANY.accountant], ["Chief Executive Officer", COMPANY.ceo]] };
export const PATH_BRAND: Brand = { key: "path", name: "PATH Group Limited", line: "Hotspot internet services", email: null, phone: null, logo: false, watermark: false,
  signatures: [["Chief Accountant", "Benjamin Asante Amoah"], ["Director", COMPANY.ceo]] };
export const GROUP_BRAND: Brand = { key: "group", name: "ARLEOSA Group Limited", line: "LeoPrints  |  Ahema Aqua  |  LeoNet Wifi  |  PATH Group Limited", email: COMPANY.email, phone: COMPANY.phone, logo: false, watermark: false,
  signatures: [["Chief Accountant", COMPANY.accountant], ["Group Chief Executive Officer", COMPANY.ceo]] };
/** The brand for one business (by its brand_group), or the group brand when several businesses are covered. */
export function brandFor(biz?: { brand_group?: string | null; contact_email?: string | null; contact_phone?: string | null } | null, several = false): Brand {
  if (several) return GROUP_BRAND;
  if (biz?.brand_group === "path") return { ...PATH_BRAND, email: biz.contact_email ?? null, phone: biz.contact_phone ?? null };
  return LEO_BRAND;
}
const brandContact = (b: Brand) => [b.email ? `Email: ${b.email}` : "", b.phone ? `Tel: ${b.phone}` : "", b.key === "path" ? "" : `CEO: ${COMPANY.ceo}`].filter(Boolean).join("   |   ");

const imgCache = new Map<string, Promise<string>>();
/** Any image in /public as a data URL (cached; a failed load is retried next time). */
export function imageDataUrl(url: string): Promise<string> {
  let p = imgCache.get(url);
  if (!p) {
    p = fetch(url).then((r) => { if (!r.ok) throw new Error("no image"); return r.blob(); }).then((b) => new Promise<string>((ok, bad) => {
      const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = bad; fr.readAsDataURL(b);
    }));
    imgCache.set(url, p); p.catch(() => imgCache.delete(url));
  }
  return p;
}

let groupCache: Promise<string> | null = null;
/** The ARLEOSA Group "A" mark (navy and gold on white) as a PNG data URL. */
export function groupMarkDataUrl(): Promise<string> {
  groupCache ??= fetch("/arleosa-mark.png").then((r) => { if (!r.ok) throw new Error("no mark"); return r.blob(); }).then((b) => new Promise<string>((ok, bad) => {
    const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = bad; fr.readAsDataURL(b);
  }));
  groupCache.catch(() => { groupCache = null; });
  return groupCache;
}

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
export function pdfWatermark(doc: Doc, brand: Brand = LEO_BRAND) {
  if (!wmReady || !brand.watermark) return;
  const n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const size = Math.min(W, H) * 0.62;
  for (let i = 1; i <= n; i++) { doc.setPage(i); try { doc.addImage(wmReady, "PNG", (W - size) / 2, (H - size) / 2 + 20, size, size, "lion-watermark", "FAST"); } catch { /* optional */ } }
}

/** Black letterhead band with the logo, company name, contacts and a document title on the right. Returns the y to start content at. */
export async function pdfLetterhead(doc: Doc, title: string, subtitle: string, businessesLine?: string, brand: Brand = LEO_BRAND): Promise<number> {
  if (brand.watermark) { try { await watermarkDataUrl(); } catch { /* watermark optional */ } }
  const W = doc.internal.pageSize.getWidth();
  doc.setFillColor(...BLACK); doc.rect(0, 0, W, 84, "F");
  doc.setFillColor(...GOLD); doc.rect(0, 84, W, 3, "F");
  let x = 110;
  if (brand.logo) { try { doc.addImage(await logoDataUrl(), "PNG", 28, 6, 72, 72); } catch { /* logo optional */ } }
  else if (brand.key === "path" && (await imageDataUrl("/path-logo.jpg").catch(() => null))) {
    try { doc.addImage((await imageDataUrl("/path-logo.jpg"))!, "JPEG", 28, 6, 72, 72); } catch { /* optional */ }
  }
  else if (brand.key === "group" && (await groupMarkDataUrl().catch(() => null))) {
    // ARLEOSA Group mark on a white tile (the logo is navy and gold on white).
    doc.setFillColor(255, 255, 255); doc.roundedRect(28, 8, 68, 68, 8, 8, "F");
    try { doc.addImage((await groupMarkDataUrl())!, "PNG", 30, 10, 64, 64); } catch { /* optional */ }
  }
  else {
    // Text monogram if a logo file can't be loaded.
    doc.setDrawColor(...GOLD); doc.setLineWidth(1.6); doc.roundedRect(30, 16, 52, 52, 8, 8, "S");
    doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(brand.key === "path" ? 13 : 15);
    doc.text(brand.key === "path" ? "PATH" : "AG", 56, 47, { align: "center" });
    x = 96;
  }
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(17);
  doc.text(brand.name.toUpperCase(), x, 32);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(235, 225, 200);
  doc.text(businessesLine ?? brand.line, x, 48);
  const contacts = [brand.email, brand.phone].filter(Boolean).join("   |   ");
  if (contacts) doc.text(contacts, x, 62);
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(14);
  doc.text(title, W - 30, 36, { align: "right" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(9.5); doc.setTextColor(235, 225, 200);
  doc.text(subtitle, W - 30, 54, { align: "right" });
  doc.setTextColor(30);
  return 106;
}

/** Contact line and page numbers at the bottom of every page. Call once, after all content. */
export function pdfFooters(doc: Doc, brand: Brand = LEO_BRAND) {
  pdfWatermark(doc, brand);
  const n = doc.getNumberOfPages(), W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.8); doc.line(30, H - 30, W - 30, H - 30);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
    doc.text([brand.name, brandContact(brand)].filter(Boolean).join("   |   "), 30, H - 18);
    doc.text(`Page ${i} of ${n}`, W - 30, H - 18, { align: "right" });
  }
}

/** Two signature blocks: Chief Accountant (left) and the CEO (right). `y` is the signature line. */
export function pdfSignatures(doc: Doc, y: number, brand: Brand = LEO_BRAND) {
  const W = doc.internal.pageSize.getWidth();
  const blocks: [number, string, string][] = brand.signatures.map(([role, name], i) => [i === 0 ? 40 : W - 250, role, name ?? "Name: ______________________"]);
  for (const [x, role, name] of blocks) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(110);
    doc.text("Signature", x, y - 26);
    doc.setDrawColor(120); doc.setLineWidth(0.6); doc.line(x, y, x + 210, y);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(30);
    doc.text(name, x, y + 13);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90);
    doc.text(`${role}, ${brand.name}`, x, y + 25);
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
