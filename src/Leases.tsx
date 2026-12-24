import {useRef, useState} from "react";
import {canConfirm, canPrepareLeases, fmtMonth, inr, isValidPAN, isViewer, todayLabel, uid, type Actions, type Doc, type Lease, type Store, type TeamMember, type TermKind, } from "./data";
import {Empty, Field, PageHead, ViewerBlock, useSubmitGuard} from "./ui";
import type { Tab } from "./App";
import {ApiError, downloadDocument, fetchDocumentFile, retryDocument, uploadDocument} from "./api";
import {extractText, parseLeaseDraft} from "./lib/documents";
import {Button} from "./components/ui/button";
import {Input, Select} from "./components/ui/input";
import {Badge} from "./components/ui/badge";

interface P { store: Store; act: Actions; me: TeamMember; grantor: string; go: (t: Tab) => void }

export function Properties({ store, act, me, grantor, go }: P) {
  const [name, setName] = useState(""); const [city, setCity] = useState(store.city || "");
  const [kind, setKind] = useState("Office"); const [area, setArea] = useState("");
  const [err, setErr] = useState("");
  const guard = useSubmitGuard();
  if (isViewer(me)) return <div><PageHead title="Properties" /><ViewerBlock what="properties" grantor={grantor} onSettings={() => go("settings")} /></div>;
  const add = () => {
    if (!guard()) return;
    if (!name.trim()) { setErr("Give the property a name."); return; }
    if (name.trim().length > 200) { setErr("Property name is too long — at most 200 characters."); return; }
    if (city.trim().length > 120) { setErr("City is too long — at most 120 characters."); return; }
    act.set({ properties: [...store.properties, { uid: uid(), name: name.trim(), city: city.trim(), kind, areaSqft: Number(area) || 0 }] });
    act.log("Added property", name.trim());
    setName(""); setArea(""); setErr("");
  };
  return (
    <div>
      <PageHead title="Properties" sub="Buildings, malls and parks. Leases belong to one property" />
      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>Add a property</h3>
        <div className="grid gap-4 md:grid-cols-2" style={{ marginTop: 10 }}>
          <Field label="Property name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Business park, MG Road"  /></Field>
          <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)}  /></Field>
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value)}><option>Office</option><option>Retail / mall</option><option>Mixed use</option><option>Warehouse / logistics</option><option>Other</option></Select></Field>
          <Field label="Total area (sq ft)"><Input className="font-mono tabular-nums" type="number" min={0} value={area} onChange={(e) => setArea(e.target.value)}  /></Field>
        </div>
        {err && <div className="notice notice-red">{err}</div>}
        <Button disabled={!canPrepareLeases(me)} onClick={add}>Add property</Button>
        {!canPrepareLeases(me) && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Lease Team or Finance Head only.</span>}
      </div>
      {store.properties.length === 0 ? (
        <Empty title="No properties yet" action={<span className="text-xs text-muted-foreground">Add your first property above, then add a lease under it</span>}>Your workspace starts empty — everything you see here will be records you entered</Empty>
      ) : (
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card"><table className="table">
          <thead><tr><th>Property</th><th>City</th><th>Type</th><th className="text-right">Total area</th><th className="text-right">Leases</th><th></th></tr></thead>
          <tbody>{store.properties.map((p) => {
            const n = store.leases.filter((l) => l.propertyUid === p.uid).length;
            return (
              <tr key={p.uid}><td><strong>{p.name}</strong></td><td>{p.city}</td><td>{p.kind}</td>
                <td className="text-right font-mono tabular-nums">{p.areaSqft ? `${p.areaSqft.toLocaleString("en-IN")} sq ft` : "—"}</td>
                <td className="text-right font-mono tabular-nums">{n}</td>
                <td>{n === 0 && canPrepareLeases(me) && (
                  <Button variant="ghost" size="sm" onClick={() => { act.set({ properties: store.properties.filter((x) => x.uid !== p.uid) }); act.log("Removed property", p.name); }}>Remove</Button>
                )}</td></tr>
            );
          })}</tbody>
        </table></div>
      )}
    </div>
  );
}

const DOC_KINDS = ["Lease", "Amendment", "Addendum", "Side letter", "Invoice", "Bank statement", "Credit note", "Payment advice", "Tax statement", "Tax certificate", "Sales statement", "Auditor certificate", "Usage records", "Other"];

function docDisplayStatus(store: Store, d: Doc): { label: string; variant: "ok" | "warn" | "destructive" } {
  if (d.status === "processing" || d.jobStatus === "queued" || d.jobStatus === "running") return { label: "Processing…", variant: "warn" };
  if (d.status === "failed") return { label: "Processing failed — retry", variant: "destructive" };
  if (d.status === "unreadable") return { label: "Unreadable — replacement needed", variant: "destructive" };
  const hasTerms = store.terms.some((t) => t.docUid === d.uid);
  if (d.status === "ready" || hasTerms || d.findingUid) return { label: "Ready — terms linked", variant: "ok" };
  return { label: "Terms pending", variant: "warn" };
}

export function Documents({ store, act, me, grantor, go }: P) {
  const [kind, setKind] = useState("Lease");
  const [leaseUid, setLeaseUid] = useState("");
  const [notice, setNotice] = useState("");
  const [showOld, setShowOld] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  if (isViewer(me)) return <div><PageHead title="Documents" /><ViewerBlock what="documents" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const draftTermsFromDoc = async (d: Doc) => {
    if (!d.leaseUid) { setNotice("Link this document to a lease first, then draft its terms."); return; }
    if (d.status === "failed" || d.status === "unreadable") { setNotice("This file never uploaded cleanly, so there is nothing to read. Replace it with a readable copy first."); return; }
    try {
      const file = await fetchDocumentFile(d.uid);
      const text = await extractText(file);
      const drafts = parseLeaseDraft(text);
      if (!drafts.length) { setNotice(`No terms found in ${d.name}. Add them manually under the lease.`); return; }
      const existing = new Set(store.terms.filter((t) => t.leaseUid === d.leaseUid).map((t) => t.kind));
      const fresh = drafts.filter((dr) => !existing.has(dr.kind));
      if (!fresh.length) { setNotice(`Terms from ${d.name} already exist for this lease.`); return; }
      const recs = fresh.map((dr) => ({
        uid: uid(), leaseUid: d.leaseUid as string, kind: dr.kind, label: dr.label,
        valueText: dr.valueText, valueNum: dr.valueNum, docUid: d.uid, page: "", clause: "",
        status: "flagged" as const, effectiveFrom: null, fromMonth: null, toMonth: null, supersededByUid: null,
      }));
      act.set({ terms: [...store.terms, ...recs] });
      act.log("Drafted terms from document", `${d.name} · ${fresh.length} term(s)`);
      setNotice(`${fresh.length} term(s) drafted from ${d.name} as Needs review. Add the page and clause, then confirm.`);
    } catch (e) {
      setNotice(e instanceof ApiError ? e.message : "Drafting terms failed — could not read the stored file. Try again, or replace the document.");
    }
  };

  const addFiles = async (files: FileList | null, replacesUid: string | null) => {
    if (!files?.length) return;
    setNotice("");
    let added = 0; let skipped = 0; const dupNames: string[] = [];
    for (const f of Array.from(files)) {
      try {
        await uploadDocument(f, { leaseUid: leaseUid || null, kind, replacesUid });
        added++;
      } catch (e) {
        if (e instanceof ApiError && e.code === "CONFLICT") {
          skipped++;
          const name = (e.details as { name?: string } | undefined)?.name;
          if (name) dupNames.push(name);
        } else {
          setNotice(e instanceof ApiError ? e.message : "Upload failed. Please try again.");
        }
      }
    }
    if (added || skipped) {
      setNotice(`${added} file(s) added${skipped ? ` · ${skipped} duplicate(s) skipped${dupNames.length ? ` (${dupNames.join(", ")})` : ""}` : ""}. Processing runs in the background — you can leave this page.`);
    }
    await act.refresh();
  };

  const replacedUids = new Set(store.docs.map((d) => d.replacesUid).filter(Boolean) as string[]);
  const visible = store.docs.filter((d) => showOld || !replacedUids.has(d.uid));
  const patchDoc = (uidv: string, patch: Partial<Doc>) =>
    act.set({ docs: store.docs.map((d) => (d.uid === uidv ? { ...d, ...patch } : d)) });

  return (
    <div>
      <PageHead title="Documents" sub="Upload lease, invoice, bank, tax and sales documents. Link each to its lease or finding. Earlier versions stay available" />
      {notice && <div className="notice notice-green">{notice}</div>}
      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <div className="grid gap-4 lg:grid-cols-3">
          <Field label="Document type"><Select value={kind} onChange={(e) => setKind(e.target.value)} disabled={!canPrepareLeases(me)}>{DOC_KINDS.map((k) => <option key={k}>{k}</option>)}</Select></Field>
          <Field label="Link to lease (optional)"><Select value={leaseUid} onChange={(e) => setLeaseUid(e.target.value)} disabled={!canPrepareLeases(me)}>
            <option value="">Not linked yet</option>
            {store.leases.map((l) => <option key={l.uid} value={l.uid}>{l.tenantName} — {l.unit}</option>)}
          </Select></Field>
          <div style={{ display: "flex", alignItems: "flex-end" }}>
            <Button disabled={!canPrepareLeases(me)} onClick={() => inputRef.current?.click()}>Upload files</Button>
            <input ref={inputRef} type="file" multiple hidden
              accept=".pdf,.docx,.txt"
              onChange={(e) => { addFiles(e.target.files, null); e.target.value = ""; }} />
          </div>
        </div>
        <p className="text-xs text-muted-foreground" style={{ marginBottom: 0 }}>
          Duplicates are skipped by file content · PDF, Word and text only
        </p>
      </div>

      <label className="flex items-center gap-2.5 text-xs" style={{ marginBottom: 12 }}>
        <input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> Show replaced earlier versions
      </label>
      {visible.length === 0 ? (
        <Empty title="No documents yet">Upload a lease or amendment to begin</Empty>
      ) : (
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card"><table className="table">
          <thead><tr><th>Document</th><th>Type</th><th>Size</th><th>Uploaded</th><th>Linked lease</th><th>Status</th><th>Actions</th></tr></thead>
          <tbody>{visible.map((d) => {
            const st = docDisplayStatus(store, d);
            const isOld = replacedUids.has(d.uid);
            return (
              <tr key={d.uid} style={isOld ? { opacity: 0.6 } : undefined}>
                <td><strong>{d.name}</strong>{d.version > 1 && <Badge variant="neutral" style={{ marginLeft: 6 }}>Version {d.version}</Badge>}{isOld && <div className="text-xs text-muted-foreground">Replaced by a newer upload — kept for history</div>}{d.jobNote && <div className="text-xs text-muted-foreground" style={{ marginTop: 4, maxWidth: 360 }}>{d.jobNote}</div>}{d.jobError && <div className="text-xs" style={{ color: "var(--red)", marginTop: 4 }}>{d.jobError}</div>}</td>
                <td><Select style={{ padding: "5px 7px", maxWidth: 150 }} value={d.kind} disabled={!canPrepareLeases(me)}
                  onChange={(e) => patchDoc(d.uid, { kind: e.target.value })}>{DOC_KINDS.map((k) => <option key={k}>{k}</option>)}</Select></td>
                <td className="font-mono tabular-nums">{d.sizeKb.toLocaleString("en-IN")} KB</td>
                <td>{d.uploadedOn}</td>
                <td><Select style={{ padding: "5px 7px", maxWidth: 190 }} value={d.leaseUid ?? ""} disabled={!canPrepareLeases(me)}
                  onChange={(e) => { patchDoc(d.uid, { leaseUid: e.target.value || null }); act.log("Linked document to lease", d.name); }}>
                  <option value="">Not linked</option>
                  {store.leases.map((l) => <option key={l.uid} value={l.uid}>{l.tenantName} — {l.unit}</option>)}
                </Select></td>
                <td><Badge variant={st.variant}>{st.label}</Badge></td>
                <td>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <Button variant="ghost" size="sm" onClick={() => { downloadDocument(d.uid, d.name).catch(() => setNotice("Download failed. Please try again.")); }}>Download</Button>
                    {["Lease", "Amendment", "Addendum", "Side letter"].includes(d.kind) && (
                      <Button variant="ghost" size="sm" disabled={!canPrepareLeases(me)} onClick={() => void draftTermsFromDoc(d)}>Draft terms</Button>
                    )}
                    {(d.status === "failed" || d.status === "unreadable") && (
                      <Button variant="outline" size="sm" disabled={!canPrepareLeases(me)} onClick={async () => {
                        try { await retryDocument(d.uid); await act.refresh(); }
                        catch (e) { setNotice(e instanceof ApiError ? e.message : "Retry failed. Please try again."); }
                      }}>Retry processing</Button>
                    )}
                    <label className="inline-flex h-9 cursor-pointer items-center justify-center rounded-md border border-input bg-card px-2.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground" style={{ cursor: canPrepareLeases(me) ? "pointer" : "not-allowed" }}>
                      Replace<input type="file" hidden disabled={!canPrepareLeases(me)} onChange={(e) => { addFiles(e.target.files, d.uid); e.target.value = ""; }} />
                    </label>
                    <Button variant="ghost" size="sm" disabled={!canPrepareLeases(me)} onClick={() => { act.set({ docs: store.docs.filter((x) => x.uid !== d.uid) }); act.log("Removed document", d.name); }}>Remove</Button>
                  </div>
                </td>
              </tr>
            );
          })}</tbody>
        </table></div>
      )}
      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginTop: 16 }}>
        <h3>From document to terms</h3>
        <p className="text-muted-foreground" style={{ marginBottom: 0 }}>
          Link a document to its lease, then enter its terms under <strong>Leases</strong>. It becomes Ready once terms cite it.
        </p>
      </div>
    </div>
  );
}

const TERM_KINDS: { kind: TermKind; label: string; numeric: string }[] = [
  { kind: "area", label: "Leased area", numeric: "sq ft" },
  { kind: "baseRent", label: "Base rent", numeric: "₹ / sq ft / month" },
  { kind: "increasePct", label: "Rent increase", numeric: "% per increase" },
  { kind: "increaseMonth", label: "Increase month", numeric: "Month number (1–12)" },
  { kind: "cam", label: "Maintenance (CAM) charge", numeric: "₹ / sq ft / month" },
  { kind: "charge", label: "Other monthly charge", numeric: "₹ / month (total)" },
  { kind: "rentFree", label: "Rent-free period", numeric: "" },
  { kind: "deposit", label: "Security deposit", numeric: "₹ total" },
  { kind: "lockInEnd", label: "Lock-in ends", numeric: "" },
  { kind: "expiry", label: "Lease expiry", numeric: "" },
  { kind: "dueDay", label: "Rent due day of month", numeric: "Day (1–28)" },
  { kind: "graceDays", label: "Grace days after due day", numeric: "Days" },
  { kind: "lateInterestPct", label: "Late payment interest", numeric: "% per annum" },
  { kind: "minimumGuarantee", label: "Minimum guarantee rent", numeric: "₹ / month" },
  { kind: "sharePct", label: "Revenue share", numeric: "% of sales" },
  { kind: "other", label: "Other term (notice period, parties, etc.)", numeric: "" },
];

export function LeasesScreen({ store, act, me, grantor, go }: P) {
  const [propertyUid, setPropertyUid] = useState("");
  const [tenant, setTenant] = useState(""); const [pan, setPan] = useState("");
  const [unit, setUnit] = useState(""); const [start, setStart] = useState("");
  const [end, setEnd] = useState(""); const [err, setErr] = useState("");
  const [selected, setSelected] = useState<string>("");
  const guard = useSubmitGuard();
  if (isViewer(me)) return <div><PageHead title="Leases & terms" /><ViewerBlock what="leases and terms" grantor={grantor} onSettings={() => go("settings")} /></div>;

  const effectiveProperty = propertyUid || store.properties[0]?.uid || "";
  const create = () => {
    if (!guard()) return;
    if (!effectiveProperty) { setErr("Add a property first."); return; }
    if (tenant.trim().length > 300) { setErr("Tenant name is too long — at most 300 characters."); return; }
    if (!tenant.trim() || !start || !end) { setErr("Tenant, start date and end date are required."); return; }
    if (end < start) { setErr("End date is before start date."); return; }
    if (pan.trim() && !isValidPAN(pan)) { setErr("Tenant PAN format looks wrong — 10 characters, like ABCDE1234F. Leave blank if unknown."); return; }
    const lease: Lease = {
      uid: uid(), propertyUid: effectiveProperty, tenantName: tenant.trim(), tenantPan: pan.trim().toUpperCase(),
      unit: unit.trim(), startMonth: start.slice(0, 7), endMonth: end.slice(0, 7), startDate: start, endDate: end, exclusions: "", categories: [],
    };
    act.set({ leases: [...store.leases, lease] });
    act.log("Added lease", `${tenant.trim()} · ${unit.trim()}`);
    setSelected(lease.uid); setTenant(""); setPan(""); setUnit(""); setStart(""); setEnd(""); setErr("");
  };

  const current = store.leases.find((l) => l.uid === selected) ?? store.leases[0];

  return (
    <div>
      <PageHead title="Leases & terms"
        sub="Every term links to its document, page and clause. Only confirmed terms are used" />
      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>Add a lease</h3>
        <div className="grid gap-4 lg:grid-cols-3" style={{ marginTop: 10 }}>
          <Field label="Property"><Select value={effectiveProperty} onChange={(e) => setPropertyUid(e.target.value)}>
            {store.properties.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}
          </Select></Field>
          <Field label="Tenant name"><Input value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder="Company / person"  /></Field>
          <Field label="Tenant PAN"><Input value={pan} onChange={(e) => setPan(e.target.value)} placeholder="Optional — used for tax matching"  /></Field>
          <Field label="Unit"><Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Suite / shop number"  /></Field>
          <Field label="Start date"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)}  /></Field>
          <Field label="End date"><Input type="date" value={end} onChange={(e) => setEnd(e.target.value)}  /></Field>
        </div>
        {err && <div className="notice notice-red">{err}</div>}
        <Button disabled={!canPrepareLeases(me)} onClick={create}>Add lease</Button>
        {!canPrepareLeases(me) && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Lease Team or Finance Head only.</span>}
        {store.properties.length === 0 && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Add a property first.</span>}
      </div>

      {store.leases.length === 0 ? (
        <Empty title="No leases yet">Add a lease above. Then upload its documents and enter its terms</Empty>
      ) : (
        <>
          <div className="flex items-center gap-2.5 flex-wrap" style={{ marginBottom: 16 }}>
            {store.leases.map((l) => {
              const ts = store.terms.filter((t) => t.leaseUid === l.uid);
              const conf = ts.filter((t) => t.status === "confirmed").length;
              return (
                <button key={l.uid} className={`inline-flex items-center rounded-lg border border-input bg-card px-3.5 py-1.5 text-sm font-semibold${current?.uid === l.uid ? " bg-primary text-primary-foreground border-primary" : ""}`} onClick={() => setSelected(l.uid)}>
                  {l.tenantName} · {l.unit || "unit"} ({conf}/{ts.length} confirmed)
                </button>
              );
            })}
          </div>
          {current && <LeaseDetail key={current.uid} lease={current} store={store} act={act} me={me} />}
        </>
      )}
    </div>
  );
}

export function termSource(store: Store, t: { docUid: string | null; page: string; clause: string }) {
  const doc = store.docs.find((d) => d.uid === t.docUid);
  return [doc?.name, t.page, t.clause].filter(Boolean).join(" · ");
}

function LeaseDetail({ lease, store, act, me }: { lease: Lease; store: Store; act: Actions; me: TeamMember }) {
  const [pan, setPan] = useState(lease.tenantPan);
  const [unit, setUnit] = useState(lease.unit);
  const [start, setStart] = useState(lease.startDate);
  const [end, setEnd] = useState(lease.endDate);
  const [exclusions, setExclusions] = useState(lease.exclusions);
  const [cats, setCats] = useState(lease.categories.map((c) => ({ ...c })));
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});

  const [kind, setKind] = useState<TermKind>("baseRent");
  const [label, setLabel] = useState(""); const [valueText, setValueText] = useState("");
  const [valueNum, setValueNum] = useState(""); const [docUid, setDocUid] = useState("");
  const [page, setPage] = useState(""); const [clause, setClause] = useState("");
  const [effFrom, setEffFrom] = useState(""); const [freeFrom, setFreeFrom] = useState(""); const [freeTo, setFreeTo] = useState("");
  const [statusSel, setStatusSel] = useState<"flagged" | "unclear" | "confirmed">("flagged");
  const [supersedes, setSupersedes] = useState("");

  const terms = store.terms.filter((t) => t.leaseUid === lease.uid)
    .sort((a, b) => (a.effectiveFrom ?? "0000") < (b.effectiveFrom ?? "0000") ? -1 : 1);
  const prop = store.properties.find((p) => p.uid === lease.propertyUid);
  const kindMeta = TERM_KINDS.find((k) => k.kind === kind)!;

  const reopenAffected = () => {
    let reopened = 0;
    act.set({
      findings: store.findings.map((f) => {
        if (f.leaseUid !== lease.uid || !["Approved", "Billed"].includes(f.state)) return f;
        reopened++;
        return {
          ...f, state: "In review" as const,
          history: [...f.history, {
            date: todayLabel(),
            event: "Reopened — a lease term was corrected after approval" + (f.sentAt ? " · Warning: already shared with the tenant — review before re-sending" : ""),
            by: me.name,
          }],
        };
      }),
    });
    return reopened;
  };

  const saveBasics = () => {
    act.set({
      leases: store.leases.map((l) => l.uid === lease.uid
        ? { ...l, tenantPan: pan.trim().toUpperCase(), unit: unit.trim(), startMonth: start ? start.slice(0, 7) : l.startMonth, endMonth: end ? end.slice(0, 7) : l.endMonth, startDate: start || l.startDate, endDate: end || l.endDate, exclusions: exclusions.trim(), categories: cats.filter((c) => c.name.trim()) }
        : l),
    });
    act.log("Updated lease details", `${lease.tenantName} · ${unit.trim()}`);
    setMsg("Lease details saved.");
  };

  const termGuard = useSubmitGuard();
  const addTerm = () => {
    if (!termGuard()) return;
    if (!valueText.trim() && !valueNum) { setErr("Enter the term’s value."); setMsg(""); return; }
    if (valueNum !== "" && (!Number.isFinite(Number(valueNum)) || Number(valueNum) < 0)) { setErr("Value cannot be negative."); setMsg(""); return; }
    const newUid = uid();
    const eff = supersedes ? (effFrom || lease.startMonth) : (effFrom || null);
    const term = {
      uid: newUid, leaseUid: lease.uid, kind,
      label: label.trim() || kindMeta.label,
      valueText: valueText.trim() || (valueNum ? `${valueNum} (${kindMeta.numeric})` : ""),
      valueNum: valueNum === "" ? null : Number(valueNum),
      docUid: docUid || null, page: page.trim(), clause: clause.trim(),
      status: statusSel === "confirmed" && !canConfirm(me) ? "flagged" as const : statusSel,
      effectiveFrom: eff,
      fromMonth: kind === "rentFree" ? (freeFrom || null) : null,
      toMonth: kind === "rentFree" ? (freeTo || null) : null,
      supersededByUid: null,
    };
    const nextTerms = supersedes
      ? store.terms.map((t) => t.uid === supersedes ? { ...t, supersededByUid: newUid } : t)
      : store.terms;
    act.set({ terms: [...nextTerms, term] });
    act.log(supersedes ? `Amendment term recorded (${kindMeta.label}) — supersedes earlier term from ${eff ? fmtMonth(eff) : ""}` : `Entered lease term (${kindMeta.label})`, lease.tenantName);
    setErr("");
    setMsg(supersedes ? "Amendment recorded. Earlier term stays visible as superseded." : "Term entered. A reviewer must confirm it before it calculates.");
    setLabel(""); setValueText(""); setValueNum(""); setPage(""); setClause(""); setEffFrom(""); setFreeFrom(""); setFreeTo(""); setSupersedes("");
  };

  const saveCorrection = (termUid: string) => {
    const val = (edits[termUid] ?? "").trim();
    if (!val) return;
    act.set({ terms: store.terms.map((t) => t.uid === termUid ? { ...t, valueText: val } : t) });
    const n = reopenAffected();
    act.log(`Corrected term value → ${val}`, lease.tenantName);
    setMsg(`Correction saved.${n ? ` ${n} approved finding(s) on this lease reopened to In review — check them before re-approving.` : ""}`);
    setEdits((e) => ({ ...e, [termUid]: "" }));
  };

  const setTermStatus = (termUid: string, status: "confirmed" | "flagged" | "unclear") => {
    act.set({ terms: store.terms.map((t) => t.uid === termUid ? { ...t, status } : t) });
    act.log(status === "confirmed" ? "Confirmed lease term" : `Marked term ${status}`, lease.tenantName);
  };

  return (
    <div>
      {msg && <div className="notice notice-green">{msg}</div>}
      {err && <div className="notice notice-red">{err}</div>}
      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>{lease.tenantName} — {prop?.name ?? "property"}</h3>
        <div className="grid gap-4 lg:grid-cols-3" style={{ marginTop: 10 }}>
          <Field label="Tenant PAN"><Input value={pan} onChange={(e) => setPan(e.target.value)} disabled={!canPrepareLeases(me)}  /></Field>
          <Field label="Unit"><Input value={unit} onChange={(e) => setUnit(e.target.value)} disabled={!canPrepareLeases(me)}  /></Field>
          <Field label="Lease period">
            <div className="flex min-w-0 items-center gap-2.5">
              <Input className="min-w-0" type="date" value={start} onChange={(e) => setStart(e.target.value)} disabled={!canPrepareLeases(me)}  />
              <span className="text-muted-foreground">to</span>
              <Input className="min-w-0" type="date" value={end} onChange={(e) => setEnd(e.target.value)} disabled={!canPrepareLeases(me)}  />
            </div>
          </Field>
        </div>
        <Field label="Sales not counted for rent share"><Input value={exclusions} onChange={(e) => setExclusions(e.target.value)} placeholder="e.g. GST, staff discounts — if the lease excludes them" disabled={!canPrepareLeases(me)}  /></Field>
        <div>
          <span className="text-xs" style={{ fontWeight: 600 }}>Sales categories &amp; rates</span>
          {cats.map((c, i) => (
            <div className="flex items-center gap-2.5" key={i} style={{ marginTop: 6 }}>
              <Input style={{ maxWidth: 220 }} value={c.name} placeholder="Category name" disabled={!canPrepareLeases(me)}
                onChange={(e) => setCats(cats.map((x, j) => j === i ? { ...x, name: e.target.value } : x))}  />
              <Input className="font-mono tabular-nums" style={{ maxWidth: 110 }} type="number" min={0} value={c.pct || ""} placeholder="% share" disabled={!canPrepareLeases(me)}
                onChange={(e) => setCats(cats.map((x, j) => j === i ? { ...x, pct: Number(e.target.value) } : x))}  />
              <Button variant="ghost" size="sm" disabled={!canPrepareLeases(me)} onClick={() => setCats(cats.filter((_, j) => j !== i))}>Remove</Button>
            </div>
          ))}
          <Button variant="outline" size="sm" style={{ marginTop: 8 }} disabled={!canPrepareLeases(me)} onClick={() => setCats([...cats, { name: "", pct: 0 }])}>Add category</Button>
        </div>
        <div style={{ marginTop: 16 }}>
          <Button size="sm" disabled={!canPrepareLeases(me)} onClick={saveBasics}>Save lease details</Button>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>Terms — every value with its source</h3>
        <p className="text-xs text-muted-foreground">Only confirmed terms are used. Replaced terms stay listed below</p>
        {terms.length === 0 ? (
          <p className="text-muted-foreground" style={{ marginTop: 10 }}>No terms yet. Start with area and base rent.</p>
        ) : (
          <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
            <thead><tr><th>Term</th><th>Value</th><th>Source</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>{terms.map((t) => (
              <tr key={t.uid} style={t.supersededByUid ? { opacity: 0.6 } : undefined}>
                <td><strong>{t.label}</strong>
                  {(() => { const kl = TERM_KINDS.find((k) => k.kind === t.kind)?.label; const parts = [kl !== t.label ? kl : null, t.effectiveFrom ? `from ${fmtMonth(t.effectiveFrom)}` : null].filter(Boolean); return parts.length ? <div className="text-xs text-muted-foreground">{parts.join(" · ")}</div> : null; })()}
                  {t.supersededByUid && <div className="text-xs text-muted-foreground">Superseded by a later amendment — kept for history</div>}
                </td>
                <td>
                  <div>{t.valueText}{t.valueNum != null && <span className="font-mono tabular-nums"> · {inr(t.valueNum)}</span>}</div>
                  {!t.supersededByUid && (
                    <div className="flex items-center gap-2.5" style={{ marginTop: 6 }}>
                      <Input style={{ maxWidth: 200, padding: "6px 9px" }} placeholder="Correct value"
                        value={edits[t.uid] ?? ""} disabled={!canPrepareLeases(me)}
                        onChange={(e) => setEdits((x) => ({ ...x, [t.uid]: e.target.value }))}  />
                      <Button variant="outline" size="sm" disabled={!canPrepareLeases(me) || !(edits[t.uid] ?? "").trim()} onClick={() => saveCorrection(t.uid)}>Save</Button>
                    </div>
                  )}
                </td>
                <td className="text-muted-foreground text-xs">{termSource(store, t) || "No source recorded"}</td>
                <td><Badge variant={t.status === "confirmed" ? "ok" : t.status === "flagged" ? "destructive" : "warn"}>{t.status === "confirmed" ? "Confirmed" : t.status === "flagged" ? "Needs review" : "Unclear"}</Badge></td>
                <td>
                  {!t.supersededByUid && (
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {t.status !== "confirmed" && <Button size="sm" disabled={!canConfirm(me)} onClick={() => setTermStatus(t.uid, "confirmed")}>Confirm</Button>}
                      {t.status !== "flagged" && <Button variant="outline" size="sm" disabled={!canPrepareLeases(me)} onClick={() => setTermStatus(t.uid, "flagged")}>Flag</Button>}
                      {t.status !== "unclear" && <Button variant="ghost" size="sm" disabled={!canPrepareLeases(me)} onClick={() => setTermStatus(t.uid, "unclear")}>Unclear</Button>}
                      <Button variant="ghost" size="sm" disabled={!canPrepareLeases(me)} onClick={() => { act.set({ terms: store.terms.filter((x) => x.uid !== t.uid) }); act.log("Removed lease term", `${lease.tenantName} · ${t.label}`); }}>Remove</Button>
                    </div>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>

      <div className="rounded-xl border bg-card p-5 text-card-foreground">
        <h3>Enter a term — or record an amendment</h3>
        <p className="text-xs text-muted-foreground">Recording an amendment? Choose the term it replaces and the month it starts</p>
        <div className="grid gap-4 lg:grid-cols-3" style={{ marginTop: 12 }}>
          <Field label="Term kind"><Select value={kind} onChange={(e) => setKind(e.target.value as TermKind)} disabled={!canPrepareLeases(me)}>
            {TERM_KINDS.map((k) => <option key={k.kind} value={k.kind}>{k.label}</option>)}
          </Select></Field>
          <Field label={kind === "charge" ? "Charge name" : "Label (optional)"}><Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder={kind === "charge" ? "e.g. Power charges" : kindMeta.label} disabled={!canPrepareLeases(me)}  /></Field>
          <Field label="Value (as written)"><Input value={valueText} onChange={(e) => setValueText(e.target.value)} placeholder="e.g. ₹96 per sq ft per month" disabled={!canPrepareLeases(me)}  /></Field>
          {kindMeta.numeric && (
            <Field label={`Numeric value (${kindMeta.numeric})`}><Input className="font-mono tabular-nums" type="number" min={0} step="any" value={valueNum} onChange={(e) => setValueNum(e.target.value)} disabled={!canPrepareLeases(me)}  /></Field>
          )}
          <Field label="Source document"><Select value={docUid} onChange={(e) => setDocUid(e.target.value)} disabled={!canPrepareLeases(me)}>
            <option value="">No document</option>
            {store.docs.filter((d) => !store.docs.some((x) => x.replacesUid === d.uid)).map((d) => <option key={d.uid} value={d.uid}>{d.name}</option>)}
          </Select></Field>
          <Field label="Page"><Input value={page} onChange={(e) => setPage(e.target.value)} placeholder="e.g. p.9" disabled={!canPrepareLeases(me)}  /></Field>
          <Field label="Clause"><Input value={clause} onChange={(e) => setClause(e.target.value)} placeholder="e.g. cl. 4.2" disabled={!canPrepareLeases(me)}  /></Field>
          <Field label="Effective from"><Input type="month" value={effFrom} onChange={(e) => setEffFrom(e.target.value)} disabled={!canPrepareLeases(me)}  /></Field>
          <Field label="Review status"><Select value={statusSel} onChange={(e) => setStatusSel(e.target.value as typeof statusSel)} disabled={!canPrepareLeases(me)}>
            <option value="flagged">Needs review (conflict / unverified)</option>
            <option value="unclear">Unclear — cannot read reliably</option>
            <option value="confirmed" disabled={!canConfirm(me)}>Confirmed{canConfirm(me) ? "" : " (Reviewer / Finance Head only)"}</option>
          </Select></Field>
          {kind === "rentFree" && (
            <>
              <Field label="Rent-free from"><Input type="month" value={freeFrom} onChange={(e) => setFreeFrom(e.target.value)} disabled={!canPrepareLeases(me)}  /></Field>
              <Field label="Rent-free to"><Input type="month" value={freeTo} onChange={(e) => setFreeTo(e.target.value)} disabled={!canPrepareLeases(me)}  /></Field>
            </>
          )}
          <Field label="Supersedes earlier term (amendment)"><Select value={supersedes} onChange={(e) => setSupersedes(e.target.value)} disabled={!canPrepareLeases(me)}>
            <option value="">None — new term</option>
            {terms.filter((t) => !t.supersededByUid).map((t) => <option key={t.uid} value={t.uid}>{t.label} — {t.valueText}</option>)}
          </Select></Field>
        </div>
        <Button disabled={!canPrepareLeases(me)} onClick={addTerm}>
          {supersedes ? "Record amendment term" : "Add term"}
        </Button>
        {!canPrepareLeases(me) && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Lease Team or Finance Head prepares terms; Reviewer / Finance Head confirms them.</span>}
      </div>
    </div>
  );
}

