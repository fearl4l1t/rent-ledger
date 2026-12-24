import {
  GoogleAuthProvider, createUserWithEmailAndPassword, sendPasswordResetEmail,
  signInWithEmailAndPassword, signInWithPopup, signOut, updateProfile,
  type User,
} from "firebase/auth";
import { collection, doc, getDoc, getDocs, limit, query, setDoc, where, writeBatch } from "firebase/firestore";
import { getBlob, ref, uploadBytes } from "firebase/storage";
import { auth, db, storage } from "./lib/firebase";
import {
  auditLog, claimInvites, createOrgForCurrentUser, deleteRecord, getProfile,
  loadRawStore, loadStore, myMemberships, patchRecord, persistFindingDiffs, upsertProfile, writeRecord,
} from "./lib/firestoreData";
import { getSession, requireOrgId, setSession } from "./lib/session";
import { reconcileFindings } from "./lib/recompute";
import { extractText, draftJobNote } from "./lib/documents";
import { buildProofPdf } from "./lib/proof";
import { buildLoanReport } from "./lib/engine/reports";
import { invoiceLike, paymentLike, termLike } from "./lib/recompute";
import { paise } from "./lib/engine/money";
import type { Store } from "./data";
import { uid as genUid } from "./data";

export class ApiError extends Error {
  code: string;
  grantor?: string;
  details?: unknown;
  constructor(message: string, code = "ERROR", grantor?: string, details?: unknown) {
    super(message);
    this.code = code;
    this.grantor = grantor;
    this.details = details;
  }
}

export function friendlyAuthError(e: unknown): ApiError {
  const code = (e as { code?: string })?.code ?? "";
  const map: Record<string, string> = {
    "auth/invalid-email": "Enter a valid email address.",
    "auth/user-not-found": "No account with that email. Create a workspace to get started.",
    "auth/wrong-password": "Email or password is incorrect.",
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/email-already-in-use": "An account with that email already exists. Sign in instead.",
    "auth/weak-password": "Use a password of at least 6 characters.",
    "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
    "auth/popup-closed-by-user": "Sign-in popup was closed. Try again.",
    "auth/popup-blocked": "The sign-in popup was blocked. Allow popups for this site and try again.",
    "auth/unauthorized-domain": "This domain is not authorized for sign-in. Add localhost in Firebase Auth settings (Authorized domains).",
    "auth/invalid-phone-number": "Enter a valid mobile number with country code (for example +91…).",
    "auth/quota-exceeded": "SMS quota reached for this project today. Try again later, or use email/Google sign-in.",
    "auth/code-expired": "That OTP expired. Send a new one.",
    "auth/invalid-verification-code": "That OTP is incorrect. Check the code and try again.",
    "auth/missing-verification-code": "Enter the OTP from the SMS.",
    "auth/operation-not-allowed": "This sign-in method is not enabled for the project yet.",
    "auth/network-request-failed": "Network error. Check your connection and try again.",
  };
  const message = map[code] ?? (e instanceof Error ? e.message : "Something went wrong. Please try again.");
  return new ApiError(message, code || "AUTH_ERROR");
}

export interface MePayload {
  user: { id: string; name: string; email: string; provider: string };
  org: { id: string; name: string; city: string; consentNoTraining: boolean };
  role: string;
  roleLabel: string;
  memberships: { orgId: string; orgName: string; role: string; roleLabel: string }[];
}

function providerOf(user: User): string {
  return user.providerData[0]?.providerId ?? "password";
}

async function mePayload(user: User): Promise<MePayload> {
  const profile = await getProfile(user.uid).catch(() => null);
  const memberships = await myMemberships(user.uid).catch(() => []);
  const first = memberships[0];
  let org = { id: "", name: "", city: "", consentNoTraining: true };
  if (first) {
    const snap = await getDoc(doc(db, "orgs", first.orgId)).catch(() => null);
    const d = (snap?.data() ?? {}) as Record<string, unknown>;
    org = {
      id: first.orgId,
      name: String(d.name ?? first.orgName),
      city: String(d.city ?? ""),
      consentNoTraining: d.consentNoTraining !== false,
    };
  }
  return {
    user: {
      id: user.uid,
      name: profile?.name || user.displayName || "",
      email: user.email ?? profile?.email ?? "",
      provider: profile?.provider || providerOf(user),
    },
    org,
    role: first?.role ?? "",
    roleLabel: first?.role ?? "",
    memberships: memberships.map((m) => ({ ...m, roleLabel: m.role })),
  };
}

export const authApi = {
  me: async (): Promise<MePayload> => {
    const user = auth.currentUser;
    if (!user) throw new ApiError("Not signed in.", "UNAUTHORIZED");
    return mePayload(user);
  },
  login: async (email: string, password: string): Promise<MePayload> => {
    try {
      const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
      await claimInvites(email.trim()).catch(() => undefined);
      const profile = await getProfile(cred.user.uid).catch(() => null);
      await upsertProfile(cred.user.uid, {
        name: profile?.name || cred.user.displayName || "",
        email: cred.user.email ?? email.trim(), provider: "password", orgIds: profile?.orgIds ?? [],
      }).catch(() => undefined);
      return mePayload(cred.user);
    } catch (e) { throw friendlyAuthError(e); }
  },
  signup: async (name: string, email: string, password: string, orgName: string, city: string): Promise<MePayload> => {
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim() });
      await upsertProfile(cred.user.uid, { name: name.trim(), email: email.trim(), provider: "password", orgIds: [] });
      await claimInvites(email.trim()).catch(() => undefined);
      const mine = await myMemberships(cred.user.uid);
      if (!mine.length) await createOrgForCurrentUser(orgName, city);
      return mePayload(cred.user);
    } catch (e) { throw friendlyAuthError(e); }
  },
  logout: async () => {
    setSession(null);
    await signOut(auth);
  },
  forgot: async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (e) { throw friendlyAuthError(e); }
  },
  reset: async () => {
    throw new ApiError("Use the link in your email to set a new password — it opens a secure Firebase page.", "USE_EMAIL_LINK");
  },
  signInWithGoogle: async (): Promise<MePayload> => {
    try {
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
      const cred = await signInWithPopup(auth, provider);
      const email = cred.user.email ?? "";
      if (email) await claimInvites(email).catch(() => undefined);
      const profile = await getProfile(cred.user.uid).catch(() => null);
      await upsertProfile(cred.user.uid, {
        name: profile?.name || cred.user.displayName || "",
        email, provider: "google.com", orgIds: profile?.orgIds ?? [],
      }).catch(() => undefined);
      return mePayload(cred.user);
    } catch (e) { throw friendlyAuthError(e); }
  },
  afterPhoneSignIn: async (user: User): Promise<MePayload> => {
    const profile = await getProfile(user.uid).catch(() => null);
    await upsertProfile(user.uid, {
      name: profile?.name || user.displayName || "",
      email: profile?.email || user.email || "", phone: user.phoneNumber ?? "",
      provider: "phone", orgIds: profile?.orgIds ?? [],
    }).catch(() => undefined);
    return mePayload(user);
  },
  createOrg: async (orgName: string, city: string, displayName?: string) => {
    const user = auth.currentUser;
    if (!user) throw new ApiError("Not signed in.", "UNAUTHORIZED");
    if (displayName?.trim()) await updateProfile(user, { displayName: displayName.trim() }).catch(() => undefined);
    const profile = await getProfile(user.uid).catch(() => null);
    await upsertProfile(user.uid, {
      name: displayName?.trim() || profile?.name || user.displayName || "",
      email: user.email ?? profile?.email ?? "",
      phone: user.phoneNumber ?? profile?.phone ?? "",
      provider: profile?.provider || providerOf(user),
      orgIds: profile?.orgIds ?? [],
    }).catch(() => undefined);
    await createOrgForCurrentUser(orgName, city);
  },
  myOrgs: async (): Promise<MePayload["memberships"]> => {
    const user = auth.currentUser;
    if (!user) return [];
    const ms = await myMemberships(user.uid);
    return ms.map((m) => ({ ...m, roleLabel: m.role }));
  },
};

export interface WorkspaceMe {
  userId: string;
  name: string;
  email: string;
  role: string;
  membershipId: string | null;
}

export async function fetchWorkspace(): Promise<{ store: Store; me: WorkspaceMe }> {
  const user = auth.currentUser;
  if (!user) throw new ApiError("Not signed in.", "UNAUTHORIZED");
  const ctx = getSession();
  const orgId = ctx?.orgId;
  if (!orgId) throw new ApiError("No organisation selected.", "NO_ORG");
  const store = await loadStore(orgId);
  const member = store.team.find((t) => t.uid === user.uid);
  return {
    store,
    me: {
      userId: user.uid,
      name: member?.name || user.displayName || "",
      email: user.email ?? member?.email ?? "",
      role: member?.role ?? ctx?.role ?? "",
      membershipId: user.uid,
    },
  };
}

export function setActiveOrg(orgId: string, role = "") {
  const user = auth.currentUser;
  if (!user) return;
  setSession({
    uid: user.uid,
    email: user.email ?? "",
    name: user.displayName ?? "",
    orgId,
    role,
  });
}

/* ---------- documents (Firebase Storage) ---------- */

async function extractAndDescribe(file: File, kind: string) {
  const text = await extractText(file).catch(() => "");
  const excerpt = text.slice(0, 8000);
  if (kind === "Invoice") {
    return {
      status: "terms-pending" as const,
      jobStatus: "done",
      jobNote: draftJobNote(text),
      jobError: null as string | null,
      textExcerpt: excerpt,
    };
  }
  if (!text.trim()) {
    return {
      status: "unreadable" as const,
      jobStatus: "failed",
      jobNote: null as string | null,
      jobError: "No readable text found in this file (it may be a scanned image without a text layer). Upload a clearer copy or a text-based PDF.",
      textExcerpt: "",
    };
  }
  return {
    status: "terms-pending" as const,
    jobStatus: "done",
    jobNote: null as string | null,
    jobError: null as string | null,
    textExcerpt: excerpt,
  };
}

async function fileHashHex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function assertNotDuplicate(orgId: string, hash: string, exceptUid?: string | null) {
  const snap = await getDocs(query(collection(db, "orgs", orgId, "documents"), where("contentHash", "==", hash), limit(5))).catch(() => null);
  const hit = snap?.docs.find((d) => d.id !== exceptUid);
  if (hit) {
    throw new ApiError(`This file is already uploaded as “${String((hit.data() as { name?: unknown }).name ?? "")}”.`, "CONFLICT", undefined, { name: String((hit.data() as { name?: unknown }).name ?? "") });
  }
}

function assertSupportedFile(file: File, exts: string[]) {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!exts.includes(ext)) {
    throw new ApiError(`Only ${exts.map((e) => "." + e).join(", ")} files can be uploaded.`, "UNSUPPORTED_TYPE");
  }
}

export async function uploadDocument(
  file: File,
  opts: { leaseUid?: string | null; kind?: string; replacesUid?: string | null; findingUid?: string | null },
): Promise<{ document: any; jobUid: string }> {
  const orgId = requireOrgId();
  assertSupportedFile(file, ["pdf", "doc", "docx", "txt"]);
  const kind = opts.kind || "Lease";
  const contentHash = await fileHashHex(file).catch(() => "");
  if (contentHash) await assertNotDuplicate(orgId, contentHash, opts.replacesUid ?? null);
  const uid = genUid();
  const path = `orgs/${orgId}/documents/${uid}/${file.name}`;
  let version = 1;
  if (opts.replacesUid) {
    const prev = await getDoc(doc(db, "orgs", orgId, "documents", opts.replacesUid)).catch(() => null);
    const pv = prev?.exists() ? Number((prev.data() as { version?: number }).version ?? 1) : 1;
    version = pv + 1;
  }
  const base = {
    name: file.name.slice(0, 400),
    kind,
    sizeKb: Math.round(file.size / 1024),
    uploadedOn: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
    leaseUid: opts.leaseUid ?? null,
    findingUid: opts.findingUid ?? null,
    version,
    replacesUid: opts.replacesUid ?? null,
    storagePath: path,
    contentHash,
    status: "processing" as const,
    jobStatus: "queued",
    jobNote: null as string | null,
    jobError: null as string | null,
    textExcerpt: "",
  };
  await writeRecord(orgId, "documents", uid, base);
  try {
    await uploadBytes(ref(storage, path), file);
  } catch {
    await patchRecord(orgId, "documents", uid, {
      status: "failed",
      jobStatus: "failed",
      jobError: "Upload failed — storage did not accept the file. Use Replace on this document to upload it again.",
    }).catch(() => {});
    throw new ApiError("Upload failed — storage did not accept the file. The document is saved as failed; use Replace to try again.", "UPLOAD_FAILED");
  }
  const described = await extractAndDescribe(file, kind);
  await patchRecord(orgId, "documents", uid, described);
  await auditLog("Uploaded document", file.name);
  return { document: { uid, ...base, ...described }, jobUid: uid };
}

export async function uploadInvoicePdf(file: File, leaseUid: string): Promise<{ documentUid: string; jobUid: string }> {
  const orgId = requireOrgId();
  assertSupportedFile(file, ["pdf"]);
  const contentHash = await fileHashHex(file).catch(() => "");
  if (contentHash) await assertNotDuplicate(orgId, contentHash, null);
  const uid = genUid();
  const path = `orgs/${orgId}/documents/${uid}/${file.name}`;
  const base = {
    name: file.name.slice(0, 400),
    kind: "Invoice",
    sizeKb: Math.round(file.size / 1024),
    uploadedOn: new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }),
    leaseUid,
    findingUid: null,
    version: 1,
    replacesUid: null,
    storagePath: path,
    contentHash,
    status: "processing" as const,
    jobStatus: "queued",
    jobNote: null as string | null,
    jobError: null as string | null,
    textExcerpt: "",
  };
  await writeRecord(orgId, "documents", uid, base);
  try {
    await uploadBytes(ref(storage, path), file);
  } catch {
    await patchRecord(orgId, "documents", uid, {
      status: "failed",
      jobStatus: "failed",
      jobError: "Upload failed — storage did not accept the file. Use Replace on this document to upload it again.",
    }).catch(() => {});
    throw new ApiError("Upload failed — storage did not accept the file. The document is saved as failed; use Replace to try again.", "UPLOAD_FAILED");
  }
  const described = await extractAndDescribe(file, "Invoice");
  await patchRecord(orgId, "documents", uid, described);
  await auditLog("Uploaded invoice PDF", file.name);
  return { documentUid: uid, jobUid: uid };
}

export async function fetchDocumentFile(uid: string): Promise<File> {
  const orgId = requireOrgId();
  const snap = await getDoc(doc(db, "orgs", orgId, "documents", uid));
  if (!snap.exists()) throw new ApiError("Document not found.", "NOT_FOUND");
  const data = snap.data() as { name: string; storagePath: string };
  const blob = await getBlob(ref(storage, data.storagePath));
  return new File([blob], data.name);
}

export async function retryDocument(uid: string) {
  const orgId = requireOrgId();
  const snap = await getDoc(doc(db, "orgs", orgId, "documents", uid));
  if (!snap.exists()) throw new ApiError("Document not found.", "NOT_FOUND");
  const data = snap.data() as { name: string; kind: string; storagePath: string };
  const blob = await getBlob(ref(storage, data.storagePath));
  const file = new File([blob], data.name);
  const described = await extractAndDescribe(file, data.kind);
  await writeRecord(orgId, "documents", uid, described);
  await auditLog("Retried document processing", data.name);
  return { uid };
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const downloadDocument = async (uid: string, name: string) => {
  const orgId = requireOrgId();
  const snap = await getDoc(doc(db, "orgs", orgId, "documents", uid));
  if (!snap.exists()) throw new ApiError("Document not found.", "NOT_FOUND");
  const path = (snap.data() as { storagePath?: string }).storagePath;
  if (!path) throw new ApiError("This document has no stored file.", "NO_FILE");
  const blob = await getBlob(ref(storage, path));
  saveBlob(blob, name);
};

export const downloadProof = async (findingUid: string) => {
  const orgId = requireOrgId();
  const store = await loadStore(orgId);
  const finding = store.findings.find((f) => f.uid === findingUid);
  if (!finding) throw new ApiError("Finding not found.", "NOT_FOUND");
  const bytes = await buildProofPdf(finding, store);
  const slug = finding.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "finding";
  saveBlob(new Blob([bytes.slice().buffer as ArrayBuffer], { type: "application/pdf" }), `proof-${slug}.pdf`);
};

/* ---------- engine / TDS / reports ---------- */

export const engineApi = {
  recompute: async (leaseUid?: string) => {
    const orgId = requireOrgId();
    const raw = await loadRawStore(orgId);
    const rec = reconcileFindings(raw);
    if (!rec.paused) {
      await persistFindingDiffs(orgId, rec);
      await auditLog("Regenerated findings from billing schedule", `${rec.created.length} new, ${rec.updated.length} updated, ${rec.removedUids.length} removed`);
    }
    const kept = rec.findings.filter((f) => f.autoKey && f.state !== "Detected").length;
    void leaseUid;
    return {
      paused: rec.paused,
      reason: rec.pauseReason,
      created: rec.created.length,
      updated: rec.updated.length,
      removed: rec.removedUids.length,
      kept,
    };
  },
};

export const tdsApi = {
  draftReminder: async (tdsUid: string) => {
    const orgId = requireOrgId();
    const raw = await loadRawStore(orgId);
    const t = raw.tds.find((x) => x.uid === tdsUid);
    if (!t) throw new ApiError("Tax record not found.", "NOT_FOUND");
    const draftText = `Dear ${t.tenantName},\n\nThis is a reminder to share the TDS certificate for ${t.periodLabel} (Form ${t.form}). Tax was deducted on rent of ${t.baseExclGst.toLocaleString("en-IN")} at ${t.ratePct}% and recorded as deducted ${t.deducted.toLocaleString("en-IN")}, but we have not received the certificate yet.\n\nPlease share the certificate so we can reconcile our records. This reminder was drafted in RentLedger and reviewed before sending.\n\nThank you.`;
    const rid = genUid();
    await writeRecord(orgId, "reminders", rid, { tdsUid, status: "draft", draftText });
    await writeRecord(orgId, "tds", tdsUid, { ...t, reminderState: "draft" });
    await auditLog("Drafted TDS certificate reminder", `${t.tenantName} · ${t.periodLabel}`);
    return { uid: rid, draftText, status: "draft" };
  },
  approveReminder: async (reminderUid: string) => {
    const orgId = requireOrgId();
    const snap = await getDoc(doc(db, "orgs", orgId, "reminders", reminderUid));
    if (!snap.exists()) throw new ApiError("Reminder not found.", "NOT_FOUND");
    const data = snap.data() as { tdsUid: string; draftText: string };
    await writeRecord(orgId, "reminders", reminderUid, { ...data, status: "approved" });
    const tSnap = await getDoc(doc(db, "orgs", orgId, "tds", data.tdsUid)).catch(() => null);
    if (tSnap?.exists()) {
      await writeRecord(orgId, "tds", data.tdsUid, { ...(tSnap.data() as Record<string, unknown>), reminderState: "approved" });
    }
    await auditLog("Approved TDS reminder", reminderUid);
    return { uid: reminderUid, status: "approved" };
  },
  sendReminder: async (_reminderUid?: string) => {
    void _reminderUid;
    // No email delivery is connected in this build. Approving is real;
    // sending stays manual until SMTP is wired — reported honestly.
    return { sent: false, detail: "Email delivery is not connected. Copy the approved draft to send it yourself." };
  },
};

export const reportsApi = {
  loanReady: async () => {
    const orgId = requireOrgId();
    const store = await loadStore(orgId);
    const openDisputes = store.findings.filter((f) => f.state === "Disputed").length;
    const disputedShortfalls = store.invoices.filter((i) => i.status === "issued" && i.shortReason === "Disputed amount").length;
    const termsByLease = new Map(store.leases.map((l) => [
      l.uid,
      store.terms.filter((t) => t.leaseUid === l.uid && t.status === "confirmed" && !t.supersededByUid).map(termLike),
    ]));
    return buildLoanReport({
      leases: store.leases.map((l) => ({ id: l.uid, tenantName: l.tenantName, unit: l.unit, startMonth: l.startMonth, endMonth: l.endMonth })),
      termsByLease,
      invoices: store.invoices.map((i) => ({ ...invoiceLike(i), leaseId: i.leaseUid, month: i.month, number: i.number })),
      payments: store.payments.map(paymentLike),
      openDisputes,
      disputedShortfalls,
    });
  },
  createSnapshot: async () => {
    const orgId = requireOrgId();
    const payload = await reportsApi.loanReady();
    const store = await loadStore(orgId);
    const counts = payload.rentRoll.filter((r) => r.verified).length;
    const snap = {
      uid: genUid(),
      dateLabel: payload.generatedOn,
      rentRollAnnual: Number(payload.rentRollAnnualPaise) / 100,
      billed: Number(payload.billedPaise) / 100,
      received: Number(payload.receivedPaise) / 100,
      openDisputes: store.findings.filter((f) => f.state === "Disputed").length,
      verifiedFigures: counts,
      totalFigures: payload.rentRoll.length,
    };
    await writeRecord(orgId, "snapshots", snap.uid, snap);
    await auditLog("Created loan-ready snapshot", snap.dateLabel);
    return snap;
  },
};

export const providerDisplay = (p: string) =>
  p === "google" || p === "google.com" ? "Google"
    : p === "phone" ? "Phone"
    : p === "microsoft" ? "Microsoft"
    : p === "local" || p === "password" ? "email" : p;

// keep referenced helpers for tree-shaken imports in screens
export { paise };

/* ---------- accounting: Zoho Books + TallyPrime (real HTTP) ---------- */

import {
  mapZohoInvoice, zohoAccessToken, zohoInvoicesPage, zohoOrganizations,
  type ZohoConfig,
} from "./lib/zoho";
import {
  DEFAULT_TALLY_ENDPOINT, classifyTallyEntries, companyListEnvelope, dayBookEnvelope, parseCompanies, parseDayBook, tallyPost,
} from "./lib/tally";

export interface ConnectionView {
  provider: string;
  label: string;
  configured: boolean;
  state: string;
  lastSyncAt: string | null;
  lastError: string | null;
}

interface IntegState {
  configured: boolean;
  state: string;
  lastSyncAt: string | null;
  lastError: string | null;
}

async function readIntegration(orgId: string, provider: string): Promise<Record<string, unknown> | null> {
  const snap = await getDoc(doc(db, "orgs", orgId, "integrations", provider)).catch(() => null);
  return snap?.exists() ? (snap.data() as Record<string, unknown>) : null;
}

async function writeIntegration(orgId: string, provider: string, data: Record<string, unknown>) {
  await setDoc(doc(db, "orgs", orgId, "integrations", provider), data, { merge: true });
}

async function setOrgSync(orgId: string, system: string, state: string, lastSyncAt: string) {
  await setDoc(doc(db, "orgs", orgId), { syncSystem: system, syncState: state, lastSyncAt }, { merge: true });
}

function connViews(zoho: IntegState, tally: IntegState): ConnectionView[] {
  return [
    { provider: "zoho", label: "Zoho Books", configured: zoho.configured, state: zoho.state, lastSyncAt: zoho.lastSyncAt, lastError: zoho.lastError },
    { provider: "tally", label: "TallyPrime", configured: tally.configured, state: tally.state, lastSyncAt: tally.lastSyncAt, lastError: tally.lastError },
  ];
}

async function integStates(orgId: string) {
  const [z, t] = await Promise.all([readIntegration(orgId, "zoho").catch(() => null), readIntegration(orgId, "tally").catch(() => null)]);
  const zoho: IntegState = {
    configured: Boolean(z?.refreshToken && z?.clientId),
    state: String(z?.state ?? "disconnected"),
    lastSyncAt: (z?.lastSyncAt as string | undefined) ?? null,
    lastError: (z?.lastError as string | undefined) ?? null,
  };
  const tally: IntegState = {
    configured: Boolean(t?.endpoint),
    state: String(t?.state ?? "disconnected"),
    lastSyncAt: (t?.lastSyncAt as string | undefined) ?? null,
    lastError: (t?.lastError as string | undefined) ?? null,
  };
  return { zoho, tally, zdoc: z, tdoc: t };
}

export interface ZohoSettingsView {
  configured: boolean;
  dc: string;
  organizationId: string;
  organizations: { organization_id: string; name: string }[];
}

export const accountingApi = {
  status: async (): Promise<{ connections: ConnectionView[]; zoho: ZohoSettingsView; tally: { endpoint: string } }> => {
    const orgId = requireOrgId();
    const { zoho, tally, zdoc, tdoc } = await integStates(orgId);
    return {
      connections: connViews(zoho, tally),
      zoho: {
        configured: zoho.configured,
        dc: String(zdoc?.dc ?? "in"),
        organizationId: String(zdoc?.organizationId ?? ""),
        organizations: [],
      },
      tally: { endpoint: String(tdoc?.endpoint ?? DEFAULT_TALLY_ENDPOINT) },
    };
  },

  /** Validate + save Zoho credentials (real token exchange + orgs call). */
  saveZoho: async (patch: Partial<ZohoConfig>): Promise<{ organizations: { organization_id: string; name: string }[]; organizationId: string }> => {
    const orgId = requireOrgId();
    const existing = (await readIntegration(orgId, "zoho").catch(() => null)) ?? {};
    const cfg: ZohoConfig = {
      clientId: patch.clientId?.trim() || String(existing.clientId ?? ""),
      clientSecret: patch.clientSecret?.trim() || String(existing.clientSecret ?? ""),
      refreshToken: patch.refreshToken?.trim() || String(existing.refreshToken ?? ""),
      dc: patch.dc || String(existing.dc ?? "in"),
      organizationId: patch.organizationId?.trim() || String(existing.organizationId ?? ""),
      accessToken: String(existing.accessToken ?? ""),
      accessTokenExp: Number(existing.accessTokenExp ?? 0),
    };
    if (!cfg.clientId || !cfg.clientSecret || !cfg.refreshToken) {
      throw new ApiError("Enter the Zoho client ID, client secret and refresh token (create a self-client in Zoho Developer Console).", "ZOho_INCOMPLETE");
    }
    const tok = await zohoAccessToken({ ...cfg, accessToken: "", accessTokenExp: 0 }).catch((e) => {
      throw new ApiError(e instanceof Error ? e.message : "Zoho token exchange failed.", "ZOHO_AUTH");
    });
    const orgs = await zohoOrganizations(cfg, tok.accessToken).catch((e) => {
      throw new ApiError(e instanceof Error ? e.message : "Zoho organisations lookup failed.", "ZOHO_ORGS");
    });
    const organizationId = cfg.organizationId || (orgs.length === 1 ? orgs[0].organization_id : "");
    await writeIntegration(orgId, "zoho", {
      clientId: cfg.clientId, clientSecret: cfg.clientSecret, refreshToken: cfg.refreshToken,
      dc: cfg.dc, organizationId, accessToken: tok.accessToken, accessTokenExp: tok.expiresAt,
      state: "connected", lastSyncAt: String(existing.lastSyncAt ?? ""), lastError: "",
    });
    await setOrgSync(orgId, "Zoho Books", "connected", String(existing.lastSyncAt ?? ""));
    await auditLog("Connected Zoho Books", organizationId || "organisation not selected yet");
    return { organizations: orgs, organizationId };
  },

  saveTallyEndpoint: async (endpoint: string): Promise<{ companies: string[] }> => {
    const orgId = requireOrgId();
    const ep = endpoint.trim() || DEFAULT_TALLY_ENDPOINT;
    const xml = await tallyPost(ep, companyListEnvelope()).catch((e) => {
      throw new ApiError(e instanceof Error ? e.message : "TallyPrime unreachable.", "TALLY_UNREACHABLE");
    });
    const companies = parseCompanies(xml);
    await writeIntegration(orgId, "tally", { endpoint: ep, state: "connected", lastSyncAt: "", lastError: "" });
    await setOrgSync(orgId, "TallyPrime", "connected", "");
    await auditLog("Connected TallyPrime", ep);
    return { companies };
  },

  sync: async (provider: string) => {
    const orgId = requireOrgId();
    const nowLabel = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    try {
      if (provider === "zoho") {
        const docz = await readIntegration(orgId, "zoho");
        if (!docz?.refreshToken) {
          return { state: "not-configured", detail: "Zoho is not connected. Add the client ID, secret and refresh token in Settings, then connect.", connections: (await accountingApi.status()).connections };
        }
        const cfg: ZohoConfig = {
          clientId: String(docz.clientId ?? ""), clientSecret: String(docz.clientSecret ?? ""),
          refreshToken: String(docz.refreshToken ?? ""), dc: String(docz.dc ?? "in"),
          organizationId: String(docz.organizationId ?? ""),
          accessToken: String(docz.accessToken ?? ""), accessTokenExp: Number(docz.accessTokenExp ?? 0),
        };
        const tok = await zohoAccessToken(cfg);
        if (tok.accessToken !== cfg.accessToken) {
          await writeIntegration(orgId, "zoho", { accessToken: tok.accessToken, accessTokenExp: tok.expiresAt });
        }
        if (!cfg.organizationId) {
          const orgs = await zohoOrganizations(cfg, tok.accessToken);
          if (orgs.length !== 1) throw new Error("Select your Zoho organisation in Settings first (connect again and pick it).");
          cfg.organizationId = orgs[0].organization_id;
          await writeIntegration(orgId, "zoho", { organizationId: cfg.organizationId });
        }
        const raw = await loadRawStore(orgId);
        const existingZoho = new Set(raw.invoices.map((i) => (i as unknown as Record<string, unknown>).zohoId).filter(Boolean) as string[]);
        const unmatchedSet = new Set<string>();
        let imported = 0, skipped = 0;
        let page = 1;
        for (;;) {
          const batch = writeBatch(db);
          const { invoices, hasMore } = await zohoInvoicesPage(cfg, tok.accessToken, page);
          for (const rz of invoices) {
            if (existingZoho.has(rz.invoice_id)) { skipped++; continue; }
            const mapLease = raw.tenantMaps.find((m) => m.bankName.toLowerCase() === rz.customer_name.toLowerCase());
            const lease = mapLease
              ? raw.leases.find((l) => l.uid === mapLease.leaseUid)
              : raw.leases.find((l) => l.tenantName.toLowerCase() === rz.customer_name.toLowerCase());
            if (!lease) { unmatchedSet.add(rz.customer_name); continue; }
            const mapped = mapZohoInvoice(rz, lease.uid);
            const { _paiseCheck, ...rec } = mapped;
            void _paiseCheck;
            batch.set(doc(db, "orgs", orgId, "invoices", genUid()), rec);
            imported++;
          }
          await batch.commit();
          if (!hasMore || page >= 20) break;
          page++;
        }
        await writeIntegration(orgId, "zoho", { state: "connected", lastSyncAt: nowLabel, lastError: "" });
        await setOrgSync(orgId, "Zoho Books", "connected", nowLabel);
        await auditLog("Synced Zoho Books invoices", `${imported} imported, ${skipped} skipped`);
        const st = await integStates(orgId);
        return { state: "connected", imported, skipped, unmatched: [...unmatchedSet], connections: connViews(st.zoho, st.tally) };
      }

      // TallyPrime
      const doct = await readIntegration(orgId, "tally");
      const endpoint = String(doct?.endpoint ?? DEFAULT_TALLY_ENDPOINT);
      const xml = await tallyPost(endpoint, dayBookEnvelope());
      const vouchers = parseDayBook(xml);
      const raw = await loadRawStore(orgId);
      const existingRefs = new Set(raw.invoices.map((i) => (i as unknown as Record<string, unknown>).tallyRef).filter(Boolean) as string[]);
      const unmatchedSet = new Set<string>();
      let imported = 0, skipped = 0;
      const batch = writeBatch(db);
      for (const v of vouchers) {
        const refKey = `${v.date}|${v.number}|${v.party}`;
        if (existingRefs.has(refKey)) { skipped++; continue; }
        const mapLease = raw.tenantMaps.find((m) => m.bankName.toLowerCase() === v.party.toLowerCase());
        const lease = mapLease
          ? raw.leases.find((l) => l.uid === mapLease.leaseUid)
          : raw.leases.find((l) => l.tenantName.toLowerCase() === v.party.toLowerCase());
        if (!lease) { unmatchedSet.add(v.party); continue; }
        const month = v.date.length === 8 ? `${v.date.slice(0, 4)}-${v.date.slice(4, 6)}` : new Date().toISOString().slice(0, 7);
        const cls = classifyTallyEntries(v.entries);
        const exclPaise = cls.rentPaise + cls.camPaise + cls.otherPaise;
        const hasEntries = v.entries.length > 0;
        batch.set(doc(db, "orgs", orgId, "invoices", genUid()), {
          leaseUid: lease.uid, month, number: v.number || refKey,
          rentAmount: (hasEntries ? cls.rentPaise : 0) / 100,
          camAmount: (hasEntries ? cls.camPaise : 0) / 100,
          otherCharges: (hasEntries ? cls.otherPaise : v.amountPaise) / 100,
          gstPct: cls.taxPaise > 0 && exclPaise > 0 ? Math.round((cls.taxPaise / exclPaise) * 100) : 0,
          status: "issued", interestCharged: 0,
          shortReason: "Unexplained short payment", evidenceDocUid: null,
          source: "TallyPrime", tallyRef: refKey,
        });
        imported++;
      }
      await batch.commit();
      await writeIntegration(orgId, "tally", { state: "connected", lastSyncAt: nowLabel, lastError: "" });
      await setOrgSync(orgId, "TallyPrime", "connected", nowLabel);
      await auditLog("Synced TallyPrime invoices", `${imported} imported, ${skipped} skipped`);
      const st = await integStates(orgId);
      return { state: "connected", imported, skipped, unmatched: [...unmatchedSet], connections: connViews(st.zoho, st.tally) };
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Sync failed.";
      const prov: "zoho" | "tally" = provider === "zoho" ? "zoho" : "tally";
      await writeIntegration(orgId, prov, { state: "failed", lastError: detail.slice(0, 1000) }).catch(() => undefined);
      await setOrgSync(orgId, prov === "zoho" ? "Zoho Books" : "TallyPrime", "failed", "").catch(() => undefined);
      await auditLog(`Sync failed (${prov})`, detail.slice(0, 300));
      const st = await integStates(orgId).catch(() => null);
      return { state: "failed", detail, connections: st ? connViews(st.zoho, st.tally) : [] };
    }
  },

  disconnect: async (provider: string) => {
    const orgId = requireOrgId();
    const prov: "zoho" | "tally" = provider === "zoho" ? "zoho" : "tally";
    if (prov === "zoho") {
      await writeIntegration(orgId, "zoho", { refreshToken: "", clientSecret: "", accessToken: "", accessTokenExp: 0, state: "disconnected", lastError: "" });
    } else {
      await writeIntegration(orgId, "tally", { state: "disconnected", lastError: "" });
    }
    const st = await integStates(orgId);
    const anyConnected = st.zoho.state === "connected" || st.tally.state === "connected";
    if (!anyConnected) await setOrgSync(orgId, prov === "zoho" ? "Zoho Books" : "TallyPrime", "disconnected", "");
    await auditLog(`Disconnected ${prov === "zoho" ? "Zoho Books" : "TallyPrime"}`, "");
    return { state: "disconnected", connections: connViews(st.zoho, st.tally) };
  },
};

export const teamApi = {
  invite: async (email: string, role: string) => {
    const orgId = requireOrgId();
    const ctx = getSession();
    const token = genUid();
    await writeRecord(orgId, "invites", token, {
      email: email.trim().toLowerCase(), role, token, status: "pending", createdBy: ctx?.uid ?? "",
    });
    await auditLog("Invited team member", `${email.trim()} · ${role}`);
    return {
      uid: token, email: email.trim(), role, mailDelivered: false,
      mailDetail: "Email delivery is not connected. Share the invite link with them — when they sign up with that email, they join this workspace automatically.",
      inviteToken: token,
    };
  },
  setRole: async (uid: string, role: string) => {
    const orgId = requireOrgId();
    const snap = await getDoc(doc(db, "orgs", orgId, "members", uid));
    if (!snap.exists()) throw new ApiError("Member not found.", "NOT_FOUND");
    const data = snap.data() as { email: string; name: string };
    await writeRecord(orgId, "members", uid, { email: data.email, name: data.name, role });
    await auditLog("Changed member role", `${data.email} → ${role}`);
    return { uid, role };
  },
  remove: async (uid: string) => {
    const orgId = requireOrgId();
    await deleteRecord(orgId, "members", uid);
    await auditLog("Removed team member", uid);
    return { uid };
  },
};

/* ---------- payments: Dodo Payments (real checkout) ---------- */

import { createCheckoutSession, getCheckoutSession, getProduct, type DodoConfig } from "./lib/dodo";

export interface DodoStatusView {
  configured: boolean;
  environment: string;
  pilotProductId: string;
  monitoringProductId: string;
  lastPaymentStatus: string;
  lastPaymentAt: string;
}

async function readDodoCfg(): Promise<DodoConfig & Record<string, unknown>> {
  const orgId = requireOrgId();
  const d = (await readIntegration(orgId, "dodo").catch(() => null)) ?? {};
  return {
    apiKey: String(d.apiKey ?? ""),
    environment: (d.environment === "live" ? "live" : "test") as "test" | "live",
    pilotProductId: String(d.pilotProductId ?? ""),
    monitoringProductId: String(d.monitoringProductId ?? ""),
    ...d,
  };
}

export const dodoApi = {
  status: async (): Promise<DodoStatusView> => {
    const cfg = await readDodoCfg();
    return {
      configured: Boolean(cfg.apiKey),
      environment: cfg.environment,
      pilotProductId: cfg.pilotProductId,
      monitoringProductId: cfg.monitoringProductId,
      lastPaymentStatus: String(cfg.lastPaymentStatus ?? ""),
      lastPaymentAt: String(cfg.lastPaymentAt ?? ""),
    };
  },

  /** Save config and validate the key against a real Dodo product lookup. */
  save: async (patch: Partial<DodoConfig>): Promise<{ productName: string }> => {
    const orgId = requireOrgId();
    const existing = await readDodoCfg();
    const cfg: DodoConfig = {
      apiKey: patch.apiKey?.trim() || existing.apiKey,
      environment: patch.environment === "live" ? "live" : "test",
      pilotProductId: patch.pilotProductId?.trim() || existing.pilotProductId,
      monitoringProductId: patch.monitoringProductId?.trim() || existing.monitoringProductId,
    };
    if (!cfg.apiKey) throw new ApiError("Enter your Dodo API key (Dashboard → Developers → API keys).", "DODO_KEY_MISSING");
    const probeId = cfg.pilotProductId || cfg.monitoringProductId;
    if (!probeId) throw new ApiError("Enter at least one product ID from the Dodo dashboard.", "DODO_PRODUCT_MISSING");
    const product = await getProduct(cfg, probeId).catch((e) => {
      throw new ApiError(e instanceof Error ? e.message : "Dodo connection failed.", "DODO_TEST_FAILED");
    });
    await writeIntegration(orgId, "dodo", {
      apiKey: cfg.apiKey, environment: cfg.environment,
      pilotProductId: cfg.pilotProductId, monitoringProductId: cfg.monitoringProductId,
      state: "connected", lastError: "",
    });
    await auditLog("Connected Dodo Payments", `${cfg.environment} · ${product.name}`);
    return { productName: product.name };
  },

  /** Create a checkout session and return its URL (caller redirects). */
  pay: async (plan: "pilot" | "monitoring"): Promise<string> => {
    const cfg = await readDodoCfg();
    const productId = plan === "pilot" ? cfg.pilotProductId : cfg.monitoringProductId;
    if (!cfg.apiKey || !productId) {
      throw new ApiError("Online payment is not set up yet. The Finance Head can add Dodo keys under Settings → Payments.", "DODO_NOT_CONFIGURED");
    }
    const user = auth.currentUser;
    const customer = { email: user?.email ?? "", name: user?.displayName ?? "" };
    const returnUrl = `${window.location.origin}/?payment=return&plan=${plan}`;
    const session = await createCheckoutSession(cfg, productId, customer, returnUrl).catch((e) => {
      throw new ApiError(e instanceof Error ? e.message : "Could not start checkout.", "DODO_CHECKOUT_FAILED");
    });
    await writeIntegration(requireOrgId(), "dodo", { plan, state: "checkout-started" }).catch(() => undefined);
    return session.checkoutUrl;
  },

  /** After returning from Dodo checkout: verify the session status. */
  verifyReturn: async (params: URLSearchParams): Promise<{ ok: boolean; message: string }> => {
    const cfg = await readDodoCfg();
    if (!cfg.apiKey) return { ok: false, message: "Payment return received, but Dodo is not configured in this workspace." };
    const sessionId = params.get("checkout_session_id") || params.get("session_id") || "";
    const plan = params.get("plan") === "monitoring" ? "monitoring" : "pilot";
    const at = new Date().toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
    if (sessionId) {
      const session = await getCheckoutSession(cfg, sessionId).catch((e) => {
        throw new ApiError(e instanceof Error ? e.message : "Could not verify the payment with Dodo.", "DODO_VERIFY_FAILED");
      });
      const status = String(session.status ?? "").toLowerCase();
      const ok = status === "succeeded" || status === "success" || status === "paid";
      await writeIntegration(requireOrgId(), "dodo", {
        lastPaymentStatus: status || "unknown", lastPaymentAt: at, plan, state: ok ? "paid" : "checkout-started",
      }).catch(() => undefined);
      await auditLog(ok ? "Dodo payment succeeded" : "Dodo checkout returned", `${plan} · ${status || "unknown"}`);
      return ok
        ? { ok: true, message: `Payment received (${plan === "pilot" ? "pilot fee" : "monitoring"}). Thank you.` }
        : { ok: false, message: `Dodo reports this checkout as "${status || "unknown"}". If money left your account, share the payment ID with support.` };
    }
    const statusParam = (params.get("status") ?? "").toLowerCase();
    const ok = statusParam === "succeeded" || statusParam === "success";
    await writeIntegration(requireOrgId(), "dodo", { lastPaymentStatus: statusParam || "unknown", lastPaymentAt: at, plan }).catch(() => undefined);
    return ok
      ? { ok: true, message: `Payment received (${plan === "pilot" ? "pilot fee" : "monitoring"}). Thank you.` }
      : { ok: false, message: "Checkout did not complete. You have not been charged by Dodo for an incomplete checkout." };
  },

  disconnect: async () => {
    await writeIntegration(requireOrgId(), "dodo", { apiKey: "", state: "disconnected", lastError: "" });
    await auditLog("Disconnected Dodo Payments", "");
    return { state: "disconnected" };
  },
};
