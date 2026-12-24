import { paise, pctOf } from "./money";
import type { TermLike } from "./schedule";

export interface SalesEntryLike {
  id: string;
  leaseId: string;
  month: string;
  reportedSalesPaise: bigint | null;
  certSalesPaise: bigint | null;
  billedPaise: bigint;
  categoryAmounts: { name: string; amountPaise: bigint }[];
}

export interface LeaseCats {
  categories: { name: string; pct: number }[];
}

export interface SalesDue {
  mgPaise: bigint;
  sharePaise: bigint;
  duePaise: bigint;
  basisPaise: bigint | null;
  shortfallPaise: bigint;
  flags: string[];
}

export function salesDueCalc(
  lease: LeaseCats,
  terms: TermLike[],
  entry: SalesEntryLike,
  prevEntry?: SalesEntryLike,
): SalesDue {
  const mgTerm = terms.find((t) => t.kind === "minimumGuarantee" && !t.supersededById);
  const mgPaise = mgTerm?.valueNum != null ? paise(mgTerm.valueNum) : 0n;
  const basis = entry.certSalesPaise ?? entry.reportedSalesPaise;
  let share = 0n;
  if (entry.categoryAmounts.length) {
    share = entry.categoryAmounts.reduce((s, ca) => {
      const pct = lease.categories.find((c) => c.name === ca.name)?.pct ?? 0;
      return s + pctOf(ca.amountPaise, pct);
    }, 0n);
  } else if (basis != null) {
    const sharePct = terms.find((t) => t.kind === "sharePct" && !t.supersededById)?.valueNum ?? 0;
    share = pctOf(basis, sharePct);
  }
  const due = mgPaise > share ? mgPaise : share;
  const flags: string[] = [];
  if (basis == null) flags.push("No sales statement for this month");
  if (entry.reportedSalesPaise != null && entry.certSalesPaise != null && entry.reportedSalesPaise !== entry.certSalesPaise) {
    flags.push("Tenant statement and auditor certificate disagree");
  }
  const prevBasis = prevEntry ? (prevEntry.certSalesPaise ?? prevEntry.reportedSalesPaise) : null;
  if (basis != null && prevBasis != null && prevBasis > 0n && basis * 100n < prevBasis * 70n) {
    flags.push("Reported sales dropped sharply vs last month");
  }
  return {
    mgPaise,
    sharePaise: share,
    duePaise: due,
    basisPaise: basis,
    shortfallPaise: due > entry.billedPaise ? due - entry.billedPaise : 0n,
    flags,
  };
}
