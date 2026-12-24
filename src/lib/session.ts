// Module-level session context for the Firebase data layer.
// Set by App.tsx after Firebase Auth resolves; read by api/sync helpers
// that keep their existing signatures (orgId/actor come from here).

export interface SessionCtx {
  uid: string;
  email: string;
  name: string;
  orgId: string | null;
  role: string;
}

let ctx: SessionCtx | null = null;

export function setSession(c: SessionCtx | null) {
  ctx = c;
}
export function getSession(): SessionCtx | null {
  return ctx;
}
export function requireOrgId(): string {
  if (!ctx?.orgId) throw new Error("No active organisation. Sign in again.");
  return ctx.orgId;
}
export function actorLabel(): string {
  return ctx ? `${ctx.name} (${ctx.role || "member"})` : "Unknown user";
}
