// Deterministic money + month helpers. All money in integer paise (bigint).
// Rounding is half-up via integer arithmetic wherever a rate is applied.

export const paise = (rupees: number): bigint => BigInt(Math.round(rupees * 100));
export const rupeesOf = (p: bigint): number => Number(p) / 100;

/** ₹ formatted like the frontend's inr(): whole rupees, Indian grouping. */
export const fmtINR = (p: bigint): string => {
  const r = Number(p) / 100;
  return "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(r));
};

/** Apply a percentage (e.g. 5 for 5%) to paise, half-up. pct may be fractional. */
export function pctOf(amount: bigint, pct: number): bigint {
  const bp = BigInt(Math.round(pct * 10000)); // basis points of the percent value
  const num = amount * bp;
  const den = 100n * 10000n;
  const q = num / den;
  const rem = num % den;
  const absRem2 = (rem < 0n ? -rem : rem) * 2n;
  return absRem2 >= den ? q + (num < 0n ? -1n : 1n) : q;
}

/** Compound a paise rate by pct% per year for `years`, half-up each year. */
export function compound(ratePaise: bigint, pct: number, years: number): bigint {
  let r = ratePaise;
  for (let i = 0; i < years; i++) r = pctOf(r, pct) + r;
  return r;
}

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (s: unknown): s is string => typeof s === "string" && MONTH_RE.test(s);

export function monthAdd(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthDiff(a: string, b: string): number {
  const [ay, am] = a.split("-").map(Number);
  const [by, bm] = b.split("-").map(Number);
  return (ay - by) * 12 + (am - bm);
}

export function monthSeq(from: string, to: string, cap = 120): string[] {
  const out: string[] = [];
  for (let m = from; monthDiff(to, m) >= 0 && out.length < cap; m = monthAdd(m, 1)) out.push(m);
  return out;
}

export const fmtMonth = (ym: string): string => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
};

export const todayMonth = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

export const todayLabel = (): string =>
  new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export const todayISODate = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Days between two YYYY-MM-DD dates (b - a). */
export function daysBetween(aISO: string, bISO: string): number {
  const a = new Date(aISO + "T00:00:00").getTime();
  const b = new Date(bISO + "T00:00:00").getTime();
  return Math.floor((b - a) / 86400000);
}

/** FNV-1a hash of JSON inputs — used to prove a calculation is reproducible. */
export function inputsHash(parts: unknown[]): string {
  const s = JSON.stringify(parts);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}
