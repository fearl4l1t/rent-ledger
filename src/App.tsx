import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import gsap from "gsap";
import { prefersReducedMotion } from "./motion";
import {
  grantorName, type Actions, type Store, type TeamMember,
} from "./data";
import { ForgotPage, Landing, LoginPage, OnboardPage, SignupPage, type SessionUser } from "./Landing";
import { ApiError, authApi, dodoApi, fetchWorkspace, providerDisplay, setActiveOrg, type WorkspaceMe } from "./api";
import { onAuthStateChanged } from "firebase/auth";
import { auth } from "./lib/firebase";
import { getSession, setSession } from "./lib/session";
import { auditLog, claimInvites, myMemberships, subscribeOrg } from "./lib/firestoreData";
import { syncPatch } from "./sync";
import Dashboard from "./Dashboard";
import { Documents, LeasesScreen, Properties } from "./Leases";
import { Billing } from "./Billing";
import { FindingsList, ProofFolder } from "./Findings";
import { PaymentsScreen, TdsScreen } from "./Payments";
import { ReportsScreen, SalesScreen } from "./SalesLoan";
import { SettingsPage } from "./Settings";
import { initials } from "./ui";
import { Badge } from "./components/ui/badge";
import { LayoutDashboard, Building2, FolderOpen, ScrollText, ReceiptText, ScanSearch, FolderCheck, Banknote, Landmark, TrendingUp, BarChart3, Settings as SettingsIcon, LogOut } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "./lib/utils";
import { Button } from "./components/ui/button";

export type Tab =
  | "dashboard" | "properties" | "documents" | "leases" | "billing" | "findings" | "proof"
  | "payments" | "tds" | "sales" | "reports" | "settings";

const VALID_TABS: Tab[] = ["dashboard", "properties", "documents", "leases", "billing", "findings", "proof", "payments", "tds", "sales", "reports", "settings"];
function tabFromUrl(): Tab | null {
  const t = new URLSearchParams(window.location.search).get("tab");
  return t && (VALID_TABS as string[]).includes(t) ? (t as Tab) : null;
}

type View = "landing" | "login" | "signup" | "forgot" | "onboard" | "app";

function describeError(e: unknown): string {
  if (e instanceof ApiError) {
    return e.grantor ? `${e.message} Ask ${e.grantor} (Finance Head) for access.` : e.message;
  }
  return "Something went wrong while saving. Your last saved workspace is shown.";
}

export default function App() {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [booted, setBooted] = useState(false);
  const [view, setView] = useState<View>("landing");
  const [tab, setTab] = useState<Tab>(() => tabFromUrl() ?? "dashboard");
  const [store, setStore] = useState<Store | null>(null);
  const [meInfo, setMeInfo] = useState<WorkspaceMe | null>(null);
  const [selectedFinding, setSelectedFinding] = useState<string | null>(null);
  const [oauthNotice] = useState(() => new URLSearchParams(window.location.search).get("error") ?? "");
  const [syncError, setSyncError] = useState("");
  const [paymentNotice, setPaymentNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [loadError, setLoadError] = useState("");

  const pageRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!pageRef.current || !user || prefersReducedMotion()) return;
    const tween = gsap.fromTo(
      pageRef.current,
      { autoAlpha: 0, y: 10 },
      { autoAlpha: 1, y: 0, duration: 0.35, ease: "power2.out", clearProps: "transform" },
    );
    return () => {
      tween.kill();
    };
  }, [tab, user]);

  const viewRef = useRef<View>(view);
  const storeRef = useRef<Store | null>(null);
  useEffect(() => {
    viewRef.current = view;
    storeRef.current = store;
  });
  const queueRef = useRef<Promise<void>>(Promise.resolve());


  const handlePaymentParams = useCallback(async () => {
    const params = new URLSearchParams(window.location.search);
    const clean = () => {
      for (const k of ["payment", "plan", "checkout_session_id", "session_id", "status", "payment_id"]) params.delete(k);
      const qs = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    };
    if (params.get("payment") === "return") {
      clean();
      try {
        const r = await dodoApi.verifyReturn(params);
        setPaymentNotice({ ok: r.ok, text: r.message });
      } catch (e) {
        setPaymentNotice({ ok: false, text: e instanceof ApiError ? e.message : "Could not verify the payment with Dodo." });
      }
      return;
    }
    const plan = params.get("plan");
    if (plan === "pilot" || plan === "monitoring") {
      clean();
      try {
        const url = await dodoApi.pay(plan);
        window.location.href = url;
      } catch (e) {
        setPaymentNotice({ ok: false, text: e instanceof ApiError ? e.message : "Could not start checkout." });
      }
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const { store: s, me } = await fetchWorkspace();
      setStore(s);
      setMeInfo(me);
      setLoadError("");
    } catch (e) {
      if (e instanceof ApiError && e.code === "UNAUTHORIZED") {
        setUser(null);
        setStore(null);
        setView("landing");
      } else {
        setLoadError(describeError(e));
      }
    }
  }, []);

  // Keep the URL in step with the screen so a refresh or a shared link
  // returns to the same place.
  useEffect(() => {
    if (view !== "app") return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("tab") !== tab) {
      params.set("tab", tab);
      window.history.replaceState({}, "", `${window.location.pathname}?${params.toString()}`);
    }
  }, [tab, view]);

  useEffect(() => {
    const onPop = () => {
      const t = tabFromUrl();
      if (t) setTab(t);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Reload when the workspace changes elsewhere (another tab or user).
  useEffect(() => {
    if (!user || view !== "app") return;
    const orgId = getSession()?.orgId;
    if (!orgId) return;
    let timer: number | undefined;
    const unsub = subscribeOrg(orgId, () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void refresh(); }, 500);
    });
    return () => { window.clearTimeout(timer); unsub(); };
  }, [user, view, refresh]);

  // Boot: Firebase Auth session, then workspace (or onboarding).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.has("invite") || params.has("oauth")) {
      params.delete("invite"); params.delete("oauth"); params.delete("provider");
      const qs = params.toString();
      window.history.replaceState({}, "", window.location.pathname + (qs ? `?${qs}` : ""));
    }
    const chooseOrg = async (uid: string) => {
      const memberships = await myMemberships(uid);
      if (!memberships.length) return null;
      const saved = localStorage.getItem(`rl-org:${uid}`);
      return memberships.find((m) => m.orgId === saved) ?? memberships[0];
    };
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        setUser(null); setStore(null); setSession(null);
        if (viewRef.current === "app" || viewRef.current === "onboard") setView("landing");
        setBooted(true);
        return;
      }
      try {
        const email = fbUser.email ?? "";
        if (email) await claimInvites(email).catch(() => undefined);
        const me = await authApi.me();
        setUser({ name: me.user.name || fbUser.displayName || "", email: me.user.email || email, provider: me.user.provider });
        const chosen = await chooseOrg(fbUser.uid);
        if (!chosen) {
          setView("onboard");
          setBooted(true);
          return;
        }
        localStorage.setItem(`rl-org:${fbUser.uid}`, chosen.orgId);
        setActiveOrg(chosen.orgId, chosen.role);
        setSession({ uid: fbUser.uid, email: me.user.email || email, name: me.user.name || fbUser.displayName || "", orgId: chosen.orgId, role: chosen.role });
        setView("app");
        setBooted(true);
        await refresh();
        await handlePaymentParams();
      } catch {
        setBooted(true);
      }
    });
    return unsub;
  }, [refresh, handlePaymentParams]);

  const act = useMemo<Actions>(
    () => ({
      set: (patch) => {
        const before = storeRef.current;
        if (!before) return;
        setStore({ ...before, ...patch });
        queueRef.current = queueRef.current.then(async () => {
          try {
            await syncPatch(before, patch);
            setSyncError("");
          } catch (e) {
            setSyncError(describeError(e));
          }
          await refresh();
        });
      },
      log: (action: string, target: string) => {
        void auditLog(action, target).catch((e) => setSyncError(describeError(e)));
      },
      refresh,
    }),
    [refresh],
  );

  const onAccount = useCallback(
    (u: SessionUser) => {
      void (async () => {
        setUser(u);
        const fbUser = auth.currentUser;
        if (!fbUser) return;
        const memberships = await myMemberships(fbUser.uid).catch(() => []);
        if (!memberships.length) {
          setView("onboard");
          return;
        }
        const saved = localStorage.getItem(`rl-org:${fbUser.uid}`);
        const chosen = memberships.find((m) => m.orgId === saved) ?? memberships[0];
        localStorage.setItem(`rl-org:${fbUser.uid}`, chosen.orgId);
        setActiveOrg(chosen.orgId, chosen.role);
        setSession({ uid: fbUser.uid, email: u.email, name: u.name, orgId: chosen.orgId, role: chosen.role });
        if (!tabFromUrl()) setTab("dashboard");
        setView("app");
        await refresh();
        await handlePaymentParams();
      })();
    },
    [refresh, handlePaymentParams],
  );

  const signOut = useCallback(async () => {
    try {
      await authApi.logout();
    } catch {
      /* local state still clears */
    }
    setUser(null);
    setStore(null);
    setView("landing");
  }, []);

  if (view === "onboard" && user) {
    return (
      <OnboardPage
        user={user}
        onDone={() => { setView("app"); setTab("dashboard"); void refresh(); }}
        onBack={() => void signOut()}
      />
    );
  }
  if (!user) {
    if (!booted) return <div style={{ padding: 40 }}>Loading…</div>;
    if (view === "login") {
      return (
        <LoginPage
          onAccount={onAccount}
          onSignup={() => setView("signup")}
          onForgot={() => setView("forgot")}
          onBack={() => setView("landing")}
          initialError={oauthNotice}
        />
      );
    }
    if (view === "signup") {
      return <SignupPage onAccount={onAccount} onLogin={() => setView("login")} onBack={() => setView("landing")} />;
    }
    if (view === "forgot") {
      return <ForgotPage onBack={() => setView("landing")} onLogin={() => setView("login")} />;
    }
    return <Landing onLogin={() => setView("login")} onSignup={() => setView("signup")} />;
  }
  if (!store) {
    return (
      <div style={{ padding: 40 }}>
        {loadError ? (
          <div className="notice notice-red" style={{ maxWidth: 560 }}>
            
            {loadError}{" "}
            <Button variant="outline" size="sm" onClick={() => void refresh()}>Retry</Button>
          </div>
        ) : (
          "Loading your workspace…"
        )}
      </div>
    );
  }

  const me: TeamMember =
    store.team.find((t) => t.uid === meInfo?.membershipId) ??
    store.team.find((t) => t.email.toLowerCase() === user.email.toLowerCase()) ?? {
      uid: meInfo?.membershipId ?? "",
      name: user.name,
      email: user.email,
      role: (meInfo?.role as TeamMember["role"]) ?? "Finance Head",
    };
  const grantor = grantorName(store, user.name);
  const openFindings = store.findings.filter((f) => !["Received", "Rejected", "Written off"].includes(f.state)).length;
  const missingCerts = store.tds.filter((t) => t.certificateStatus === "missing").length;
  const pendingTerms = store.terms.filter((x) => x.status !== "confirmed" && !x.supersededByUid).length;
  const openFinding = (id: string) => {
    setSelectedFinding(id);
    setTab("findings");
  };

  const NavItem = ({ t, label, icon: Icon, count, className }: { t: Tab; label: string; icon: LucideIcon; count?: number; className?: string }) => (
    <button
      onClick={() => setTab(t)}
      aria-current={tab === t ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-md border border-transparent px-3 py-1.5 text-left text-[15px] text-on-pine-dim hover:bg-white/10 hover:text-white",
        className ?? "w-full",
        tab === t && "border-white/25 bg-white/10 text-white hover:bg-white/10 hover:text-white"
      )}
    >
      <Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.5} />
      <span className="flex-1 whitespace-nowrap">{label}</span>
      {count != null && count > 0 ? <span className="font-mono text-xs tabular-nums text-faint-on-dark">{count}</span> : null}
    </button>
  );
  const NavSection = ({ children }: { children: string }) => (
    <div className="mb-2 mt-6 px-3 text-xs font-medium text-faint-on-dark">{children}</div>
  );
  const syncColor = store.sync.state === "connected" ? "text-ok-on-dark" : store.sync.state === "failed" ? "text-danger-on-dark" : "text-faint-on-dark";
  const navItems: { t: Tab; label: string; icon: LucideIcon; count?: number }[] = [
    { t: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { t: "properties", label: "Properties", icon: Building2 },
    { t: "documents", label: "Documents", icon: FolderOpen },
    { t: "leases", label: "Leases & terms", icon: ScrollText, count: pendingTerms },
    { t: "billing", label: "Billing & schedules", icon: ReceiptText },
    { t: "findings", label: "Findings", icon: ScanSearch, count: openFindings },
    { t: "proof", label: "Proof folder", icon: FolderCheck },
    { t: "payments", label: "Payments", icon: Banknote },
    { t: "tds", label: "Tax deductions", icon: Landmark, count: missingCerts },
    { t: "sales", label: "Sales rent", icon: TrendingUp },
    { t: "reports", label: "Reports", icon: BarChart3 },
    { t: "settings", label: "Settings", icon: SettingsIcon },
  ];
  const navSections: [string, Tab][] = [
    ["Overview", "dashboard"], ["Portfolio", "properties"], ["Billing", "billing"], ["Money & tax", "payments"], ["Sales & reports", "sales"], ["Workspace", "settings"],
  ];

  return (
    <div className="flex min-h-screen">
      <aside className="sticky top-0 hidden h-screen w-[264px] shrink-0 flex-col overflow-y-auto bg-pine p-5 text-on-pine md:flex">
        <span className="logo px-1">Rent<em>Ledger</em></span>
        {navSections.map(([label, first]) => (
          <div key={label}>
            <NavSection>{label}</NavSection>
            {navItems.filter((n) => {
              const order = navItems.map((x) => x.t);
              const start = order.indexOf(first);
              const next = navSections[navSections.indexOf(navSections.find((s) => s[1] === first)! ) + 1];
              const end = next ? order.indexOf(next[1]) : order.length;
              return order.indexOf(n.t) >= start && order.indexOf(n.t) < end;
            }).map((n) => <NavItem key={n.t} {...n} />)}
          </div>
        ))}
        <div className="mt-auto px-3 pt-8 text-xs leading-relaxed text-faint-on-dark">
          <span className={syncColor}>
            {store.sync.state === "connected" ? `${store.sync.system} sync connected` : store.sync.state === "failed" ? `${store.sync.system} sync failed — findings paused` : "No accounting connected"}
          </span>
          {store.sync.lastSyncAt && <><br />Last sync: {store.sync.lastSyncAt}</>}
        </div>
      </aside>

      <a className="skip-link" href="#main-content">Skip to content</a>
      <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8" id="main-content">
        <div className="mb-3 flex gap-1.5 overflow-x-auto pb-2 md:hidden" aria-label="Sections">
          {navItems.map((n) => <NavItem key={n.t} {...n} className="w-auto shrink-0" />)}
        </div>
        <div className="no-print mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="text-xs text-muted-foreground">
            <strong className="text-foreground">{store.orgName}</strong>
            {store.city ? ` · ${store.city}` : ""}
            {user.provider && user.provider !== "local" ? ` · Signed in with ${providerDisplay(user.provider)}` : ""}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Badge variant="neutral">{me.role}</Badge>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ember text-sm font-semibold text-white">{initials(user.name)}</span>
            <span className="text-xs"><strong>{user.name}</strong><br /><span className="text-muted-foreground">{user.email}</span></span>
            <Button variant="ghost" size="sm" onClick={() => void signOut()}><LogOut className="h-4 w-4" /> Sign out</Button>
          </div>
        </div>

        {paymentNotice && (
          <div className={`notice ${paymentNotice.ok ? "notice-green" : "notice-red"} mb-4`}>
            {paymentNotice.text}{" "}
            <Button variant="ghost" size="sm" onClick={() => setPaymentNotice(null)}>Dismiss</Button>
          </div>
        )}
        {syncError && (
          <div className="notice notice-red mb-4">
            {syncError}{" "}
            <Button variant="ghost" size="sm" onClick={() => setSyncError("")}>Dismiss</Button>
          </div>
        )}
        {store.findingsPaused.paused && (
          <div className="notice mb-4">
            <strong>New findings paused.</strong> {store.findingsPaused.reason}
          </div>
        )}

        <div key={tab} ref={pageRef}>
        {tab === "dashboard" && <Dashboard key="dashboard" store={store} me={me} grantor={grantor} go={setTab} />}
        {tab === "properties" && <Properties key="properties" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "documents" && <Documents key="documents" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "leases" && <LeasesScreen key="leases" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "billing" && <Billing key="billing" store={store} act={act} me={me} grantor={grantor} go={setTab} openFinding={openFinding} />}
        {tab === "findings" && <FindingsList key="findings" store={store} act={act} me={me} grantor={grantor} go={setTab} selectedUid={selectedFinding} onSelect={setSelectedFinding} />}
        {tab === "proof" && <ProofFolder key="proof" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "payments" && <PaymentsScreen key="payments" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "tds" && <TdsScreen key="tds" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "sales" && <SalesScreen key="sales" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "reports" && <ReportsScreen key="reports" store={store} act={act} me={me} grantor={grantor} go={setTab} />}
        {tab === "settings" && <SettingsPage key="settings" store={store} act={act} me={me} />}
        </div>
      </main>
    </div>
  );
}
