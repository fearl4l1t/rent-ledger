# PRD: Revenue assurance for commercial landlords

Software that checks whether commercial landlords in India bill and collect everything their leases allow, and shows the proof for every gap. It is for finance heads at mid-sized owners and managers of multi-tenant office and retail property. Why now: AI can read long leases well enough to be worth testing.

## How it works today

- Rent terms live in signed leases, addenda, side letters and emails.
- Billing teams copy those terms into spreadsheets or accounting software, usually once, at lease start.
- Rent increases are tracked in calendar reminders or a person’s memory.
- Receipts, invoices and tax statements are matched by hand at month end or year end.
- Auditors and CA firms check samples, after the fact.

This is our working picture. Buyer interviews must confirm it.

## Why it matters

- A missed increase repeats every month until someone notices.
- Old claims get harder to recover as staff leave, tenants exit and deposits are settled.
- Unmatched TDS is money the landlord may not be able to claim as credit.

Illustration: a fully let 2,00,000 sq ft building at ₹96 per sq ft per month bills about ₹23 crore a year. If 0.5% leaks, that is about ₹11.5 lakh a year. The 0.5% is an assumption.

## The problem

The lease says one thing, the invoice says another, and the bank receipt says a third. Nothing connects the three.

| Gap | How it happens | What it costs |
| --- | --- | --- |
| Late or missed rent increase | The date sits in an amendment nobody re-read | Lost rent every month |
| Unbilled charges | HVAC, parking, signage or maintenance use is recorded elsewhere | Lost income |
| Unexplained short payment | TDS, a dispute and a real shortfall look the same in the bank | Money written off or chased wrongly |
| Missing tax credit | The deduction is not reported, or reported wrongly | Cash tied up |
| Slow proof | Evidence is spread across files and inboxes | Claims are dropped |

| Release | Features |
| --- | --- |
| MVP | Lease reader, missed bill finder, proof folder |
| V2 | Short payment tracker, TDS follow-up |
| V3 | Sales-based rent check, loan-ready report |

### Lease reader (MVP)

Pulls rent, charges, increase dates and lock-ins from contracts.

- **Inputs:** PDF, scanned PDF and Word leases, amendments, addenda and side letters.
- **Extracts:** parties, unit, area, term, rent-free period, rent, increases, maintenance and usage charges, deposit, lock-in, notice period, due day, late interest, revenue share.
- **Behaviour:** every field shows its document, page and clause. Later amendments override earlier terms, and both stay visible. Unclear or conflicting fields are flagged, never guessed.
- **User action:** confirms or corrects fields before they drive any calculation.

### Missed bill finder (MVP)

Spots rent increases or extra charges nobody billed.

- **Inputs:** confirmed terms, invoices synced from accounting software or uploaded as PDFs, usage records for metered charges.
- **Behaviour:** builds a month-by-month expected schedule with fixed rules and compares it with invoices. AI does no arithmetic.
- **Finding types:** missed or late increase, wrong rate or area, charge not billed, rent-free period applied too long, late interest not charged.
- **Limit:** without usage records, it says it cannot check that charge.

### Short payment tracker (V2)

Shows why a tenant paid less.

- **Inputs:** invoices, bank statement PDFs, credit notes, tenant payment advice.
- **Behaviour:** matches receipts to invoices, including part payments and one payment covering several invoices.
- **Reasons:** TDS, dispute, agreed adjustment or credit note, deposit set-off, timing, unexplained.
- **Rule:** a gap equal to the TDS rate is only “likely TDS” until evidence confirms it.

### TDS follow-up (V2)

Matches tax deductions and chases missing certificates.

- **Inputs:** Form 168 (annual tax statement), Form 131 and Form 132 certificates, and the invoice ledger.
- **Behaviour:** matches by tenant, period and amount. Flags deductions that are missing, short or under the wrong PAN. Uses the amount before GST when GST is shown separately.
- **Chasing:** drafts a reminder once a certificate is overdue, which is 15 days after the tenant’s filing deadline. The landlord approves it before sending.
- **Older periods:** transactions under the 1961 Act use Forms 26AS and 16A, so those are supported too.
- **Limit:** no return filing or tax advice.

### Proof folder (MVP)

Keeps the lease, bills and payments together.

- **Contents:** clause and page, calculation in plain steps, invoices, receipts, reviewer notes, approval history.
- **Behaviour:** one folder per finding with a timeline. It can be saved as a PDF to share with a tenant after approval.
- **Rule:** a finding cannot be approved without its clause and calculation.

**Finding states:** Detected, In review, Confirmed, Approved, Billed, Partly received, Received. A finding can also be Rejected, Disputed or Written off, with a reason.

### Sales-based rent check (V3)

Checks mall rent that depends on shop sales.

- **Inputs:** revenue share clauses, tenant sales statements, auditor certificates.
- **Behaviour:** calculates rent as the lease defines it, commonly the higher of minimum guarantee and revenue share. Handles category rates, exclusions and annual true-ups.
- **Flags:** missing statements, sudden drops, totals that disagree with certificates.
- **Limit:** it cannot prove reported sales are complete.

### Loan-ready report (V3)

Creates a clean rent record to share with banks.

- **Contents:** rent roll, lease expiry and lock-ins, billed against received, ageing, tenant concentration, open disputes.
- **Behaviour:** marks each figure verified or unverified. It is a dated snapshot that only the landlord can share.
- **Before building:** ask 3 lenders what they would accept.

## Decisions

| Decision | Why |
| --- | --- |
| Web app first, mobile app later | Review work suits a large screen |
| No CSV or Excel import | Data comes from accounting software and source documents |
| Rules do the arithmetic, AI only reads | Results must be repeatable and explainable |
| A person confirms each gap | A wrong claim damages the tenant relationship |
| Nothing goes to a tenant without landlord approval | The landlord owns that relationship |
| No collecting or holding money | Keeps scope and regulatory burden small |
| Sits beside accounting software | Replacing it would slow every sale |
| Commercial property first, starting in Bengaluru | Focus and access |

Still open: whether Tally or Zoho Books is connected first, and when customers review findings themselves.

## Pricing

The price grows with leased area, so small and large landlords pay in proportion to the rent at stake. All figures are proposed and untested, before GST.

| Charge | Price | When it applies |
| --- | --- | --- |
| Pilot audit | ₹50,000 for up to 10 leases | Once, deducted from the success fee |
| Success fee | 15% of past dues actually received | Only on gaps found in the first audit |
| Monitoring | ₹0.10 per leased sq ft per month, minimum ₹10,000 | Ongoing checks after the audit |

For the 2,00,000 sq ft example, monitoring costs ₹2.4 lakh a year, about 0.1% of rent. If ₹11.5 lakh of past dues is received, the success fee is about ₹1.7 lakh.

| Leakage | At stake a year | First-year cost | Return |
| --- | --- | --- | --- |
| 0.5% of rent | ₹11.5 lakh | ₹4.1 lakh | 2.8 times |
| 0.3% of rent | ₹6.9 lakh | ₹3.4 lakh | 2.0 times |

The first year assumes one year of past dues, all received. From the second year, only monitoring is charged.

## Market

Occupied Grade A office space in the top 7 cities is about 796 million sq ft, calculated from [JLL stock and vacancy](https://www.jll.com/en-in/insights/the-premium-divide). At ₹0.10 per sq ft per month, monitoring all of it would earn about ₹96 crore a year. A 10% share is about ₹9.6 crore, excluding success fees. India offices alone are too small for a venture case, so malls and then the Gulf or US matter. Those are not yet sized.

## Competition

[Prophia](https://www.prophia.com/) and [Abstria](https://www.openpr.com/news/4707154/abstria-launches-ai-lease-abstraction-that-reads-every) already read leases.

## Edge cases and failure states

| Case | What the product does |
| --- | --- |
| First use | Shows the files needed and a sample finding |
| Returning user | Shows what changed since the last visit |
| Slow processing | Shows per-file progress and lets the user leave |
| Unreadable or partial scan | Marks the file and asks for a replacement |
| Amendment missing | Flags the missing reference and holds affected findings |
| Two clauses conflict | Shows both and asks the reviewer |
| Duplicate upload | Detects it and does not double count |
| Tenant name does not match | Asks the user to map it once |
| Area or unit changed mid-lease | Splits the schedule by date |
| Invoice cancelled or credited | Recalculates the finding |
| Term corrected after approval | Reopens the finding and warns if already sent |
| No findings | States what was checked and what could not be |
| Upload or connection drops | Resumes without losing finished files |
| Accounting sync fails | Shows the last sync time and pauses new findings |
| AI service unavailable | Queues the job and says so |
| User lacks permission | Hides the data and names who can grant access |

## Constraints and dependencies

- **Security:** strict separation between customers, encryption in transit and at rest, role-based access, audit log.
- **Privacy:** leases contain personal data such as PAN and signatures. Design for the Digital Personal Data Protection Act, 2023 and its 2025 Rules, whose main duties apply from May 2027.
- **Consent:** no training of shared models on customer documents without it. AI vendors must meet the same term.
- **Roles:** finance head approves, billing and lease teams prepare, reviewer confirms.
- **Performance (proposed):** a lease processed within 15 minutes; screens load within 3 seconds.
- **Dependencies:** document reading and AI services, accounting software connections, access to tax statements, lease and tax reviewers.
- **Legal:** time limits and lease terms may block old claims. Get legal advice before promising recovery.

## Acceptance criteria

**MVP**

- [ ] Every extracted term links to its document, page and clause
- [ ] Unconfirmed terms never drive a finding shown to the customer
- [ ] Every finding links to its clause and calculation
- [ ] The same inputs give the same amounts every time
- [ ] At least 90% of findings shown to a customer are confirmed correct
- [ ] Nothing is sent to a tenant without landlord approval
- [ ] One customer can never see another’s documents
- [ ] A received finding links to its bank entry
- [ ] A first audit of 10 leases takes under 5 working days

**V2**

- [ ] Each short payment has a reason or is marked unexplained
- [ ] No shortfall is confirmed as TDS without evidence
- [ ] Missing Form 131 or 132 certificates are listed by tenant and period

**V3**

- [ ] Revenue share results match a hand calculation on test leases
- [ ] Every figure in the lender report shows whether it is verified

## Success metrics

The main measure is money recovered, counted only when it reaches the bank.

| Metric | Target | Judged at |
| --- | --- | --- |
| Lease sets with confirmed leakage | At least 2 of 3 | End of discovery |
| Paid pilots | 5 | End of pilots |
| Finding accuracy | At least 90% | End of pilots |
| Money received | At least 1 finding | End of pilots |
| Paying monitoring customers | 3 | End of first year |
| Billed past dues received | At least 50% | 90 days after billing |

Stop or change direction if median leakage is below 0.3% of rent.

## Guardrail metrics

| Guardrail | Limit |
| --- | --- |
| Data shown to the wrong customer | Zero |
| Messages sent without approval | Zero |
| Wrong claims reaching a tenant | Zero, and every one reviewed |
| Reviewer time per lease | Under 2 hours |
| Failed file processing | Under 5% |
| Pilot support requests | Answered within 1 working day |

## 
