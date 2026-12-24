export interface InvoiceLike {
  id: string;
  status: string; // ISSUED | CANCELLED | CREDITED
  rentPaise: bigint;
  camPaise: bigint;
  otherPaise: bigint;
  shortReason: string;
  shortEvidenceDocId: string | null;
}

export interface PaymentLike {
  id: string;
  date: string; // YYYY-MM-DD
  amountPaise: bigint;
  payerName: string;
  allocations: { invoiceId: string; amountPaise: bigint }[];
}

export const invoiceTotalExcl = (inv: InvoiceLike): bigint => inv.rentPaise + inv.camPaise + inv.otherPaise;

export function allocatedFor(payments: PaymentLike[], invoiceId: string): bigint {
  return payments.reduce(
    (s, p) => s + p.allocations.filter((a) => a.invoiceId === invoiceId).reduce((x, a) => x + a.amountPaise, 0n),
    0n,
  );
}

export function invoiceOutstanding(payments: PaymentLike[], inv: InvoiceLike): bigint {
  if (inv.status !== "ISSUED") return 0n;
  const left = invoiceTotalExcl(inv) - allocatedFor(payments, inv.id);
  return left > 0n ? left : 0n;
}

export const SHORT_REASONS = [
  "Unexplained short payment",
  "TDS deduction",
  "Disputed amount",
  "Agreed adjustment",
  "Credit note",
  "Deposit set-off",
  "Payment timing difference",
] as const;

/** Presentation label. TDS is only ever "confirmed" with evidence attached. */
export function evidenceLabel(reason: string, hasEvidence: boolean): string {
  if (reason === "TDS deduction") return hasEvidence ? "TDS confirmed by evidence" : "Likely TDS — unconfirmed";
  return reason;
}

/**
 * Suggest (never confirm) TDS when the shortfall matches a common TDS rate
 * (2% / 10%) on the invoice base. Amount similarity alone is not evidence.
 */
export function suggestShortfallReason(
  inv: InvoiceLike,
  allocatedPaise: bigint,
): { suggested: string; ratePct: number } | null {
  const total = invoiceTotalExcl(inv);
  if (total <= 0n || allocatedPaise <= 0n) return null;
  const short = total - allocatedPaise;
  if (short <= 0n) return null;
  const rate = (Number(short) / Number(total)) * 100;
  for (const known of [2, 10]) {
    if (Math.abs(rate - known) < 0.05) return { suggested: "Likely TDS — unconfirmed", ratePct: Math.round(rate * 10) / 10 };
  }
  return null;
}
