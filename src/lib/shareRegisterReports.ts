// PDF and Excel reports of the company profile and shareholder register. Internal records: every page says so.
import { saveFile } from "./saveFile";
import { BLACK, GOLD, PATH_BRAND, brandFor, imageDataUrl, logoDataUrl, pdfFooters, pdfLetterhead, sheetWatermark, type Brand } from "./company";
import { DOC_KIND } from "./portal";
import { KIND, current, fetchRegister, hasShares, isProvisional, num, pct2, titleOf, unverified, type Contribution, type ShareEntry, type ShareRegister } from "./shareRegister";
import { today } from "./owners";

type Doc = InstanceType<typeof import("jspdf").jsPDF>;
const NONE = "Not provided";
const NUMERIC = new Set(["Shares held", "Ownership", "Paid up on shares held", "Capital contributed to the company", "Shares", "Amount"]); // headings above right-aligned figures
const day = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "");
const stamp = (s: string) => new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Accra" });
const ghs = (n: number) => "GHS " + Number(n).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const CODES: Record<string, string> = { LeoPrints: "LPR", "LeoNet Wifi": "LNT", "Ahema Aqua": "AQU" };
const code = (r: ShareRegister) => (r.brand_group === "path" ? "PTH" : CODES[r.business_name ?? ""] ?? "CO");
const reportNo = (r: ShareRegister) => `${code(r)}-REG-${r.generated_at.slice(0, 16).replace(/[-:T]/g, "")}-v${r.version}`;
const company = titleOf;

export const NOTICE = "Internal company record. This is not a certificate, a certified extract or a filing of the Office of the Registrar of Companies, and it does not replace the company's statutory registers.";
export const statusText = (r: ShareRegister) => {
  if (!isProvisional(r)) return "Marked by the CEO as checked against the official company records named in this report.";
  const n = unverified(r), profile = !r.profile.verified_at;
  const parts = [n ? `${n} ${hasShares(r) ? "share" : "capital"} ${n === 1 ? "entry" : "entries"}` : "", profile ? "the company profile" : ""].filter(Boolean).join(" and ");
  return `PROVISIONAL: ${parts} ${n > 1 || (n && profile) ? "have" : "has"} not yet been verified against official company records.`;
};
const profileRows = (r: ShareRegister): [string, string][] => { const p = r.profile; return [
  ["Registered company name", p.registered_name ?? NONE], ["Registration number", p.registration_no ?? NONE], ["Incorporation date", day(p.incorporated_on) || NONE], ["Registered address", p.registered_address ?? NONE],
  ["Business activities", p.business_activities ?? NONE], ["Chief Executive Officer", p.ceo_name ?? NONE], ["Directors", p.directors.length ? p.directors.join(", ") : NONE], ["Company secretary", p.company_secretary ?? NONE],
  ["Authorised shares", p.authorized_shares != null ? num(p.authorized_shares) : NONE], ["Shares in issue", hasShares(r) ? num(r.issued) : "No shares set up in the app"], ["Nominal value per share", p.nominal_value != null ? ghs(p.nominal_value) : NONE],
  ["Supporting records", p.records_reference ?? NONE],
  ["Profile verification", p.verified_at ? `Checked against ${p.verified_ref} by ${p.verified_by}, ${day(p.verified_at)}` : "Not verified"]]; };
const verif = (t: ShareEntry) => (t.reversed_by ? "Corrected" : t.kind === "correction" ? "Correction" : t.verified_at ? `Verified: ${t.verified_ref}` : "Not verified");
const noteOf = (t: ShareEntry) => [t.reverses ? `Corrects ${t.reverses}.` : "", t.reversed_by ? `Corrected by ${t.reversed_by}.` : "", t.note ?? ""].filter(Boolean).join(" ");
const docOf = (t: ShareEntry) => [t.document_ref, t.document_title].filter(Boolean).join(" / ") || "None given";
const amountOf = (t: ShareEntry) => (t.amount ? ghs(t.amount) : "Nil");
const capStatus = (r: ShareRegister, c: Contribution) => (c.status === "reversed" ? `Reversed: ${c.reversed_reason ?? ""}` : "Active" + (hasShares(r) ? "" : c.verified_at ? `. Verified: ${c.verified_ref}` : ". Not verified"));
const basisNote = (r: ShareRegister) => (hasShares(r) ? "Ownership % = shares held divided by shares in issue" : "No shares have been set up for this business, so ownership % = capital put in divided by total capital");
const signers = (r: ShareRegister, b: Brand): [string, string][] => [["Chief Accountant", b.signatures[0]?.[1] ?? ""], ["Director / CEO", r.profile.ceo_name ?? ""], ["Company Secretary", r.profile.company_secretary ?? ""]];
const fileBase = (r: ShareRegister) => `${r.brand_group === "path" ? "PATHGroup" : (r.business_name ?? "Company").replace(/[^A-Za-z0-9]/g, "")}_${hasShares(r) ? "Share" : "Ownership"}Register_${today()}`;

/** Report PDF. Reads the register again first, so it is never older than the moment it is made. */
export async function shareRegisterPdf(businessId: string) {
  const [r, { jsPDF }, { autoTable }] = await Promise.all([fetchRegister(businessId), import("jspdf"), import("jspdf-autotable")]);
  const brand = r.brand_group === "path" ? PATH_BRAND : brandFor(null);
  const doc: Doc = new jsPDF({ unit: "pt", format: "a4", orientation: "landscape" });
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const lastY = () => (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 120;
  let y = await pdfLetterhead(doc, hasShares(r) ? "COMPANY PROFILE & SHARE REGISTER" : "COMPANY PROFILE & OWNERSHIP REGISTER", `Generated ${stamp(r.generated_at)} (Accra)  |  ${reportNo(r)}`, brand.key === "path" ? undefined : company(r), brand);
  // Notice box
  const lines = [...doc.splitTextToSize(statusText(r), W - 100), ...doc.splitTextToSize(NOTICE, W - 100)] as string[];
  doc.setFillColor(255, 244, 220); doc.setDrawColor(154, 98, 0); doc.setLineWidth(0.8); doc.rect(40, y, W - 80, lines.length * 12 + 12, "FD");
  doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(110, 70, 0); doc.text(lines, 50, y + 15);
  y += lines.length * 12 + 34;
  const base = { theme: "grid" as const, margin: { left: 40, right: 40, top: 40, bottom: 58 }, styles: { fontSize: 8.5, cellPadding: 4, lineColor: [225, 225, 225] as [number, number, number], textColor: 30 }, headStyles: { fillColor: BLACK, textColor: GOLD },
    didParseCell: (d: import("jspdf-autotable").CellHookData) => { if (d.section === "head" && NUMERIC.has(String(d.cell.raw))) d.cell.styles.halign = "right"; } };
  const heading = (t: string, sub?: string, need = 130) => {
    if (y > H - need) { doc.addPage(); y = 50; }
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30); doc.text(t, 40, y);
    if (sub) { doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90); const s = doc.splitTextToSize(sub, W - 80) as string[]; doc.text(s, 40, y + 13); y += s.length * 10 + 3; }
    y += 9;
  };
  const right = { halign: "right" as const }, bold = { fontStyle: "bold" as const };
  heading("1. Company details");
  autoTable(doc, { ...base, startY: y, body: profileRows(r), columnStyles: { 0: { cellWidth: 170, fontStyle: "bold", fillColor: [245, 239, 222] } } });
  y = lastY() + 30;
  const hs = current(r);
  const sh = hasShares(r);
  heading(`2. ${sh ? "Shareholders" : "Owners"} at ${day(r.generated_at)}`, basisNote(r) + ", rounded to two decimals, so the displayed figures may add up to slightly more or less than 100%. Shareholder loans are not part of this report.", Math.min(H - 60, 130 + (r.holders.length + 2) * 20));
  autoTable(doc, { ...base, startY: y, pageBreak: "avoid", head: [sh ? ["Shareholder", "Shares held", "Ownership", "Paid up on shares held", "Capital contributed to the company"] : ["Owner", "Ownership", "Capital contributed to the company"]],
    body: !sh ? [...(r.holders.length ? r.holders.map((h) => [h.full_name, pct2(h.pct), ghs(h.contributed)]) : [[{ content: "No owner capital has been recorded.", colSpan: 3 }]]),
      [{ content: "Total", styles: bold }, { content: hs.length ? "100%" : "0%", styles: { ...bold, ...right } }, { content: ghs(r.capital), styles: { ...bold, ...right } }]] : [...r.holders.map((h) => [h.full_name + (h.shares ? "" : " (no shares now)"), num(h.shares), pct2(h.pct), ghs(h.paid_up), ghs(h.contributed)]),
      [{ content: `Total (${hs.length} shareholders)`, styles: bold }, { content: num(r.issued), styles: { ...bold, ...right } }, { content: r.issued ? "100%" : "0%", styles: { ...bold, ...right } }, { content: ghs(r.holders.reduce((a, h) => a + h.paid_up, 0)), styles: { ...bold, ...right } }, { content: ghs(r.capital), styles: { ...bold, ...right } }]],
    columnStyles: { 1: right, 2: right, 3: right, 4: right } });
  y = lastY() + 30;
  if (sh) {
  heading("3. Share issue and transfer history", "Every entry in the order it was recorded. Entries are never edited or removed: a mistake is followed by a correction that reverses it. For issues and allotments the amount was paid to the company; for transfers it is the price between the two people.");
  autoTable(doc, { ...base, startY: y, styles: { ...base.styles, fontSize: 7.5, cellPadding: 3 }, head: [["Entry", "Type", "Effective", "From", "To", "Shares", "Amount", "Document reference", "Notes", "Recorded", "Status"]],
    body: r.transactions.slice().reverse().map((t) => [t.reference, KIND[t.kind], day(t.effective_date), t.from_name ?? "Company", t.to_name ?? "Company", num(t.shares), amountOf(t), docOf(t), noteOf(t), `${t.recorded_by ?? ""}, ${stamp(t.recorded_at)}`, verif(t)]),
    columnStyles: { 0: { cellWidth: 58 }, 5: { ...right, cellWidth: 38 }, 6: { ...right, cellWidth: 62 }, 8: { cellWidth: 150 } }, rowPageBreak: "avoid" });
  } else {
    heading("3. Share issue and transfer history");
    autoTable(doc, { ...base, startY: y, body: [["No shares have been set up for this business in the app, so there are no share issues or transfers to list."]] });
  }
  y = lastY() + 30;
  heading("4. Capital contributions", sh ? undefined : "Entries are never edited or removed: a mistake is reversed and stays listed.");
  autoTable(doc, { ...base, startY: y, head: [["Date", "Owner", "Amount", "Form", "For share entry", "Reference", "Details", "Status"]],
    body: [...r.contributions.slice().reverse().map((c) => [day(c.date), c.full_name, ghs(c.amount), c.form === "in_kind" ? "In kind" : "Cash", c.share_ref ?? (sh ? "No shares issued" : "No shares"), c.reference ?? "None given", c.details ?? "", capStatus(r, c)]),
      [{ content: "Total, without reversed entries", colSpan: 2, styles: bold }, { content: ghs(r.capital), styles: { ...bold, ...right } }, { content: "", colSpan: 5 }]],
    columnStyles: { 2: right }, rowPageBreak: "avoid" });
  y = lastY() + 30;
  heading("5. Supporting documents held in the app");
  autoTable(doc, { ...base, startY: y, head: [["Type", "Title", "File", "Uploaded"]], body: r.documents.length ? r.documents.map((d) => [DOC_KIND[d.kind] ?? d.kind, d.title, d.file_name ?? "", day(d.uploaded_at)]) : [[{ content: "No documents have been uploaded.", colSpan: 4 }]] });
  y = lastY() + 34;
  if (y > H - 190) { doc.addPage(); y = 50; }
  doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(30); doc.text("6. Signatures of authorised officers", 40, y);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90);
  doc.text("Signing confirms that this report agrees with the company's internal records on the date of signing. It does not make it an officially certified document.", 40, y + 14);
  const cw = (W - 80 - 40) / 3;
  signers(r, brand).forEach(([role, name], i) => { const x = 40 + i * (cw + 20), ly = y + 70;
    doc.setDrawColor(120); doc.setLineWidth(0.6); doc.line(x, ly, x + cw, ly); doc.setFontSize(8); doc.setTextColor(110); doc.text("Signature", x, ly - 28);
    doc.setFont("helvetica", "bold"); doc.setFontSize(9.5); doc.setTextColor(30); doc.text(name || "Name: ______________________", x, ly + 14);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(90); doc.text(role, x, ly + 27); doc.text("Date: ____ / ____ / ________", x, ly + 41); });
  pdfFooters(doc, brand);
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) { doc.setPage(i); doc.setFont("helvetica", "bold"); doc.setFontSize(7.5); doc.setTextColor(150, 90, 0);
    doc.text(`INTERNAL RECORD, NOT OFFICIALLY CERTIFIED${isProvisional(r) ? "  |  PROVISIONAL" : ""}  |  ${company(r)}  |  ${reportNo(r)}`, W / 2, H - 38, { align: "center" }); }
  await saveFile(doc.output("blob"), `${fileBase(r)}.pdf`);
}

/** Excel workbook with the same contents; ownership % and totals are live formulas. */
export async function shareRegisterExcel(businessId: string) {
  const [r, { default: ExcelJS }] = await Promise.all([fetchRegister(businessId), import("exceljs")]);
  const brand = r.brand_group === "path" ? PATH_BRAND : brandFor(null);
  const wb = new ExcelJS.Workbook(); wb.creator = brand.name; wb.company = brand.name; wb.created = new Date(r.generated_at);
  const black = { type: "pattern" as const, pattern: "solid" as const, fgColor: { argb: "FF0C0C0C" } }, gold = { argb: "FFE3B341" }, cream = { argb: "FFEBE1C8" };
  const money = '"GH₵"#,##0.00';
  const asDate = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z") : null);
  let logo: number | null = null;
  try { logo = brand.key === "path" ? wb.addImage({ base64: (await imageDataUrl("/path-logo.jpg")).split(",")[1], extension: "jpeg" }) : wb.addImage({ base64: (await logoDataUrl()).split(",")[1], extension: "png" }); } catch { /* logo optional */ }
  /** Letterhead and the internal-record notice on every sheet; returns the row number of the header row. */
  const sheet = (name: string, title: string, widths: number[], head?: string[]) => {
    const ws = wb.addWorksheet(name, { views: [{ showGridLines: false }] });
    ws.columns = widths.map((width) => ({ width })); const n = widths.length;
    for (let i = 1; i <= 5; i++) { ws.getRow(i).height = i === 5 ? 5 : 19; for (let c = 1; c <= n; c++) ws.getCell(i, c).fill = i === 5 ? { ...black, fgColor: gold } : black; }
    if (logo != null) ws.addImage(logo, { tl: { col: 0.05, row: 0.1 }, ext: { width: 90, height: 90 } });
    const put = (a: string, v: string, font: object) => { ws.getCell(a).value = v; ws.getCell(a).font = font; ws.getCell(a).alignment = { horizontal: "left", indent: 12 }; };
    put("A1", (brand.key === "path" ? company(r) : `${brand.name}  |  ${company(r)}`).toUpperCase(), { bold: true, size: 15, color: gold }); put("A2", title, { bold: true, size: 12, color: gold });
    put("A3", `Generated ${stamp(r.generated_at)} (Accra)  |  ${reportNo(r)}`, { size: 10, color: cream }); put("A4", "Internal record, not officially certified", { size: 10, color: cream });
    [statusText(r), NOTICE].forEach((t, i) => { ws.mergeCells(6 + i, 1, 6 + i, n); const c = ws.getCell(6 + i, 1); c.value = t; c.font = { bold: i === 0, size: 9, color: { argb: "FF6E4600" } }; c.alignment = { wrapText: true, vertical: "top" }; c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFF4DC" } }; ws.getRow(6 + i).height = 28; });
    ws.addRow([]);
    if (head) { const h = ws.addRow(head); h.eachCell((c) => { c.fill = black; c.font = { bold: true, color: gold }; c.alignment = { wrapText: true, vertical: "middle" }; }); ws.views = [{ state: "frozen", ySplit: h.number, showGridLines: false }]; }
    ws.pageSetup = { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
    ws.headerFooter = { oddFooter: `&C&8 Internal record, not officially certified  |  ${reportNo(r)}  |  Page &P of &N` };
    return ws;
  };
  const wrap = (ws: import("exceljs").Worksheet, from: number) => { for (let i = from; i <= ws.rowCount; i++) ws.getRow(i).eachCell((c) => { c.alignment = { vertical: "top", wrapText: true, ...c.alignment }; c.border = { bottom: { style: "hair", color: { argb: "FFCCCCCC" } } }; }); };

  const s1 = sheet("Company", "COMPANY PROFILE", [32, 80]);
  const p0 = s1.rowCount + 1;
  for (const [k, v] of profileRows(r)) { const row = s1.addRow([k, v]); row.getCell(1).font = { bold: true }; }
  wrap(s1, p0);
  s1.addRow([]); s1.addRow(["Signatures of authorised officers"]).font = { bold: true, size: 12 };
  for (const [role, name] of signers(r, brand)) { s1.addRow([]); s1.addRow([role, `Name: ${name || "______________________________"}`]).getCell(1).font = { bold: true }; s1.addRow(["", "Signature: ______________________________     Date: ____ / ____ / ________"]).height = 28; }

  const sh = hasShares(r);
  if (!sh) {
    const s = sheet("Owners", "OWNERSHIP REGISTER", [40, 16, 34], ["Owner", "Ownership", "Capital contributed to the company"]);
    const f = s.rowCount + 1, l = f + Math.max(r.holders.length, 1) - 1, t = l + 1;
    if (!r.holders.length) s.addRow(["No owner capital has been recorded.", 0, 0]);
    r.holders.forEach((h, i) => s.addRow([h.full_name, { formula: `IF($C$${t}=0,0,C${f + i}/$C$${t})`, result: h.pct }, h.contributed]));
    const total = s.addRow(["Total", { formula: `SUM(B${f}:B${l})`, result: current(r).length ? 1 : 0 }, { formula: `SUM(C${f}:C${l})`, result: r.capital }]);
    wrap(s, f); total.font = { bold: true }; for (let i = f; i <= t; i++) { s.getCell(i, 2).numFmt = "0.00%"; s.getCell(i, 3).numFmt = money; }
    s.addRow([]); s.addRow([basisNote(r) + ". Loans are not part of this register."]).font = { italic: true, size: 9 };
  } else {
  const s2 = sheet("Shareholders", "SHAREHOLDER REGISTER", [34, 14, 14, 22, 26], ["Shareholder", "Shares held", "Ownership", "Paid up on shares held", "Capital contributed to the company"]);
  const a = s2.rowCount + 1, z = a + r.holders.length - 1, T = z + 1;
  for (const [i, h] of r.holders.entries()) s2.addRow([h.full_name, h.shares, { formula: `IF($B$${T}=0,0,B${a + i}/$B$${T})`, result: h.pct }, h.paid_up, h.contributed]);
  const paid = r.holders.reduce((x, h) => x + h.paid_up, 0);
  const tot = s2.addRow(["Total", { formula: `SUM(B${a}:B${z})`, result: r.issued }, { formula: `SUM(C${a}:C${z})`, result: r.issued ? 1 : 0 }, { formula: `SUM(D${a}:D${z})`, result: paid }, { formula: `SUM(E${a}:E${z})`, result: r.capital }]);
  wrap(s2, a); tot.font = { bold: true }; tot.eachCell((c) => { c.border = { top: { style: "thin" }, bottom: { style: "double" } }; });
  for (let i = a; i <= T; i++) { s2.getCell(i, 2).numFmt = "#,##0"; s2.getCell(i, 3).numFmt = "0.00%"; s2.getCell(i, 4).numFmt = money; s2.getCell(i, 5).numFmt = money; }
  s2.addRow([]); s2.addRow(["Shareholder loans are not part of this register."]).font = { italic: true, size: 9 };

  const s3 = sheet("Share history", "SHARE ISSUE AND TRANSFER HISTORY", [14, 16, 13, 26, 26, 10, 16, 26, 46, 22, 18, 30], ["Entry", "Type", "Effective date", "From", "To", "Shares", "Amount", "Document reference", "Notes", "Recorded by", "Recorded (Accra)", "Status"]);
  const h0 = s3.rowCount + 1;
  for (const t of r.transactions.slice().reverse()) s3.addRow([t.reference, KIND[t.kind], asDate(t.effective_date), t.from_name ?? "Company", t.to_name ?? "Company", t.shares, t.amount, docOf(t), noteOf(t), t.recorded_by ?? "", stamp(t.recorded_at), verif(t)]);
  wrap(s3, h0); s3.getColumn(3).numFmt = "dd/mm/yyyy"; s3.getColumn(6).numFmt = "#,##0"; s3.getColumn(7).numFmt = money;
  }

  const s4 = sheet("Capital", "CAPITAL CONTRIBUTIONS", [13, 28, 16, 10, 18, 22, 34, 40], ["Date", "Owner", "Amount", "Form", "For share entry", "Reference", "Details", "Status"]);
  const c0 = s4.rowCount + 1;
  for (const c of r.contributions.slice().reverse()) s4.addRow([asDate(c.date), c.full_name, c.amount, c.form === "in_kind" ? "In kind" : "Cash", c.share_ref ?? (sh ? "No shares issued" : "No shares"), c.reference ?? "", c.details ?? "", capStatus(r, c)]);
  if (!r.contributions.length) s4.addRow(["None recorded"]);
  const c1 = s4.rowCount; const ct = s4.addRow(["Active total", "", { formula: `SUMIF(H${c0}:H${c1},"Active*",C${c0}:C${c1})`, result: r.capital }]); wrap(s4, c0); ct.font = { bold: true };
  s4.getColumn(1).numFmt = "dd/mm/yyyy"; s4.getColumn(3).numFmt = money;

  const s5 = sheet("Documents", "SUPPORTING DOCUMENTS HELD IN THE APP", [24, 44, 40, 16], ["Type", "Title", "File", "Uploaded"]);
  const d0 = s5.rowCount + 1;
  if (!r.documents.length) s5.addRow(["No documents have been uploaded."]); for (const d of r.documents) s5.addRow([DOC_KIND[d.kind] ?? d.kind, d.title, d.file_name ?? "", asDate(d.uploaded_at)]);
  wrap(s5, d0); s5.getColumn(4).numFmt = "dd/mm/yyyy";
  s1.pageSetup.orientation = "portrait";
  for (const ws of wb.worksheets) ws.eachRow((row) => row.eachCell((c) => { c.font = { name: "Calibri", size: 11, ...c.font }; }));
  if (brand.watermark) await sheetWatermark(wb);
  const buf = await wb.xlsx.writeBuffer();
  await saveFile(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), `${fileBase(r)}.xlsx`);
}
