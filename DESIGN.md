# DESIGN.md: RentLedger

RentLedger checks that commercial landlords bill and collect what their leases allow. The interface should feel like a well-kept ledger: exact, calm and easy to verify.

## 1. Principles

1. **Proof before polish.** Every amount leads to its clause and calculation.
2. **One main action per screen.**
3. **Words over symbols.** Status, errors and actions are written out.
4. **Motion explains change.** It shows what moved, opened or finished.
5. **A person decides.** Nothing is confirmed or sent without a clear action.

## 2. Stack

React, TypeScript, Vite and Tailwind.

| Need | Library |
| --- | --- |
| Base components | shadcn/ui |
| Icons | lucide-react (the shadcn default) |
| Animated components | React Bits, TS-TW versions |
| Custom animation | GSAP with `@gsap/react` and ScrollTrigger |
| Tables | TanStack Table |
| Server data | TanStack Query |
| Forms and validation | React Hook Form, Zod |
| File upload | react-dropzone |
| PDF viewing | react-pdf |
| Dates | date-fns |
| Money arithmetic | decimal.js |

```bash
npx shadcn@latest init
npx shadcn@latest add @react-bits/SplitText-TS-TW
```

Add React Bits components one at a time, only when a row in section 8 needs them. Remove their default colours, gradients and glows.

## 3. Colour

```css
:root {
  --primary: #000000;    /* page and surface background */
  --secondary: #FFFFFF;  /* text, borders, focus, main button */
}
```

- No other colours, greys, tints, opacity shades or gradients.
- Main button: white fill, black text.
- Secondary button: black fill, white 1px border.
- Selected row: inverted, white fill with black text.
- Errors: a plain sentence with a 2px white border.
- Disabled: dashed border, with the reason written nearby.
- Links are underlined.
- Uploaded documents keep their own appearance. Mark the source clause with a 2px black box so it shows on white pages.

## 4. Typography

Self-host through Fontsource. Load Bricolage Grotesque from `@fontsource-variable/bricolage-grotesque`.

| Role | Font | Desktop / mobile | Weight |
| --- | --- | --- | --- |
| Landing headline | Bricolage Grotesque | 72 / 40px | 600 |
| Landing story line | Source Serif 4 | 56 / 32px | 400 |
| Page title | Source Serif 4 | 36 / 28px | 600 |
| Section title | IBM Plex Sans | 20px | 600 |
| Body | IBM Plex Sans | 16px | 400 |
| Table and labels | IBM Plex Sans | 14px | 400 / 500 |

- Use `font-variant-numeric: tabular-nums` for all amounts and dates.
- Right-align amounts. Use Indian grouping through `Intl.NumberFormat('en-IN')`.
- Use sentence case. No all-caps labels.
- Check that the ₹ sign renders in both fonts.

## 5. Layout

- Spacing scale: 4, 8, 12, 16, 24, 32, 48, 64, 96px.
- App: 12-column grid, maximum width 1280px, left navigation of 240px.
- Text blocks: maximum 68 characters wide.
- Radius: 4px for controls, 0 for tables and sections.
- Separate with space first, then 1px white lines. No shadows.
- Below 768px, navigation moves into a sheet and tables become stacked rows.

**Navigation:** Overview, Leases, Invoices, Findings, Payments, Reports, Settings.

## 6. Icons and banned patterns

Use an icon only when it saves space for a familiar action: close, search, upload, download, menu, sort and back. Size 18px, stroke 1.5. Icon-only buttons need an accessible name.

Do not use:

- Badges, pills or coloured dots
- Decorative or feature-list icons
- Illustrations or stock images on the landing page
- Gradient, glass, glow or animated backgrounds
- Card grids where a list or table works
- Custom cursors, cursor trails or magnetic buttons

## 7. Laws of UX

| Law | Rule here |
| --- | --- |
| Hick’s | One primary button; advanced filters stay closed until asked for |
| Fitts’s | Targets at least 44px; row actions sit close to the row |
| Jakob’s | Standard sidebar, tables, dialogs and keyboard behaviour |
| Miller’s | Group long lease forms into Parties, Dates, Rent, Charges and Security |
| Proximity | Keep each extracted term beside its source clause |
| Tesler’s | The product handles schedules and matching; users handle judgement |
| Doherty threshold | Respond within 400ms; show progress for longer jobs |
| Von Restorff | Only the main action is solid white in any view |
| Goal gradient | Show “7 of 10 leases confirmed” during setup |
| Peak-end | End an audit with a clear total, what was not checked and the next step |

## 8. Functionality map

“Release” follows the product plan. Do not show a V2 or V3 feature as available before it works.

| Functionality | Release | Components | Motion |
| --- | --- | --- | --- |
| Landing story | MVP | React Bits SplitText (headline), ScrollReveal (story lines) | Once on entry or scroll |
| Pricing estimator | MVP | shadcn Slider and Input, React Bits CountUp | Value update |
| Sign in and invite | MVP | shadcn Form, Input, InputOTP | None |
| First-time setup | MVP | React Bits Stepper | Step change |
| Properties and units | MVP | TanStack Table, shadcn Dialog and Form | None |
| Document upload | MVP | react-dropzone, shadcn Progress | Real progress only |
| Lease reading status | MVP | shadcn Progress and Table, React Bits FadeContent | Fade when ready |
| Term review | MVP | react-pdf, shadcn Resizable, Form and Accordion | GSAP clause highlight |
| Invoice sync and entry | MVP | TanStack Query and Table, shadcn Sonner | None |
| Expected schedule | MVP | TanStack Table | GSAP on changed rows |
| Findings list | MVP | TanStack Table, shadcn Command for search | GSAP Flip on reorder |
| Proof folder | MVP | shadcn Sheet and Tabs, React Bits AnimatedContent | Panel entry |
| Approve or reject | MVP | shadcn AlertDialog and Textarea, Sonner | Dialog only |
| PDF export | MVP | `@react-pdf/renderer` | None |
| Overview totals | MVP | React Bits CountUp | First load only |
| Recent changes | MVP | React Bits AnimatedList | New items only |
| Roles and access | MVP | shadcn Table, Select and Switch | None |
| Audit log | MVP | TanStack Table, shadcn Popover and Calendar | None |
| Bank receipt linking | MVP | react-dropzone, TanStack Table, shadcn Dialog | None |
| Short payment matching | V2 | TanStack Table, shadcn Sheet | GSAP Flip on match |
| TDS follow-up | V2 | TanStack Table, shadcn Dialog and Textarea | None |
| Sales rent check | V3 | React Hook Form, TanStack Table | None |
| Lender report | V3 | TanStack Table, `@react-pdf/renderer` | None |

## 9. Motion

| Use | Duration | GSAP ease |
| --- | --- | --- |
| Hover and press | 120ms | `power1.out` |
| Dialog, panel, fade | 220ms | `power2.out` |
| Row reorder | 300ms | `power2.inOut` |
| Landing text | 600ms | `power3.out` |

- Animate `transform` and `opacity` where possible.
- Never delay input or hide content until an animation finishes.
- Do not animate amounts in tables, proof folders or reports.
- Use `useGSAP()` so animations are cleaned up.
- With `prefers-reduced-motion`, show the final state at once. Apply this to React Bits too.

## 10. States and wording

Every data screen needs these states:

| State | Example |
| --- | --- |
| Loading | shadcn Skeleton in the shape of the content |
| Empty | “No leases yet. Add a lease to start checking.” |
| Error | “Invoices did not sync. Try again.” |
| Stale | “Last synced 24 Dec, 6:10 pm. New checks are paused.” |
| No access | “Ask your Finance Head for access.” |
| No findings | “No gaps found in the 8 leases checked. 2 could not be checked.” |

- Buttons name the result: “Approve finding”, not “Submit”.
- Write finding states as plain text: “In review”, “Approved”, “Billed”.
- Never call a short payment TDS without evidence.

## 11. Accessibility and done checklist

- [ ] Every action works by keyboard
- [ ] Focus shows a 2px white outline, inverted on white surfaces
- [ ] Fields have visible labels and errors say how to fix them
- [ ] Meaning never depends on motion or an icon
- [ ] Layout works at 375, 768 and 1440px
- [ ] Reduced motion is respected
- [ ] No colour outside black and white, including library defaults (uploaded documents excepted)
- [ ] No badges or decorative icons
