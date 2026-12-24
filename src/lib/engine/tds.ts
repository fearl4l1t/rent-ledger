import { pctOf, todayISODate } from "./money";

export interface TdsLike {
  tenantName: string;
  pan: string;
  baseExclGstPaise: bigint;
  ratePct: number;
  deductedPaise: bigint;
  certificateStatus: string; // RECEIVED | MISSING | MATCHED_26AS
  filingDeadline: string;
}

export function tdsFlags(t: TdsLike, leasePan: string | null | undefined) {
  const expected = pctOf(t.baseExclGstPaise, t.ratePct);
  const panOk = !leasePan || leasePan.toUpperCase() === t.pan.toUpperCase();
  const flags: string[] = [];
  if (t.certificateStatus === "MISSING") flags.push("Certificate missing");
  if (t.deductedPaise < expected && t.deductedPaise > 0n) flags.push("Short deduction");
  if (t.deductedPaise === 0n && expected > 0n) flags.push("No deduction recorded");
  if (!panOk) flags.push("Wrong PAN");
  if (!flags.length) flags.push("Matched");
  return { expectedPaise: expected, diffPaise: expected - t.deductedPaise, panOk, flags };
}

/** Certificate overdue = 15 days after the tenant's filing deadline (PRD rule). */
export function isOverdueCert(t: TdsLike): boolean {
  if (t.certificateStatus !== "MISSING" || !t.filingDeadline) return false;
  const due = new Date(t.filingDeadline + "T00:00:00");
  due.setDate(due.getDate() + 15);
  const dueISO = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
  return dueISO < todayISODate();
}

export function certDueDate(filingDeadline: string): string {
  const due = new Date(filingDeadline + "T00:00:00");
  due.setDate(due.getDate() + 15);
  return `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}`;
}
