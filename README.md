# RentLedger

Revenue assurance for commercial landlords in India: compares confirmed lease
terms with invoices and bank receipts, raises a finding with its clause and
calculation for every gap, and tracks short payments, TDS certificates,
sales-based rent and loan-ready reporting.

## Stack

- **Frontend:** React + TypeScript + Vite + Tailwind (shadcn-style components).
- **Backend:** Firebase — Authentication (email/password, Google, phone OTP),
  Cloud Firestore (database in `asia-south1`), Firebase Storage for documents.
  Project `rent-ledger-8d01a`, web app config in `.env.local`
  (see `.env.example`). Security rules live in `firestore.rules` /
  `storage.rules`; deploy with `npx firebase-tools deploy --only firestore:rules,storage:rules`.
- **Calculations:** deterministic, integer-paise engine in `src/lib/engine`
  (ported from the previous server implementation; AI never does arithmetic).

Auth providers are declared in `firebase.json` (`emailPassword`, `googleSignIn`)
and deployed with `npx firebase-tools deploy --only auth`. Phone sign-in is
enabled on the project via the Identity Platform API.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # deterministic engine tests
npm run build
```

## Accounting connections

Settings → Accounting connection:

- **Zoho Books:** paste a self-client's client ID, secret and refresh token
  (Zoho Developer Console, your data centre). Stored only in
  `orgs/{orgId}/integrations/zoho` (Finance Head can read it). Sync imports
  invoices and matches customers to leases (tenant-name mapping under Payments).
- **TallyPrime:** enable TallyPrime's HTTP server (port 9000) on the machine
  running it, then run `npm run tally-bridge` (same machine). Point Settings
  at `http://localhost:9011/tally` (default), Test connection, then Sync.
  Note: tally.so (the forms product) is unrelated — its API cannot read
  accounting data.

## Deploy rules

```bash
npx -y firebase-tools@latest deploy --only firestore:rules,storage:rules,auth
```

## Notes

- Document uploads go to Firebase Storage (`orgs/{orgId}/documents/...`);
  text is extracted in the browser (PDF/Word/text). Invoice PDFs get a
  deterministic draft parse for review in Billing.
- Password-reset emails are sent by Firebase Authentication.
- There is no email-sending integration yet: team invites produce a link to
  share, and TDS reminder sending stays manual (drafts are recorded).
