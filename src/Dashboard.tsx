import { useEffect, useState } from "react";
import {
  confirmedTerms, inrShort, invoiceOutstanding, scheduleFor, todayLabel,
  invoiceTotalExclGst, isOverdueCert, isViewer, type Store, type TeamMember,
} from "./data";
import { PageHead, StateBadge, Stat, ViewerBlock } from "./ui";
import type { Tab } from "./App";
import { Button } from "./components/ui/button";
import { Badge } from "./components/ui/badge";

export default function Dashboard({ store, me, grantor, go }: { store: Store; me: TeamMember; grantor: string; go: (t: Tab) => void }) {
  const visitKey = "rentledger:lastVisit:v1";
  const [visit] = useState<{ day: string; label: string; audit: number; findings: number } | null>(() => {
    try { const raw = localStorage.getItem(visitKey); return raw ? JSON.parse(raw) : null; } catch { return null; }
  });
  const now = new Date();
  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  useEffect(() => {
    if (!visit || visit.day !== todayIso) {
      try { localStorage.setItem(visitKey, JSON.stringify({ day: todayIso, label: todayLabel(), audit: store.audit.length, findings: store.findings.length })); } catch { /* private mode */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (isViewer(me)) {
    return (
      <div>
        <PageHead title="Dashboard" sub="Amounts and tenant data are hidden for your role" />
        <ViewerBlock what="portfolio data" grantor={grantor} onSettings={() => go("settings")} />
      </div>
    );
  }

  const issued = store.invoices.filter((i) => i.status === "issued");
  const billed = issued.reduce((s, i) => s + invoiceTotalExclGst(i), 0);
  const allocatedTotal = store.payments.reduce((s, p) => s + p.allocations.reduce((a, x) => a + x.amount, 0), 0);
  const outstanding = issued.reduce((s, i) => s + invoiceOutstanding(store, i), 0);
  const openFindings = store.findings.filter((f) => !["Received", "Rejected", "Written off"].includes(f.state));
  const atStake = openFindings.reduce((s, f) => s + (f.amount ?? 0), 0);
  const leakagePct = billed > 0 ? (atStake / billed) * 100 : 0;

  const readyLeases = store.leases.filter((l) => {
    const ts = confirmedTerms(store, l.uid);
    return ts.some((t) => t.kind === "baseRent") && ts.some((t) => t.kind === "area");
  });
  const flaggedTerms = store.terms.filter((t) => t.status !== "confirmed");
  const meteredBlind = store.leases.filter((l) =>
    store.terms.some((t) => t.leaseUid === l.uid && t.kind === "charge" && /meter|hvac|power|usage/i.test(t.label)) &&
    !store.docs.some((d) => d.kind === "Usage records" && d.leaseUid === l.uid));
  const overdueCerts = store.tds.filter((t) => isOverdueCert(store, t));
  const unmatched = store.payments.filter((p) => p.allocations.length === 0 || p.allocations.reduce((a, x) => a + x.amount, 0) < p.amount);

  const checklist: { label: string; detail: string; done: boolean; tab: Tab; cta: string }[] = [
    { label: "Add a property", detail: "Your building, mall or business park", done: store.properties.length > 0, tab: "properties", cta: "Add property" },
    { label: "Add a lease", detail: "Tenant, unit, area and lease dates", done: store.leases.length > 0, tab: "leases", cta: "Add lease" },
    { label: "Upload lease documents", detail: "Deeds, amendments, addenda, side letters", done: store.docs.length > 0, tab: "documents", cta: "Upload documents" },
    { label: "Confirm lease terms", detail: "Each term with document, page and clause", done: readyLeases.length > 0, tab: "leases", cta: "Review terms" },
    { label: "Enter invoices", detail: "From accounting software or invoice PDFs — no spreadsheet imports", done: issued.length > 0, tab: "billing", cta: "Enter invoice" },
    { label: "Record bank receipts", detail: "Match receipts to invoices as they arrive", done: store.payments.length > 0, tab: "payments", cta: "Record receipt" },
  ];
  const allDone = checklist.every((c) => c.done);

  const sumAmt = (states: string[]) => store.findings.filter((f) => states.includes(f.state)).reduce((s2, f) => s2 + (f.amount ?? 0), 0);
  const funnel = [
    { k: "Identified", v: sumAmt(["Detected", "In review", "Confirmed", "Approved", "Billed", "Partly received", "Received", "Disputed"]) },
    { k: "Approved", v: sumAmt(["Approved", "Billed", "Partly received", "Received"]) },
    { k: "Billed", v: sumAmt(["Billed", "Partly received", "Received"]) },
    { k: "Received", v: sumAmt(["Received"]) },
  ];

  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const upcomingIncreases = store.leases.flatMap((l) => {
    const ts = confirmedTerms(store, l.uid);
    const pct = ts.find((t) => t.kind === "increasePct")?.valueNum ?? 0;
    const incMonth = ts.find((t) => t.kind === "increaseMonth")?.valueNum ?? 0;
    if (!pct || !incMonth) return [];
    for (let off = 0; off <= 3; off++) {
      const d = new Date(now.getFullYear(), now.getMonth() + off, 1);
      if (d.getMonth() + 1 === incMonth) return [{ tenant: l.tenantName, when: `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, pct }];
    }
    return [];
  });

  const sinceVisit = visit && visit.day !== todayIso
    ? { label: visit.label, updates: Math.max(0, store.audit.length - visit.audit), gaps: Math.max(0, store.findings.length - visit.findings) }
    : null;

  const scheduleTotals = store.leases.flatMap((l) => {
    const ts = confirmedTerms(store, l.uid);
    if (!ts.some((t) => t.kind === "baseRent") || !ts.some((t) => t.kind === "area")) return [];
    const months = store.invoices.filter((i) => i.leaseUid === l.uid).map((i) => i.month).sort();
    if (!months.length) return [];
    const rows = scheduleFor(store, l.uid, l.startMonth, months[months.length - 1]);
    const exp = rows.reduce((s, r) => s + r.totalExclGst, 0);
    const inv = store.invoices.filter((i) => i.leaseUid === l.uid && i.status === "issued").reduce((s, i) => s + invoiceTotalExclGst(i), 0);
    return [{ lease: l, exp, inv }];
  });

  return (
    <div>
      <PageHead
        title="Overview"
        sub={`${store.orgName}${store.city ? " · " + store.city : ""} · ${me.role}. Money is counted when it reaches your bank`}
      />

      {!allDone ? (
        <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
          <h3>Getting started</h3>
          <p className="text-xs text-muted-foreground">Your workspace starts empty. Work in order.</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12 }}>
            {checklist.map((c) => (
              <div key={c.label} className="flex items-center justify-between gap-3" style={{ borderBottom: "1px solid var(--line)", paddingBottom: 10 }}>
                <span>{c.done && <span className="mr-2 text-sm font-medium text-success">Done</span>}{" "}
                  <strong>{c.label}</strong> <span className="text-muted-foreground text-xs">— {c.detail}</span></span>
                {!c.done && <Button size="sm" onClick={() => go(c.tab)}>{c.cta}</Button>}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="notice notice-green">Workspace set up — {readyLeases.length} lease(s) ready for billing checks, {issued.length} invoice(s) entered.</div>
      )}

      {sinceVisit && (
        <div className="notice" style={{ marginBottom: 16 }}>
          Since your last visit ({sinceVisit.label}): {sinceVisit.updates} update(s) recorded across your workspace
          {sinceVisit.gaps > 0 ? `, ${sinceVisit.gaps} new gap(s) found.` : "."}
        </div>
      )}

      {store.sync.state === "failed" && (
        <div className="notice notice-red">
          <strong>Accounting connection failed.</strong> Last sync: {store.sync.lastSyncAt ?? "never"}. New findings paused — reconnect in Settings.
        </div>
      )}

      <div className="mb-4 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
        <Stat k="Billed" v={inrShort(billed)} d={issued.length ? `${issued.length} invoice(s), before GST` : "No invoices entered yet"} />
        <Stat k="Received" v={inrShort(allocatedTotal)} d="Matched to invoices from bank receipts" />
        <Stat k="Outstanding" v={inrShort(outstanding)} d={outstanding > 0 ? "Billed but not yet fully paid" : "Nothing outstanding on entered invoices"} red={outstanding > 0} />
        <Stat k="Open gaps" v={inrShort(atStake)} d={billed > 0 ? `${leakagePct.toFixed(2)}% of billed — each gap links to its clause` : "Enter invoices under Billing to find gaps"} red={atStake > 0} />
      </div>

      <p className="mb-4 text-sm text-muted-foreground">
        Findings — identified <span className="font-mono tabular-nums text-foreground">{inrShort(funnel[0].v)}</span> · approved{" "}
        <span className="font-mono tabular-nums text-foreground">{inrShort(funnel[1].v)}</span> · billed{" "}
        <span className="font-mono tabular-nums text-foreground">{inrShort(funnel[2].v)}</span> · received{" "}
        <span className="font-mono tabular-nums text-foreground">{inrShort(funnel[3].v)}</span>
      </p>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Expected vs invoiced — entered leases</h3>
          {scheduleTotals.length === 0 ? (
            <p className="text-muted-foreground" style={{ marginTop: 8 }}>
              Nothing to compare yet. Confirm rent and area on a lease and enter an invoice —
              the monthly comparison will show here.{" "}
              <Button variant="outline" size="sm" onClick={() => go("billing")}>Open billing</Button>
            </p>
          ) : (
            <div className="bars">
              {scheduleTotals.map(({ lease, exp, inv }) => (
                <div className="bar-row" key={lease.uid}>
                  <span>{lease.tenantName}</span>
                  <div className="bar-track" title={`Expected ${inrShort(exp)} · Invoiced ${inrShort(inv)}`}>
                    <div className="bar-exp" style={{ width: "100%" }} />
                    <div className="bar-inv" style={{ width: `${exp ? (inv / exp) * 100 : 100}%` }} />
                  </div>
                  <span className="font-mono tabular-nums" style={{ textAlign: "right", color: exp === inv ? "inherit" : "var(--red)", fontWeight: exp === inv ? 400 : 700 }}>
                    {exp === inv ? "matched" : `−${inrShort(exp - inv)}`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Needs attention</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 12, fontSize: 14 }}>
            {upcomingIncreases.map((u) => (
              <div key={u.tenant + u.when} className="flex items-center justify-between gap-3"><span><Badge variant="warn">Increase due</Badge>&nbsp; {u.tenant} — rent rises {u.pct}% in {u.when}</span><Button variant="outline" size="sm" onClick={() => go("billing")}>Billing</Button></div>
            ))}
            {flaggedTerms.length > 0 && (
              <div className="flex items-center justify-between gap-3"><span><Badge variant="destructive">Terms held</Badge>&nbsp; {flaggedTerms.length} term(s) flagged or unclear — excluded from calculations until confirmed</span><Button variant="outline" size="sm" onClick={() => go("leases")}>Review</Button></div>
            )}
            {meteredBlind.length > 0 && (
              <div className="flex items-center justify-between gap-3"><span><Badge variant="warn">Cannot check</Badge>&nbsp; Metered charges for {meteredBlind.map((l) => l.tenantName).join(", ")} — no usage records uploaded</span><Button variant="outline" size="sm" onClick={() => go("documents")}>Upload</Button></div>
            )}
            {overdueCerts.length > 0 && (
              <div className="flex items-center justify-between gap-3"><span><Badge variant="destructive">Overdue</Badge>&nbsp; {overdueCerts.length} tax certificate(s) past deadline + 15 days</span><Button variant="outline" size="sm" onClick={() => go("tds")}>Chase</Button></div>
            )}
            {unmatched.length > 0 && (
              <div className="flex items-center justify-between gap-3"><span><Badge variant="warn">Unmatched</Badge>&nbsp; {unmatched.length} receipt(s) not fully allocated to invoices</span><Button variant="outline" size="sm" onClick={() => go("payments")}>Match</Button></div>
            )}
            {upcomingIncreases.length === 0 && flaggedTerms.length === 0 && meteredBlind.length === 0 && overdueCerts.length === 0 && unmatched.length === 0 && (
              <p className="text-muted-foreground" style={{ margin: 0 }}>All clear — no held terms, overdue certificates or unmatched receipts in your entered data.</p>
            )}
          </div>
          <h3 style={{ marginTop: 20 }}>Coverage</h3>
          <p className="text-xs text-muted-foreground" style={{ margin: "6px 0 0" }}>
            Checked: {readyLeases.length} of {store.leases.length} leases ready; {issued.length} invoices entered.
            Not checked yet: usage-based charges without usage records; terms still flagged or unclear ({flaggedTerms.length}); leases with no invoices.
          </p>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2" style={{ marginTop: 16 }}>
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Recent activity</h3>
          {store.audit.length === 0 ? (
            <p className="text-muted-foreground" style={{ marginTop: 8 }}>No activity yet.</p>
          ) : (
            <div className="timeline" style={{ marginTop: 12 }}>
              {store.audit.slice(0, 6).map((a) => (
                <div className="ev" key={a.uid}>
                  <div style={{ fontSize: 14 }}><strong>{a.action}</strong> · {a.target}</div>
                  <div className="text-xs text-muted-foreground">{a.at} · {a.actor}</div>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Gaps by status</h3>
          <div className="flex items-center gap-2.5 flex-wrap" style={{ marginTop: 10 }}>
            {(["Detected", "In review", "Confirmed", "Approved", "Billed", "Partly received", "Received", "Rejected", "Disputed", "Written off"] as const).map((s) => {
              const n = store.findings.filter((f) => f.state === s).length;
              return n ? <button key={s} className="inline-flex items-center rounded-lg border border-input bg-card px-3.5 py-1.5 text-sm font-semibold" onClick={() => go("findings")}><StateBadge state={s} />&nbsp; {n}</button> : null;
            })}
            {store.findings.length === 0 && <span className="text-muted-foreground">No gaps yet — enter invoices under Billing, then press Recheck billing</span>}
          </div>
          <p className="text-xs text-muted-foreground" style={{ marginTop: 16 }}>
            Nothing here was sent to a tenant without approval. Wrong claims flagged: {store.findings.filter((f) => f.markedWrong).length}.
          </p>
        </div>
      </div>
    </div>
  );
}
