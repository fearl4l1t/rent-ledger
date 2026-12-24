// Client-side document text extraction and deterministic invoice parsing.
// PDFs via unpdf (pdf.js), Word via mammoth, plain text directly.
// Invoice draft parsing is regex-based and labelled needsReview — a human
// confirms the amounts in Billing before any invoice is created from it.

export async function extractText(file: File): Promise<string> {
  const name = file.name.toLowerCase();
  try {
    if (name.endsWith(".pdf") || file.type === "application/pdf") {
      const { extractText: pdfText } = await import("unpdf");
      const buf = new Uint8Array(await file.arrayBuffer());
      const { text } = await pdfText(buf);
      return Array.isArray(text) ? text.join("\n") : String(text ?? "");
    }
    if (name.endsWith(".docx")) {
      const mammoth = await import("mammoth");
      const buf = await file.arrayBuffer();
      const result = await mammoth.extractRawText({ arrayBuffer: buf });
      return result.value ?? "";
    }
    if (name.endsWith(".txt") || file.type.startsWith("text/")) {
      return await file.text();
    }
  } catch {
    return "";
  }
  return "";
}

export interface InvoiceDraft {
  number: string;
  month: string;
  rentPaise: number;
  camPaise: number;
  otherPaise: number;
  gstPct: number;
  confidence: number;
}

const MONTHS: Record<string, string> = {
  jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06",
  jul: "07", aug: "08", sep: "09", sept: "09", oct: "10", nov: "11", dec: "12",
};

function amountAfter(text: string, labelRe: RegExp): number {
  const m = text.match(new RegExp(labelRe.source + "[^0-9]{0,24}([0-9][0-9,]*)(?:\\.(\\d{1,2}))?", "i"));
  if (!m) return 0;
  const rupees = Number(m[1].replace(/,/g, "")) + (m[2] ? Number(m[2]) / 100 : 0);
  return Math.round(rupees * 100);
}

function findMonth(text: string): string | null {
  const labelled = text.match(/(?:invoice date|date)\s*[:-]?\s*(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/i);
  const generic = labelled ?? text.match(/(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/);
  if (generic) {
    const mm = String(Number(generic[2])).padStart(2, "0");
    if (Number(mm) >= 1 && Number(mm) <= 12) return `${generic[3]}-${mm}`;
  }
  const named = text.match(/(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+(\d{4})/i);
  if (named) return `${named[3]}-${MONTHS[named[2].toLowerCase().slice(0, 3)] ?? MONTHS[named[2].toLowerCase()]}`;
  const ym = text.match(/\b(20\d{2})-(0[1-9]|1[0-2])\b/);
  return ym ? `${ym[1]}-${ym[2]}` : null;
}

/** Deterministic draft parse. Returns null when no invoice number is found. */
export function parseInvoiceDraft(text: string): InvoiceDraft | null {
  if (!text.trim()) return null;
  const numMatch = text.match(/(?:invoice\s*(?:no\.?|number|#)\s*[:-]?\s*)([A-Za-z0-9][A-Za-z0-9/-]{1,30})/i);
  if (!numMatch) return null;
  const month = findMonth(text);
  const rentPaise = amountAfter(text, /rent(?:\s*charges?)?/i);
  const camPaise = amountAfter(text, /(?:cam|maintenance(?:\s*charges?)?)/i);
  const otherPaise = amountAfter(text, /other(?:\s*charges?)?/i);
  const gstMatch = text.match(/gst\s*@?\s*(\d+(?:\.\d+)?)\s*%/i);
  const today = new Date();
  const found = [true, month != null, rentPaise > 0 || camPaise > 0 || otherPaise > 0, gstMatch != null].filter(Boolean).length;
  return {
    number: numMatch[1].trim(),
    month: month ?? `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`,
    rentPaise, camPaise, otherPaise,
    gstPct: gstMatch ? Number(gstMatch[1]) : 18,
    confidence: Math.round((found / 4) * 100) / 100,
  };
}

/** jobNote payload stored on the document (mirrors the old server format). */
export function draftJobNote(text: string): string {
  const draft = parseInvoiceDraft(text);
  if (!draft) {
    return JSON.stringify({ needsReview: true, draft: null, note: "Could not confidently parse this invoice. Enter it manually; the extracted text is kept on the document." });
  }
  return JSON.stringify({ needsReview: true, draft });
}

export interface LeaseTermDraft {
  kind: "area" | "baseRent" | "increasePct" | "increaseMonth" | "cam" | "deposit";
  label: string;
  valueNum: number;
  valueText: string;
}

/**
 * Conservative regex draft of lease terms from extracted text.
 * Every value is a draft for human review — created terms are flagged,
 * never confirmed, and cannot drive calculations until a reviewer
 * confirms them with page and clause references.
 */
export function parseLeaseDraft(text: string): LeaseTermDraft[] {
  const out: LeaseTermDraft[] = [];
  if (!text || !text.trim()) return out;
  const num = (raw: string) => Number(raw.replace(/,/g, ""));
  const area = text.match(/(\d[\d,]*(?:\.\d+)?)\s*sq\.?\s*ft/i);
  if (area) {
    const v = num(area[1]);
    if (v > 0) out.push({ kind: "area", label: "Leased area", valueNum: v, valueText: `${v.toLocaleString("en-IN")} sq ft` });
  }
  const rent = text.match(/(?:₹|Rs\.?|INR)\s*(\d[\d,]*(?:\.\d+)?)\s*(?:per|p\.s\.f\.?|psf|\/)\s*(?:sq\.?\s*ft|sqft)/i)
    ?? text.match(/rent[^0-9]{0,40}?(\d[\d,]*(?:\.\d+)?)\s*(?:per|p\.s\.f\.?|psf|\/)\s*(?:sq\.?\s*ft|sqft)/i);
  if (rent) {
    const v = num(rent[1]);
    if (v > 0) out.push({ kind: "baseRent", label: "Base rent", valueNum: v, valueText: `₹${v} per sq ft` });
  }
  const incIdx = text.search(/increase|escalat/i);
  if (incIdx >= 0) {
    const window = text.slice(incIdx, incIdx + 240);
    const pct = window.match(/(\d+(?:\.\d+)?)\s*%/);
    if (pct) {
      const v = Number(pct[1]);
      out.push({ kind: "increasePct", label: "Annual increase", valueNum: v, valueText: `${v}%` });
      const monthName = window.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/i);
      if (monthName) {
        const mNum = MONTHS[monthName[1].toLowerCase().slice(0, 3)];
        if (mNum) out.push({ kind: "increaseMonth", label: "Increase month", valueNum: Number(mNum), valueText: monthName[1] });
      }
    }
  }
  const cam = text.match(/(?:CAM|maintenance(?:\s+charges?)?)[^0-9]{0,40}?(?:₹|Rs\.?)?\s*(\d[\d,]*(?:\.\d+)?)\s*(?:per|p\.s\.f\.?|psf|\/)\s*(?:sq\.?\s*ft|sqft)/i);
  if (cam) {
    const v = num(cam[1]);
    if (v > 0) out.push({ kind: "cam", label: "Maintenance (CAM) charge", valueNum: v, valueText: `₹${v} per sq ft` });
  }
  const dep = text.match(/security deposit[^0-9]{0,40}?(?:₹|Rs\.?)?\s*(\d[\d,]*)/i);
  if (dep) {
    const v = num(dep[1]);
    if (v > 0) out.push({ kind: "deposit", label: "Security deposit", valueNum: v, valueText: `₹${v.toLocaleString("en-IN")}` });
  }
  return out;
}
