// RentLedger data layer — empty workspace, user-entered records only.
// Deterministic rules do every calculation. Internal uids are never displayed.

export const isValidPAN = (pan: string): boolean => /^[A-Z]{5}[0-9]{4}[A-Z]$/i.test(pan.trim());

export const uid = () =>
  (crypto as Crypto)?.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36);

export const inr = (n: number) =>
  "₹" + new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Math.round(n));
export const inrShort = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e7) return "₹" + (n / 1e7).toFixed(2).replace(/\.00$/, "") + " cr";
  if (a >= 1e5) return "₹" + (n / 1e5).toFixed(2).replace(/\.00$/, "") + " lakh";
  return inr(n);
};
export const fmtMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString("en-IN", { month: "short", year: "numeric" });
};
export const monthAdd = (ym: string, delta: number) => {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const monthDiff = (a: string, b: string) => {
  const [ay, am] = a.split("-").map(Number); const [by, bm] = b.split("-").map(Number);
  return (ay - by) * 12 + (am - bm);
};
export const todayMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
export const todayLabel = () =>
  new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });

export type Role = "Finance Head" | "Reviewer" | "Billing Team" | "Lease Team" | "Viewer";
export interface TeamMember { uid: string; name: string; email: string; role: Role }
export interface Property { uid: string; name: string; city: string; kind: string; areaSqft: number }
export interface Lease {
  uid: string; propertyUid: string; tenantName: string; tenantPan: string;
  unit: string; startMonth: string; endMonth: string;
  startDate: string; endDate: string;
  exclusions: string; categories: { name: string; pct: number }[];
}

/** Last calendar day of a YYYY-MM month as YYYY-MM-DD. */
export const monthLastDayISO = (ym: string): string => {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(y, m || 1, 0).getDate();
  return `${ym}-${String(last).padStart(2, "0")}`;
};
export type TermKind =
  | "area" | "baseRent" | "increasePct" | "increaseMonth" | "cam" | "charge"
  | "rentFree" | "deposit" | "lockInEnd" | "expiry" | "dueDay" | "graceDays" | "lateInterestPct"
  | "minimumGuarantee" | "sharePct" | "other";
export interface Term {
  uid: string; leaseUid: string; label: string; kind: TermKind;
  valueText: string; valueNum: number | null;
  docUid: string | null; page: string; clause: string;
  status: "confirmed" | "flagged" | "unclear" | "pending";
  effectiveFrom: string | null; fromMonth: string | null; toMonth: string | null;
  supersededByUid: string | null;
}
export interface Doc {
  uid: string; name: string; kind: string; sizeKb: number; uploadedOn: string;
  leaseUid: string | null; findingUid: string | null;
  status: "uploaded" | "processing" | "terms-pending" | "ready" | "unreadable" | "failed";
  version: number; replacesUid: string | null;
  jobStatus?: string | null; jobNote?: string | null; jobError?: string | null;
}
export interface Invoice {
  uid: string; leaseUid: string; month: string; number: string;
  rentAmount: number; camAmount: number; otherCharges: number; gstPct: number;
  status: "issued" | "cancelled" | "credited";
  interestCharged: number;
  shortReason: string; evidenceDocUid: string | null;
  allocatedAmount?: number; outstandingAmount?: number; source?: string;
}
export interface UsageRecord {
  uid: string; leaseUid: string; month: string; chargeLabel: string; quantity: number; unit: string;
}
export interface SalesDueLike {
  mg: number; share: number; due: number; basis: number | null; shortfall: number; flags: string[];
}
export interface TdsFlagsLike {
  expected: number; diff: number; panOk: boolean; flags: string[]; isOverdue: boolean;
}
export interface Payment {
  uid: string; date: string; amount: number; payerName: string; reference: string;
  allocations: { invoiceUid: string; amount: number }[];
}
export type FindingState =
  | "Detected" | "In review" | "Confirmed" | "Approved" | "Billed"
  | "Partly received" | "Received" | "Rejected" | "Disputed" | "Written off";
export interface Finding {
  uid: string; leaseUid: string | null; title: string; type: string;
  amount: number | null; periodLabel: string; state: FindingState;
  clauseText: string | null; clauseRef: string;
  calcSteps: { label: string; value: string }[];
  invoiceUids: string[]; usageNote: string | null;
  outcomeReason: string | null; sentAt: string | null; markedWrong: boolean;
  autoKey: string | null;
  computedHash?: string | null;
  ruleVersion?: string | null;
  timeBarredAmount?: number | null;
  notes: { by: string; text: string; date: string }[];
  history: { date: string; event: string; by: string }[];
}
export interface TdsRecord {
  uid: string; tenantName: string; pan: string; periodLabel: string; form: string;
  baseExclGst: number; ratePct: number; deducted: number;
  certificateStatus: "received" | "missing" | "matched-26as";
  certificateDate: string; filingDeadline: string;
  reminderState: "not-due" | "draft" | "approved" | "sent" | "none";
}
export interface SalesEntry {
  uid: string; leaseUid: string; month: string;
  reportedSales: number | null; certSales: number | null; billedAmount: number;
  categoryAmounts: { name: string; amount: number }[];
}
export interface AuditEntry { uid: string; at: string; actor: string; action: string; target: string }
export interface Snapshot {
  uid: string; dateLabel: string; rentRollAnnual: number; billed: number; received: number;
  openDisputes: number; verifiedFigures: number; totalFigures: number;
}
export interface TenantMap { uid: string; bankName: string; leaseUid: string }

export interface ReminderInfo { uid: string; tdsUid: string; status: string; draftText: string }

export interface Store {
  orgName: string; city: string;
  team: TeamMember[];
  properties: Property[]; leases: Lease[]; terms: Term[]; docs: Doc[];
  invoices: Invoice[]; payments: Payment[]; findings: Finding[];
  tds: TdsRecord[]; sales: SalesEntry[];
  audit: AuditEntry[]; snapshots: Snapshot[]; tenantMaps: TenantMap[];
  usage: UsageRecord[]; reminders: ReminderInfo[];
  sync: { system: string; state: "disconnected" | "connected" | "failed"; lastSyncAt: string | null };
  consentNoTraining: boolean;
  // Server-computed maps (the backend engine is the only calculator).
  schedules: Record<string, ScheduleRow[]>;
  salesDue: Record<string, SalesDueLike>;
  tdsFlags: Record<string, TdsFlagsLike>;
  suggestedReasons: Record<string, { suggested: string; ratePct: number }>;
  findingsPaused: { paused: boolean; reason: string | null };
}
export const emptyStore = (orgName: string, city: string): Store => ({
  orgName, city, team: [], properties: [], leases: [], terms: [], docs: [],
  invoices: [], payments: [], findings: [], tds: [], sales: [], audit: [],
  snapshots: [], tenantMaps: [], usage: [], reminders: [],
  sync: { system: "", state: "disconnected", lastSyncAt: null },
  consentNoTraining: true,
  schedules: {}, salesDue: {}, tdsFlags: {}, suggestedReasons: {},
  findingsPaused: { paused: false, reason: null },
});

export interface Actions {
  set: (patch: Partial<Store>) => void;
  log: (action: string, target: string) => void;
  refresh: () => Promise<void>;
}

/* ---------- server-computed values (the backend engine does all arithmetic) ---------- */

export const confirmedTerms = (store: Store, leaseUid: string) =>
  store.terms.filter((t) => t.leaseUid === leaseUid && t.status === "confirmed" && !t.supersededByUid);

export function termAt(terms: Term[], kind: TermKind, month: string): Term | undefined {
  const cands = terms.filter((t) => t.kind === kind && (!t.effectiveFrom || t.effectiveFrom <= month));
  if (!cands.length) return undefined;
  return cands.sort((a, b) => (a.effectiveFrom ?? "") < (b.effectiveFrom ?? "") ? 1 : -1)[0];
}

export interface ScheduleRow {
  month: string; area: number; rate: number; rent: number; cam: number;
  charges: number; totalExclGst: number; rentFree: boolean; increased: boolean;
  usageExpected?: number | null; uncheckedCharges?: string[];
}
/** Expected schedule rows computed by the server from confirmed terms. */
export function scheduleFor(store: Store, leaseUid: string, fromMonth?: string, toMonth?: string): ScheduleRow[] {
  const rows = store.schedules[leaseUid] ?? [];
  return rows.filter((r) => (!fromMonth || r.month >= fromMonth) && (!toMonth || r.month <= toMonth));
}

export const invoiceTotalExclGst = (inv: Invoice) => inv.rentAmount + inv.camAmount + inv.otherCharges;
export function allocatedFor(store: Store, invoiceUid: string) {
  return store.payments.reduce((s, p) => s + p.allocations.filter((a) => a.invoiceUid === invoiceUid).reduce((x, a) => x + a.amount, 0), 0);
}
export function invoiceOutstanding(store: Store, inv: Invoice) {
  if (inv.status !== "issued") return 0;
  if (inv.outstandingAmount != null) return inv.outstandingAmount;
  return Math.max(0, invoiceTotalExclGst(inv) - allocatedFor(store, inv.uid));
}
export function findingDocs(store: Store, f: Finding) {
  return store.docs.filter((d) => d.findingUid === f.uid);
}
export function salesDue(store: Store, entry: SalesEntry): SalesDueLike {
  return store.salesDue[entry.uid] ?? { mg: 0, share: 0, due: 0, basis: null, shortfall: 0, flags: [] };
}
export function tdsFlags(store: Store, t: TdsRecord): TdsFlagsLike {
  return store.tdsFlags[t.uid] ?? { expected: 0, diff: 0, panOk: true, flags: ["Matched"], isOverdue: false };
}
export const isOverdueCert = (store: Store, t: TdsRecord) => tdsFlags(store, t).isOverdue;

/* ---------- permissions (defined for this product) ---------- */

export const canApprove = (m: TeamMember) => m.role === "Finance Head";
export const canConfirm = (m: TeamMember) => m.role === "Finance Head" || m.role === "Reviewer";
export const canPrepareLeases = (m: TeamMember) => m.role === "Finance Head" || m.role === "Lease Team";
export const canPrepareBilling = (m: TeamMember) => m.role === "Finance Head" || m.role === "Billing Team";
export const isViewer = (m: TeamMember) => m.role === "Viewer";
export const grantorName = (store: Store, fallback: string) =>
  store.team.find((t) => t.role === "Finance Head")?.name ?? fallback;
