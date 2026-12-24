import { fmtINR, monthDiff, todayLabel, todayMonth } from "./money";
import type { TermLike } from "./schedule";
import { termAt } from "./schedule";
import { invoiceTotalExcl, type InvoiceLike, type PaymentLike } from "./payments";
import { allocatedFor } from "./payments";

// Loan-ready report (V3): computed from persisted records only.
// Every figure carries a verified flag: verified = backed by confirmed
// lease terms or dated financial records; otherwise unverified.

export interface ReportFigure {
  label: string;
  value: string;
  basis: string;
  verified: boolean;
}

export interface ReportLease {
  id: string;
  tenantName: string;
  unit: string;
  startMonth: string;
  endMonth: string;
}

export interface ReportPayload {
  generatedOn: string;
  rentRoll: {
    leaseId: string;
    tenantName: string;
    unit: string;
    areaSqft: number | null;
    expiryMonth: string;
    lockInEnd: string | null;
    verified: boolean;
  }[];
  figures: ReportFigure[];
  ageing: { bucket: string; amountPaise: string; verified: boolean }[];
  concentration: { tenantName: string; receivedPaise: string; sharePct: number }[];
  billedPaise: string;
  receivedPaise: string;
  rentRollAnnualPaise: string;
}

export function buildLoanReport(input: {
  leases: ReportLease[];
  termsByLease: Map<string, TermLike[]>;
  invoices: (InvoiceLike & { leaseId: string; month: string; number: string })[];
  payments: PaymentLike[];
  openDisputes: number;
  disputedShortfalls: number;
}): ReportPayload {
  const rentRoll = input.leases.map((l) => {
    const ts = input.termsByLease.get(l.id) ?? [];
    const area = termAt(ts, "area", todayMonth())?.valueNum ?? null;
    const expiry = termAt(ts, "expiry", todayMonth());
    const lockIn = termAt(ts, "lockInEnd", todayMonth());
    return {
      leaseId: l.id,
      tenantName: l.tenantName,
      unit: l.unit,
      areaSqft: area,
      expiryMonth: expiry?.valueText || l.endMonth,
      lockInEnd: lockIn?.valueText || null,
      verified: area != null && Boolean(expiry),
    };
  });

  let billed = 0n;
  let received = 0n;
  for (const inv of input.invoices) {
    if (inv.status !== "ISSUED") continue;
    billed += invoiceTotalExcl(inv);
    received += allocatedFor(input.payments, inv.id);
  }
  const outstanding = billed - received;

  const buckets = [
    { bucket: "Current month", min: 0, max: 0 },
    { bucket: "1 month overdue", min: 1, max: 1 },
    { bucket: "2–3 months overdue", min: 2, max: 3 },
    { bucket: "Over 3 months overdue", min: 4, max: 999 },
  ];
  const ageing = buckets.map((b) => {
    let amt = 0n;
    const now = todayMonth();
    for (const inv of input.invoices) {
      if (inv.status !== "ISSUED") continue;
      const age = monthDiff(now, inv.month);
      if (age < b.min || age > b.max) continue;
      const left = invoiceTotalExcl(inv) - allocatedFor(input.payments, inv.id);
      if (left > 0n) amt += left;
    }
    return { bucket: b.bucket, amountPaise: amt.toString(), verified: true };
  });

  const byTenant = new Map<string, bigint>();
  for (const inv of input.invoices) {
    if (inv.status !== "ISSUED") continue;
    const lease = input.leases.find((l) => l.id === inv.leaseId);
    if (!lease) continue;
    byTenant.set(lease.tenantName, (byTenant.get(lease.tenantName) ?? 0n) + allocatedFor(input.payments, inv.id));
  }
  const concentration = [...byTenant.entries()]
    .map(([tenantName, amt]) => ({
      tenantName,
      receivedPaise: amt.toString(),
      sharePct: received > 0n ? Math.round((Number(amt) / Number(received)) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.sharePct - a.sharePct);

  const verifiedRoll = rentRoll.filter((r) => r.verified).length;
  const figures: ReportFigure[] = [
    { label: "Yearly rent roll (area × confirmed rent rate)", value: fmtINR(annualisedRentRoll(input)), basis: "Only where area and rent are confirmed", verified: verifiedRoll === rentRoll.length && rentRoll.length > 0 },
    { label: "Total billed (before GST)", value: fmtINR(billed), basis: "Invoices entered", verified: true },
    { label: "Total received (matched receipts)", value: fmtINR(received), basis: "Bank receipts matched to invoices", verified: true },
    { label: "Outstanding", value: fmtINR(outstanding > 0n ? outstanding : 0n), basis: "Billed minus received", verified: true },
    { label: "Open disputes", value: String(input.openDisputes + input.disputedShortfalls), basis: "Disputed findings and disputed shortfalls", verified: true },
    { label: "Leases with confirmed rent-roll figures", value: `${verifiedRoll} of ${rentRoll.length}`, basis: "Both area and expiry confirmed", verified: verifiedRoll === rentRoll.length && rentRoll.length > 0 },
  ];

  return {
    generatedOn: todayLabel(),
    rentRoll,
    figures,
    ageing,
    concentration,
    billedPaise: billed.toString(),
    receivedPaise: received.toString(),
    rentRollAnnualPaise: annualisedRentRoll(input).toString(),
  };
}

function annualisedRentRoll(input: Parameters<typeof buildLoanReport>[0]): bigint {
  let total = 0n;
  for (const l of input.leases) {
    const ts = input.termsByLease.get(l.id) ?? [];
    const area = termAt(ts, "area", todayMonth())?.valueNum ?? null;
    const rate = termAt(ts, "baseRent", todayMonth())?.valueNum ?? null;
    if (area == null || rate == null) continue;
    total += BigInt(Math.round(area * rate * 100)) * 12n;
  }
  return total;
}
