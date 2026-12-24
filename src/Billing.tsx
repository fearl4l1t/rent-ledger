import {useRef, useState} from "react";
import {canPrepareBilling, confirmedTerms, fmtMonth, inr, invoiceOutstanding, scheduleFor, invoiceTotalExclGst, isViewer, todayMonth, uid, type Actions, type Invoice, type Store, type TeamMember, type UsageRecord, } from "./data";
import {} from "./Leases";
import {Empty, Field, PageHead, ViewerBlock, useSubmitGuard} from "./ui";
import type { Tab } from "./App";
import {ApiError, engineApi, uploadInvoicePdf} from "./api";
import {Button} from "./components/ui/button";
import {Input, Select} from "./components/ui/input";
import {Badge} from "./components/ui/badge";

interface P { store: Store; act: Actions; me: TeamMember; grantor: string; go: (t: Tab) => void; openFinding: (uid: string) => void }

const isUsageCharge = (label: string) => /meter|hvac|power|usage|electric/i.test(label);

export function Billing({ store, act, me, grantor, go, openFinding }: P) {
  const [leaseUid, setLeaseUid] = useState("");
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const guard = useSubmitGuard();
  const fail = (m: string) => { setErr(m); setMsg(""); };
  const [inv, setInv] = useState({ number: "", month: todayMonth(), rent: "", cam: "", other: "", gst: "18", due: "", interest: "0", status: "issued" as Invoice["status"] });
  const [usage, setUsage] = useState({ month: todayMonth(), label: "", quantity: "", unit: "kWh" });
  const [invPdfBusy, setInvPdfBusy] = useState(false);
  const invFileRef = useRef<HTMLInputElement>(null);
  if (isViewer(me)) return <div><PageHead title="Billing" /><ViewerBlock what="billing records" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const lease = store.leases.find((l) => l.uid === leaseUid) ?? store.leases[0];
  const terms = lease ? confirmedTerms(store, lease.uid) : [];
  const hasBase = terms.some((t) => t.kind === "baseRent") && terms.some((t) => t.kind === "area");
  const schedule = lease && hasBase ? scheduleFor(store, lease.uid, lease.startMonth, lease.endMonth) : [];
  const hasUsageDoc = lease ? store.docs.some((d) => d.kind === "Usage records" && d.leaseUid === lease.uid) : false;
  const usageChargeTotal = (month: string) => hasUsageDoc ? 0 : terms
    .filter((t) => t.kind === "charge" && isUsageCharge(t.label) && (!t.effectiveFrom || t.effectiveFrom <= month))
    .reduce((s, t) => s + (t.valueNum ?? 0), 0);
  const invFor = (month: string) => store.invoices.find((i) => i.leaseUid === lease?.uid && i.month === month && i.status === "issued");

  const addInvoice = () => {
    if (!guard()) return;
    if (inv.number.trim().length > 200) { fail("Invoice number is too long — at most 200 characters."); return; }
    if (!lease) { fail("Add a lease first."); return; }
    if (!inv.number.trim() || !inv.month) { fail("Invoice number and month are required."); return; }
    if ([inv.rent, inv.cam, inv.other, inv.gst, inv.interest].some((v) => v.trim() !== "" && (!Number.isFinite(Number(v)) || Number(v) < 0))) { fail("Amounts cannot be negative."); return; }
    if (Number(inv.gst) > 100) { fail("GST percentage cannot be above 100."); return; }
    if (store.invoices.some((i) => i.leaseUid === lease.uid && i.status === "issued" && i.number.trim().toLowerCase() === inv.number.trim().toLowerCase())) {
      fail(`Invoice ${inv.number.trim()} already exists for this lease. Use a different number, or cancel the existing one first.`);
      return;
    }
    const rec: Invoice = {
      uid: uid(), leaseUid: lease.uid, month: inv.month, number: inv.number.trim(),
      rentAmount: Number(inv.rent) || 0, camAmount: Number(inv.cam) || 0, otherCharges: Number(inv.other) || 0,
      gstPct: Number(inv.gst) || 0, status: inv.status, interestCharged: Number(inv.interest) || 0,
      shortReason: "Unexplained short payment", evidenceDocUid: null,
    };
    act.set({ invoices: [...store.invoices, rec] });
    act.log("Entered invoice", `${lease.tenantName} · ${rec.number} · ${fmtMonth(rec.month)}`);
    setErr(""); setMsg(`Invoice ${rec.number} entered for ${fmtMonth(rec.month)}. Findings updated automatically.`);
    setInv({ ...inv, number: "", rent: "", cam: "", other: "", interest: "0" });
  };

  const generate = async () => {
    if (store.findingsPaused.paused) { fail(`Checks are paused. ${store.findingsPaused.reason ?? ""}`); return; }
    if (!canPrepareBilling(me)) { fail("Billing Team or Finance Head only."); return; }
    try {
      const r = await engineApi.recompute();
      await act.refresh();
      setMsg(r.paused
        ? `Checks paused: ${r.reason ?? ""}`
        : `Checked again: ${r.created} new gap(s) found, ${r.updated} updated, ${r.kept} under review left untouched. Credit notes reduce the billed amount; cancelled invoices count as not billed.`);
    } catch (e) {
      fail(e instanceof ApiError ? e.message : "Recheck failed. Please try again.");
    }
  };

  if (!lease) {
    return (
      <div>
        <PageHead title="Billing" sub="Expected schedules and invoices" />
        <Empty title="No leases yet" action={<Button onClick={() => go("leases")}>Add a lease</Button>}>
          Billing compares confirmed lease terms with your invoices. Add a lease with confirmed rent and area terms first.
        </Empty>
      </div>
    );
  }

  const leaseInvoices = store.invoices.filter((i) => i.leaseUid === lease.uid).sort((a, b) => a.month < b.month ? 1 : -1);
  const leaseUsage = store.usage.filter((u) => u.leaseUid === lease.uid).sort((a, b) => (a.month < b.month ? 1 : -1));
  const usageLabels = Array.from(new Set(terms.filter((t) => t.kind === "charge" && isUsageCharge(t.label)).map((t) => t.label)));
  const addUsage = () => {
    const label = usageLabels.includes(usage.label) ? usage.label : usage.label.trim() || usageLabels[0] || "";
    if (!usage.month || !label || !(Number(usage.quantity) > 0)) { fail("Month, charge and a quantity above zero are required."); return; }
    const rec: UsageRecord = { uid: uid(), leaseUid: lease.uid, month: usage.month, chargeLabel: label, quantity: Number(usage.quantity), unit: usage.unit.trim() };
    act.set({ usage: [...store.usage, rec] });
    act.log("Added usage record", `${lease.tenantName} · ${fmtMonth(rec.month)} · ${rec.chargeLabel} · ${rec.quantity}${rec.unit ? ` ${rec.unit}` : ""}`);
    setErr(""); setMsg(`Usage record added for ${fmtMonth(rec.month)}. Press Recheck billing (top right) to include it.`);
    setUsage({ ...usage, quantity: "" });
  };
  const onInvoicePdf = async (file: File | undefined) => {
    if (!file) return;
    setInvPdfBusy(true); setMsg("");
    try {
      await uploadInvoicePdf(file, lease.uid);
      setMsg(`Invoice PDF "${file.name}" uploaded and being read. When reading finishes, the parsed amounts appear here for review — check them, then add the invoice.`);
      await act.refresh();
    } catch (e) {
      fail(e instanceof ApiError ? e.message : "Invoice upload failed. Please try again.");
    } finally {
      setInvPdfBusy(false);
      if (invFileRef.current) invFileRef.current.value = "";
    }
  };
  const parsedDrafts = store.docs.flatMap((d) => {
    if (d.leaseUid !== lease.uid || d.kind !== "Invoice" || !d.jobNote) return [];
    try {
      const parsed = JSON.parse(d.jobNote) as { draft?: { number?: string; month?: string; rentPaise?: number; camPaise?: number; otherPaise?: number; gstPct?: number; confidence?: number } | null };
      const dr = parsed.draft;
      if (!dr || !dr.number || leaseInvoices.some((i) => i.number === dr.number)) return [];
      return [{ docName: d.name, draft: dr }];
    } catch { return []; }
  });
  const leaseFindings = store.findings.filter((f) => f.leaseUid === lease.uid);

  return (
    <div>
      <PageHead title="Billing & expected schedules"
        sub="What each month should cost, from confirmed terms. Enter invoices to compare"
        right={<Button className="no-print" disabled={!canPrepareBilling(me)} onClick={generate}>Recheck billing</Button>} />
      {msg && <div className="notice notice-green">{msg}</div>}
      {err && <div className="notice notice-red">{err}</div>}
      {store.sync.state === "failed" && <div className="notice notice-red">Accounting connection failed (last sync {store.sync.lastSyncAt ?? "never"}) — generating new findings is paused. You can still enter invoices.</div>}
      {!canPrepareBilling(me) && <div className="notice">Billing Team or Finance Head only. You can read the schedule.</div>}

      <div className="flex items-center gap-2.5 flex-wrap" style={{ marginBottom: 16 }}>
        {store.leases.map((l) => <button key={l.uid} className={`inline-flex items-center rounded-lg border border-input bg-card px-3.5 py-1.5 text-sm font-semibold${l.uid === lease.uid ? " bg-primary text-primary-foreground border-primary" : ""}`} onClick={() => setLeaseUid(l.uid)}>{l.tenantName} · {l.unit}</button>)}
      </div>

      {!hasBase ? (
        <div className="notice">
          <strong>No schedule yet for {lease.tenantName}.</strong> Add rent and area under Leases &amp; terms, and get them confirmed. Only confirmed terms are used.{" "}
          <Button variant="outline" size="sm" onClick={() => go("leases")}>Enter terms</Button>
        </div>
      ) : (
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ marginBottom: 16 }}>
          <table className="table">
            <thead><tr><th>Month</th><th className="text-right">Expected rent</th><th className="text-right">Expected CAM</th><th className="text-right">Expected other charges</th><th className="text-right">Expected total</th><th className="text-right">Invoiced total</th><th className="text-right">Variance</th></tr></thead>
            <tbody>
              {schedule.filter((r) => r.month <= (leaseInvoices[0]?.month ?? lease.endMonth)).slice(0, 36).map((r) => {
                const iv = invFor(r.month);
                const invoiced = iv ? invoiceTotalExclGst(iv) : 0;
                const usageEx = usageChargeTotal(r.month);
                return (
                  <tr key={r.month}>
                    <td>{fmtMonth(r.month)}{r.rentFree && <Badge variant="neutral" style={{ marginLeft: 6 }}>Rent-free (rent)</Badge>}{r.increased && <Badge variant="ok" style={{ marginLeft: 6 }}>Increased</Badge>}</td>
                    <td className="text-right font-mono tabular-nums">{inr(r.rent)}</td>
                    <td className="text-right font-mono tabular-nums">{inr(r.cam)}</td>
                    <td className="text-right font-mono tabular-nums">{inr(Math.max(0, r.charges - usageEx))}{usageEx > 0 && <div className="text-xs text-muted-foreground">+ {inr(usageEx)} usage-based, unchecked</div>}</td>
                    <td className="text-right font-mono tabular-nums"><strong>{inr(r.totalExclGst - usageEx)}</strong></td>
                    <td className="text-right font-mono tabular-nums">{iv ? inr(invoiced) : "—"}</td>
                    <td className="text-right font-mono tabular-nums" style={{ color: r.totalExclGst - usageEx === invoiced ? "inherit" : "var(--red)", fontWeight: 600 }}>
                      {iv ? inr(r.totalExclGst - usageEx - invoiced) : "no invoice"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!hasUsageDoc && leaseUsage.length === 0 && terms.some((t) => t.kind === "charge" && isUsageCharge(t.label)) && (
        <div className="notice"><strong>Usage charges excluded</strong> for {lease.tenantName} — no usage records yet. Add records below, or upload a usage document from Documents.</div>
      )}
      {parsedDrafts.map(({ docName, draft }) => (
        <div key={docName} className="notice notice-green">
          <strong>Parsed invoice awaiting review</strong> — from {docName}: {draft.number}, {draft.month ? fmtMonth(draft.month) : ""} · rent {inr((draft.rentPaise ?? 0) / 100)} · CAM {inr((draft.camPaise ?? 0) / 100)} · other {inr((draft.otherPaise ?? 0) / 100)} · GST {draft.gstPct ?? 0}%{draft.confidence != null ? ` · confidence ${Math.round(draft.confidence * 100)}%` : ""}.{" "}
          <Button variant="outline" size="sm" disabled={!canPrepareBilling(me)} onClick={() => setInv({ ...inv, number: draft.number ?? "", month: draft.month ?? inv.month, rent: String((draft.rentPaise ?? 0) / 100), cam: String((draft.camPaise ?? 0) / 100), other: String((draft.otherPaise ?? 0) / 100), gst: String(draft.gstPct ?? inv.gst) })}>Fill invoice form</Button>
        </div>
      ))}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Enter an invoice</h3>
          <div className="grid gap-4 md:grid-cols-2" style={{ marginTop: 10, gap: 10 }}>
            <Field label="Invoice number"><Input value={inv.number} onChange={(e) => setInv({ ...inv, number: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Month"><Input type="month" value={inv.month} onChange={(e) => setInv({ ...inv, month: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Rent amount (before GST)"><Input className="font-mono tabular-nums" type="number" min={0} value={inv.rent} onChange={(e) => setInv({ ...inv, rent: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="CAM amount"><Input className="font-mono tabular-nums" type="number" min={0} value={inv.cam} onChange={(e) => setInv({ ...inv, cam: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Other charges"><Input className="font-mono tabular-nums" type="number" min={0} value={inv.other} onChange={(e) => setInv({ ...inv, other: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="GST %"><Input className="font-mono tabular-nums" type="number" min={0} value={inv.gst} onChange={(e) => setInv({ ...inv, gst: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Late interest charged (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={inv.interest} onChange={(e) => setInv({ ...inv, interest: e.target.value })} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Status"><Select value={inv.status} onChange={(e) => setInv({ ...inv, status: e.target.value as Invoice["status"] })} disabled={!canPrepareBilling(me)}>
              <option value="issued">Issued</option><option value="cancelled">Cancelled</option><option value="credited">Credited</option>
            </Select></Field>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Button size="sm" disabled={!canPrepareBilling(me)} onClick={addInvoice}>Add invoice for {lease.tenantName}</Button>
            <input ref={invFileRef} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => void onInvoicePdf(e.target.files?.[0])} aria-label="Upload invoice PDF" />
            <Button variant="outline" size="sm" disabled={!canPrepareBilling(me) || invPdfBusy} onClick={() => invFileRef.current?.click()}>{invPdfBusy ? "Uploading…" : "Upload invoice PDF"}</Button>
          </div>
          <p className="text-xs text-muted-foreground" style={{ marginTop: 10 }}>Due dates use the confirmed due day from the lease. Cancelled or credited invoices are left out when we recheck.</p>
        </div>

        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Invoices — {lease.tenantName}</h3>
          {leaseInvoices.length === 0 ? (
            <p className="text-muted-foreground" style={{ marginTop: 8 }}>No invoices entered for this lease yet. Gaps appear here after you enter invoices and press Recheck billing</p>
          ) : (
            <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none" }}><table className="table">
              <thead><tr><th>Invoice</th><th className="text-right">Total excl. GST</th><th className="text-right">Outstanding</th><th>Status</th><th></th></tr></thead>
              <tbody>{leaseInvoices.map((i) => (
                <tr key={i.uid}>
                  <td><strong>{i.number}</strong><div className="text-xs text-muted-foreground">{fmtMonth(i.month)} · rent {inr(i.rentAmount)} · CAM {inr(i.camAmount)} · other {inr(i.otherCharges)}</div></td>
                  <td className="text-right font-mono tabular-nums">{inr(invoiceTotalExclGst(i))}</td>
                  <td className="text-right font-mono tabular-nums">{i.status === "issued" ? inr(invoiceOutstanding(store, i)) : "—"}</td>
                  <td><Badge variant={i.status === "issued" ? "neutral" : "secondary"}>{i.status === "issued" ? "Issued" : i.status === "cancelled" ? "Cancelled" : "Credited"}</Badge></td>
                  <td>
                    <Select style={{ padding: "5px 7px", maxWidth: 130 }} value={i.status} disabled={!canPrepareBilling(me)}
                      onChange={(e) => { act.set({ invoices: store.invoices.map((x) => x.uid === i.uid ? { ...x, status: e.target.value as Invoice["status"] } : x) }); act.log(`Invoice ${i.number} marked ${e.target.value} — recheck billing to recalculate`, lease.tenantName); }}>
                      <option value="issued">Issued</option><option value="cancelled">Cancelled</option><option value="credited">Credited</option>
                    </Select>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
          <h3 style={{ marginTop: 20 }}>Findings on this lease ({leaseFindings.length})</h3>
          {leaseFindings.length === 0 ? (
            <p className="text-xs text-muted-foreground">No gaps found yet. Once invoices are entered, this shows what was checked — and what could not be checked.</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
              {leaseFindings.map((f) => (
                <div key={f.uid} className="flex items-center justify-between gap-3" style={{ borderBottom: "1px solid var(--line)", paddingBottom: 8 }}>
                  <span style={{ fontSize: 14 }}><strong>{f.title}</strong><div className="text-xs text-muted-foreground">{f.periodLabel} · {f.state}</div></span>
                  <span className="flex items-center gap-2.5"><span className="font-mono tabular-nums">{f.amount == null ? "—" : inr(f.amount)}</span>
                    <Button variant="outline" size="sm" onClick={() => openFinding(f.uid)}>Proof</Button></span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-4 rounded-xl border bg-card p-5 text-card-foreground">
        <h3>Usage records — {lease.tenantName}</h3>
        <p className="text-sm text-muted-foreground" style={{ marginTop: 4 }}>
          Metered charges (power, HVAC and similar) are checked from these records. A month without a record stays unchecked for that charge.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Month"><Input type="month" value={usage.month} onChange={(e) => setUsage({ ...usage, month: e.target.value })} disabled={!canPrepareBilling(me)} /></Field>
          <Field label="Charge">
            {usageLabels.length ? (
              <Select value={usage.label} onChange={(e) => setUsage({ ...usage, label: e.target.value })} disabled={!canPrepareBilling(me)}>
                {usageLabels.map((l) => <option key={l} value={l}>{l}</option>)}
              </Select>
            ) : (
              <Input value={usage.label} onChange={(e) => setUsage({ ...usage, label: e.target.value })} placeholder="e.g. Power charges" disabled={!canPrepareBilling(me)} />
            )}
          </Field>
          <Field label="Quantity"><Input type="number" min={0} value={usage.quantity} onChange={(e) => setUsage({ ...usage, quantity: e.target.value })} disabled={!canPrepareBilling(me)} /></Field>
          <Field label="Unit"><Input value={usage.unit} onChange={(e) => setUsage({ ...usage, unit: e.target.value })} placeholder="kWh" disabled={!canPrepareBilling(me)} /></Field>
          <div className="flex items-end"><Button size="sm" disabled={!canPrepareBilling(me)} onClick={addUsage}>Add usage record</Button></div>
        </div>
        {leaseUsage.length === 0 ? (
          <p className="text-sm text-muted-foreground" style={{ marginTop: 12 }}>No usage records for this lease yet.</p>
        ) : (
          <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ marginTop: 12, border: "none" }}><table className="table">
            <thead><tr><th>Month</th><th>Charge</th><th className="text-right">Quantity</th><th></th></tr></thead>
            <tbody>{leaseUsage.map((u) => (
              <tr key={u.uid}>
                <td>{fmtMonth(u.month)}</td><td>{u.chargeLabel}</td>
                <td className="text-right font-mono tabular-nums">{u.quantity}{u.unit ? ` ${u.unit}` : ""}</td>
                <td><Button variant="ghost" size="sm" disabled={!canPrepareBilling(me)} onClick={() => { act.set({ usage: store.usage.filter((x) => x.uid !== u.uid) }); act.log("Removed usage record", `${lease.tenantName} · ${fmtMonth(u.month)} · ${u.chargeLabel}`); }}>Remove</Button></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
