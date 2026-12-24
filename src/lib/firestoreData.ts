// Firestore data layer: loads an organisation workspace into the Store
// shape the screens consume, applies whole-array diffs as document writes,
// and computes derived maps with the client engine (lib/recompute).

import {
  addDoc, collection, collectionGroup, deleteDoc, doc, getDoc, getDocs, limit, onSnapshot, orderBy,
  query, setDoc, updateDoc, where, writeBatch,
} from "firebase/firestore";
import { db, auth } from "./firebase";
import {
  emptyStore, monthLastDayISO, type Doc, type Finding, type Invoice, type Lease, type Payment, type Property,
  type ReminderInfo, type SalesEntry, type Snapshot, type Store, type TeamMember, type TdsRecord,
  type TenantMap, type Term, type UsageRecord,
} from "../data";
import { actorLabel, getSession, requireOrgId } from "./session";
import { withDerivedMaps, type ReconcileResult } from "./recompute";

export const COLLECTIONS = {
  properties: "properties", leases: "leases", terms: "terms", docs: "documents",
  invoices: "invoices", payments: "payments", usage: "usage", tds: "tds",
  sales: "sales", findings: "findings", reminders: "reminders",
  tenantMaps: "tenantMaps", snapshots: "snapshots", members: "members",
} as const;
export type CollectionKey = keyof typeof COLLECTIONS;

const orgDoc = (orgId: string) => doc(db, "orgs", orgId);
export const colRef = (orgId: string, coll: string) => collection(db, "orgs", orgId, coll);
export const docRef = (orgId: string, coll: string, id: string) => doc(db, "orgs", orgId, coll, id);

function stripUndefined(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) out[k] = v;
  return out;
}

export async function writeRecord(orgId: string, coll: string, uid: string, data: Record<string, unknown>) {
  const rest = { ...(data as Record<string, unknown>) };
  delete rest.uid;
  await setDoc(docRef(orgId, coll, uid), stripUndefined(rest));
}

/** Patch only the given top-level fields (concurrency-safe vs whole-doc overwrite). */
export async function patchRecord(orgId: string, coll: string, uid: string, fields: Record<string, unknown>) {
  const rest = { ...(fields as Record<string, unknown>) };
  delete rest.uid;
  await updateDoc(docRef(orgId, coll, uid), stripUndefined(rest));
}
export async function deleteRecord(orgId: string, coll: string, id: string) {
  await deleteDoc(docRef(orgId, coll, id));
}

export async function auditLog(action: string, target: string) {
  const ctx = getSession();
  if (!ctx?.orgId || !ctx.uid) return;
  try {
    await addDoc(colRef(ctx.orgId, "audit"), {
      at: new Date().toISOString(),
      actor: actorLabel(),
      actorUid: ctx.uid,
      action,
      target: (target || "").slice(0, 500),
    });
  } catch {
    /* audit is best-effort from the client; rules deny non-members */
  }
}

/** Persist engine finding diffs (called by Regenerate + explicit reconcile). */
export async function persistFindingDiffs(orgId: string, rec: ReconcileResult) {
  const writes = [...rec.created, ...rec.updated];
  if (!writes.length && !rec.removedUids.length && !rec.paused) return;
  const batch = writeBatch(db);
  for (const f of writes) {
    const { uid, ...rest } = f as unknown as Record<string, unknown>;
    batch.set(docRef(orgId, "findings", uid as string), stripUndefined(rest));
  }
  for (const id of rec.removedUids) batch.delete(docRef(orgId, "findings", id));
  await batch.commit();
}

async function loadCollection<T>(orgId: string, coll: string): Promise<T[]> {
  const snap = await getDocs(colRef(orgId, coll));
  return snap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), uid: d.id } as T));
}

/** Raw store: persisted records only, no derived maps. */
export async function loadRawStore(orgId: string): Promise<Store> {
  const orgSnap = await getDoc(orgDoc(orgId));
  const org = (orgSnap.data() ?? {}) as Record<string, unknown>;
  const [properties, leases, terms, docs, invoices, payments, usage, tds, sales, findings,
    reminders, tenantMaps, snapshots, members] = await Promise.all([
    loadCollection<Property>(orgId, "properties"), loadCollection<Lease>(orgId, "leases"),
    loadCollection<Term>(orgId, "terms"), loadCollection<Doc>(orgId, "documents"),
    loadCollection<Invoice>(orgId, "invoices"), loadCollection<Payment>(orgId, "payments"),
    loadCollection<UsageRecord>(orgId, "usage"), loadCollection<TdsRecord>(orgId, "tds"),
    loadCollection<SalesEntry>(orgId, "sales"), loadCollection<Finding>(orgId, "findings"),
    loadCollection<ReminderInfo>(orgId, "reminders"), loadCollection<TenantMap>(orgId, "tenantMaps"),
    loadCollection<Snapshot>(orgId, "snapshots"), loadCollection<TeamMember>(orgId, "members"),
  ]);
  let audit: unknown[];
  try {
    const aq = query(colRef(orgId, "audit"), orderBy("at", "desc"), limit(200));
    const asnap = await getDocs(aq);
    audit = asnap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), uid: d.id })).reverse();
  } catch {
    audit = [];
  }
  const team: TeamMember[] = (members as TeamMember[]).map((m) => ({
    uid: m.uid, email: m.email ?? "", name: m.name ?? "", role: m.role,
  }));
  const state = org.syncState === "connected" || org.syncState === "failed" ? org.syncState : "disconnected";
  return {
    ...emptyStore(String(org.name ?? ""), String(org.city ?? "")),
    orgName: String(org.name ?? ""),
    city: String(org.city ?? ""),
    consentNoTraining: org.consentNoTraining !== false,
    team,
    properties,
    leases: leases.map((l) => ({
      ...l,
      startDate: l.startDate ?? `${l.startMonth}-01`,
      endDate: l.endDate ?? monthLastDayISO(l.endMonth),
    })),
    terms, docs, invoices, payments, findings, tds, sales,
    tenantMaps, usage, reminders, snapshots,
    audit: audit as Store["audit"],
    sync: {
      system: String(org.syncSystem ?? ""),
      state: state as Store["sync"]["state"],
      lastSyncAt: (org.lastSyncAt as string | undefined) ?? null,
    },
  };
}

/** Full store with derived maps + merged findings (no writes). */
// Live freshness: notify when the org document or any workspace collection
// changes (including in another tab or by another user), so screens reload
// instead of acting on stale data.
export function subscribeOrg(orgId: string, onChange: () => void): () => void {
  const unsubs: Array<() => void> = [];
  const ignore = () => {};
  unsubs.push(onSnapshot(doc(db, "orgs", orgId), () => onChange(), ignore));
  for (const coll of [...Object.values(COLLECTIONS), "audit"]) {
    unsubs.push(onSnapshot(colRef(orgId, coll), () => onChange(), ignore));
  }
  return () => unsubs.forEach((u) => u());
}

export async function loadStore(orgId: string): Promise<Store> {
  const raw = await loadRawStore(orgId);
  return withDerivedMaps(raw);
}

/* ---------- profile / memberships ---------- */

export interface UserProfile {
  name: string; email: string; phone: string; provider: string; orgIds: string[];
}

export async function getProfile(uid: string): Promise<UserProfile | null> {
  const snap = await getDoc(doc(db, "users", uid));
  if (!snap.exists()) return null;
  const d = snap.data() as Record<string, unknown>;
  return {
    name: String(d.name ?? ""), email: String(d.email ?? ""), phone: String(d.phone ?? ""),
    provider: String(d.provider ?? ""), orgIds: Array.isArray(d.orgIds) ? (d.orgIds as string[]) : [],
  };
}

export async function upsertProfile(uid: string, data: Partial<UserProfile> & { name: string; email: string; provider: string }) {
  const existing = await getProfile(uid).catch(() => null);
  const orgIds = data.orgIds ?? existing?.orgIds ?? [];
  const payload: Record<string, unknown> = {
    name: data.name, email: data.email, phone: data.phone ?? existing?.phone ?? "",
    provider: data.provider, orgIds,
  };
  if (!existing) payload.createdAt = new Date().toISOString();
  await setDoc(doc(db, "users", uid), payload, { merge: true });
}

export interface MembershipInfo { orgId: string; orgName: string; role: string }

export async function myMemberships(uid: string): Promise<MembershipInfo[]> {
  const profile = await getProfile(uid).catch(() => null);
  const orgIds = profile?.orgIds ?? [];
  const out: MembershipInfo[] = [];
  for (const orgId of orgIds) {
    const [orgSnap, memSnap] = await Promise.all([
      getDoc(orgDoc(orgId)).catch(() => null),
      getDoc(docRef(orgId, "members", uid)).catch(() => null),
    ]);
    if (memSnap?.exists()) {
      out.push({
        orgId,
        orgName: String((orgSnap?.data() ?? {}).name ?? "Workspace"),
        role: String((memSnap.data() as Record<string, unknown>).role ?? ""),
      });
    }
  }
  return out;
}

/** Create a new organisation with the current user as Finance Head. */
export async function createOrgForCurrentUser(orgName: string, city: string): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error("You are not signed in.");
  const orgId = crypto.randomUUID();
  const batch = writeBatch(db);
  batch.set(orgDoc(orgId), {
    name: orgName.trim(), city: city.trim(), createdBy: user.uid,
    consentNoTraining: true, syncSystem: "", syncState: "disconnected", lastSyncAt: "",
  });
  batch.set(docRef(orgId, "members", user.uid), {
    email: user.email ?? "", name: user.displayName ?? "", role: "Finance Head",
  });
  const profile = await getProfile(user.uid).catch(() => null);
  const orgIds = Array.from(new Set([...(profile?.orgIds ?? []), orgId]));
  const profilePayload: Record<string, unknown> = {
    name: profile?.name || user.displayName || "", email: user.email ?? profile?.email ?? "",
    phone: profile?.phone ?? user.phoneNumber ?? "", provider: profile?.provider ?? "password",
    orgIds,
  };
  if (!profile) profilePayload.createdAt = new Date().toISOString();
  batch.set(doc(db, "users", user.uid), profilePayload, { merge: true });
  await batch.commit();
  return orgId;
}

/** Claim pending email invites for the signed-in user. Returns claimed org ids. */
export async function claimInvites(email: string): Promise<string[]> {
  const user = auth.currentUser;
  if (!user || !email) return [];
  const snap = await getDocs(query(collectionGroup(db, "invites"), where("email", "==", email), where("status", "==", "pending")));
  const claimed: string[] = [];
  for (const d of snap.docs) {
    const data = d.data() as { email?: string; role?: string; status?: string; token?: string };
    if (data.status !== "pending" || (data.email ?? "").toLowerCase() !== email.toLowerCase()) continue;
    const orgId = d.ref.parent.parent?.id;
    if (!orgId) continue;
    const batch = writeBatch(db);
    batch.set(docRef(orgId, "members", user.uid), {
      email: user.email ?? email, name: user.displayName ?? "", role: data.role ?? "Viewer",
      inviteToken: data.token ?? d.id,
    });
    batch.update(d.ref, { status: "claimed", uid: user.uid });
    await batch.commit();
    claimed.push(orgId);
  }
  if (claimed.length) {
    const profile = await getProfile(user.uid).catch(() => null);
    const orgIds = Array.from(new Set([...(profile?.orgIds ?? []), ...claimed]));
    await setDoc(doc(db, "users", user.uid), { orgIds }, { merge: true }).catch(() => undefined);
  }
  return claimed;
}

export { requireOrgId };
