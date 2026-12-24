import {doc, setDoc} from "firebase/firestore";
import {db} from "./lib/firebase";
import {COLLECTIONS, deleteRecord, patchRecord, writeRecord} from "./lib/firestoreData";
import {getSession, requireOrgId} from "./lib/session";
import {ApiError} from "./api";
import type { Finding, Store } from "./data";

// Translates the screens' whole-array patches (act.set) into Firestore
// document writes by diffing against the last loaded workspace.
// After each batch the app reloads the workspace from Firestore, and the
// client engine merges fresh findings in memory (lib/recompute).

type AnyRec = Record<string, any>;

const byUid = (arr: AnyRec[]) => new Map(arr.map((x) => [x.uid, x]));

function changed(a: AnyRec, b: AnyRec): boolean {
  return JSON.stringify(a) !== JSON.stringify(b);
}

/**
 * Top-level fields that differ between prev and next (excluding uid).
 * Returns null when a key was removed — updateDoc cannot unset a field,
 * so the caller must fall back to a whole-record write in that case.
 */
export function changedFields(prev: AnyRec, next: AnyRec): Record<string, unknown> | null {
  for (const k of Object.keys(prev)) {
    if (k === "uid") continue;
    if (!(k in next)) return null;
  }
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(next)) {
    if (k === "uid") continue;
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) out[k] = next[k];
  }
  return out;
}

function stripKeys(obj: AnyRec, keys: string[]): AnyRec {
  const out: AnyRec = { ...obj };
  for (const k of keys) delete out[k];
  return out;
}

const STRIP: Record<string, string[]> = {
  invoices: ["allocatedAmount", "outstandingAmount"],
  members: ["inviteToken"],
};

async function syncCollection(
  orgId: string,
  coll: string,
  before: AnyRec[],
  after: AnyRec[],
  opts: { create?: boolean; strip?: string[] } = {},
) {
  const beforeBy = byUid(before);
  const afterIds = new Set(after.map((x) => x.uid));
  for (const item of after) {
    const prev = beforeBy.get(item.uid);
    if (!prev) {
      if (opts.create === false) continue;
      await writeRecord(orgId, coll, item.uid, opts.strip ? stripKeys(item, opts.strip) : item);
    } else if (changed(prev, item)) {
      const clean = opts.strip ? stripKeys(item, opts.strip) : item;
      const fields = changedFields(prev, clean);
      if (fields && Object.keys(fields).length > 0) {
        try {
          await patchRecord(orgId, coll, item.uid, fields);
        } catch {
          await writeRecord(orgId, coll, item.uid, clean);
        }
      } else if (fields) {
        // Only stripped/derived keys differ — nothing to persist.
      } else {
        await writeRecord(orgId, coll, item.uid, clean);
      }
    }
  }
  for (const item of before) {
    if (!afterIds.has(item.uid)) await deleteRecord(orgId, coll, item.uid);
  }
}

export async function syncPatch(before: Store, patch: Partial<Store>): Promise<void> {
  const orgId = requireOrgId();
  try {
    // Organisation fields
    const orgPatch: AnyRec = {};
    if (patch.orgName !== undefined && patch.orgName !== before.orgName) orgPatch.name = patch.orgName;
    if (patch.city !== undefined && patch.city !== before.city) orgPatch.city = patch.city;
    if (patch.consentNoTraining !== undefined && patch.consentNoTraining !== before.consentNoTraining) {
      orgPatch.consentNoTraining = patch.consentNoTraining;
    }
    if (Object.keys(orgPatch).length) await setDoc(doc(db, "orgs", orgId), orgPatch, { merge: true });

    if (patch.properties) await syncCollection(orgId, COLLECTIONS.properties, before.properties, patch.properties);
    if (patch.leases) await syncCollection(orgId, COLLECTIONS.leases, before.leases, patch.leases);
    if (patch.terms) await syncCollection(orgId, COLLECTIONS.terms, before.terms, patch.terms);
    // Documents: creates go through Storage upload; link edits + removals here.
    if (patch.docs) await syncCollection(orgId, COLLECTIONS.docs, before.docs, patch.docs, { create: false });
    if (patch.invoices) await syncCollection(orgId, COLLECTIONS.invoices, before.invoices, patch.invoices, { strip: STRIP.invoices });
    if (patch.payments) await syncCollection(orgId, COLLECTIONS.payments, before.payments, patch.payments);
    if (patch.usage) await syncCollection(orgId, COLLECTIONS.usage, before.usage, patch.usage);
    if (patch.tds) await syncCollection(orgId, COLLECTIONS.tds, before.tds, patch.tds);
    if (patch.sales) await syncCollection(orgId, COLLECTIONS.sales, before.sales, patch.sales);
    if (patch.tenantMaps) await syncCollection(orgId, COLLECTIONS.tenantMaps, before.tenantMaps, patch.tenantMaps);
    if (patch.reminders) await syncCollection(orgId, COLLECTIONS.reminders, before.reminders, patch.reminders);

    if (patch.findings) {
      const beforeBy = byUid(before.findings as unknown as AnyRec[]);
      const afterIds = new Set(patch.findings.map((f) => f.uid));
      for (const f of patch.findings as Finding[]) {
        const prev = beforeBy.get(f.uid);
        if (!prev) {
          if (!f.autoKey) await writeRecord(orgId, "findings", f.uid, f as unknown as AnyRec);
        } else if (changed(prev, f as unknown as AnyRec)) {
          await writeRecord(orgId, "findings", f.uid, f as unknown as AnyRec);
        }
      }
      for (const f of before.findings) {
        if (!afterIds.has(f.uid) && !f.autoKey) await deleteRecord(orgId, "findings", f.uid);
      }
    }

    if (patch.snapshots) {
      const beforeIds = new Set(before.snapshots.map((s) => s.uid));
      for (const s of patch.snapshots) {
        if (!beforeIds.has(s.uid)) await writeRecord(orgId, "snapshots", s.uid, s as unknown as AnyRec);
      }
    }

    if (patch.team) {
      // New team rows become email invites; role edits update the member doc;
      // removals delete the member doc.
      const beforeBy = byUid(before.team as unknown as AnyRec[]);
      const afterIds = new Set(patch.team.map((m) => m.uid));
      const me = getSession();
      for (const m of patch.team) {
        const prev = beforeBy.get(m.uid);
        if (!prev) {
          const token = m.uid;
          await writeRecord(orgId, "invites", token, {
            email: (m.email || "").toLowerCase(), role: m.role, token,
            status: "pending", createdBy: me?.uid ?? "",
          });
        } else if (changed(prev, m as unknown as AnyRec)) {
          await writeRecord(orgId, "members", m.uid, m as unknown as AnyRec, );
        }
      }
      for (const m of before.team) {
        if (!afterIds.has(m.uid)) await deleteRecord(orgId, "members", m.uid);
      }
    }
  } catch (e) {
    const code = (e as { code?: string })?.code ?? "";
    if (code.includes("permission-denied")) {
      throw new ApiError(
        "You don't have permission for that change with your role. Ask the Finance Head for access, or ask them to do it.",
        "PERMISSION_DENIED",
      );
    }
    if (e instanceof ApiError) throw e;
    throw new ApiError(e instanceof Error ? e.message : "Saving failed. Please try again.", code || "SAVE_FAILED");
  }
}
