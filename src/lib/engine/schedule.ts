import { monthAdd, monthDiff, paise } from "./money";

// Pure deterministic schedule engine. Server-side port of the verified
// frontend rules, money in integer paise. Only confirmed terms are passed in.

export interface TermLike {
  id: string;
  kind: string;
  label: string;
  valueNum: number | null;
  valueText: string;
  effectiveFrom: string | null;
  fromMonth: string | null;
  toMonth: string | null;
  supersededById: string | null;
  page: string;
  clause: string;
  documentId: string | null;
}

export interface LeaseLike {
  id: string;
  startMonth: string;
  endMonth: string;
  startDate?: string;
  endDate?: string;
}

export interface UsageLike {
  month: string;
  chargeLabel: string;
  quantity: number;
}

export interface ScheduleRowOut {
  month: string;
  area: number;
  ratePaisePerSqft: bigint;
  rentPaise: bigint;
  camPaise: bigint;
  chargesPaise: bigint;
  usageExpectedPaise: bigint | null;
  uncheckedCharges: string[];
  rentFree: boolean;
  increased: boolean;
  chargedDays: number;
  monthDays: number;
}

export const isUsageChargeLabel = (label: string) => /meter|hvac|power|usage|electric/i.test(label);

export function termAt<T extends TermLike>(terms: T[], kind: string, month: string): T | undefined {
  const cands = terms.filter((t) => t.kind === kind && (!t.effectiveFrom || t.effectiveFrom <= month));
  if (!cands.length) return undefined;
  return cands.sort((a, b) => ((a.effectiveFrom ?? "") < (b.effectiveFrom ?? "") ? 1 : -1))[0];
}

export function computeSchedule(
  lease: LeaseLike,
  terms: TermLike[],
  usage: UsageLike[],
  leaseHasUsageDoc: boolean,
  fromMonth: string,
  toMonth: string,
): ScheduleRowOut[] {
  const rows: ScheduleRowOut[] = [];
  const base = termAt(terms, "baseRent", fromMonth);
  const freeTerms = terms.filter((t) => t.kind === "rentFree" && t.fromMonth && t.toMonth);
  const usageByKey = new Set(usage.map((u) => `${u.month}|${u.chargeLabel}`));

  // Exact compounding (PRD §8: round once per line, not per sq ft):
  // rate is kept as a rational num/den; monthly rent rounds once at the end.
  const divRound = (num: bigint, den: bigint) => {
    const q = num / den;
    const r = num % den;
    return r * 2n >= den ? q + 1n : q;
  };

  const leaseStartISO = lease.startDate && lease.startDate.length === 10 ? lease.startDate : `${lease.startMonth}-01`;
  const leaseEndISO = lease.endDate && lease.endDate.length === 10 ? lease.endDate : `${lease.endMonth}-${String(new Date(Number(lease.endMonth.split("-")[0]), Number(lease.endMonth.split("-")[1]) || 1, 0).getDate()).padStart(2, "0")}`;

  for (let m = fromMonth; monthDiff(toMonth, m) >= 0 && rows.length < 120; m = monthAdd(m, 1)) {
    // Actual days charged in this month (pro-rata partial first/last months).
    const [cy, cm] = m.split("-").map(Number);
    const monthDays = new Date(cy, cm || 1, 0).getDate();
    const firstISO = `${m}-01`;
    const lastISO = `${m}-${String(monthDays).padStart(2, "0")}`;
    const fromISO = leaseStartISO > firstISO ? leaseStartISO : firstISO;
    const toISO = leaseEndISO < lastISO ? leaseEndISO : lastISO;
    const chargedDays = Math.max(0, Math.round((Date.parse(`${toISO}T00:00:00`) - Date.parse(`${fromISO}T00:00:00`)) / 86400000) + 1);
    const area = termAt(terms, "area", m)?.valueNum ?? 0;
    let rateNum = base?.valueNum != null ? paise(base.valueNum) : 0n;
    let rateDen = 1n;
    let increased = false;
    const incPct = termAt(terms, "increasePct", m)?.valueNum ?? 0;
    const incMonth = termAt(terms, "increaseMonth", m)?.valueNum ?? 0;
    if (incMonth > 0 && incPct > 0 && rateNum > 0n) {
      let years = 0;
      let cursor = lease.startMonth;
      while (cursor < m) {
        cursor = monthAdd(cursor, 1);
        if (Number(cursor.split("-")[1]) === incMonth && cursor > lease.startMonth && cursor <= m) years++;
        if (monthDiff(m, cursor) < 0) break;
      }
      if (years > 0) {
        const factor = BigInt(Math.round((100 + incPct) * 1000));
        for (let i = 0; i < years; i++) { rateNum *= factor; rateDen *= 100000n; }
        increased = true;
      }
    }
    const rate = rateDen === 1n ? rateNum : divRound(rateNum, rateDen);
    const rentFree = freeTerms.some((t) => m >= (t.fromMonth ?? "") && m <= (t.toMonth ?? ""));
    const camRate = termAt(terms, "cam", m)?.valueNum ?? 0;

    let charges = 0n;
    let usageExpected = 0n;
    const unchecked: string[] = [];
    for (const t of terms) {
      if (t.kind !== "charge" || t.valueNum == null) continue;
      if (t.effectiveFrom && t.effectiveFrom > m) continue;
      const amt = paise(t.valueNum);
      if (isUsageChargeLabel(t.label)) {
        const hasRecord = usageByKey.has(`${m}|${t.label}`);
        if (hasRecord || leaseHasUsageDoc) {
          charges += amt;
          usageExpected += amt;
        } else {
          unchecked.push(t.label);
        }
      } else {
        charges += amt;
      }
    }

    const areaScaled = BigInt(Math.round(area * 1000));
    const pro = (num: bigint, den: bigint) => divRound(num * BigInt(chargedDays), den * BigInt(monthDays));
    const rent = rentFree ? 0n : pro(rateNum * areaScaled, rateDen * 1000n);
    const cam = pro(BigInt(Math.round(camRate * 100000)) * areaScaled, 1000n * 1000n);
    const chargesPro = chargedDays < monthDays ? divRound(charges * BigInt(chargedDays), BigInt(monthDays)) : charges;
    rows.push({
      month: m,
      area,
      ratePaisePerSqft: rate,
      rentPaise: rent,
      camPaise: cam,
      chargesPaise: chargesPro,
      chargedDays,
      monthDays,
      usageExpectedPaise: usage.length ? usageExpected : null,
      uncheckedCharges: unchecked,
      rentFree,
      increased,
    });
  }
  return rows;
}
