import {useEffect, useState} from "react";
import {canApprove, canPrepareBilling, confirmedTerms, fmtMonth, inr, inrShort, isViewer, monthAdd, monthLastDayISO, salesDue, scheduleFor, termAt, uid, type Actions, type SalesEntry, type Store, type TeamMember, } from "./data";
import {CalcBox, Empty, Field, Modal, PageHead, Stat, ViewerBlock} from "./ui";
import type { Tab } from "./App";
import {ApiError, reportsApi} from "./api";
import {Button} from "./components/ui/button";
import {Badge} from "./components/ui/badge";
import {Input} from "./components/ui/input";

interface P { store: Store; act: Actions; me: TeamMember; grantor: string; go: (t: Tab) => void }

export function SalesScreen({ store, act, me, grantor, go }: P) {
  const [leaseUid, setLeaseUid] = useState("");
  const [month, setMonth] = useState(""); const [reported, setReported] = useState("");
  const [cert, setCert] = useState(""); const [billed, setBilled] = useState("");
  const [catAmts, setCatAmts] = useState<Record<string, string>>({});
  const [err, setErr] = useState("");
  if (isViewer(me)) return <div><PageHead title="Sales rent" /><ViewerBlock what="sales records" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const lease = store.leases.find((l) => l.uid === leaseUid) ?? store.leases[0];
  const terms = lease ? confirmedTerms(store, lease.uid) : [];
  const mg = termAt(terms, "minimumGuarantee", month || "9999-12")?.valueNum ?? 0;
  const sharePct = termAt(terms, "sharePct", month || "9999-12")?.valueNum ?? 0;
  const entries = lease ? store.sales.filter((s) => s.leaseUid === lease.uid).sort((a, b) => (a.month < b.month ? -1 : 1)) : [];

  const create = () => {
    if (!lease) { setErr("Add a lease first."); return; }
    if (!month) { setErr("Choose the month."); return; }
    const rec: SalesEntry = {
      uid: uid(), leaseUid: lease.uid, month,
      reportedSales: reported === "" ? null : Number(reported),
      certSales: cert === "" ? null : Number(cert),
      billedAmount: Number(billed) || 0,
      categoryAmounts: lease.categories.filter((c) => catAmts[c.name] !== undefined && catAmts[c.name] !== "")
        .map((c) => ({ name: c.name, amount: Number(catAmts[c.name]) || 0 })),
    };
    act.set({ sales: [...store.sales, rec] });
    act.log("Recorded sales for rent calculation", `${lease.tenantName} · ${fmtMonth(month)}`);
    setErr(""); setReported(""); setCert(""); setBilled(""); setCatAmts({});
  };

  const fyStart = (() => {
    const now = new Date(); const y = now.getFullYear(); const m = now.getMonth() + 1;
    return `${m >= 4 ? y : y - 1}-04`;
  })();
  const fyEntries = entries.filter((e) => e.month >= fyStart && e.month <= monthAdd(fyStart, 11));
  const fyDue = fyEntries.reduce((s, e) => s + salesDue(store, e).due, 0);
  const fyBilled = fyEntries.reduce((s, e) => s + e.billedAmount, 0);

  return (
    <div>
      <PageHead title="Sales rent check"
        sub="Rent is the higher of the monthly minimum and the sales share. Yearly true-up included" />
      <div className="notice">
        <strong>Limit:</strong> arithmetic against reported/certified sales only. Cannot prove sales are complete.
      </div>
      {store.leases.length === 0 ? (
        <Empty title="No leases yet" action={<Button onClick={() => go("leases")}>Add a lease</Button>}>
          Add a retail lease with confirmed minimum-guarantee and revenue-share terms, category rates and exclusions, then record sales statements here.
        </Empty>
      ) : (
        <>
          <div className="flex items-center gap-2.5 flex-wrap" style={{ marginBottom: 16 }}>
            {store.leases.map((l) => <button key={l.uid} className={`inline-flex items-center rounded-lg border border-input bg-card px-3.5 py-1.5 text-sm font-semibold${lease?.uid === l.uid ? " bg-primary text-primary-foreground border-primary" : ""}`} onClick={() => setLeaseUid(l.uid)}>{l.tenantName} · {l.unit}</button>)}
          </div>
          {lease && mg === 0 && sharePct === 0 && lease.categories.length === 0 && (
            <div className="notice"><strong>Nothing to calculate yet for {lease.tenantName}.</strong> Add confirmed minimum-guarantee and revenue-share terms under Leases &amp; terms.</div>
          )}
          {lease && (
            <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
              <h3>Record sales — {lease.tenantName}</h3>
              <div className="text-xs text-muted-foreground" style={{ marginTop: 4 }}>
                {mg || sharePct || lease.categories.length
                  ? <>MG {mg ? inr(mg) + "/month" : "—"} · Share {sharePct ? `${sharePct}%` : lease.categories.map((c) => `${c.name} ${c.pct}%`).join(" · ")}</>
                  : "No minimum-guarantee or revenue-share terms on this lease yet"}
                {lease.exclusions ? ` · Exclusions: ${lease.exclusions}` : ""}
              </div>
              {lease.exclusions && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Exclusions come from the lease text. They are not deducted automatically — enter category sales net of exclusions, as the lease describes.
                </p>
              )}
              <div className="grid gap-4 lg:grid-cols-3" style={{ marginTop: 12 }}>
                <Field label="Month"><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
                <Field label="Sales reported by tenant (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={reported} onChange={(e) => setReported(e.target.value)} placeholder="Leave blank if statement missing" disabled={!canPrepareBilling(me)}  /></Field>
                <Field label="Sales per auditor certificate (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={cert} onChange={(e) => setCert(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
                <Field label="Rent billed for the month (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={billed} onChange={(e) => setBilled(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
                {lease.categories.map((c) => (
                  <Field key={c.name} label={`${c.name} sales (₹) @ ${c.pct}%`}>
                    <Input className="font-mono tabular-nums" type="number" min={0} value={catAmts[c.name] ?? ""} disabled={!canPrepareBilling(me)}
                      onChange={(e) => setCatAmts({ ...catAmts, [c.name]: e.target.value })}  />
                  </Field>
                ))}
              </div>
              {err && <div className="notice notice-red">{err}</div>}
              <Button size="sm" disabled={!canPrepareBilling(me)} onClick={create}>Record sales month</Button>
            </div>
          )}

          {lease && entries.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              {[...entries].reverse().map((e) => {
                const calc = salesDue(store, e);
                const prior = entries.find((x) => x.month === monthAdd(e.month, -12));
                const priorBasis = prior ? (prior.certSales ?? prior.reportedSales) : null;
                const drop = calc.basis != null && priorBasis ? ((calc.basis - priorBasis) / priorBasis) * 100 : null;
                const flags: string[] = [];
                if (e.reportedSales == null && e.certSales == null) flags.push("Missing sales statement");
                if (e.reportedSales != null && e.certSales != null && e.reportedSales !== e.certSales) flags.push(`Reported vs certificate differ by ${inr(Math.abs(e.reportedSales - e.certSales))}`);
                if (drop != null && drop <= -20) flags.push(`Sudden drop ${drop.toFixed(0)}% vs same month last year`);
                if (calc.basis == null && !e.categoryAmounts.length) flags.push("Cannot calculate — no sales figures");
                return (
                  <div className="rounded-xl border bg-card p-5 text-card-foreground" key={e.uid}>
                    <div className="flex items-center justify-between gap-3 flex-wrap">
                      <div><h3 style={{ fontSize: 19 }}>{fmtMonth(e.month)}</h3>
                        <div className="text-xs text-muted-foreground">Basis: {e.categoryAmounts.length ? "category sales" : calc.basis == null ? "none entered" : e.certSales != null ? "auditor certificate" : "tenant-reported"}</div></div>
                      <div style={{ textAlign: "right" }}>
                        <div className="text-xs text-muted-foreground">Rent due</div>
                        <div className="font-mono tabular-nums" style={{ fontSize: 23, fontWeight: 600 }}>{inr(calc.due)}</div>
                        <div className="text-xs" style={{ color: calc.shortfall > 0 ? "var(--red)" : "var(--green)", fontWeight: 600 }}>
                          {calc.shortfall > 0 ? `Shortfall ${inr(calc.shortfall)}` : "Billed correctly"}
                        </div>
                      </div>
                    </div>
                    {flags.length > 0 && (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", margin: "10px 0" }}>
                        {flags.map((f) => <Badge key={f} variant="destructive">{f}</Badge>)}
                      </div>
                    )}
                    <CalcBox lines={[
                      { label: "Minimum guarantee", value: inr(calc.mg) },
                      { label: "Revenue share", value: calc.basis == null && !e.categoryAmounts.length ? "—" : inr(calc.share) },
                      { label: "Due (higher of the two)", value: inr(calc.due) },
                      { label: "Billed", value: inr(e.billedAmount) },
                      { label: "Shortfall", value: inr(calc.shortfall) },
                    ]} />
                  </div>
                );
              })}
              <div className="rounded-xl border bg-card p-5 text-card-foreground">
                <h3>Annual true-up — financial year from {fmtMonth(fyStart)}</h3>
                <p className="text-muted-foreground" style={{ fontSize: 14 }}>
                  Due across {fyEntries.length} recorded month(s): <strong className="font-mono tabular-nums">{inr(fyDue)}</strong> · Billed: <strong className="font-mono tabular-nums">{inr(fyBilled)}</strong> ·{" "}
                  True-up balance: <strong className="font-mono tabular-nums" style={{ color: fyDue - fyBilled > 0 ? "var(--red)" : "inherit" }}>{inr(fyDue - fyBilled)}</strong>.
                  Months without sales records are excluded.
                </p>
              </div>
            </div>
          )}
          {lease && entries.length === 0 && <Empty title="No sales months recorded">Record reported sales, certificate sales and billed amount</Empty>}
        </>
      )}
    </div>
  );
}

/* ---------------- Lender report ---------------- */

export function ReportsScreen({ store, act, me, grantor, go }: P) {
  const [shareOpen, setShareOpen] = useState(false);
  const [report, setReport] = useState<any>(null);
  const [reportErr, setReportErr] = useState("");
  const [snapBusy, setSnapBusy] = useState(false);
  useEffect(() => {
    let live = true;
    reportsApi.loanReady()
      .then((r) => { if (live) setReport(r); })
      .catch((e) => { if (live) setReportErr(e instanceof ApiError ? e.message : "Could not load the lender report."); });
    return () => { live = false; };
  }, []);
  if (isViewer(me)) return <div><PageHead title="Reports" /><ViewerBlock what="reports" grantor={grantor} onSettings={() => go("settings")} /></div>;


  const thisMonth = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, "0")}`;
  const monthlyByTenant = ((report?.rentRoll ?? []) as any[]).map((r: any) => {
    const leaseObj = store.leases.find((l) => l.uid === r.leaseId);
    const row = leaseObj ? scheduleFor(store, leaseObj.uid, thisMonth, thisMonth)[0] : undefined;
    return {
      lease: leaseObj ?? { uid: r.leaseId, tenantName: r.tenantName, unit: r.unit, startMonth: "", endMonth: r.expiryMonth, startDate: "", endDate: monthLastDayISO(r.expiryMonth) },
      monthly: row ? row.totalExclGst : 0,
      verified: Boolean(r.verified),
      expiry: r.expiryMonth,
      lockin: r.lockInEnd ?? "—",
    };
  });
  const monthlyRoll = monthlyByTenant.reduce((sum: number, x: any) => sum + x.monthly, 0);
  const annualRoll = report?.rentRollAnnualPaise ? Number(report.rentRollAnnualPaise) / 100 : 0;
  const billed = report?.billedPaise ? Number(report.billedPaise) / 100 : 0;
  const received = report?.receivedPaise ? Number(report.receivedPaise) / 100 : 0;
  const disputes = store.findings.filter((f) => f.state === "Disputed");
  const disputeShort = store.invoices.filter((i) => i.status === "issued" && i.shortReason === "Disputed amount");

  const ageing = ((report?.ageing ?? []) as any[]).map((a: any) => ({
    label: a.bucket,
    amount: Number(a.amountPaise ?? 0) / 100,
  }));

  const figures: { label: string; amount: string; basis: string; verified: boolean }[] =
    ((report?.figures ?? []) as any[]).map((f: any) => ({
      label: f.label,
      amount: f.value,
      basis: f.basis,
      verified: Boolean(f.verified),
    }));

  const generate = async () => {
    setSnapBusy(true);
    try {
      await reportsApi.createSnapshot();
      await act.refresh();
    } catch (e) {
      setReportErr(e instanceof ApiError ? e.message : "Could not create the snapshot.");
    } finally {
      setSnapBusy(false);
    }
  };

  return (
    <div>
      <PageHead title="Reports — rent record for lenders"
        sub="Rent roll, lease ends and lock-ins, billed vs received, overdue amounts and disputes. Each figure is labelled confirmed or not"
        right={<div className="flex items-center gap-2.5 no-print"><Button variant="outline" onClick={() => window.print()}>Print / PDF</Button>
          <Button disabled={!canApprove(me) || snapBusy} onClick={() => void generate()}>{snapBusy ? "Generating…" : "Generate dated snapshot"}</Button></div>} />
      {reportErr && <div className="notice notice-red">{reportErr}</div>}
      {!report && !reportErr ? (
        <p className="text-muted-foreground">Loading the lender report…</p>
      ) : store.leases.length === 0 ? (
        <Empty title="Nothing to report yet" action={<Button onClick={() => go("leases")}>Add a lease</Button>}>
          Add leases and confirmed terms first. Unverified figures stay labelled.
        </Empty>
      ) : (
        <>
          <div className="mb-4 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
            <Stat k="Annual rent roll" v={inrShort(annualRoll)} d="This month’s rent × 12" />
            <Stat k="Billed" v={inrShort(billed)} d="Invoices entered, before GST" />
            <Stat k="Received" v={inrShort(received)} d="Matched from bank receipts" />
            <Stat k="Open disputes" v={String(disputes.length + disputeShort.length)} d="Findings + disputed shortfalls" red={disputes.length + disputeShort.length > 0} />
          </div>

          <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
            <h3>Every figure, marked</h3>
            <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
              <thead><tr><th>Figure</th><th className="text-right">Amount</th><th>Basis</th><th>Status</th></tr></thead>
              <tbody>{figures.map((f) => (
                <tr key={f.label}><td><strong>{f.label}</strong></td><td className="text-right font-mono tabular-nums" style={{ fontWeight: 600 }}>{f.amount}</td>
                  <td className="text-muted-foreground">{f.basis}</td>
                  <td><Badge variant={f.verified ? "ok" : "warn"}>{f.verified ? "Verified" : "Unverified"}</Badge></td></tr>
              ))}</tbody>
            </table></div>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border bg-card p-5 text-card-foreground">
              <h3>Rent roll &amp; lease dates</h3>
              <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
                <thead><tr><th>Tenant</th><th className="text-right">Monthly expected</th><th>Lock-in ends</th><th>Expiry</th><th>Status</th></tr></thead>
                <tbody>{monthlyByTenant.map((x) => (
                  <tr key={x.lease.uid}>
                    <td><strong>{x.lease.tenantName}</strong><div className="text-xs text-muted-foreground">{x.lease.unit} · {fmtMonth(x.lease.startMonth)} – {fmtMonth(x.lease.endMonth)}</div></td>
                    <td className="text-right font-mono tabular-nums">{x.monthly ? inr(x.monthly) : "—"}</td>
                    <td>{x.lockin}</td><td>{x.expiry}</td>
                    <td><Badge variant={x.verified ? "ok" : "warn"}>{x.verified ? "Verified" : "Unverified"}</Badge></td>
                  </tr>
                ))}</tbody>
              </table></div>
            </div>
            <div>
              <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
                <h3>Outstanding ageing</h3>
                <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
                  <thead><tr><th>Age</th><th className="text-right">Amount</th></tr></thead>
                  <tbody>{ageing.map((a) => (
                    <tr key={a.label}><td><strong>{a.label}</strong></td><td className="text-right font-mono tabular-nums">{a.amount ? inr(a.amount) : "—"}</td></tr>
                  ))}</tbody>
                </table></div>
                <p className="text-xs text-muted-foreground">Due dates use the confirmed due-day term, else month-end.</p>
              </div>
              <div className="rounded-xl border bg-card p-5 text-card-foreground">
                <h3>Tenant concentration</h3>
                <div className="bars">
                  {[...monthlyByTenant].sort((a, b) => b.monthly - a.monthly).map((x) => (
                    <div className="bar-row" key={x.lease.uid} style={{ gridTemplateColumns: "170px 1fr 60px" }}>
                      <span>{x.lease.tenantName}</span>
                      <div className="bar-track"><div className="bar-exp" style={{ width: `${monthlyRoll ? (x.monthly / monthlyRoll) * 100 : 0}%` }} /></div>
                      <span className="font-mono tabular-nums" style={{ textAlign: "right" }}>{monthlyRoll ? `${((x.monthly / monthlyRoll) * 100).toFixed(1)}%` : "—"}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginTop: 16 }}>
            <div className="flex items-center justify-between gap-3">
              <h3>Dated snapshots</h3>
              <Button size="sm" disabled={!canApprove(me)} onClick={() => setShareOpen(true)} title={canApprove(me) ? "" : "Finance Head shares snapshots"}>
                Share latest snapshot{canApprove(me) ? "" : " (Finance Head only)"}
              </Button>
            </div>
            {store.snapshots.length === 0 ? (
              <p className="text-muted-foreground" style={{ marginTop: 8 }}>No snapshot yet. Generate one above.</p>
            ) : store.snapshots.map((s) => (
              <div key={s.uid} className="flex items-center justify-between gap-3" style={{ borderTop: "1px solid var(--line)", padding: "10px 0", marginTop: 10 }}>
                <span><strong>{s.dateLabel}</strong> · Rent roll <span className="font-mono tabular-nums">{inr(s.rentRollAnnual)}</span> · Billed <span className="font-mono tabular-nums">{inr(s.billed)}</span> · Received <span className="font-mono tabular-nums">{inr(s.received)}</span> · Disputes {s.openDisputes} · Verified {s.verifiedFigures}/{s.totalFigures}</span>
                <Badge variant="ok">Dated snapshot</Badge>
              </div>
            ))}
          </div>
        </>
      )}

      {shareOpen && (
        <Modal title="Share this snapshot?" onClose={() => setShareOpen(false)}>
          <p style={{ fontSize: 14 }}>
            Only the landlord side shares snapshots. RentLedger never sends reports itself. The decision is recorded in the audit log.
          </p>
          <div className="flex items-center gap-2.5" style={{ marginTop: 16 }}>
            <Button size="sm" onClick={() => { act.log("Recorded snapshot sharing decision", "Reports"); setShareOpen(false); }}>Record sharing decision</Button>
            <Button variant="outline" size="sm" onClick={() => setShareOpen(false)}>Not yet</Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
