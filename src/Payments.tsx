import {useState} from "react";
import {allocatedFor, canApprove, canPrepareBilling, inr, inrShort, invoiceOutstanding, invoiceTotalExclGst, isOverdueCert, isValidPAN, isViewer, tdsFlags, todayLabel, uid, type Actions, type Payment, type Store, type TdsRecord, type TeamMember, } from "./data";
import {Empty, Field, Modal, PageHead, Stat, ViewerBlock, useSubmitGuard} from "./ui";
import type { Tab } from "./App";
import {ApiError, tdsApi} from "./api";
import {Button} from "./components/ui/button";
import {Badge} from "./components/ui/badge";
import {Input, Select} from "./components/ui/input";

interface P { store: Store; act: Actions; me: TeamMember; grantor: string; go: (t: Tab) => void }

const REASONS = ["Unexplained short payment", "TDS deduction", "Disputed amount", "Agreed adjustment", "Credit note", "Deposit set-off", "Payment timing difference"];
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

export function PaymentsScreen({ store, act, me, grantor, go }: P) {
  const [date, setDate] = useState(todayLabel() === "" ? "" : new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState(""); const [payer, setPayer] = useState(""); const [reference, setReference] = useState("");
  const [allocs, setAllocs] = useState<{ invoiceUid: string; amount: string }[]>([{ invoiceUid: "", amount: "" }]);
  const [err, setErr] = useState("");
  if (isViewer(me)) return <div><PageHead title="Payments" /><ViewerBlock what="payment records" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const issued = store.invoices.filter((i) => i.status === "issued");
  const allocSum = allocs.reduce((s, a) => s + (Number(a.amount) || 0), 0);
  const outstandingTotal = issued.reduce((s, i) => s + invoiceOutstanding(store, i), 0);
  const unexplainedTotal = issued.filter((i) => invoiceOutstanding(store, i) > 0 && i.shortReason === "Unexplained short payment")
    .reduce((s, i) => s + invoiceOutstanding(store, i), 0);
  const unmatchedTotal = store.payments.reduce((s, p) => s + Math.max(0, p.amount - p.allocations.reduce((a, x) => a + x.amount, 0)), 0);
  const mismatches = store.payments.flatMap((p) =>
    p.allocations.flatMap((a) => {
      const inv = store.invoices.find((i) => i.uid === a.invoiceUid);
      const lease = store.leases.find((l) => l.uid === inv?.leaseUid);
      if (!inv || !lease) return [];
      if (norm(p.payerName) === norm(lease.tenantName)) return [];
      if (store.tenantMaps.some((m) => norm(m.bankName) === norm(p.payerName) && m.leaseUid === lease.uid)) return [];
      return [{ payment: p, lease }];
    }));

  const saveReceipt = () => {
    const amt = Number(amount);
    if (!amt || amt <= 0) { setErr("Enter the receipt amount."); return; }
    if (!payer.trim()) { setErr("Enter the payer name exactly as it appears in the bank."); return; }
    const clean = allocs.filter((a) => a.invoiceUid && Number(a.amount) > 0)
      .map((a) => ({ invoiceUid: a.invoiceUid, amount: Number(a.amount) }));
    if (clean.reduce((s, a) => s + a.amount, 0) > amt) { setErr("Allocations exceed the receipt amount."); return; }
    const rec: Payment = { uid: uid(), date, amount: amt, payerName: payer.trim(), reference: reference.trim(), allocations: clean };
    act.set({ payments: [...store.payments, rec] });
    act.log("Recorded bank receipt", `${payer.trim()} · ${inr(amt)}`);
    setErr(""); setAmount(""); setPayer(""); setReference(""); setAllocs([{ invoiceUid: "", amount: "" }]);
  };

  const setInvoiceField = (id: string, patch: Partial<(typeof store.invoices)[number]>) =>
    act.set({ invoices: store.invoices.map((i) => (i.uid === id ? { ...i, ...patch } : i)) });

  const evidenceLabel = (reason: string, hasEvidence: boolean) =>
    reason === "TDS deduction"
      ? hasEvidence ? "TDS confirmed by evidence" : "Likely TDS — unconfirmed"
      : hasEvidence ? "Evidence attached" : reason === "Unexplained short payment" ? "Unexplained" : "No evidence yet";

  return (
    <div>
      <PageHead title="Payments & shortfalls"
        sub="Allocate receipts to invoices. Every shortfall gets a reason; TDS needs evidence" />
      {err && <div className="notice notice-red">{err}</div>}
      <div className="mb-4 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
        <Stat k="Outstanding on issued invoices" v={inrShort(outstandingTotal)} d="Total minus matched receipts" red={outstandingTotal > 0} />
        <Stat k="Unexplained shortfalls" v={inrShort(unexplainedTotal)} d="No reason recorded yet" red={unexplainedTotal > 0} />
        <Stat k="Unallocated receipts" v={inrShort(unmatchedTotal)} d="In the bank, not yet matched" red={unmatchedTotal > 0} />
      </div>

      {mismatches.length > 0 && (
        <div className="notice">
          <strong>Tenant name mismatch.</strong> Map each payer to its tenant once:
          <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
            {mismatches.map(({ payment, lease }) => (
              <div key={payment.uid + lease.uid} className="flex items-center justify-between gap-3">
                <span>“{payment.payerName}” → {lease.tenantName} ({lease.unit})</span>
                <Button variant="outline" size="sm" disabled={!canPrepareBilling(me)} onClick={() => {
                  act.set({ tenantMaps: [...store.tenantMaps, { uid: uid(), bankName: payment.payerName, leaseUid: lease.uid }] });
                  act.log("Mapped bank payer name to tenant", `${payment.payerName} → ${lease.tenantName}`);
                }}>Map once</Button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Record a bank receipt</h3>
          <div className="grid gap-4 md:grid-cols-2" style={{ marginTop: 10, gap: 10 }}>
            <Field label="Date received"><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Amount (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Payer name (as in bank)"><Input value={payer} onChange={(e) => setPayer(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
            <Field label="Bank reference"><Input value={reference} onChange={(e) => setReference(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
          </div>
          <div className="text-xs" style={{ fontWeight: 600, margin: "6px 0" }}>Match this receipt to invoices</div>
          {allocs.map((a, i) => (
            <div className="flex items-center gap-2.5" key={i} style={{ marginBottom: 8 }}>
              <Select value={a.invoiceUid} disabled={!canPrepareBilling(me)}
                onChange={(e) => setAllocs(allocs.map((x, j) => j === i ? { ...x, invoiceUid: e.target.value } : x))}>
                <option value="">Select invoice…</option>
                {issued.map((inv) => (
                  <option key={inv.uid} value={inv.uid}>{inv.number} · {store.leases.find((l) => l.uid === inv.leaseUid)?.tenantName} (outstanding {inr(invoiceOutstanding(store, inv))})</option>
                ))}
              </Select>
              <Input className="font-mono tabular-nums" style={{ maxWidth: 140 }} type="number" min={0} placeholder="₹" value={a.amount} disabled={!canPrepareBilling(me)}
                onChange={(e) => setAllocs(allocs.map((x, j) => j === i ? { ...x, amount: e.target.value } : x))}  />
              <Button variant="ghost" size="sm" disabled={allocs.length === 1} onClick={() => setAllocs(allocs.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <div className="flex items-center gap-2.5 flex-wrap">
            <Button variant="outline" size="sm" disabled={!canPrepareBilling(me)} onClick={() => setAllocs([...allocs, { invoiceUid: "", amount: "" }])}>Match to an invoice</Button>
            <span className="text-xs text-muted-foreground">Matched {inr(allocSum)} of {amount ? inr(Number(amount)) : "₹0"}{Number(amount) > 0 && allocSum < Number(amount) ? ` · ${inr(Number(amount) - allocSum)} still unmatched` : ""}</span>
          </div>
          <div style={{ marginTop: 12 }}>
            <Button size="sm" disabled={!canPrepareBilling(me)} onClick={saveReceipt}>Save receipt</Button>
            {!canPrepareBilling(me) && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Billing Team or Finance Head only.</span>}
          </div>
        </div>

        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Receipts recorded</h3>
          {store.payments.length === 0 ? (
            <p className="text-muted-foreground" style={{ marginTop: 8 }}>No receipts yet</p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 10 }}>
              {[...store.payments].reverse().map((p) => {
                const alloc = p.allocations.reduce((s, a) => s + a.amount, 0);
                return (
                  <div key={p.uid} style={{ borderBottom: "1px solid var(--line)", paddingBottom: 10 }}>
                    <div className="flex items-center justify-between gap-3">
                      <span><strong>{p.payerName}</strong> <span className="text-xs text-muted-foreground">{p.date}{p.reference ? ` · ${p.reference}` : ""}</span></span>
                      <span className="flex items-center gap-2.5"><span className="font-mono tabular-nums" style={{ fontWeight: 600 }}>{inr(p.amount)}</span>
                        {alloc < p.amount && <Badge variant="warn">{inr(p.amount - alloc)} unmatched</Badge>}
                        {canPrepareBilling(me) && <Button variant="ghost" size="sm" onClick={() => { act.set({ payments: store.payments.filter((x) => x.uid !== p.uid) }); act.log("Removed bank receipt", p.payerName); }}>Remove</Button>}
                      </span>
                    </div>
                    <div className="text-xs text-muted-foreground">
                      {p.allocations.length ? p.allocations.map((a) => `${store.invoices.find((i) => i.uid === a.invoiceUid)?.number ?? "invoice"}: ${inr(a.amount)}`).join(" · ") : "Not allocated yet"}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginTop: 16 }}>
        <h3>Shortfalls — why was less paid?</h3>
        <p className="text-xs text-muted-foreground">Attach evidence per classification. “Likely TDS” needs a certificate</p>
        {issued.filter((i) => invoiceOutstanding(store, i) > 0).length === 0 ? (
          <p className="text-muted-foreground" style={{ marginTop: 8 }}>No outstanding balances on entered invoices.</p>
        ) : (
          <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
            <thead><tr><th>Invoice</th><th className="text-right">Total</th><th className="text-right">Received</th><th className="text-right">Shortfall</th><th>Reason</th><th>Evidence</th></tr></thead>
            <tbody>
              {issued.filter((i) => invoiceOutstanding(store, i) > 0).map((inv) => {
                const lease = store.leases.find((l) => l.uid === inv.leaseUid);
                const hasEv = !!inv.evidenceDocUid;
                return (
                  <tr key={inv.uid}>
                    <td><strong>{lease?.tenantName}</strong><div className="text-xs text-muted-foreground">{inv.number} · {inv.month}</div></td>
                    <td className="text-right font-mono tabular-nums">{inr(invoiceTotalExclGst(inv))}</td>
                    <td className="text-right font-mono tabular-nums">{inr(allocatedFor(store, inv.uid))}</td>
                    <td className="text-right font-mono tabular-nums" style={{ fontWeight: 600, color: "var(--red)" }}>{inr(invoiceOutstanding(store, inv))}</td>
                    <td><Select style={{ padding: "6px 8px", maxWidth: 200 }} value={inv.shortReason} disabled={!canPrepareBilling(me)}
                      onChange={(e) => { setInvoiceField(inv.uid, { shortReason: e.target.value }); act.log(`Classified shortfall as ${e.target.value}`, inv.number); }}>
                      {REASONS.map((r) => <option key={r}>{r}</option>)}
                    </Select></td>
                    <td>
                      <Badge variant={hasEv ? "ok" : inv.shortReason === "TDS deduction" ? "warn" : "destructive"}>{evidenceLabel(inv.shortReason, hasEv)}</Badge>
                      <Select style={{ padding: "6px 8px", maxWidth: 200, marginTop: 6 }} value={inv.evidenceDocUid ?? ""} disabled={!canPrepareBilling(me)}
                        onChange={(e) => { setInvoiceField(inv.uid, { evidenceDocUid: e.target.value || null }); if (e.target.value) act.log("Attached shortfall evidence", inv.number); }}>
                        <option value="">Attach evidence document…</option>
                        {store.docs.map((d) => <option key={d.uid} value={d.uid}>{d.name}</option>)}
                      </Select>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}

/* ---------------- Tax deductions (TDS) ---------------- */

export function TdsScreen({ store, act, me, grantor, go }: P) {
  const [leaseUid, setLeaseUid] = useState("");
  const [period, setPeriod] = useState(""); const [form, setForm] = useState("Form 132 certificate");
  const [base, setBase] = useState(""); const [rate, setRate] = useState("10");
  const [deducted, setDeducted] = useState(""); const [certStatus, setCertStatus] = useState<TdsRecord["certificateStatus"]>("missing");
  const [certDate, setCertDate] = useState(""); const [deadline, setDeadline] = useState(""); const [pan, setPan] = useState("");
  const [err, setErr] = useState(""); const [draftUid, setDraftUid] = useState<string | null>(null);
  const guard = useSubmitGuard();
  const [remindMsg, setRemindMsg] = useState("");
  if (isViewer(me)) return <div><PageHead title="Tax deductions" /><ViewerBlock what="tax records" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const lease = store.leases.find((l) => l.uid === leaseUid);
  const invoiceBase = lease ? store.invoices.filter((i) => i.leaseUid === lease.uid && i.status === "issued").reduce((s, i) => s + invoiceTotalExclGst(i), 0) : 0;
  const expTotal = store.tds.reduce((s, t) => s + tdsFlags(store, t).expected, 0);
  const dedTotal = store.tds.reduce((s, t) => s + t.deducted, 0);
  const exposure = store.tds.reduce((s, t) => s + Math.max(0, tdsFlags(store, t).diff), 0);
  const missingByTenant = Array.from(new Map(store.tds.filter((t) => t.certificateStatus === "missing")
    .reduce((acc, t) => acc.set(t.tenantName, (acc.get(t.tenantName) ?? 0) + 1), new Map<string, number>())).entries());
  const draft = store.tds.find((t) => t.uid === draftUid) ?? null;

  const create = () => {
    if (!guard()) return;
    const tenantName = lease?.tenantName ?? "";
    if (!tenantName && !pan) { setErr("Choose a lease or enter the tenant and PAN."); return; }
    if (!period.trim() || !base) { setErr("Period and invoice base (before GST) are required."); return; }
    const effPan = (pan || lease?.tenantPan || "").trim();
    if (effPan && !isValidPAN(effPan)) { setErr("PAN format looks wrong — 10 characters, like ABCDE1234F."); return; }
    const rec: TdsRecord = {
      uid: uid(), tenantName, pan: (pan || lease?.tenantPan || "").toUpperCase(), periodLabel: period.trim(), form,
      baseExclGst: Number(base), ratePct: Number(rate) || 0, deducted: Number(deducted) || 0,
      certificateStatus: certStatus, certificateDate: certDate, filingDeadline: deadline,
      reminderState: "none",
    };
    act.set({ tds: [...store.tds, rec] });
    act.log("Recorded tax deduction", `${tenantName} · ${period.trim()}`);
    setErr(""); setPeriod(""); setBase(""); setDeducted(""); setCertDate(""); setDeadline("");
  };

  const reminderFor = (tdsUid: string) =>
    store.reminders.find((r) => r.tdsUid === tdsUid && r.status !== "sent") ??
    store.reminders.find((r) => r.tdsUid === tdsUid);
  const failMsg = (e: unknown) =>
    e instanceof ApiError
      ? e.grantor
        ? `${e.message} Ask ${e.grantor} (Finance Head) for access.`
        : e.message
      : "The reminder step failed. Please try again.";
  const draftReminder = async (tdsUid: string) => {
    try {
      await tdsApi.draftReminder(tdsUid);
      await act.refresh();
      setDraftUid(tdsUid);
    } catch (e) { setRemindMsg(failMsg(e)); }
  };
  const approveReminder = async (tdsUid: string) => {
    const r = reminderFor(tdsUid);
    if (!r) return;
    try {
      await tdsApi.approveReminder(r.uid);
      await act.refresh();
      setDraftUid(null);
    } catch (e) { setRemindMsg(failMsg(e)); }
  };
  const sendReminder = async (tdsUid: string) => {
    const r = reminderFor(tdsUid);
    if (!r) return;
    try {
      const res = await tdsApi.sendReminder(r.uid);
      setRemindMsg(res.sent ? "Reminder sent." : res.detail);
      await act.refresh();
    } catch (e) { setRemindMsg(failMsg(e)); }
  };

  return (
    <div>
      <PageHead title="Tax deductions"
        sub="Deductions matched to invoice bases before GST. No returns filed, no tax advice" />
      <div className="mb-4 grid gap-3.5 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
        <Stat k="Expected deductions" v={inrShort(expTotal)} d="Rate × invoice base before GST" />
        <Stat k="Deducted recorded" v={inrShort(dedTotal)} d={expTotal ? `${((dedTotal / expTotal) * 100).toFixed(1)}% of expected` : "Add a record below"} />
        <Stat k="Credit at risk" v={inrShort(exposure)} d="Short or missing vs expected" red={exposure > 0} />
        <Stat k="Certificates missing" v={String(missingByTenant.reduce((s, [, n]) => s + n, 0))} d={missingByTenant.map(([t, n]) => `${t}: ${n}`).join(" · ") || "None missing"} />
      </div>
      <div className="notice">
        Overdue = filing deadline + 15 days. Drafts are prepared here; nothing is sent without Finance Head approval.
      </div>
      {remindMsg && <div className="notice" style={{ marginBottom: 16 }}>{remindMsg}</div>}

      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>Record a deduction</h3>
        <div className="grid gap-4 lg:grid-cols-3" style={{ marginTop: 10 }}>
          <Field label="Lease / tenant"><Select value={leaseUid} onChange={(e) => { setLeaseUid(e.target.value); const l = store.leases.find((x) => x.uid === e.target.value); if (l) setPan(l.tenantPan || ""); }} disabled={!canPrepareBilling(me)}>
            <option value="">Choose a lease…</option>{store.leases.map((l) => <option key={l.uid} value={l.uid}>{l.tenantName}</option>)}
          </Select></Field>
          <Field label="Tenant PAN"><Input value={pan} onChange={(e) => setPan(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
          <Field label="Period"><Input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="e.g. Apr – Sep 2026" disabled={!canPrepareBilling(me)}  /></Field>
          <Field label="Form / statement"><Select value={form} onChange={(e) => setForm(e.target.value)} disabled={!canPrepareBilling(me)}>
            <option>Form 132 certificate</option><option>Form 131 certificate</option><option>Form 168 statement</option><option>Form 26AS (older period)</option><option>Form 16A (older period)</option>
          </Select></Field>
          <Field label="Invoice base before GST (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={base} onChange={(e) => setBase(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
          <Field label="Deduction rate (%)"><Input className="font-mono tabular-nums" type="number" min={0} value={rate} onChange={(e) => setRate(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
          <Field label="Actually deducted (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={deducted} onChange={(e) => setDeducted(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
          <Field label="Certificate status"><Select value={certStatus} onChange={(e) => setCertStatus(e.target.value as TdsRecord["certificateStatus"])} disabled={!canPrepareBilling(me)}>
            <option value="missing">Missing</option><option value="received">Received</option><option value="matched-26as">Matched on 26AS</option>
          </Select></Field>
          <Field label="Certificate date"><Input type="date" value={certDate} onChange={(e) => setCertDate(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
          <Field label="Filing deadline"><Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} disabled={!canPrepareBilling(me)}  /></Field>
        </div>
        {lease && invoiceBase > 0 && (
          <p className="text-xs text-muted-foreground">Entered invoices for {lease.tenantName} total {inr(invoiceBase)} before GST.{" "}
            <Button variant="outline" size="sm" disabled={!canPrepareBilling(me)} onClick={() => setBase(String(invoiceBase))}>Use invoice total as base</Button></p>
        )}
        {err && <div className="notice notice-red">{err}</div>}
        <Button size="sm" disabled={!canPrepareBilling(me)} onClick={create}>Add deduction record</Button>
      </div>

      {store.tds.length === 0 ? (
        <Empty title="No deduction records yet">Record the rent base, tax rate and amount deducted. We flag missing certificates, short deductions and wrong PANs</Empty>
      ) : (
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card"><table className="table">
          <thead><tr><th>Tenant · PAN</th><th>Period · form</th><th className="text-right">Base excl. GST</th><th className="text-right">Expected</th><th className="text-right">Deducted</th><th>Flags</th><th>Reminder</th></tr></thead>
          <tbody>{store.tds.map((t) => {
            const f = tdsFlags(store, t);
            const overdue = isOverdueCert(store, t);
            return (
              <tr key={t.uid}>
                <td><strong>{t.tenantName}</strong><div className="text-xs text-muted-foreground font-mono tabular-nums">PAN {t.pan || "—"}</div></td>
                <td>{t.periodLabel}<div className="text-xs text-muted-foreground">{t.form}{t.filingDeadline ? ` · filed by ${t.filingDeadline}` : ""}</div></td>
                <td className="text-right font-mono tabular-nums">{inr(t.baseExclGst)}</td>
                <td className="text-right font-mono tabular-nums">{inr(f.expected)}</td>
                <td className="text-right font-mono tabular-nums" style={{ color: f.diff > 0 ? "var(--red)" : "inherit", fontWeight: f.diff > 0 ? 600 : 400 }}>{inr(t.deducted)}{f.diff > 0 && <div className="text-xs">short {inr(f.diff)}</div>}</td>
                <td><div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
                  {f.flags.map((fl) => <Badge key={fl} variant={fl === "Matched" ? "ok" : fl === "Short deduction" ? "warn" : "destructive"}>{fl}</Badge>)}
                  {overdue && <Badge variant="destructive">Overdue (deadline + 15 days)</Badge>}
                  <Badge variant={t.certificateStatus === "missing" ? "destructive" : "ok"}>{t.certificateStatus === "missing" ? "Certificate missing" : t.certificateStatus === "matched-26as" ? "26AS matched" : `Certificate ${t.certificateDate || "received"}`}</Badge>
                </div></td>
                <td>
                  <Badge variant={t.reminderState === "sent" || t.reminderState === "none" ? "ok" : t.reminderState === "approved" ? "ember" : "warn"}>
                    {t.reminderState === "draft" ? "Draft ready" : t.reminderState === "approved" ? "Approved to send" : t.reminderState === "sent" ? "Sent" : t.reminderState === "not-due" ? "Not due" : "—"}
                  </Badge>
                  <div className="flex items-center gap-2.5 flex-wrap" style={{ marginTop: 6 }}>
                    {t.reminderState === "draft" && (
                      <>
                        <Button variant="outline" size="sm" onClick={() => setDraftUid(t.uid)}>View draft</Button>
                        <Button size="sm" disabled={!canApprove(me)} onClick={() => void approveReminder(t.uid)} title={canApprove(me) ? "" : "Finance Head approves reminders"}>Approve send</Button>
                      </>
                    )}
                    {t.reminderState === "approved" && <Button size="sm" disabled={!canApprove(me)} onClick={() => void sendReminder(t.uid)} title={canApprove(me) ? "" : "Finance Head sends reminders"}>Send reminder</Button>}
                    {t.certificateStatus === "missing" && t.reminderState === "none" && (
                      <Button variant="outline" size="sm" disabled={!canPrepareBilling(me)} onClick={() => void draftReminder(t.uid)}>Draft reminder</Button>
                    )}
                  </div>
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}

      {draft && (
        <Modal title={`Reminder draft — ${draft.tenantName}`} onClose={() => setDraftUid(null)}>
          <pre style={{ fontSize: 13, whiteSpace: "pre-wrap", fontFamily: "var(--sans)", margin: 0 }}>
            {reminderFor(draft.uid)?.draftText ?? "No draft yet. Create one from the table."}
          </pre>
          <div className="flex items-center gap-2.5 no-print" style={{ marginTop: 16 }}>
            {reminderFor(draft.uid)?.status === "draft" ? (
              <Button size="sm" disabled={!canApprove(me)} onClick={() => void approveReminder(draft.uid)}>
                Approve to send{canApprove(me) ? "" : " (Finance Head only)"}
              </Button>
            ) : (
              <Button size="sm" disabled={!canApprove(me)} onClick={() => void sendReminder(draft.uid)}>
                Send reminder{canApprove(me) ? "" : " (Finance Head only)"}
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={() => setDraftUid(null)}>Close</Button>
          </div>
          <p className="text-xs text-muted-foreground">The draft is prepared by the system and stored with its approval history. Sending uses the server mailer; if it is not configured, the reminder stays approved and the reason is shown.</p>
        </Modal>
      )}
    </div>
  );
}

