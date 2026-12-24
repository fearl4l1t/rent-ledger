> **Superseded (Dec 2026):** the backend now runs on Firebase (Auth + Firestore + Storage). The Fastify/PostgreSQL design below is retained as history. See README.md.

# RentLedger architecture

Revenue assurance for commercial landlords in India: compares confirmed lease
terms with invoices, receipts and tax records, and raises evidence-backed
findings for every gap. AI reads documents. Deterministic rules calculate
money. A person confirms every gap before it reaches a tenant.

## Existing codebase assessment (Phase 1)

The repo started as a Vite + React + TypeScript single-page app with all state
in browser localStorage and calculation engines in the frontend. There was no
backend, no database, and no server authority over roles or findings.

What was kept: every screen, the Store data contract the screens consume,
the Finiam-inspired landing design, and the verified calculation rules.

What changed: persistence, auth, permissions, document processing and all
financial arithmetic moved to a Node/TypeScript API with PostgreSQL. The
frontend now renders server records and server-computed maps
(`schedules`, `salesDue`, `tdsFlags`, `suggestedReasons` in `/api/workspace`).

## Stack

- Frontend: React 19, Vite, TypeScript, GSAP (landing, drawer, modal, page motion)
- Backend: Node 24, TypeScript, Fastify 5 (server/)
- Database: PostgreSQL 16 via Prisma (`server/prisma/schema.prisma`, migrations in `server/prisma/migrations/`)
- Money: integer paise (BigInt) end to end. Rates applied with half-up integer arithmetic
- Documents: PDF text (unpdf), Word text (mammoth), SHA-256 dedupe, local-disk storage behind a `StorageAdapter` interface (S3 plugs in there)
- Jobs: DB-backed `ProcessingJob` rows + in-process polling worker (survives restarts; completed work preserved)
- Proof PDFs: pdfkit, generated server-side per finding

## Screen / module map

| Screen | Module | Source of calculations |
| --- | --- | --- |
| Landing + auth | entry, OAuth (Google/Microsoft server-side PKCE), reset | API |
| Dashboard | portfolio totals, checklist, attention list | workspace aggregates + server schedules |
| Properties | property records | API CRUD |
| Documents | uploads, processing states, versions, dedupe | API + worker |
| Leases & terms | lease + amendment terms, confirm/flag/correct, history | API; reopen-on-correction server-side |
| Billing & schedules | expected schedule vs invoices, regenerate | server schedule rows + findings engine |
| Findings | detail drawer: clause, calc steps, notes, timeline, outcomes, share gate | server state machine |
| Proof folder | per-finding evidence list, server PDF export | pdfkit |
| Payments | receipts, allocations, shortfall reasons, tenant-name mapping | API; TDS suggestion is server-computed, never auto-confirmed |
| Tax deductions | TDS flags, certificate tracking, reminder draft → approve → send | server flags + overdue rule (deadline + 15 days) |
| Sales rent | MG vs revenue-share due, category splits, true-up flags | server sales engine |
| Reports | loan-ready rent roll, billed vs received, ageing, concentration, disputes; dated snapshots | server report engine |
| Settings | organisation, team invites/roles, accounting sync, consent, audit log | API |

No MVP/V2/V3 labels appear in the product. All three scopes share one schema
and one engine set; V2/V3 modules (payments/TDS, sales, reports) are fully
wired to the same tables rather than bolted on later.

## Data model (entities)

Organisation, User, Membership (role), Invitation, Session, OAuthTransaction,
PasswordResetToken, Property, Tenant, Lease (with revenue-share categories),
LeaseDocument (versioned, hash, storage key, extracted text), ProcessingJob,
LeaseTerm (source document + page + clause, confirmation status, effective
month, supersession chain), Invoice + InvoiceLineItem, UsageRecord,
RentScheduleRow (inputs hash), Finding (autoKey for engine rows, clause,
calc steps, invoice links, notes, history), PaymentReceipt + PaymentAllocation,
TenantMap, TdsRecord + ReminderDraft, SalesEntry, AccountingConnection +
SyncRun, ReportSnapshot, AuditLog.

Invariants enforced in code + schema:

- Every org-scoped row carries `organizationId`; every query is scoped by it;
  cross-org ids return 404, indistinguishable from missing.
- Only CONFIRMED, non-superseded terms feed schedules and findings.
- Engine findings upsert by `autoKey`; rows under human review are never
  overwritten. Detected rows that stop being generated are deleted.
- A finding cannot move to Approved without clause text and calculation steps.
- Rejected / Disputed / Written off require a reason (recorded + timeline).
- Proof sharing requires Approved+ state and the approve permission.
- Money columns are BigInt paise; Decimal only for areas, quantities, rates.

## Security model

- Sessions: DB-backed ids in HttpOnly cookies (SameSite=Lax, Secure in prod).
- Passwords: scrypt hashes. Reset/invite tokens: stored only as SHA-256 hashes.
- OAuth: authorization code + PKCE, server-side exchange, state/verifier in DB (10-min expiry).
- Roles (PRD): Finance Head (approves), Reviewer (confirms), Billing Team
  (invoices/receipts), Lease Team (leases), Viewer (read-nothing-financial).
  Permission matrix lives in `server/src/rbac.ts`; denials name the Finance
  Head who can grant access.
- Rate limiting on auth endpoints; upload size/type validation; audit log for
  every mutation (actor, role, action, target).
- No secrets in the frontend bundle; provider credentials live in server env only.

Privacy: documents are never used to train shared models without the
organisation consent flag (default on = no training). This is application
behaviour to support DPDP readiness, not a legal-compliance claim.

## API surface (all under /api, session cookie)

Auth: signup, login, logout, me, switch-org, forgot, reset, oauth start/callback.
Workspace: GET /workspace (full org state + computed maps).
CRUD: properties, leases, terms (create/confirm/correct/amend/delete),
documents (upload/download/patch/retry/parse-result/delete), invoices
(+ parse-pdf), usage, payments + tenant-maps, tds + reminder draft/approve/send,
sales, findings (transition/notes/share/mark-wrong/proof.pdf, manual create),
reports (loan-ready, snapshots), org patch, team invite/accept/role/remove,
accounting status/sync/disconnect, audit list, engine recompute.

## External dependencies (honest status)

- AI extraction: optional OpenAI-compatible provider (`AI_API_KEY` + `AI_MODEL`).
  Without it, documents still get text extracted and terms are entered by hand.
  AI output always lands as PENDING/FLAGGED for human confirmation.
- Mailer: interface with a recording default (`src/mailer.ts`). Invites and
  approved reminders are recorded; delivery happens only when an SMTP adapter
  is wired (`SMTP_URL` reserved). Nothing claims a message was sent when it wasn't.
- Accounting: adapter interface (`src/accounting/adapter.ts`). Tally = HTTP
  bridge contract (`{TALLY_API_BASE_URL}/invoices.json`); Zoho = real OAuth +
  invoices API mapping. Unconfigured providers report `not-configured`; a
  failed sync pauses new findings (PRD rule) until success or disconnect.
- Object storage: local adapter implemented; S3-compatible adapter plugs in
  behind `StorageAdapter` (keys are org-prefixed for an easy migration).
- OAuth apps: register Google/Microsoft apps and set client id/secret in
  `server/.env` (redirect URIs in `server/.env.example`). Until then the
  buttons redirect back with an explanation; email sign-in works.

## Testing

- `server/tests/engine.test.ts` — schedule escalation/rent-free/amendments,
  usage-charge exclusion, findings buckets + determinism, sales MG/share,
  TDS flags + 15-day rule, TDS suggestion-not-confirmation.
- `server/tests/api.test.ts` — auth, RBAC denials with grantor, org isolation
  (404s), findings lifecycle + approval blockers, notes, real PDF bytes,
  upload→worker→statuses, duplicate 409, invite flow, sync not-configured
  honesty, reminder draft/approve/send-not-delivered, restart persistence.

Run: `cd server && npm test` (needs the test database; see README).
