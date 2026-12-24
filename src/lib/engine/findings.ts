import { daysBetween, fmtINR, fmtMonth, inputsHash, monthAdd, pctOf, todayMonth } from "./money";
import { computeSchedule, isUsageChargeLabel, termAt, type LeaseLike, type TermLike, type UsageLike } from "./schedule";
import type { InvoiceLike, PaymentLike } from "./payments";
import { invoiceTotalExcl } from "./payments";
import { salesDueCalc, type SalesEntryLike } from "./sales";

// Findings engine: deterministic port of the verified frontend generation
// rules, in paise. Pure function — persistence lives in services/findings.

/** Calculation rules version stored with every finding (PRD §8). */
export const RULE_VERSION = "2026-12-01";

export interface FindingDraft {
  autoKey: string;
  type: string;
  title: string;
  amountPaise: bigint | null;
  periodLabel: string;
  clauseText: string | null;
  clauseRef: string;
  calcSteps: { label: string; value: string }[];
  invoiceIds: string[];
  usageNote: string | null;
  computedHash: string;
  ruleVersion: string;
  timeBarredPaise: bigint;
  barredMonths: number;
}

export interface EngineLease extends LeaseLike {
  tenantName: string;
  categories: { name: string; pct: number }[];
}

export interface EngineInvoice extends InvoiceLike {
  leaseId: string;
  month: string;
  number: string;
  interestChargedPaise: bigint;
}

interface Bucket {
  type: string;
  title: string;
  amount: bigint;
  months: string[];
  exp: bigint;
  invoiced: bigint;
  clauseTerm?: TermLike;
  steps: string[];
  barred: bigint;
  barredMonths: number;
}

const EPS = 50n; // ₹0.50 — mirrors the frontend threshold

export function generateFindings(input: {
  lease: EngineLease;
  terms: TermLike[]; // confirmed only
  usage: UsageLike[];
  leaseHasUsageDoc: boolean;
  invoices: EngineInvoice[];
  payments: PaymentLike[];
  salesEntries: SalesEntryLike[];
  termSource: (term: TermLike) => string;
}): FindingDraft[] {
  const { lease, terms: ts } = input;
  const out: FindingDraft[] = [];
  if (!ts.some((t) => t.kind === "baseRent") || !ts.some((t) => t.kind === "area")) {
    // Sales-based rent can still produce findings without base rent/area terms.
    return [...salesDrafts(input), ...out];
  }
  const barredCutoff = monthAdd(todayMonth(), -36); // 3-year limitation (PRD MB-6)
  const invMonths = input.invoices.map((i) => i.month).sort();
  const lastMonth = invMonths.length ? invMonths[invMonths.length - 1] : todayMonth();
  const toMonth = lastMonth > lease.endMonth ? lease.endMonth : lastMonth;
  const rows = computeSchedule(lease, ts, input.usage, input.leaseHasUsageDoc, lease.startMonth, toMonth);
  const buckets = new Map<string, Bucket>();
  const add = (key: string, type: string, title: string, amount: bigint, month: string, exp: bigint, invoiced: bigint, clauseTerm: TermLike | undefined, step: string) => {
    const b = buckets.get(key) ?? { type, title, amount: 0n, months: [], exp: 0n, invoiced: 0n, clauseTerm, steps: [], barred: 0n, barredMonths: 0 };
    b.amount += amount;
    if (month < barredCutoff) { b.barred += amount; b.barredMonths++; }
    b.months.push(month);
    b.exp += exp;
    b.invoiced += invoiced;
    b.steps.push(step);
    buckets.set(key, b);
  };

  rows.forEach((r, idx) => {
    const pro = r.chargedDays < r.monthDays ? ` (pro-rated ${r.chargedDays} of ${r.monthDays} days)` : "";
    // Billed for the month, net of credit notes. Cancelled invoices are void and excluded.
    const monthInvs = input.invoices.filter((i) => i.leaseId === lease.id && i.month === r.month);
    const issued = monthInvs.filter((i) => i.status === "ISSUED");
    const credited = monthInvs.filter((i) => i.status === "CREDITED");
    const netOf = (f: (i: EngineInvoice) => bigint) => {
      const v = issued.reduce((s, i) => s + f(i), 0n) - credited.reduce((s, i) => s + f(i), 0n);
      return v > 0n ? v : 0n;
    };
    const invRent = netOf((i) => i.rentPaise);
    const invCam = netOf((i) => i.camPaise);
    const invOther = netOf((i) => i.otherPaise);

    if (!issued.length && !credited.length) {
      const expectedTotal = r.rentPaise + r.camPaise + r.chargesPaise;
      if (expectedTotal > EPS) {
        add(`${lease.id}|missing`, "Missing invoice", "No invoice raised", expectedTotal, r.month, expectedTotal, 0n,
          termAt(ts, "baseRent", r.month) ?? termAt(ts, "cam", r.month),
          `${fmtMonth(r.month)}: lease allows ${fmtINR(expectedTotal)} (rent ${fmtINR(r.rentPaise)}, CAM ${fmtINR(r.camPaise)}, charges ${fmtINR(r.chargesPaise)}), no invoice found${pro}`);
      }
      return;
    }

    if (!r.rentFree && r.rentPaise > 0n && invRent === 0n) {
      add(`${lease.id}|free`, "Rent-free period ran too long", "Rent not billed after rent-free period ended", r.rentPaise, r.month, r.rentPaise, 0n,
        ts.find((t) => t.kind === "rentFree"), `${fmtMonth(r.month)}: expected rent ${fmtINR(r.rentPaise)}, invoiced ₹0${pro}`);
    } else if (r.rentPaise - invRent > EPS) {
      const prev = rows[idx - 1];
      const areaTerm = termAt(ts, "area", r.month);
      const rateRupees = Number(r.ratePaisePerSqft) / 100;
      if (r.increased && prev && (prev.rentPaise - invRent < 100n && invRent - prev.rentPaise < 100n)) {
        add(`${lease.id}|increase`, "Missed or late rent increase", "Rent increase not billed", r.rentPaise - invRent, r.month, r.rentPaise, invRent,
          termAt(ts, "increasePct", r.month), `${fmtMonth(r.month)}: increased rent due ${fmtINR(r.rentPaise)}, invoiced ${fmtINR(invRent)}${pro}`);
      } else if (areaTerm?.effectiveFrom === r.month) {
        add(`${lease.id}|area`, "Incorrect billed area", "Billed area does not match lease area", r.rentPaise - invRent, r.month, r.rentPaise, invRent,
          areaTerm, `${fmtMonth(r.month)}: area ${r.area.toLocaleString("en-IN")} sq ft × ₹${rateRupees} = ${fmtINR(r.rentPaise)}, invoiced ${fmtINR(invRent)}`);
      } else {
        add(`${lease.id}|rate`, "Incorrect rent rate", "Rent billed below the lease rate", r.rentPaise - invRent, r.month, r.rentPaise, invRent,
          termAt(ts, "baseRent", r.month), `${fmtMonth(r.month)}: expected ${fmtINR(r.rentPaise)} at ₹${rateRupees}/sq ft, invoiced ${fmtINR(invRent)}${pro}`);
      }
    }
    if (r.camPaise - invCam > EPS) {
      add(`${lease.id}|cam`, "Charge not billed", "Maintenance charge billed too little", r.camPaise - invCam, r.month, r.camPaise, invCam,
        termAt(ts, "cam", r.month), `${fmtMonth(r.month)}: CAM due ${fmtINR(r.camPaise)}, invoiced ${fmtINR(invCam)}${pro}`);
    }
    if (r.chargesPaise - invOther > EPS) {
      add(`${lease.id}|charges`, "Charge not billed", "Other charges billed too little or not billed", r.chargesPaise - invOther, r.month, r.chargesPaise, invOther,
        ts.find((t) => t.kind === "charge"), `${fmtMonth(r.month)}: other charges due ${fmtINR(r.chargesPaise)}, invoiced ${fmtINR(invOther)}${pro}`);
    }
    // Over-billing (MB-8): billed more than the lease allows.
    if (invRent - r.rentPaise > EPS) {
      add(`${lease.id}|over-rent`, "Billed more than the lease allows", "Rent billed above the lease rate", invRent - r.rentPaise, r.month, r.rentPaise, invRent,
        termAt(ts, "baseRent", r.month), `${fmtMonth(r.month)}: lease allows rent ${fmtINR(r.rentPaise)}, invoiced ${fmtINR(invRent)}${pro}`);
    }
    if (invCam - r.camPaise > EPS) {
      add(`${lease.id}|over-cam`, "Billed more than the lease allows", "Maintenance charge billed above the lease", invCam - r.camPaise, r.month, r.camPaise, invCam,
        termAt(ts, "cam", r.month), `${fmtMonth(r.month)}: CAM due ${fmtINR(r.camPaise)}, invoiced ${fmtINR(invCam)}${pro}`);
    }
    if (invOther - r.chargesPaise > EPS) {
      add(`${lease.id}|over-charges`, "Billed more than the lease allows", "Other charges billed above the lease", invOther - r.chargesPaise, r.month, r.chargesPaise, invOther,
        ts.find((t) => t.kind === "charge"), `${fmtMonth(r.month)}: other charges due ${fmtINR(r.chargesPaise)}, invoiced ${fmtINR(invOther)}${pro}`);
    }
  });

  // Late payment interest not charged.
  const latePct = termAt(ts, "lateInterestPct", todayMonth())?.valueNum ?? 0;
  const dueDay = termAt(ts, "dueDay", todayMonth())?.valueNum ?? 0;
  if (latePct > 0 && dueDay > 0) {
    for (const iv of input.invoices.filter((i) => i.leaseId === lease.id && i.status === "ISSUED")) {
      if (iv.interestChargedPaise !== 0n) continue;
      const grace = Math.max(0, Math.round(termAt(ts, "graceDays", iv.month)?.valueNum ?? 0));
      const [dy, dm] = iv.month.split("-").map(Number);
      const dueDate = new Date(dy, dm - 1, Math.min(28, dueDay) + grace);
      const dueISO = `${dueDate.getFullYear()}-${String(dueDate.getMonth() + 1).padStart(2, "0")}-${String(dueDate.getDate()).padStart(2, "0")}`;
      let amt = 0n;
      const parts: string[] = [];
      for (const p of input.payments) {
        const alloc = p.allocations.filter((a) => a.invoiceId === iv.id).reduce((s, a) => s + a.amountPaise, 0n);
        if (alloc <= 0n) continue;
        const days = daysBetween(dueISO, p.date);
        if (days <= 0) continue;
        const yearly = pctOf(alloc, latePct);
        amt += (yearly * BigInt(days) * 2n + 365n) / 730n;
        parts.push(`${fmtINR(alloc)} paid ${days} days late`);
      }
      if (amt > 0n) {
        buckets.set(`${lease.id}|late|${iv.id}`, {
          type: "Late payment interest not charged",
          title: `Late interest not charged on ${iv.number}`,
          amount: amt,
          months: [iv.month],
          exp: amt,
          invoiced: 0n,
          clauseTerm: termAt(ts, "lateInterestPct", iv.month),
          barred: iv.month < barredCutoff ? amt : 0n,
          barredMonths: iv.month < barredCutoff ? 1 : 0,
          steps: [
            `Invoice ${iv.number} ${fmtINR(invoiceTotalExcl(iv))} due ${new Date(dueISO + "T00:00:00").toLocaleDateString("en-IN")}`,
            ...parts,
            `Interest at ${latePct}% p.a. on late allocations = ${fmtINR(amt)}`,
          ],
        });
      }
    }
  }

  const usageNote =
    !input.leaseHasUsageDoc && !input.usage.length && ts.some((t) => t.kind === "charge" && isUsageChargeLabel(t.label))
      ? "Metered/usage charges excluded — no usage records uploaded for this lease. Upload usage records to check them."
      : null;

  for (const [key, b] of buckets) {
    const first = b.months[0];
    const last = b.months[b.months.length - 1];
    const calcSteps = [
      { label: "Expected (confirmed terms)", value: fmtINR(b.exp) },
      { label: "Invoiced", value: fmtINR(b.invoiced) },
      { label: "Difference", value: fmtINR(b.amount) },
      ...(b.barred > 0n ? [{ label: `Past the 3-year limit (${b.barredMonths} month${b.barredMonths === 1 ? "" : "s"}) — legal review`, value: fmtINR(b.barred) }] : []),
      ...b.steps.slice(0, 4).map((s, i) => ({ label: `Month check ${i + 1}`, value: s })),
    ];
    out.push({
      autoKey: key,
      type: b.type,
      title: `${b.title} — ${lease.tenantName}`,
      amountPaise: b.amount,
      periodLabel: first === last ? fmtMonth(first) : `${fmtMonth(first)} – ${fmtMonth(last)} (${b.months.length} mo)`,
      clauseText: b.clauseTerm ? `${b.clauseTerm.label}: ${b.clauseTerm.valueText}` : null,
      clauseRef: b.clauseTerm ? input.termSource(b.clauseTerm) : "",
      calcSteps,
      invoiceIds: input.invoices.filter((i) => i.leaseId === lease.id && b.months.includes(i.month)).map((i) => i.id),
      usageNote,
      computedHash: inputsHash([key, b.exp.toString(), b.invoiced.toString(), b.amount.toString(), b.clauseTerm?.id ?? ""]),
      ruleVersion: RULE_VERSION,
      timeBarredPaise: b.barred,
      barredMonths: b.barredMonths,
    });
  }
  return [...out, ...salesDrafts(input)];
}

function salesDrafts(input: Parameters<typeof generateFindings>[0]): FindingDraft[] {
  const drafts: FindingDraft[] = [];
  const { lease, terms } = input;
  const sorted = [...input.salesEntries].sort((a, b) => (a.month < b.month ? -1 : 1));
  sorted.forEach((entry, i) => {
    const calc = salesDueCalc(lease, terms, entry, sorted[i - 1]);
    if (calc.shortfallPaise <= 0n) return;
    const clauseTerm =
      terms.find((t) => t.kind === "sharePct" && !t.supersededById) ??
      terms.find((t) => t.kind === "minimumGuarantee" && !t.supersededById);
    drafts.push({
      autoKey: `sales|${lease.id}|${entry.month}`,
      type: "Revenue-share shortfall",
      title: `Revenue share shortfall — ${lease.tenantName}`,
      amountPaise: calc.shortfallPaise,
      periodLabel: fmtMonth(entry.month),
      clauseText: clauseTerm ? `${clauseTerm.label}: ${clauseTerm.valueText}` : null,
      clauseRef: clauseTerm ? input.termSource(clauseTerm) : "",
      calcSteps: [
        { label: "Minimum guarantee", value: fmtINR(calc.mgPaise) },
        { label: "Revenue share", value: fmtINR(calc.sharePaise) },
        { label: "Rent due (higher of the two)", value: fmtINR(calc.duePaise) },
        { label: "Billed", value: fmtINR(entry.billedPaise) },
        { label: "Shortfall", value: fmtINR(calc.shortfallPaise) },
        ...calc.flags.map((f, i) => ({ label: `Flag ${i + 1}`, value: f })),
      ],
      invoiceIds: [],
      usageNote:
        entry.reportedSalesPaise == null && entry.certSalesPaise == null
          ? "No sales statement recorded for this month. The shortfall is calculated from the minimum guarantee only; reported sales completeness cannot be verified."
          : null,
      computedHash: inputsHash([`sales|${lease.id}|${entry.month}`, calc.duePaise.toString(), entry.billedPaise.toString()]),
      ruleVersion: RULE_VERSION,
      timeBarredPaise: 0n,
      barredMonths: 0,
    });
  });
  return drafts;
}
