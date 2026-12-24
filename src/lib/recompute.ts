// Client-side deterministic recompute: schedules, sales dues, TDS flags,
// short-payment suggestions, and finding reconciliation. Ports of the
// previous server engine (src/lib/engine/*) operating on Store-shaped data.
// Same inputs always produce the same outputs; finding uids are derived
// from the autoKey so they are stable across recomputes.

import type {
  Finding, Invoice, Payment, SalesEntry, ScheduleRow, Store, TdsRecord, Term,
} from "../data";
import { confirmedTerms, allocatedFor } from "../data";
import { paise, rupeesOf, inputsHash } from "./engine/money";
import { computeSchedule, type TermLike } from "./engine/schedule";
import { generateFindings, type EngineInvoice, type FindingDraft } from "./engine/findings";
import { salesDueCalc, type SalesEntryLike } from "./engine/sales";
import { tdsFlags as tdsFlagsEngine, isOverdueCert as isOverdueEngine, type TdsLike } from "./engine/tds";
import { suggestShortfallReason, type InvoiceLike, type PaymentLike } from "./engine/payments";

export const findingUidFor = (autoKey: string) => "f_" + inputsHash([autoKey]);

export function termLike(t: Term): TermLike {
  return {
    id: t.uid, kind: t.kind, label: t.label, valueNum: t.valueNum, valueText: t.valueText,
    effectiveFrom: t.effectiveFrom, fromMonth: t.fromMonth, toMonth: t.toMonth,
    supersededById: t.supersededByUid, page: t.page, clause: t.clause, documentId: t.docUid,
  };
}
export function invoiceLike(i: Invoice): EngineInvoice {
  return {
    id: i.uid, leaseId: i.leaseUid, month: i.month, number: i.number,
    status: i.status.toUpperCase(),
    rentPaise: paise(i.rentAmount), camPaise: paise(i.camAmount), otherPaise: paise(i.otherCharges),
    interestChargedPaise: paise(i.interestCharged),
    shortReason: i.shortReason, shortEvidenceDocId: i.evidenceDocUid,
  } as EngineInvoice;
}
export function paymentLike(p: Payment): PaymentLike {
  return {
    id: p.uid, date: p.date, amountPaise: paise(p.amount), payerName: p.payerName,
    allocations: p.allocations.map((a) => ({ invoiceId: a.invoiceUid, amountPaise: paise(a.amount) })),
  };
}
export function salesLike(s: SalesEntry): SalesEntryLike {
  return {
    id: s.uid, leaseId: s.leaseUid, month: s.month,
    reportedSalesPaise: s.reportedSales == null ? null : paise(s.reportedSales),
    certSalesPaise: s.certSales == null ? null : paise(s.certSales),
    billedPaise: paise(s.billedAmount),
    categoryAmounts: s.categoryAmounts.map((c) => ({ name: c.name, amountPaise: paise(c.amount) })),
  };
}

function leaseHasUsageDoc(store: Store, leaseUid: string): boolean {
  return store.docs.some((d) => d.kind === "Usage records" && d.leaseUid === leaseUid)
    || store.usage.some((u) => u.leaseUid === leaseUid);
}

export function computeSchedules(store: Store): Record<string, ScheduleRow[]> {
  const out: Record<string, ScheduleRow[]> = {};
  for (const lease of store.leases) {
    const ts = confirmedTerms(store, lease.uid);
    if (!ts.some((t) => t.kind === "baseRent") || !ts.some((t) => t.kind === "area")) { out[lease.uid] = []; continue; }
    const rows = computeSchedule(
      { id: lease.uid, startMonth: lease.startMonth, endMonth: lease.endMonth, startDate: lease.startDate, endDate: lease.endDate },
      ts.map(termLike),
      store.usage.filter((u) => u.leaseUid === lease.uid),
      leaseHasUsageDoc(store, lease.uid),
      lease.startMonth, lease.endMonth,
    );
    out[lease.uid] = rows.map((r) => {
      const rent = rupeesOf(r.rentPaise), cam = rupeesOf(r.camPaise), charges = rupeesOf(r.chargesPaise);
      return {
        month: r.month, area: r.area, rate: rupeesOf(r.ratePaisePerSqft),
        rent, cam, charges, totalExclGst: rent + cam + charges,
        rentFree: r.rentFree, increased: r.increased,
        usageExpected: r.usageExpectedPaise == null ? null : rupeesOf(r.usageExpectedPaise),
        uncheckedCharges: r.uncheckedCharges,
      };
    });
  }
  return out;
}

export function computeSalesDue(store: Store): Store["salesDue"] {
  const out: Store["salesDue"] = {};
  for (const entry of store.sales) {
    const lease = store.leases.find((l) => l.uid === entry.leaseUid);
    if (!lease) continue;
    const ts = confirmedTerms(store, lease.uid).map(termLike);
    const sorted = store.sales.filter((s) => s.leaseUid === lease.uid).sort((a, b) => (a.month < b.month ? -1 : 1));
    const idx = sorted.findIndex((s) => s.uid === entry.uid);
    const calc = salesDueCalc({ categories: lease.categories }, ts, salesLike(entry), idx > 0 ? salesLike(sorted[idx - 1]) : undefined);
    out[entry.uid] = {
      mg: rupeesOf(calc.mgPaise), share: rupeesOf(calc.sharePaise), due: rupeesOf(calc.duePaise),
      basis: calc.basisPaise == null ? null : rupeesOf(calc.basisPaise),
      shortfall: rupeesOf(calc.shortfallPaise), flags: calc.flags,
    };
  }
  return out;
}

const CERT_MAP: Record<string, string> = { received: "RECEIVED", missing: "MISSING", "matched-26as": "MATCHED_26AS" };

export function computeTdsFlags(store: Store): Store["tdsFlags"] {
  const out: Store["tdsFlags"] = {};
  for (const t of store.tds) {
    const like: TdsLike = {
      tenantName: t.tenantName, pan: t.pan, baseExclGstPaise: paise(t.baseExclGst),
      ratePct: t.ratePct, deductedPaise: paise(t.deducted),
      certificateStatus: CERT_MAP[t.certificateStatus] ?? t.certificateStatus,
      filingDeadline: t.filingDeadline,
    };
    const lease = store.leases.find((l) => l.tenantName.toLowerCase() === t.tenantName.toLowerCase());
    const f = tdsFlagsEngine(like, lease?.tenantPan || null);
    out[t.uid] = {
      expected: rupeesOf(f.expectedPaise), diff: rupeesOf(f.diffPaise),
      panOk: f.panOk, flags: f.flags, isOverdue: isOverdueEngine(like),
    };
  }
  return out;
}

export function computeSuggestedReasons(store: Store): Store["suggestedReasons"] {
  const out: Store["suggestedReasons"] = {};
  for (const inv of store.invoices) {
    if (inv.status !== "issued") continue;
    const like: InvoiceLike = invoiceLike(inv);
    const alloc = paise(allocatedFor(store, inv.uid));
    const s = suggestShortfallReason(like, alloc);
    if (s) out[inv.uid] = s;
  }
  return out;
}

export function termSourceOf(t: { page: string; clause: string }, docName?: string): string {
  return [docName, t.page, t.clause].filter(Boolean).join(" · ");
}

export interface DraftsByLease { [leaseUid: string]: FindingDraft[] }

export function computeDrafts(store: Store): DraftsByLease {
  const out: DraftsByLease = {};
  const payments = store.payments.map(paymentLike);
  for (const lease of store.leases) {
    const ts = confirmedTerms(store, lease.uid);
    const docNameById = new Map(store.docs.filter((d) => d.leaseUid === lease.uid).map((d) => [d.uid, d.name]));
    out[lease.uid] = generateFindings({
      lease: { id: lease.uid, startMonth: lease.startMonth, endMonth: lease.endMonth, startDate: lease.startDate, endDate: lease.endDate, tenantName: lease.tenantName, categories: lease.categories },
      terms: ts.map(termLike),
      usage: store.usage.filter((u) => u.leaseUid === lease.uid),
      leaseHasUsageDoc: leaseHasUsageDoc(store, lease.uid),
      invoices: store.invoices.filter((i) => i.leaseUid === lease.uid).map(invoiceLike),
      payments,
      salesEntries: store.sales.filter((s) => s.leaseUid === lease.uid).map(salesLike),
      termSource: (t) => termSourceOf(t, t.documentId ? docNameById.get(t.documentId) : undefined),
    });
  }
  return out;
}

function draftToFinding(d: FindingDraft, leaseUid: string, existing?: Finding): Finding {
  const uid = findingUidFor(d.autoKey);
  const base: Finding = existing ?? {
    uid, leaseUid, title: d.title, type: d.type,
    amount: d.amountPaise == null ? null : rupeesOf(d.amountPaise),
    periodLabel: d.periodLabel, state: "Detected",
    clauseText: d.clauseText, clauseRef: d.clauseRef, calcSteps: d.calcSteps,
    invoiceUids: d.invoiceIds, usageNote: d.usageNote,
    outcomeReason: null, sentAt: null, markedWrong: false, autoKey: d.autoKey,
    computedHash: d.computedHash, ruleVersion: d.ruleVersion,
    timeBarredAmount: d.timeBarredPaise > 0n ? rupeesOf(d.timeBarredPaise) : null,
    notes: [], history: [],
  };
  if (!existing) {
    base.history = [{ date: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }), event: "Detected by schedule comparison", by: "Billing check" }];
    return base;
  }
  if (existing.state !== "Detected") return existing; // under human review — never overwritten
  return {
    ...existing,
    title: d.title, type: d.type,
    amount: d.amountPaise == null ? null : rupeesOf(d.amountPaise),
    periodLabel: d.periodLabel, clauseText: d.clauseText, clauseRef: d.clauseRef,
    calcSteps: d.calcSteps, invoiceUids: d.invoiceIds, usageNote: d.usageNote,
    computedHash: d.computedHash, ruleVersion: d.ruleVersion,
    timeBarredAmount: d.timeBarredPaise > 0n ? rupeesOf(d.timeBarredPaise) : null,
  };
}

export interface ReconcileResult {
  findings: Finding[];
  created: Finding[];
  updated: Finding[]; // DETECTED findings whose persisted fields changed
  removedUids: string[];
  paused: boolean;
  pauseReason: string | null;
}

/**
 * Merge engine drafts into persisted findings. DETECTED findings track the
 * engine; findings under review are kept untouched. DETECTED findings whose
 * draft disappeared are dropped. Manual findings (autoKey null) pass through.
 */
export function reconcileFindings(store: Store, draftsByLease?: DraftsByLease): ReconcileResult {
  const paused = store.sync.state === "failed";
  const pauseReason = paused
    ? `Accounting connection (${store.sync.system || "provider"}) failed${store.sync.lastSyncAt ? ` — last successful sync ${store.sync.lastSyncAt}` : ""}. New findings are paused until it is restored.`
    : null;
  const draftsByLeaseAll = draftsByLease ?? computeDrafts(store);
  const persisted = store.findings;
  const byKey = new Map<string, Finding>();
  for (const f of persisted) if (f.autoKey) byKey.set(f.autoKey, f);
  const out: Finding[] = persisted.filter((f) => !f.autoKey);
  const created: Finding[] = [];
  const updated: Finding[] = [];
  const removedUids: string[] = [];
  const seenKeys = new Set<string>();

  const todayStr = () => new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  if (!paused) {
    for (const [leaseUid, drafts] of Object.entries(draftsByLeaseAll)) {
      for (const d of drafts) {
        seenKeys.add(d.autoKey);
        const ex = byKey.get(d.autoKey);
        if (!ex) {
          const merged = draftToFinding(d, leaseUid, undefined);
          out.push(merged);
          created.push(merged);
          continue;
        }
        const hashChanged = Boolean(ex.computedHash) && ex.computedHash !== d.computedHash;
        if (ex.state === "Detected") {
          const merged = draftToFinding(d, leaseUid, ex);
          out.push(merged);
          if (JSON.stringify(merged) !== JSON.stringify(ex)) updated.push(merged);
        } else if (hashChanged && (ex.state === "Confirmed" || ex.state === "Approved")) {
          // PRD §11: a corrected term reopens confirmed/approved findings.
          const fresh = draftToFinding(d, leaseUid, { ...ex, state: "Detected" });
          const reopened: Finding = {
            ...fresh,
            state: "In review",
            history: [...ex.history, { date: todayStr(), event: "Reopened — lease term changed", by: "Billing check" }],
          };
          out.push(reopened);
          updated.push(reopened);
        } else if (hashChanged && (ex.state === "Billed" || ex.state === "Partly received")) {
          const warn = "Lease term changed after billing — recheck this finding";
          if (ex.history.some((h) => h.event === warn)) {
            out.push(ex);
          } else {
            const warned: Finding = { ...ex, history: [...ex.history, { date: todayStr(), event: warn, by: "Billing check" }] };
            out.push(warned);
            updated.push(warned);
          }
        } else {
          out.push(ex);
        }
      }
    }
    for (const f of persisted) {
      if (f.autoKey && !seenKeys.has(f.autoKey)) {
        if (f.state === "Detected") removedUids.push(f.uid);
        else out.push(f);
      }
    }
  } else {
    out.push(...persisted.filter((f) => f.autoKey));
  }
  return { findings: out, created, updated, removedUids, paused, pauseReason };
}

/** Fill every computed map on a freshly loaded (raw) store. */
export function withDerivedMaps(store: Store): Store {
  const rec = reconcileFindings(store);
  return {
    ...store,
    findings: rec.findings,
    schedules: computeSchedules(store),
    salesDue: computeSalesDue(store),
    tdsFlags: computeTdsFlags(store),
    suggestedReasons: computeSuggestedReasons(store),
    findingsPaused: { paused: rec.paused, reason: rec.pauseReason },
  };
}

export type { TdsRecord };
