// Customer receipts: a branded PDF the staff member shares to the customer on WhatsApp (or downloads).
import { useState } from "react";
import { BLACK, COMPANY, GOLD, logoDataUrl, pdfWatermark, watermarkDataUrl } from "./company";
import { cedi } from "./format";
import type { Transaction } from "./types";

export interface ReceiptLine { name: string; qty: number; unit?: string; price: number; total: number }
export interface Receipt {
  reference: string; at: string; business: string; customer?: string | null; phone?: string | null; servedBy?: string | null;
  lines: ReceiptLine[]; total: number; method?: string | null; note?: string | null;
}
export interface TxnItem { id: string; name: string; unit: string; qty: number; price: number; total: number }

export function receiptFromTxn(t: Transaction & { items?: TxnItem[] | null; customer_name?: string | null }): Receipt {
  const lines: ReceiptLine[] = t.items?.length
    ? t.items.map((i) => ({ name: i.name, qty: +i.qty, unit: i.unit, price: +i.price, total: +i.total }))
    : [{ name: t.description ? `${t.category_name}: ${t.description}` : t.category_name, qty: 1, price: +t.amount, total: +t.amount }];
  return { reference: t.reference, at: t.device_recorded_at ?? t.server_received_at, business: t.business_name, customer: t.customer_name,
    servedBy: t.employee_name, lines, total: +t.amount, method: t.payment_method_name };
}

const money = (n: number) => "GHS " + n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fileName = (r: Receipt) => `Receipt_${r.reference}.pdf`;

/** A5 portrait receipt with the company letterhead. */
export async function receiptPdf(r: Receipt): Promise<Blob> {
  const [{ jsPDF }, { autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  const doc = new jsPDF({ unit: "pt", format: "a5" });
  try { await watermarkDataUrl(); } catch { /* optional */ }
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  doc.setFillColor(...BLACK); doc.rect(0, 0, W, 70, "F"); doc.setFillColor(...GOLD); doc.rect(0, 70, W, 3, "F");
  try { doc.addImage(await logoDataUrl(), "PNG", 16, 6, 58, 58); } catch { /* logo optional */ }
  doc.setTextColor(...GOLD); doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.text(COMPANY.name.toUpperCase(), 82, 28);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(235, 225, 200);
  doc.text(COMPANY.businesses, 82, 42); doc.text(`${COMPANY.phone}   |   ${COMPANY.email}`, 82, 54);
  doc.setTextColor(30); doc.setFont("helvetica", "bold"); doc.setFontSize(16); doc.text("RECEIPT", 28, 102);
  doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(70);
  const when = new Date(r.at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Accra" });
  const right: [string, string][] = [["Receipt no.", r.reference], ["Date", when], ["Business", r.business]];
  right.forEach(([k, v], i) => { doc.text(k, W - 200, 92 + i * 13); doc.setTextColor(30); doc.text(v, W - 28, 92 + i * 13, { align: "right" }); doc.setTextColor(70); });
  let y = 136;
  if (r.customer || r.phone) { doc.text("Customer:", 28, y); doc.setTextColor(30); doc.setFont("helvetica", "bold"); doc.text([r.customer, r.phone].filter(Boolean).join("   "), 80, y); doc.setFont("helvetica", "normal"); doc.setTextColor(70); y += 12; }
  autoTable(doc, { startY: y + 4, margin: { left: 28, right: 28 }, theme: "plain",
    head: [["Item", "Qty", "Price", "Amount"]], headStyles: { fillColor: BLACK, textColor: GOLD, fontSize: 8.5 }, styles: { fontSize: 9, cellPadding: 5 },
    body: r.lines.map((l) => [l.name, `${l.qty.toLocaleString("en-GB", { maximumFractionDigits: 2 })}${l.unit && l.unit !== "each" ? " " + l.unit + (l.qty !== 1 && !l.unit.endsWith("s") ? "s" : "") : ""}`, money(l.price), money(l.total)]),
    columnStyles: { 1: { halign: "right", cellWidth: 52 }, 2: { halign: "right", cellWidth: 72 }, 3: { halign: "right", cellWidth: 78 } },
    didDrawCell: (d) => { if (d.section === "body") { doc.setDrawColor(230); doc.line(d.cell.x, d.cell.y + d.cell.height, d.cell.x + d.cell.width, d.cell.y + d.cell.height); } } });
  y = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 18;
  doc.setFillColor(252, 243, 214); doc.rect(W - 228, y - 13, 200, 24, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(30); doc.text("TOTAL PAID", W - 220, y + 3); doc.text(money(r.total), W - 36, y + 3, { align: "right" });
  y += 28; doc.setFont("helvetica", "normal"); doc.setFontSize(9); doc.setTextColor(70);
  if (r.method) { doc.text(`Paid by: ${r.method}`, 28, y); y += 13; }
  if (r.servedBy) { doc.text(`Served by: ${r.servedBy}`, 28, y); y += 13; }
  if (r.note) { doc.text(doc.splitTextToSize(r.note, W - 56), 28, y); y += 13; }
  doc.setDrawColor(...GOLD); doc.setLineWidth(0.8); doc.line(28, H - 46, W - 28, H - 46);
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(30); doc.text("Thank you for your business!", W / 2, H - 30, { align: "center" });
  doc.setFont("helvetica", "normal"); doc.setFontSize(7.5); doc.setTextColor(120); doc.text("This receipt was issued electronically by Leo-Ahema Ventures.", W / 2, H - 18, { align: "center" });
  pdfWatermark(doc);
  return doc.output("blob");
}

function download(blob: Blob, name: string) {
  const u = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = u; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}
/** Ghana numbers: 0XXXXXXXXX -> 233XXXXXXXXX for WhatsApp links. */
export const waNumber = (p?: string | null) => { const d = (p ?? "").replace(/\D/g, ""); return d.startsWith("0") ? "233" + d.slice(1) : d; };

/** Buttons to share the receipt on WhatsApp (phone share sheet with the PDF), or download it. */
export function ReceiptActions({ receipt }: { receipt: Receipt }) {
  const [name, setName] = useState(receipt.customer ?? ""); const [phone, setPhone] = useState(receipt.phone ?? "");
  const [busy, setBusy] = useState(false); const [note, setNote] = useState<string | null>(null);
  const r = { ...receipt, customer: name.trim() || null, phone: phone.trim() || null };
  const text = `Hello${r.customer ? " " + r.customer : ""}, here is your receipt ${r.reference} from ${COMPANY.name} (${r.business}) for ${cedi(r.total)}. Thank you!`;
  async function share() {
    setBusy(true); setNote(null);
    try {
      const blob = await receiptPdf(r); const file = new File([blob], fileName(r), { type: "application/pdf" });
      const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
      if (nav.canShare?.({ files: [file] })) { await navigator.share({ files: [file], title: `Receipt ${r.reference}`, text }); setNote("Shared. In the list, choose WhatsApp and then the customer."); }
      else {
        download(blob, fileName(r));
        if (r.phone) window.open(`https://wa.me/${waNumber(r.phone)}?text=${encodeURIComponent(text)}`, "_blank");
        setNote(r.phone ? "The PDF has downloaded and WhatsApp is opening. Attach the PDF (📎 > Document) in the chat." : "The PDF has downloaded. Send it to the customer on WhatsApp (📎 > Document).");
      }
    } catch (e) { if ((e as Error).name !== "AbortError") setNote("Could not share: " + (e as Error).message); }
    finally { setBusy(false); }
  }
  async function save() { setBusy(true); try { download(await receiptPdf(r), fileName(r)); } finally { setBusy(false); } }
  return (
    <div className="receipt-box">
      <div className="row">
        <div><label>Customer name (optional)</label><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></div>
        <div><label>WhatsApp number (optional)</label><input type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="024 000 0000" /></div>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
        <button type="button" className="btn wa" disabled={busy} onClick={share}>{busy ? "Preparing…" : "Send receipt on WhatsApp"}</button>
        <button type="button" className="btn secondary" disabled={busy} onClick={save}>Download PDF</button>
      </div>
      {note ? <p className="muted" style={{ fontSize: 13 }}>{note}</p> : null}
    </div>
  );
}
