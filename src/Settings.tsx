import {useEffect, useState} from "react";
import {canApprove, type Actions, type Role, type Store, type TeamMember} from "./data";
import {Field, PageHead} from "./ui";
import {Switch} from "./components/ui/switch";
import {ApiError, accountingApi, dodoApi, setActiveOrg, teamApi, type ConnectionView, type DodoStatusView} from "./api";
import {ZOHO_DCS} from "./lib/zoho";
import {DEFAULT_TALLY_ENDPOINT} from "./lib/tally";
import {getSession, setSession} from "./lib/session";
import {auth} from "./lib/firebase";
import {Button} from "./components/ui/button";
import {Input, Select} from "./components/ui/input";
import {Badge} from "./components/ui/badge";

const ROLES: Role[] = ["Finance Head", "Reviewer", "Billing Team", "Lease Team", "Viewer"];
const MATRIX: { action: string; cells: string[] }[] = [
  { action: "Prepare leases, documents & terms", cells: ["✓", "—", "—", "✓", "—"] },
  { action: "Enter invoices & record receipts", cells: ["✓", "—", "✓", "—", "—"] },
  { action: "Confirm terms & findings", cells: ["✓", "✓", "—", "—", "—"] },
  { action: "Approve findings & share proof with tenants", cells: ["✓", "—", "—", "—", "—"] },
  { action: "Approve tax reminders & share report snapshots", cells: ["✓", "—", "—", "—", "—"] },
  { action: "See amounts & documents", cells: ["✓", "✓", "✓", "✓", "Hidden"] },
  { action: "Manage team, organisation & connection", cells: ["✓", "—", "—", "—", "—"] },
];

export function SettingsPage({ store, act, me }: { store: Store; act: Actions; me: TeamMember }) {
  const [org, setOrg] = useState(store.orgName);
  const [orgErr, setOrgErr] = useState("");
  const [city, setCity] = useState(store.city);
  const [mEmail, setMEmail] = useState(""); const [mRole, setMRole] = useState<Role>("Billing Team");
  const [connections, setConnections] = useState<ConnectionView[]>([]);
  const [zohoDc, setZohoDc] = useState("in");
  const [zohoClientId, setZohoClientId] = useState("");
  const [zohoSecret, setZohoSecret] = useState("");
  const [zohoRefresh, setZohoRefresh] = useState("");
  const [zohoOrgId, setZohoOrgId] = useState("");
  const [zohoOrgs, setZohoOrgs] = useState<{ organization_id: string; name: string }[]>([]);
  const [tallyEndpoint, setTallyEndpoint] = useState(DEFAULT_TALLY_ENDPOINT);
  const [dodoEnv, setDodoEnv] = useState<"test" | "live">("test");
  const [dodoKey, setDodoKey] = useState("");
  const [dodoPilot, setDodoPilot] = useState("");
  const [dodoMonitoring, setDodoMonitoring] = useState("");
  const [dodoStatus, setDodoStatus] = useState<DodoStatusView | null>(null);
  const [dodoMsg, setDodoMsg] = useState("");
  const [dodoMsgBad, setDodoMsgBad] = useState(false);
  const [dodoBusy, setDodoBusy] = useState(false);
  const [myOrgs, setMyOrgs] = useState<{ orgId: string; orgName: string; role: string }[]>([]);
  const [syncMsg, setSyncMsg] = useState("");
  const [syncMsgBad, setSyncMsgBad] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [teamMsg, setTeamMsg] = useState("");
  const finance = canApprove(me);

  const loadConnections = async () => {
    try {
      const r = await accountingApi.status();
      setConnections(r.connections);
      setZohoDc(r.zoho.dc || "in");
      setZohoOrgId(r.zoho.organizationId || "");
      setTallyEndpoint(r.tally.endpoint || DEFAULT_TALLY_ENDPOINT);
      const ds = await dodoApi.status().catch(() => null);
      setDodoStatus(ds);
      if (ds) {
        setDodoEnv(ds.environment === "live" ? "live" : "test");
        setDodoPilot(ds.pilotProductId || "");
        setDodoMonitoring(ds.monitoringProductId || "");
      }
    } catch {
      setConnections([]);
    }
  };
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- mount-time data fetch
    void loadConnections();
  }, []);
  useEffect(() => {
    void (async () => {
      try {
        const { authApi } = await import("./api");
        setMyOrgs(await authApi.myOrgs());
      } catch { setMyOrgs([]); }
    })();
  }, []);

  const switchOrg = (orgId: string) => {
    const user = auth.currentUser;
    const ctx = getSession();
    if (!user || !orgId || orgId === ctx?.orgId) return;
    const target = myOrgs.find((m) => m.orgId === orgId);
    localStorage.setItem(`rl-org:${user.uid}`, orgId);
    setActiveOrg(orgId, target?.role ?? "");
    setSession({ uid: user.uid, email: user.email ?? "", name: ctx?.name ?? "", orgId, role: target?.role ?? "" });
    window.location.reload();
  };

  const failText = (e: unknown) =>
    e instanceof ApiError
      ? e.grantor
        ? `${e.message} Ask ${e.grantor} (Finance Head) for access.`
        : e.message
      : "That didn't work. Please try again.";

  const saveOrg = () => {
    if (org.trim().length > 200) { setOrgErr("Organisation name is too long — at most 200 characters."); return; }
    if (city.trim().length > 120) { setOrgErr("City is too long — at most 120 characters."); return; }
    setOrgErr("");
    act.set({ orgName: org.trim() || store.orgName, city: city.trim() });
  };

  const invite = async () => {
    if (!mEmail.includes("@")) return;
    try {
      const r = await teamApi.invite(mEmail.trim(), mRole);
      setTeamMsg(
        `Invitation for ${r.email} (${r.role}) recorded. ${r.mailDetail}` +
          (r.inviteToken ? ` Invite link: ${window.location.origin}/?invite=${r.inviteToken}` : ""),
      );
      setMEmail("");
    } catch (e) {
      setTeamMsg(failText(e));
    }
  };

  const changeRole = async (uid: string, role: Role) => {
    try {
      await teamApi.setRole(uid, role);
      setTeamMsg("");
      await act.refresh();
    } catch (e) {
      setTeamMsg(failText(e));
    }
  };

  const removeMember = async (uid: string) => {
    try {
      await teamApi.remove(uid);
      setTeamMsg("");
      await act.refresh();
    } catch (e) {
      setTeamMsg(failText(e));
    }
  };

  const runSyncFor = async (provider: string) => {
    setSyncBusy(true);
    setSyncMsg("");
    try {
      const r = await accountingApi.sync(provider);
      if (r.state === "connected") {
        setSyncMsgBad(false);
        setSyncMsg(`Synced: ${r.imported ?? 0} invoice(s) imported, ${r.skipped ?? 0} already present${r.unmatched?.length ? `, ${r.unmatched.length} unmatched (${r.unmatched.join(", ")}) — map the tenant name under Payments to import them next time` : ""}.`);
      } else if (r.state === "failed") {
        setSyncMsgBad(true);
        setSyncMsg(`Sync failed: ${r.detail ?? "unknown error"}. New findings are paused until it succeeds or you disconnect.`);
      } else {
        setSyncMsgBad(false);
        setSyncMsg(r.detail ?? "Not configured.");
      }
      await loadConnections();
      await act.refresh();
    } catch (e) {
      setSyncMsgBad(true);
      setSyncMsg(failText(e));
    } finally {
      setSyncBusy(false);
    }
  };

  const disconnectFor = async (provider: string) => {
    setSyncBusy(true);
    try {
      await accountingApi.disconnect(provider);
      setSyncMsgBad(false);
      setSyncMsg("Disconnected. New findings are no longer paused by this connection.");
      await loadConnections();
      await act.refresh();
    } catch (e) {
      setSyncMsgBad(true);
      setSyncMsg(failText(e));
    } finally {
      setSyncBusy(false);
    }
  };

  const saveDodo = async () => {
    setDodoBusy(true); setDodoMsg(""); setDodoMsgBad(false);
    try {
      const r = await dodoApi.save({ apiKey: dodoKey, environment: dodoEnv, pilotProductId: dodoPilot, monitoringProductId: dodoMonitoring });
      setDodoKey("");
      setDodoMsg(`Dodo Payments connected. Verified product: ${r.productName}.`);
      await loadConnections();
    } catch (e) {
      setDodoMsgBad(true);
      setDodoMsg(failText(e));
    } finally { setDodoBusy(false); }
  };

  const payDodo = async (plan: "pilot" | "monitoring") => {
    setDodoBusy(true); setDodoMsg(""); setDodoMsgBad(false);
    try {
      const url = await dodoApi.pay(plan);
      window.location.href = url;
    } catch (e) {
      setDodoMsgBad(true);
      setDodoMsg(failText(e));
      setDodoBusy(false);
    }
  };

  const disconnectDodo = async () => {
    setDodoBusy(true);
    try {
      await dodoApi.disconnect();
      setDodoMsg("Dodo Payments disconnected.");
      await loadConnections();
    } catch (e) {
      setDodoMsgBad(true);
      setDodoMsg(failText(e));
    } finally { setDodoBusy(false); }
  };

  const zohoConn = connections.find((c) => c.provider === "zoho");
  const tallyConn = connections.find((c) => c.provider === "tally");

  const connectZoho = async () => {
    setSyncBusy(true); setSyncMsg(""); setSyncMsgBad(false);
    try {
      const r = await accountingApi.saveZoho({
        dc: zohoDc, clientId: zohoClientId, clientSecret: zohoSecret,
        refreshToken: zohoRefresh, organizationId: zohoOrgId,
      });
      setZohoOrgs(r.organizations);
      if (r.organizationId) setZohoOrgId(r.organizationId);
      setZohoSecret(""); setZohoRefresh("");
      setSyncMsg(r.organizations.length > 1 && !r.organizationId
        ? "Connected. Pick your Zoho organisation below, then connect again."
        : "Zoho Books connected. Use Sync invoices now to import invoices.");
      await loadConnections();
    } catch (e) {
      setSyncMsgBad(true);
      setSyncMsg(failText(e));
    } finally { setSyncBusy(false); }
  };

  const connectTally = async () => {
    setSyncBusy(true); setSyncMsg(""); setSyncMsgBad(false);
    try {
      const r = await accountingApi.saveTallyEndpoint(tallyEndpoint);
      setSyncMsg(r.companies.length
        ? `TallyPrime reachable. Companies found: ${r.companies.join(", ")}. Use Sync invoices now to import sales invoices.`
        : "TallyPrime reachable, but no companies were listed. Open your company in TallyPrime and try again.");
      await loadConnections();
      await act.refresh();
    } catch (e) {
      setSyncMsgBad(true);
      setSyncMsg(failText(e));
    } finally { setSyncBusy(false); }
  };

  return (
    <div>
      <PageHead title="Settings" sub="Organisation, team, accounting connection, security and audit log" />

      <div className="grid items-start gap-4 md:grid-cols-2" style={{ marginBottom: 16 }}>
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Organisation</h3>
          <div style={{ marginTop: 10 }}>
            <Field label="Organisation name"><Input value={org} onChange={(e) => setOrg(e.target.value)} disabled={!finance}  /></Field>
            <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} disabled={!finance}  /></Field>
          </div>
          {orgErr && <div className="notice notice-red" style={{ marginTop: 10 }}>{orgErr}</div>}
          <Button size="sm" disabled={!finance} onClick={saveOrg}>Save organisation</Button>
          {!finance && <span className="text-xs text-muted-foreground" style={{ marginLeft: 10 }}>Finance Head only.</span>}
          {myOrgs.length > 1 && (
            <div style={{ marginTop: 12 }}>
              <Field label="Switch organisation">
                <Select value={getSession()?.orgId ?? ""} onChange={(e) => switchOrg(e.target.value)}>
                  {myOrgs.map((m) => <option key={m.orgId} value={m.orgId}>{m.orgName} ({m.role})</option>)}
                </Select>
              </Field>
            </div>
          )}
          <p className="text-xs text-muted-foreground" style={{ marginTop: 12 }}>
            Records belong to this organisation only. Other organisations cannot see them.
          </p>
        </div>

        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Accounting connection</h3>
          {connections.length > 0 && (
            <div style={{ marginBottom: 10 }}>
              {connections.map((c) => (
                <div key={c.provider} className="text-xs text-muted-foreground" style={{ padding: "3px 0" }}>
                  <strong style={{ color: "var(--ink)" }}>{c.label}</strong> —{" "}
                  {c.configured ? `${c.state}${c.lastSyncAt ? ` · last sync ${c.lastSyncAt}` : ""}` : "not connected yet"}
                  {c.lastError ? <span style={{ color: "var(--red)" }}> · {c.lastError}</span> : null}
                </div>
              ))}
            </div>
          )}
          {syncMsg && <div className={`notice${syncMsgBad ? " notice-red" : " notice-green"}`}>{syncMsg}</div>}

          <div style={{ marginTop: 16 }}>
            <h3 style={{ fontSize: 16 }}>Zoho Books</h3>
            <p className="text-xs text-muted-foreground">
              In the Zoho Developer Console, create a self-client for your data centre and generate a refresh token.
              Paste the three values here — they are saved in this workspace (Finance Head only) and used to sync invoices.
            </p>
            <div className="grid gap-3 md:grid-cols-2" style={{ marginTop: 10 }}>
              <Field label="Data centre"><Select value={zohoDc} onChange={(e) => setZohoDc(e.target.value)} disabled={!finance}>
                {Object.entries(ZOHO_DCS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </Select></Field>
              <Field label="Organisation ID"><Input value={zohoOrgId} onChange={(e) => setZohoOrgId(e.target.value)} placeholder={zohoOrgs.length ? "Pick below, then connect again" : "Auto-detected on connect"} disabled={!finance} /></Field>
              <Field label="Client ID"><Input value={zohoClientId} onChange={(e) => setZohoClientId(e.target.value)} placeholder={zohoConn?.configured ? "Saved — leave blank to keep" : "Paste client ID"} disabled={!finance} /></Field>
              <Field label="Client secret"><Input type="password" value={zohoSecret} onChange={(e) => setZohoSecret(e.target.value)} placeholder={zohoConn?.configured ? "Saved — leave blank to keep" : "Paste client secret"} disabled={!finance} /></Field>
              <Field label="Refresh token"><Input type="password" value={zohoRefresh} onChange={(e) => setZohoRefresh(e.target.value)} placeholder={zohoConn?.configured ? "Saved — leave blank to keep" : "Paste refresh token"} disabled={!finance} /></Field>
              {zohoOrgs.length > 1 && (
                <Field label="Zoho organisation"><Select value={zohoOrgId} onChange={(e) => setZohoOrgId(e.target.value)} disabled={!finance}>
                  <option value="">Select…</option>
                  {zohoOrgs.map((o) => <option key={o.organization_id} value={o.organization_id}>{o.name}</option>)}
                </Select></Field>
              )}
            </div>
            <div className="flex items-center gap-2.5 flex-wrap" style={{ marginTop: 10 }}>
              <Button size="sm" disabled={!finance || syncBusy} onClick={() => void connectZoho()}>Connect Zoho</Button>
              <Button size="sm" variant="outline" disabled={!finance || syncBusy} onClick={() => void runSyncFor("zoho")}>Sync invoices now</Button>
              {zohoConn?.configured && (
                <Button variant="ghost" size="sm" disabled={!finance || syncBusy} onClick={() => void disconnectFor("zoho")}>Disconnect</Button>
              )}
            </div>
          </div>

          <div style={{ marginTop: 20 }}>
            <h3 style={{ fontSize: 16 }}>TallyPrime</h3>
            <p className="text-xs text-muted-foreground">
              On the machine running TallyPrime: enable its HTTP server (Gateway → Configure → port 9000), keep your company open,
              and run <code>npm run tally-bridge</code> from this project. The bridge proxies requests with the headers browsers require.
            </p>
            <div style={{ marginTop: 10 }}>
              <Field label="Bridge / TallyPrime address"><Input value={tallyEndpoint} onChange={(e) => setTallyEndpoint(e.target.value)} disabled={!finance} /></Field>
            </div>
            <div className="flex items-center gap-2.5 flex-wrap" style={{ marginTop: 10 }}>
              <Button size="sm" disabled={!finance || syncBusy} onClick={() => void connectTally()}>Test connection</Button>
              <Button size="sm" variant="outline" disabled={!finance || syncBusy} onClick={() => void runSyncFor("tally")}>Sync invoices now</Button>
              {tallyConn?.configured && (
                <Button variant="ghost" size="sm" disabled={!finance || syncBusy} onClick={() => void disconnectFor("tally")}>Disconnect</Button>
              )}
            </div>
          </div>

          <div style={{ marginTop: 20 }}>
            <h3 style={{ fontSize: 16 }}>Payments — Dodo Payments</h3>
            <p className="text-xs text-muted-foreground">
              Pay the pilot fee and monitoring to RentLedger by card or UPI through Dodo Payments.
              Create products in the Dodo dashboard (Pilot fee ₹50,000; Monitoring per sq ft), add their product IDs here with your API key.
              The key is stored in this workspace (Finance Head only) and never shown again after saving.
            </p>
            {dodoStatus?.configured ? (
              <p className="text-xs" style={{ marginTop: 8 }}>
                Connected ({dodoStatus.environment === "live" ? "live" : "test"} mode)
                {dodoStatus.lastPaymentStatus ? ` · last payment: ${dodoStatus.lastPaymentStatus}${dodoStatus.lastPaymentAt ? ` on ${dodoStatus.lastPaymentAt}` : ""}` : ""}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground" style={{ marginTop: 8 }}>Not connected yet.</p>
            )}
            <div className="grid gap-3 md:grid-cols-2" style={{ marginTop: 10 }}>
              <Field label="Environment"><Select value={dodoEnv} onChange={(e) => setDodoEnv(e.target.value as "test" | "live")} disabled={!finance}>
                <option value="test">Test mode</option>
                <option value="live">Live mode</option>
              </Select></Field>
              <Field label="API key"><Input type="password" value={dodoKey} onChange={(e) => setDodoKey(e.target.value)} placeholder={dodoStatus?.configured ? "Saved — leave blank to keep" : "Paste Dodo API key"} disabled={!finance} /></Field>
              <Field label="Pilot fee product ID"><Input value={dodoPilot} onChange={(e) => setDodoPilot(e.target.value)} placeholder="pdt_…" disabled={!finance} /></Field>
              <Field label="Monitoring product ID"><Input value={dodoMonitoring} onChange={(e) => setDodoMonitoring(e.target.value)} placeholder="pdt_…" disabled={!finance} /></Field>
            </div>
            {dodoMsg && <div className={`notice${dodoMsgBad ? " notice-red" : " notice-green"}`} style={{ marginTop: 10 }}>{dodoMsg}</div>}
            <div className="flex items-center gap-2.5 flex-wrap" style={{ marginTop: 10 }}>
              <Button size="sm" disabled={!finance || dodoBusy} onClick={() => void saveDodo()}>Save &amp; test connection</Button>
              <Button size="sm" variant="outline" disabled={!finance || dodoBusy || !dodoStatus?.configured} onClick={() => void payDodo("pilot")}>Pay pilot fee</Button>
              <Button size="sm" variant="outline" disabled={!finance || dodoBusy || !dodoStatus?.configured} onClick={() => void payDodo("monitoring")}>Pay monitoring</Button>
              {dodoStatus?.configured && (
                <Button variant="ghost" size="sm" disabled={!finance || dodoBusy} onClick={() => void disconnectDodo()}>Disconnect</Button>
              )}
            </div>
          </div>

          <p className="text-xs text-muted-foreground" style={{ marginTop: 16 }}>Invoices also arrive from uploaded PDFs. No spreadsheet imports. A failed sync pauses new findings; manual and PDF invoices keep working.</p>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>Team &amp; roles</h3>
        <p className="text-xs text-muted-foreground">Finance Head approves. Reviewers check terms and gaps. Billing and Lease teams prepare records. Invited people join after signing up with that email.</p>
        {teamMsg && <div className="notice" style={{ marginTop: 10 }}>{teamMsg}</div>}
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
          <thead><tr><th>Person</th><th>Email</th><th>Role</th><th></th></tr></thead>
          <tbody>{store.team.map((m) => (
            <tr key={m.uid} style={me.uid === m.uid ? { background: "var(--color-success-soft)" } : undefined}>
              <td><strong>{m.name}</strong>{me.uid === m.uid && <Badge variant="ok" style={{ marginLeft: 6 }}>You</Badge>}</td>
              <td className="text-muted-foreground">{m.email}</td>
              <td><Select style={{ padding: "5px 7px", maxWidth: 180 }} value={m.role} disabled={!finance}
                onChange={(e) => void changeRole(m.uid, e.target.value as Role)}>
                {ROLES.map((r) => <option key={r}>{r}</option>)}
              </Select></td>
              <td>{store.team.length > 1 && m.uid !== me.uid && finance && (
                <Button variant="ghost" size="sm" onClick={() => void removeMember(m.uid)}>Remove</Button>
              )}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <div className="grid gap-4 md:grid-cols-2" style={{ marginTop: 12 }}>
          <Field label="Email"><Input type="email" value={mEmail} onChange={(e) => setMEmail(e.target.value)} disabled={!finance} placeholder="colleague@company.com"  /></Field>
          <Field label="Role"><Select value={mRole} onChange={(e) => setMRole(e.target.value as Role)} disabled={!finance}>
            {ROLES.map((r) => <option key={r}>{r}</option>)}
          </Select></Field>
        </div>
        <Button size="sm" disabled={!finance || !mEmail.includes("@")} onClick={() => void invite()}>Send invitation</Button>
        <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ marginTop: 16 }}><table className="table">
          <thead><tr><th>Action</th>{ROLES.map((r) => <th key={r}>{r}</th>)}</tr></thead>
          <tbody>{MATRIX.map((row) => (
            <tr key={row.action}><td>{row.action}</td>{row.cells.map((c, i) => <td key={i}>{c}</td>)}</tr>
          ))}</tbody>
        </table></div>
      </div>

      <div className="grid gap-4 md:grid-cols-2" style={{ marginBottom: 16 }}>
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Security &amp; privacy</h3>
          <ul className="text-muted-foreground" style={{ margin: "10px 0 0", paddingLeft: 18, fontSize: 14 }}>
            <li>Signed in as <strong>{me.name}</strong> ({me.role}), {store.orgName}.</li>
            <li>Amounts and documents hidden from roles without access. Locked screens name the grantor.</li>
            <li>PANs and signatures: restrict document access by role.</li>
            <li>Lease terms and time limits may bar old claims. Take legal advice before claiming.</li>
            <li>Records are stored on the server, separated by organisation. Documents uploaded by your organisation are never used to train shared models without consent.</li>
          </ul>
        </div>
        <div className="rounded-xl border bg-card p-5 text-card-foreground">
          <h3>Consent — document use</h3>
          <div className="mt-3 flex items-start gap-3">
            <Switch id="consent-training" checked={store.consentNoTraining} disabled={!finance} onCheckedChange={(v) => act.set({ consentNoTraining: v })} aria-label="Do not train shared models on our documents" />
            <label htmlFor="consent-training" className="text-sm">
              <strong>Do not train shared models on our documents</strong> (recommended). Document-reading vendors must meet the same term.
            </label>
          </div>
          <p className="text-xs text-muted-foreground">Currently: <strong>{store.consentNoTraining ? "No training" : "Training permitted"}</strong>. Finance Head only.</p>
        </div>
      </div>

      <div className="rounded-xl border bg-card p-5 text-card-foreground" style={{ marginBottom: 16 }}>
        <h3>Audit log</h3>
        <p className="text-xs text-muted-foreground">Newest first. Written by the server for every change.</p>
        {store.audit.length === 0 ? (
          <p className="text-muted-foreground" style={{ marginTop: 8 }}>No actions recorded yet.</p>
        ) : (
          <div className="table-wrap relative w-full overflow-auto rounded-xl border bg-card" style={{ border: "none", marginTop: 8 }}><table className="table">
            <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th></tr></thead>
            <tbody>{store.audit.map((a) => (
              <tr key={a.uid}><td className="font-mono tabular-nums text-xs">{a.at}</td><td>{a.actor}</td><td>{a.action}</td><td className="text-muted-foreground">{a.target}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </div>
  );
}
