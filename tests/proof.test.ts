import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildProofPdf, pdfSafe } from "../src/lib/proof.js";
import { emptyStore, type Finding } from "../src/data.js";

const finding: Finding = {
  uid: "f-test", leaseUid: null, title: "Rent increase not billed — Sweep Tenant",
  type: "Missed or late rent increase", amount: 1534680, periodLabel: "Apr 2025 → Dec 2026",
  state: "Approved",
  clauseText: "Rent shall increase by 5% on each 1 April.",
  clauseRef: "lease.pdf · page 6 · clause 4.2",
  calcSteps: [
    { label: "Expected rent (Apr 2025)", value: "₹10,58,400" },
    { label: "Billed rent", value: "₹10,08,000 → gap ₹50,400/month" },
  ],
  invoiceUids: [], usageNote: null, outcomeReason: null, sentAt: null,
  markedWrong: false, autoKey: null, notes: [], history: [],
};

describe("proof PDF generation", () => {
  it("sanitizes text pdf-lib cannot encode in WinAnsi", () => {
    expect(pdfSafe("₹1,000 → ×")).toBe("Rs. 1,000 -> x");
    expect(pdfSafe("Lease — clause · ok")).toBe("Lease — clause · ok");
  });

  it("builds a valid PDF for a finding with rupee amounts and arrows", async () => {
    const bytes = await buildProofPdf(finding, emptyStore("Test Estates LLP", "Bengaluru"));
    expect(bytes.length).toBeGreaterThan(1000);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(1);
  });
});
