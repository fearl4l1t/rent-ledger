import {useState} from "react";
import {} from "./motion";
import {canApprove, canConfirm, canPrepareBilling, inr, isViewer, todayLabel, uid, type Actions, type Finding, type FindingState, type Store, type TeamMember, } from "./data";
import {CalcBox, Empty, Field, PageHead, StateBadge, ViewerBlock, useSubmitGuard} from "./ui";
import type { Tab } from "./App";
import {ApiError, downloadProof} from "./api";
import {Button} from "./components/ui/button";
import {Input, Select} from "./components/ui/input";
import {Badge} from "./components/ui/badge";
import {Check, X} from "lucide-react";
import {Sheet, SheetContent, SheetTitle} from "./components/ui/sheet";

interface P { store: Store; act: Actions; me: TeamMember; grantor: string; go: (t: Tab) => void }

function patchFinding(store: Store, act: Actions, id: string, fn: (f: Finding) => Finding) {
  act.set({ findings: store.findings.map((f) => (f.uid === id ? fn(f) : f)) });
}
function transition(store: Store, act: Actions, me: TeamMember, f: Finding, to: FindingState, event: string) {
  patchFinding(store, act, f.uid, (x) => ({ ...x, state: to, history: [...x.history, { date: todayLabel(), event, by: me.name }] }));
  act.log(`${event}`, `${f.title} → ${to}`);
}

export function FindingDrawer({ f, store, act, me, onClose }: { f: Finding; store: Store; act: Actions; me: TeamMember; onClose: () => void }) {
  const [note, setNote] = useState("");
  const [outcome, setOutcome] = useState<FindingState | null>(null);
  const [reason, setReason] = useState("");
  const [attachDoc, setAttachDoc] = useState("");
  const [suppInv, setSuppInv] = useState("");
  const approveBlocked = !f.clauseText || f.calcSteps.length === 0;
  const terminal = ["Received", "Rejected", "Written off"].includes(f.state);
  const canSend = canApprove(me) && ["Approved", "Billed", "Partly received"].includes(f.state);
  const lease = store.leases.find((l) => l.uid === f.leaseUid);
  const invoiceNums = f.invoiceUids.map((id) => store.invoices.find((i) => i.uid === id)?.number).filter(Boolean) as string[];
  const linkedReceipts = store.payments.filter((p) => p.allocations.some((a) => f.invoiceUids.includes(a.invoiceUid)));
  const linkedDocs = store.docs.filter((d) => d.findingUid === f.uid);

  const doOutcome = () => {
    if (!outcome) return;
    patchFinding(store, act, f.uid, (x) => ({
      ...x, state: outcome, outcomeReason: reason.trim(),
      history: [...x.history, { date: todayLabel(), event: `${outcome} — ${reason.trim()}`, by: me.name }],
    }));
    act.log(`${outcome} finding: ${reason.trim()}`, f.title);
    setOutcome(null); setReason("");
  };

  return (
    <Sheet open onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto p-6 sm:max-w-[640px]">
        <div>
          <div className="text-xs text-muted-foreground">{f.type}{lease ? ` · ${lease.tenantName}` : ""}</div>
          <SheetTitle className="mt-1 text-2xl">{f.title}</SheetTitle>
          <div className="mt-2 flex flex-wrap gap-2">
            <StateBadge state={f.state} />
            {f.sentAt && <Badge variant="ok">Shared with tenant {f.sentAt}</Badge>}
            {f.markedWrong && <Badge variant="destructive">Marked wrong claim — reviewed</Badge>}
            {f.timeBarredAmount != null && f.timeBarredAmount > 0 && (
              <Badge variant="destructive">{f.amount != null && f.timeBarredAmount >= f.amount ? "Over 3 years old" : "Partly over 3 years old"}</Badge>
            )}
          </div>
        </div>

        <dl className="kv" style={{ margin: "20px 0" }}>
          <dt>Period</dt><dd>{f.periodLabel}</dd>
          <dt>Amount at stake</dt><dd className="font-mono tabular-nums" style={{ fontWeight: 600, fontSize: 16 }}>{f.amount == null ? "Not yet quantified" : inr(f.amount)}</dd>
          {lease && <><dt>Tenant</dt><dd>{lease.tenantName}</dd><dt>Unit</dt><dd>{lease.unit}</dd></>}
          {f.outcomeReason && <><dt>Reason recorded</dt><dd>{f.outcomeReason}</dd></>}
        </dl>

        {f.clauseText ? (
          <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
            <div className="text-xs font-medium" style={{ color: "var(--muted)" }}>Supporting clause</div>
            <div style={{ marginTop: 4 }}>{f.clauseText}</div>
            <div className="text-xs text-muted-foreground">{f.clauseRef}</div>
          </div>
        ) : (
          <div className="notice notice-red"><strong>No clause attached.</strong> A finding cannot be approved without its supporting clause and calculation.</div>
        )}
        {f.timeBarredAmount != null && f.timeBarredAmount > 0 && (
          <div className="notice notice-red" style={{ marginBottom: 16 }}>
            <strong>{inr(f.timeBarredAmount)} of this finding covers months more than 3 years old.</strong>{" "}
            Those months may no longer be recoverable. Get legal review before claiming them.
          </div>
        )}
        {f.usageNote && <div className="notice">{f.usageNote}</div>}

        <h3 style={{ fontSize: 18, margin: "20px 0 8px" }}>The maths, step by step</h3>
        {f.calcSteps.length ? <CalcBox lines={f.calcSteps} /> : <p className="text-xs text-muted-foreground">No calculation recorded — approval is blocked until one is added.</p>}
        <p className="text-xs text-muted-foreground" style={{ marginTop: 8 }}>Invoices: {invoiceNums.length ? invoiceNums.join(" · ") : "none linked"}</p>
        {f.ruleVersion && <p className="text-xs text-muted-foreground" style={{ marginTop: 4 }}>Calculation rules version {f.ruleVersion}.</p>}
        {linkedReceipts.length > 0 && (
          <p className="text-xs text-muted-foreground" style={{ marginTop: 4 }}>
            Bank receipts: {linkedReceipts.map((p) => `${p.date} · ${inr(p.amount)}${p.reference ? ` · ref ${p.reference}` : ""}`).join(" · ")}
          </p>
        )}

        <h3 style={{ fontSize: 18, margin: "20px 0 8px" }}>Documents</h3>
        {linkedDocs.length === 0 ? <p className="text-xs text-muted-foreground">None attached yet</p> : linkedDocs.map((d) => (
          <div key={d.uid} className="flex items-center gap-2.5" style={{ marginBottom: 6 }}><span>{d.name}</span><span className="text-xs text-muted-foreground">{d.kind} · {d.uploadedOn}</span>
            <Button variant="ghost" size="sm" onClick={() => { act.set({ docs: store.docs.map((x) => x.uid === d.uid ? { ...x, findingUid: null } : x) }); act.log("Detached document from finding", d.name); }}>Remove</Button></div>
        ))}
        <div className="flex items-center gap-2.5" style={{ marginTop: 8 }}>
          <Select style={{ maxWidth: 280 }} value={attachDoc} onChange={(e) => setAttachDoc(e.target.value)}>
            <option value="">Attach a document…</option>
            {store.docs.filter((d) => !d.findingUid).map((d) => <option key={d.uid} value={d.uid}>{d.name}</option>)}
          </Select>
          <Button variant="outline" size="sm" disabled={!attachDoc} onClick={() => {
            act.set({ docs: store.docs.map((x) => x.uid === attachDoc ? { ...x, findingUid: f.uid } : x) });
            act.log("Attached document to finding", f.title); setAttachDoc("");
          }}>Attach</Button>
        </div>

        <h3 style={{ fontSize: 18, margin: "20px 0 8px" }}>Actions</h3>
        {terminal ? (
          <p className="text-xs text-muted-foreground">This finding is closed ({f.state}). Its timeline below is the permanent record.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="flex items-center gap-2.5 flex-wrap">
              {f.state === "Detected" && <Button size="sm" disabled={!canConfirm(me)} onClick={() => transition(store, act, me, f, "In review", "Moved to In review")}>Start review</Button>}
              {f.state === "In review" && <Button size="sm" disabled={!canConfirm(me)} onClick={() => transition(store, act, me, f, "Confirmed", "Confirmed after clause check")}>Confirm finding</Button>}
              {f.state === "Confirmed" && (
                <Button size="sm" disabled={!canApprove(me) || approveBlocked}
                  onClick={() => transition(store, act, me, f, "Approved", "Approved")}
                  title={approveBlocked ? "Needs clause + calculation" : canApprove(me) ? "" : "Finance Head only"}>
                  Approve{approveBlocked ? " (blocked — no clause)" : ""}
                </Button>
              )}
              {f.state === "Approved" && (
                <div className="flex items-center gap-2.5 flex-wrap">
                  <Select style={{ maxWidth: 300 }} value={suppInv} onChange={(e) => setSuppInv(e.target.value)}>
                    <option value="">Link the supplementary invoice…</option>
                    {store.invoices.filter((i) => i.status === "issued" && (!f.leaseUid || i.leaseUid === f.leaseUid) && !f.invoiceUids.includes(i.uid)).map((i) => (
                      <option key={i.uid} value={i.uid}>{i.number} · {i.month}</option>
                    ))}
                  </Select>
                  <Button size="sm" disabled={!canPrepareBilling(me) || !suppInv} onClick={() => {
                    const inv = store.invoices.find((i) => i.uid === suppInv);
                    patchFinding(store, act, f.uid, (x) => ({
                      ...x, state: "Billed" as FindingState,
                      invoiceUids: [...x.invoiceUids, suppInv],
                      history: [...x.history, { date: todayLabel(), event: `Supplementary invoice ${inv?.number ?? ""} linked — Billed`, by: me.name }],
                    }));
                    act.log("Linked supplementary invoice", `${f.title} → Billed`);
                    setSuppInv("");
                  }}>Link invoice · mark billed</Button>
                </div>
              )}
              {f.state === "Billed" && (
                <>
                  <Button variant="outline" size="sm" disabled={!canPrepareBilling(me)} onClick={() => transition(store, act, me, f, "Partly received", "Part payment received")}>Mark partly received</Button>
                  <Button size="sm" disabled={!canPrepareBilling(me)} onClick={() => transition(store, act, me, f, "Received", "Received in bank")}>Mark received in bank</Button>
                </>
              )}
              {f.state === "Partly received" && <Button size="sm" disabled={!canPrepareBilling(me)} onClick={() => transition(store, act, me, f, "Received", "Balance received in bank")}>Mark balance received</Button>}
            </div>
            {!canConfirm(me) && <p className="text-xs text-muted-foreground" style={{ margin: 0 }}>Confirming is for Reviewers / Finance Head; approving and sending are Finance Head only.</p>}
            {f.state === "Confirmed" && !canApprove(me) && <p className="text-xs text-muted-foreground" style={{ margin: 0 }}>Approval is reserved for the Finance Head.</p>}
            {approveBlocked && ["Confirmed", "In review"].includes(f.state) && <p className="text-xs" style={{ color: "var(--red)", margin: 0 }}>Approval blocked: attach the supporting clause (and calculation) first.</p>}
            <div className="flex items-center gap-2.5 flex-wrap">
              <Button variant="outline" size="sm" disabled={!canSend} onClick={() => {
                patchFinding(store, act, f.uid, (x) => ({ ...x, sentAt: todayLabel(), history: [...x.history, { date: todayLabel(), event: "Proof shared with tenant after approval", by: me.name }] }));
                act.log("Proof shared with tenant (approved)", f.title);
              }} title={canSend ? "" : "Only after Finance Head approval, and only the Finance Head sends"}>Share proof with tenant{canSend ? "" : " (locked)"}</Button>
              {f.sentAt && !f.markedWrong && canConfirm(me) && (
                <Button variant="ghost" size="sm" onClick={() => {
                  patchFinding(store, act, f.uid, (x) => ({ ...x, markedWrong: true, history: [...x.history, { date: todayLabel(), event: "Marked as wrong claim — incident reviewed", by: me.name }] }));
                  act.log("Wrong claim reaching tenant reviewed", f.title);
                }}>Mark wrong claim (reviewed)</Button>
              )}
              <Button variant="ghost" size="sm" disabled={!canConfirm(me)} onClick={() => setOutcome("Rejected")}>Reject…</Button>
              <Button variant="ghost" size="sm" disabled={!canConfirm(me)} onClick={() => setOutcome("Disputed")}>Mark disputed…</Button>
              <Button variant="ghost" size="sm" disabled={!canConfirm(me)} onClick={() => setOutcome("Written off")}>Write off…</Button>
            </div>
          </div>
        )}

        {outcome && (
          <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginTop: 16, borderColor: "var(--color-danger-line)" }}>
            <h3 style={{ fontSize: 16 }}>{outcome} — reason required</h3>
            <label className="field" style={{ marginTop: 10 }}><span>Why? (recorded permanently in the proof folder)</span>
              <Select value={reason} onChange={(e) => setReason(e.target.value)}>
                <option value="">Choose a reason…</option>
                <option>Clause doesn&rsquo;t support this claim</option>
                <option>Amendment or addendum covers it</option>
                <option>Tenant evidence disproves the shortfall</option>
                <option>Commercial decision — preserve relationship</option>
                <option>Time-barred / not worth pursuing</option>
                <option>Duplicate of another finding</option>
              </Select></label>
            <div className="flex items-center gap-2.5">
              <Button variant="destructive" size="sm" disabled={!reason} onClick={doOutcome}>Record {outcome.toLowerCase()}</Button>
              <Button variant="outline" size="sm" onClick={() => setOutcome(null)}>Cancel</Button>
            </div>
          </div>
        )}

        <h3 style={{ fontSize: 18, margin: "22px 0 8px" }}>Reviewer notes</h3>
        {f.notes.length === 0 && <p className="text-xs text-muted-foreground">No notes yet</p>}
        {f.notes.map((n, i) => (
          <div key={i} className="rounded-xl border bg-card p-5 text-card-foreground" style={{ padding: "12px 16px", marginBottom: 8 }}>
            <div className="text-xs"><strong>{n.by}</strong> · {n.date}</div>
            <div style={{ fontSize: 14 }}>{n.text}</div>
          </div>
        ))}
        {(canConfirm(me) || canPrepareBilling(me) || canApprove(me)) && (
          <div className="flex items-center gap-2.5" style={{ alignItems: "flex-start" }}>
            <Input placeholder="Add a note" value={note} onChange={(e) => setNote(e.target.value)}  />
            <Button size="sm" disabled={!note.trim()} onClick={() => {
              patchFinding(store, act, f.uid, (x) => ({ ...x, notes: [...x.notes, { by: `${me.name} (${me.role})`, text: note.trim(), date: todayLabel() }] }));
              act.log("Added reviewer note", f.title); setNote("");
            }}>Add note</Button>
          </div>
        )}

        <h3 style={{ fontSize: 18, margin: "22px 0 10px" }}>Timeline &amp; approval history</h3>
        <div className="timeline">
          {[...f.history].reverse().map((h, i) => (
            <div className="ev" key={i}>
              <div style={{ fontSize: 14 }}>{h.event}</div>
              <div className="text-xs text-muted-foreground">{h.date} · {h.by}</div>
            </div>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  );
}

const TYPES = ["Missed or late rent increase", "Incorrect rent rate", "Incorrect billed area", "Charge not billed", "Rent-free period applied too long", "Late payment interest not charged", "Revenue-share shortfall", "Other"];
const STATES: FindingState[] = ["Detected", "In review", "Confirmed", "Approved", "Billed", "Partly received", "Received", "Rejected", "Disputed", "Written off"];

export function FindingsList({ store, act, me, grantor, go, selectedUid, onSelect }: P & { selectedUid: string | null; onSelect: (id: string | null) => void }) {
  const [stateF, setStateF] = useState("All");
  const [typeF, setTypeF] = useState("All");
  const [tenantF, setTenantF] = useState("All");
  const [minAmt, setMinAmt] = useState("");
  const [q, setQ] = useState("");
  const guard = useSubmitGuard();
  const [title, setTitle] = useState(""); const [leaseUid, setLeaseUid] = useState("");
  const [type, setType] = useState(TYPES[0]); const [amount, setAmount] = useState("");
  const [period, setPeriod] = useState(""); const [clauseText, setClauseText] = useState("");
  const [clauseRef, setClauseRef] = useState(""); const [calcLabel, setCalcLabel] = useState("");
  const [calcValue, setCalcValue] = useState(""); const [err, setErr] = useState("");
  if (isViewer(me)) return <div><PageHead title="Findings" /><ViewerBlock what="findings" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const types = ["All", ...Array.from(new Set(store.findings.map((f) => f.type)))];
  const tenants = ["All", ...Array.from(new Set(store.leases.map((l) => l.tenantName)))];
  const tenantOf = (f: Finding) => store.leases.find((l) => l.uid === f.leaseUid)?.tenantName ?? "";
  const filtered = store.findings.filter((f) =>
    (stateF === "All" || f.state === stateF) && (typeF === "All" || f.type === typeF) &&
    (tenantF === "All" || tenantOf(f) === tenantF) &&
    (minAmt === "" || (f.amount ?? 0) >= Number(minAmt)) &&
    (f.title + f.type).toLowerCase().includes(q.toLowerCase()));
  const selected = store.findings.find((f) => f.uid === selectedUid) ?? null;
  const totalOpen = store.findings.filter((f) => !["Received", "Rejected", "Written off"].includes(f.state)).reduce((s, f) => s + (f.amount ?? 0), 0);

  const createManual = () => {
    if (!guard()) return;
    if (!title.trim()) { setErr("Give the finding a title."); return; }
    if (title.trim().length > 500) { setErr("Title is too long — at most 500 characters."); return; }
    const f: Finding = {
      uid: uid(), leaseUid: leaseUid || null, title: title.trim(), type,
      amount: amount === "" ? null : Number(amount), periodLabel: period.trim() || "Period not stated",
      state: "Detected", clauseText: clauseText.trim() || null, clauseRef: clauseRef.trim(),
      calcSteps: calcLabel.trim() || calcValue.trim() ? [{ label: calcLabel.trim() || "Basis", value: calcValue.trim() }] : [],
      invoiceUids: [], usageNote: null, outcomeReason: null, sentAt: null, markedWrong: false, autoKey: null,
      notes: [], history: [{ date: todayLabel(), event: "Recorded manually", by: me.name }],
    };
    act.set({ findings: [f, ...store.findings] });
    act.log("Recorded finding manually", f.title);
    setErr(""); setTitle(""); setAmount(""); setPeriod(""); setClauseText(""); setClauseRef(""); setCalcLabel(""); setCalcValue("");
    onSelect(f.uid);
  };

  return (
    <div>
      <PageHead title="Findings"
        sub={`Open value ${inr(totalOpen)}. Sharing needs Finance Head approval`}
 />
      <div className="flex items-center gap-2.5 flex-wrap" style={{ marginBottom: 12 }}>
        {["All", ...STATES].map((s) => {
          const n = s === "All" ? store.findings.length : store.findings.filter((f) => f.state === s).length;
          if (s !== "All" && n === 0) return null;
          return <button key={s} className={`inline-flex items-center rounded-lg border border-input bg-card px-3.5 py-1.5 text-sm font-semibold${stateF === s ? " bg-primary text-primary-foreground border-primary" : ""}`} onClick={() => setStateF(s)}>{s} · {n}</button>;
        })}
      </div>
      <div className="flex items-center gap-2.5 flex-wrap" style={{ marginBottom: 16 }}>
        <Input style={{ maxWidth: 280 }} placeholder="Search findings" value={q} onChange={(e) => setQ(e.target.value)}  />
        <Select style={{ maxWidth: 300 }} value={typeF} onChange={(e) => setTypeF(e.target.value)}>
          {types.map((t) => <option key={t}>{t}</option>)}
        </Select>
        <Select style={{ maxWidth: 260 }} value={tenantF} onChange={(e) => setTenantF(e.target.value)}>
          {tenants.map((t) => <option key={t} value={t}>{t === "All" ? "All tenants" : t}</option>)}
        </Select>
        <Input style={{ maxWidth: 180 }} placeholder="Min amount (₹)" type="number" min={0} value={minAmt} onChange={(e) => setMinAmt(e.target.value)} />
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ textAlign: "center", padding: "40px 24px", marginBottom: 16 }}>
          <h3 style={{ fontSize: 21, marginBottom: 8 }}>No findings match</h3>
          <p className="text-muted-foreground" style={{ maxWidth: 580, margin: "0 auto" }}>
            {store.findings.length === 0
              ? "No gaps yet. Enter invoices under Billing and press Recheck billing — or record a gap manually below."
              : "No findings match this filter."}
          </p>
        </div>
      ) : (
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ marginBottom: 16 }}>
          <table className="table">
            <thead><tr><th>Finding</th><th>Lease</th><th>Type</th><th>Period</th><th className="text-right">Amount</th><th>State</th></tr></thead>
            <tbody>{filtered.map((f) => (
              <tr key={f.uid} className="clickable-row" onClick={() => onSelect(f.uid)}>
                <td><strong>{f.title}</strong>{!f.clauseText && <Badge variant="destructive" style={{ marginLeft: 8 }}>No clause</Badge>}{f.timeBarredAmount != null && f.timeBarredAmount > 0 && <Badge variant="destructive" style={{ marginLeft: 8 }}>Partly over 3 years old</Badge>}</td>
                <td>{store.leases.find((l) => l.uid === f.leaseUid)?.tenantName ?? "—"}</td>
                <td>{f.type}</td><td>{f.periodLabel}</td>
                <td className="text-right font-mono tabular-nums" style={{ fontWeight: 600 }}>{f.amount == null ? "—" : inr(f.amount)}</td>
                <td><StateBadge state={f.state} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}

      <div className="rounded-xl border bg-card p-5 text-card-foreground">
        <h3>Record a finding manually</h3>
        <p className="text-xs text-muted-foreground">Same approval path. Clause and calculation required to approve.</p>
        <div className="grid gap-4 lg:grid-cols-3" style={{ marginTop: 10 }}>
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)}  /></Field>
          <Field label="Lease (optional)"><Select value={leaseUid} onChange={(e) => setLeaseUid(e.target.value)}>
            <option value="">No lease</option>{store.leases.map((l) => <option key={l.uid} value={l.uid}>{l.tenantName} — {l.unit}</option>)}
          </Select></Field>
          <Field label="Type"><Select value={type} onChange={(e) => setType(e.target.value)}>{TYPES.map((t) => <option key={t}>{t}</option>)}</Select></Field>
          <Field label="Amount (₹)"><Input className="font-mono tabular-nums" type="number" min={0} value={amount} onChange={(e) => setAmount(e.target.value)}  /></Field>
          <Field label="Period"><Input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="e.g. Apr – Dec 2026"  /></Field>
          <Field label="Clause reference"><Input value={clauseRef} onChange={(e) => setClauseRef(e.target.value)} placeholder="Document · page · clause"  /></Field>
          <Field label="Clause (as written)"><Input value={clauseText} onChange={(e) => setClauseText(e.target.value)}  /></Field>
          <Field label="Calculation step label"><Input value={calcLabel} onChange={(e) => setCalcLabel(e.target.value)}  /></Field>
          <Field label="Calculation step value"><Input value={calcValue} onChange={(e) => setCalcValue(e.target.value)}  /></Field>
        </div>
        {err && <div className="notice notice-red">{err}</div>}
        <Button size="sm" disabled={!canConfirm(me) && !canApprove(me)} onClick={createManual}>Record finding</Button>
        {!(canConfirm(me) || canApprove(me)) && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Reviewer or Finance Head records findings.</span>}
      </div>

      {selected && <FindingDrawer f={selected} store={store} act={act} me={me} onClose={() => onSelect(null)} />}
    </div>
  );
}

function completeness(f: Finding, store: Store) {
  const items = [
    { label: "Clause & page reference", ok: !!f.clauseText },
    { label: "Calculation in plain steps", ok: f.calcSteps.length > 0 },
    { label: "Invoices or evidence attached", ok: f.invoiceUids.length > 0 || store.docs.some((d) => d.findingUid === f.uid) },
    { label: "Timeline & approval history", ok: f.history.length > 0 },
  ];
  return { items, pct: Math.round((items.filter((i) => i.ok).length / items.length) * 100) };
}
const SHAREABLE = ["Approved", "Billed", "Partly received", "Received"];

export function ProofFolder({ store, act, me, grantor, go }: P) {
  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [err, setErr] = useState("");
  if (isViewer(me)) return <div><PageHead title="Proof folder" /><ViewerBlock what="proof folders" grantor={grantor} onSettings={() => go("settings")} /></div>;
  const selected = store.findings.find((f) => f.uid === selectedUid) ?? null;

  return (
    <div>
      <PageHead title="Proof folder"
        sub="Clause, calculation, invoices, receipts, notes and approval history per finding. PDF export after approval" />
      {err && <div className="notice notice-red">{err}</div>}
      {store.findings.length === 0 ? (
        <Empty title="No proof folders yet">Folders are created automatically per finding. Generate findings in Billing or record one manually, and its folder appears here</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {store.findings.map((f) => {
            const c = completeness(f, store);
            const shareable = SHAREABLE.includes(f.state);
            const lease = store.leases.find((l) => l.uid === f.leaseUid);
            return (
              <div className="rounded-xl border bg-card p-5 text-card-foreground" key={f.uid}>
                <div className="flex items-center justify-between gap-3">
                  <div><span className="text-xs text-muted-foreground">{lease?.tenantName ?? "No lease linked"} · {f.periodLabel}</span><h3 style={{ fontSize: 18 }}>{f.title}</h3></div>
                  <StateBadge state={f.state} />
                </div>
                <div className="flex items-center gap-2.5" style={{ margin: "10px 0 4px" }}>
                  <div style={{ flex: 1 }}><div className="progress"><div style={{ width: `${c.pct}%`, background: c.pct === 100 ? "var(--green)" : "var(--red)" }} /></div></div>
                  <span className="text-xs font-mono tabular-nums">{c.pct}% complete</span>
                </div>
                <ul style={{ margin: "8px 0 12px", paddingLeft: 18, fontSize: 14 }} className="text-muted-foreground">
                  {c.items.map((i) => (
                    <li key={i.label} className="flex items-center gap-2" style={i.ok ? undefined : { color: "var(--red)", fontWeight: 600 }}>{i.ok ? <Check className="h-4 w-4 shrink-0 text-success" strokeWidth={1.5} /> : <X className="h-4 w-4 shrink-0 text-destructive" strokeWidth={1.5} />} {i.label}{!i.ok && " — missing"}</li>
                  ))}
                </ul>
                <div className="flex items-center gap-2.5 flex-wrap">
                  <Button variant="outline" size="sm" onClick={() => setSelectedUid(f.uid)}>Open folder</Button>
                  <Button size="sm" disabled={!shareable}
                    onClick={() => { downloadProof(f.uid).catch((e) => setErr(e instanceof ApiError ? e.message : "Export failed. Please try again.")); }}
                    title={shareable ? "" : "Available after Finance Head approval"}>
                    Export proof PDF{shareable ? "" : " (locked)"}
                  </Button>
                  {!shareable && <span className="text-xs text-muted-foreground">Locked until approved.</span>}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {selected && <FindingDrawer f={selected} store={store} act={act} me={me} onClose={() => setSelectedUid(null)} />}

    </div>
  );
}
