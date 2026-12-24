// Proof-folder PDF generation (client-side, pdf-lib).
// Compiles clause + calculation + invoices + receipts + notes + timeline
// for one finding into a downloadable PDF.

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { inr, invoiceTotalExclGst } from "../data";
import type { Finding, Store } from "../data";

// pdf-lib's standard fonts use WinAnsi encoding, which cannot represent
// the rupee sign or arrows. Transliterate money and symbol text so PDF
// generation never throws on ordinary Indian financial copy.
export function pdfSafe(text: string): string {
  return String(text)
    .replace(/₹/g, "Rs. ")
    .replace(/→/g, "->")
    .replace(/×/g, "x")
    .replace(/✓/g, "[ok]")
    .replace(/≈/g, "~")
    .replace(/≥/g, ">=")
    .replace(/≤/g, "<=")
    .replace(/[\u2011\u2012\u2013\u2015]/g, "-")
    .replace(/[^\x20-\x7E\xA0-\xFF\u2018\u2019\u201C\u201D\u2014\u2026\u20AC\u2122]/g, "");
}

function wrap(text: string, width: number): string[] {
  const words = String(text).replace(/\s+/g, " ").split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > width) { if (line) lines.push(line); line = w; }
    else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}

export async function buildProofPdf(f: Finding, store: Store): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font: PDFFont = await doc.embedFont(StandardFonts.Helvetica);
  const bold: PDFFont = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595, H = 842, M = 48;
  let page: PDFPage = doc.addPage([W, H]);
  let y = H - M;

  const ensure = (need: number) => { if (y - need < M) { page = doc.addPage([W, H]); y = H - M; } };
  const text = (s: string, opts: { size?: number; font?: PDFFont; gap?: number; color?: ReturnType<typeof rgb> } = {}) => {
    const size = opts.size ?? 11, fnt = opts.font ?? font, gap = opts.gap ?? 15;
    for (const line of wrap(pdfSafe(s), Math.floor((W - 2 * M) / (size * 0.52)))) {
      ensure(size + 4);
      page.drawText(line, { x: M, y: y - size, size, font: fnt, color: opts.color ?? rgb(0.09, 0.08, 0.06) });
      y -= gap;
    }
  };
  const head = (s: string) => { ensure(30); y -= 8; text(s, { size: 13, font: bold, gap: 17 }); y -= 2; };

  text("RentLedger — Proof folder", { size: 16, font: bold, gap: 22 });
  text(`${f.title}`, { size: 13, font: bold, gap: 17 });
  text(`${f.type} · ${f.periodLabel} · Status: ${f.state}`);
  text(`Amount at stake: ${f.amount == null ? "Not yet quantified" : inr(f.amount)}`);
  text(`Organisation: ${store.orgName}${store.city ? " · " + store.city : ""}`);
  y -= 4;

  head("Supporting lease clause");
  if (f.clauseText) { text(f.clauseText); text(f.clauseRef, { size: 10 }); }
  else text("No clause attached. This finding cannot be approved without its supporting clause.");
  if (f.usageNote) { y -= 2; text(f.usageNote, { size: 10 }); }

  head("Calculation");
  if (f.calcSteps.length) {
    for (const s of f.calcSteps) text(`${s.label}: ${s.value}`, { size: 11 });
  } else text("No calculation recorded.");

  head("Invoices");
  const invoices = store.invoices.filter((i) => f.invoiceUids.includes(i.uid));
  if (!invoices.length) text("None linked.");
  for (const i of invoices) {
    text(`${i.number} — ${i.month} — total excl. GST ${inr(invoiceTotalExclGst(i))} (rent ${inr(i.rentAmount)}, CAM ${inr(i.camAmount)}, other ${inr(i.otherCharges)}, GST ${i.gstPct}%)`);
  }

  const receipts = store.payments.filter((p) => p.allocations.some((a) => f.invoiceUids.includes(a.invoiceUid)));
  head("Bank receipts");
  if (!receipts.length) text("None matched to these invoices.");
  for (const p of receipts) {
    const alloc = p.allocations.filter((a) => f.invoiceUids.includes(a.invoiceUid)).reduce((s, a) => s + a.amount, 0);
    text(`${p.date} — ${inr(alloc)} allocated${p.reference ? " — ref " + p.reference : ""} (payer: ${p.payerName})`);
  }

  if (f.notes.length) {
    head("Reviewer notes");
    for (const n of f.notes) text(`${n.by} · ${n.date}: ${n.text}`, { size: 10 });
  }
  if (f.outcomeReason) { head("Outcome reason"); text(f.outcomeReason); }

  head("Timeline & approval history");
  for (const h of [...f.history].reverse()) text(`${h.date} — ${h.event} (${h.by})`, { size: 10 });

  text(`Generated ${new Date().toLocaleString("en-IN")} from RentLedger records. Figures from matching the lease's confirmed terms with invoices and bank receipts.`, { size: 9, gap: 13 });
  return doc.save();
}
