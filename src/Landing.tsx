import {useEffect, useRef, useState} from "react";
import {ApiError, authApi, friendlyAuthError} from "./api";
import {auth} from "./lib/firebase";
import {RecaptchaVerifier, signInWithPhoneNumber, type ConfirmationResult} from "firebase/auth";
import {Field} from "./ui";
import {Button} from "./components/ui/button";
import {Badge} from "./components/ui/badge";
import {Input} from "./components/ui/input";
import {} from "./components/ui/card";

/* ---------- session user (from the server) ---------- */

export interface SessionUser {
  name: string;
  email: string;
  provider: string; // "local" | "google" | "microsoft"
}

/* ---------- landing ---------- */

export function Landing({ onLogin, onSignup }: { onLogin: () => void; onSignup: () => void }) {
  const audit = () => {
    window.history.replaceState({}, "", "/?plan=pilot");
    onSignup();
  };
  const wrap = "mx-auto w-full max-w-[1160px] px-6";
  const h2 = "text-[32px] font-medium leading-tight";
  const sub = "mt-3 max-w-[680px] text-[17px] leading-relaxed text-muted-foreground";

  const previewRows: [string, string, boolean][] = [
    ["Expected rent · Apr 2025", "₹10,58,400", false],
    ["Billed", "₹10,08,000", false],
    ["Difference", "₹50,400", true],
  ];

  return (
    <div className="min-h-screen bg-background font-sans text-foreground">
      <header className="mx-auto flex w-full max-w-[1160px] items-center justify-between px-6 py-5">
        <span className="logo">Rent<em>Ledger</em></span>
        <nav className="flex items-center gap-7 text-[15px]">
          <a href="#pricing" className="hidden font-medium text-foreground no-underline hover:underline hover:underline-offset-4 sm:block">Pricing</a>
          <button type="button" onClick={onLogin} className="font-medium text-foreground underline-offset-4 hover:underline">Sign in</button>
        </nav>
      </header>

      <section className={`${wrap} grid items-center gap-14 pb-24 pt-14 lg:grid-cols-[1.05fr_0.95fr] lg:pt-20`}>
        <div>
          <h1 className="text-[clamp(38px,4.6vw,58px)] font-medium leading-[1.08] tracking-[-0.01em]">Are you billing what your leases say</h1>
          <p className="mt-6 max-w-[560px] text-[19px] leading-relaxed text-muted-foreground">
            RentLedger checks your invoices, charges and receipts against your signed leases, and shows the clause and the calculation behind every gap
          </p>
          <div className="mt-9 flex flex-wrap items-center gap-5">
            <Button size="lg" onClick={audit}>Audit up to 10 leases</Button>
            <span className="text-sm text-muted-foreground">₹50,000 once · Nothing reaches a tenant without your approval</span>
          </div>
        </div>

        <div className="rounded-xl border bg-card p-6 text-card-foreground">
          <div className="flex items-start justify-between gap-4">
            <div>
              <div className="text-[17px] font-medium">Missed rent increase</div>
              <div className="mt-1 text-sm text-muted-foreground">Sunrise Textiles Pvt Ltd · Floor 5, Unit 501 · Apr 2025</div>
            </div>
            <Badge variant="warn">In review</Badge>
          </div>
          <div className="mt-5 rounded-lg bg-raise px-4 py-3.5">
            <p className="text-[15px] leading-relaxed">“Rent shall increase by 5% on 1 April every year”</p>
            <p className="mt-1.5 text-xs text-muted-foreground">Clause 4.2 · page 9 · lease document</p>
          </div>
          <div className="mt-2">
            {previewRows.map(([label, value, hot]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 border-b border-dashed border-border py-2.5 text-[15px] last:border-b-0">
                <span className={hot ? "font-medium" : "text-muted-foreground"}>{label}</span>
                <span className={`font-mono tabular-nums ${hot ? "font-semibold text-ember" : ""}`}>{value}</span>
              </div>
            ))}
          </div>
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">Clause and calculation attached. Nothing is sent to the tenant until the Finance Head approves it</p>
        </div>
      </section>

      <section className={`${wrap} border-t border-border py-20`}>
        <h2 className={h2}>Where the money leaks</h2>
        <div className="mt-10 border-t border-border">
          {[
            ["A rent increase gets missed", "The date sits in an amendment nobody re-read, so rent is lost every month until someone notices"],
            ["Charges never reach the invoice", "HVAC, parking, signage and maintenance use are recorded somewhere else and never billed"],
            ["A short payment nobody can explain", "Tax deducted, a dispute and a real shortfall look the same in the bank, so money is written off or chased wrongly"],
            ["Tax credit goes missing", "The deduction is not reported, or is reported against the wrong PAN, and the cash stays tied up"],
            ["Proof takes too long to gather", "The clause is in one file, the invoice in another and the approval in an inbox, so claims get dropped"],
          ].map(([t, d]) => (
            <div key={t} className="grid items-baseline gap-2 border-b border-border py-5 md:grid-cols-[320px_1fr] md:gap-8">
              <h3 className="text-[17px] font-medium">{t}</h3>
              <p className="m-0 leading-relaxed text-muted-foreground">{d}</p>
            </div>
          ))}
        </div>
        <p className="mt-8 max-w-[720px] text-sm leading-relaxed text-muted-foreground">
          Example, not a promise: a fully let 2,00,000 sq ft building at ₹96 per sq ft bills about ₹23 crore a year. If 0.5% leaks, that is about ₹11.5 lakh a year. Rent arrears generally have a three-year limit, so older months can be lost for good.
        </p>
      </section>

      <section className={`${wrap} border-t border-border py-20`}>
        <h2 className={h2}>How it works</h2>
        <p className={sub}>RentLedger sits beside Tally or Zoho Books. It does not replace them, and it never holds money</p>
        <div className="mt-10 border-t border-border">
          {[
            ["Add your leases", "Property, tenant and lease, with the signed documents attached to every term"],
            ["Confirm the terms", "A reviewer checks each term against its document, page and clause before it counts"],
            ["Compare billing", "Expected charges are built month by month from the confirmed terms and compared with your invoices"],
            ["Approve and recover", "Every gap carries its clause and calculation. The Finance Head approves before anything reaches the tenant"],
            ["Match receipts", "Bank receipts are matched to invoices, part payments included. Short payments get a reason, and tax deducted is confirmed only with its certificate"],
            ["Sales rent and lender report", "Rent from tenant sales is checked yearly, and the lender report marks every figure confirmed or not"],
          ].map(([t, d], i) => (
            <div key={t} className="grid items-baseline gap-2 border-b border-border py-5 md:grid-cols-[310px_1fr] md:gap-8">
              <h3 className="text-[17px] font-medium"><span className="mr-3 font-mono text-[15px] tabular-nums text-ember">{i + 1}</span>{t}</h3>
              <p className="m-0 leading-relaxed text-muted-foreground">{d}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="pricing" className={`${wrap} border-t border-border py-20`}>
        <h2 className={h2}>Price</h2>
        <div className="mt-10 max-w-[760px] text-[21px] leading-relaxed">
          <p className="m-0 py-3 font-mono tabular-nums">₹50,000 once, for up to 10 leases</p>
          <p className="m-0 border-t border-border py-3 font-mono tabular-nums">15% of past dues you receive — the ₹50,000 comes off this</p>
          <p className="m-0 border-t border-border py-3 font-mono tabular-nums">Monitoring afterwards: ₹0.10 per sq ft a month, minimum ₹10,000</p>
          <p className="m-0 border-t border-border py-3 text-base text-muted-foreground">Prices before GST</p>
        </div>
        <details className="mt-8 max-w-[680px]">
          <summary className="cursor-pointer text-[15px] font-medium underline underline-offset-4">Success-fee terms</summary>
          <p className="mt-4 leading-relaxed text-muted-foreground">
            The 15% applies to the amount before GST that actually reaches your bank, on findings you approved. Tax deducted at source counts as received. Receipts within 12 months of approval count; deposit set-offs count at the agreed amount. The ₹50,000 comes off your first success fee.
          </p>
        </details>

      </section>

      <section className="bg-pine text-on-pine">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-8 py-16`}>
          <div className="max-w-[560px]">
            <h2 className="text-[30px] font-medium leading-tight text-white">Find out what your leases allow</h2>
            <p className="mt-3 leading-relaxed text-on-pine-dim">Start with a paid audit of up to 10 leases. The pilot fee comes off your first success fee</p>
          </div>
          <Button size="lg" className="border-0 bg-white text-foreground hover:bg-background" onClick={audit}>Audit up to 10 leases</Button>
        </div>
      </section>

      <footer className="border-t border-border">
        <div className={`${wrap} flex flex-wrap items-center justify-between gap-4 py-7 text-sm text-muted-foreground`}>
          <span className="logo text-foreground">Rent<em>Ledger</em></span>
          <span>Rent checks for commercial landlords in India · Works beside Tally and Zoho Books</span>
        </div>
      </footer>
    </div>
  );
}

/* ---------- auth screens ---------- */

function AuthShell({ title, sub, onBack, children }: { title: string; sub: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="auth-wrap">
      <aside className="auth-side">
        <div>
          <span className="logo" style={{ color: "#fff" }}>Rent<em style={{ color: "#f0643a" }}>Ledger</em></span>
          <h2 style={{ marginTop: 54 }}>Leases, bills and receipts, connected</h2>
          <p style={{ color: "#cfe0d4", maxWidth: 450 }}>
            Add a lease, confirm its terms, and compare every invoice and receipt with the expected schedule.
          </p>
        </div>
        <p className="text-xs" style={{ color: "#9db8a8" }}>Role-based access · Audit log · Your data stays in your organisation's workspace</p>
      </aside>
      <main className="auth-main">
        <div className="auth-box">
          <Button variant="ghost" size="sm" onClick={onBack} style={{ marginBottom: 18 }}>← Back to site</Button>
          <h1>{title}</h1>
          <p className="text-muted-foreground" style={{ marginTop: 6 }}>{sub}</p>
          <div style={{ marginTop: 24 }}>{children}</div>
        </div>
      </main>
    </div>
  );
}

/* Google / Microsoft sign-in runs server-side (authorization code + PKCE
   on the backend). These buttons send the browser to the API, which
   redirects to the provider; a missing client configuration comes back as
   /?oauth=not_configured and is explained on the landing page. */
function sessionUserFromMe(me: { user: { name: string; email: string; provider: string } }): SessionUser {
  return { name: me.user.name, email: me.user.email, provider: me.user.provider };
}

function PhoneAuth({ onAccount, onError }: { onAccount: (u: SessionUser) => void; onError: (m: string) => void }) {
  const [phone, setPhone] = useState("+91 ");
  const [otp, setOtp] = useState("");
  const [confirm, setConfirm] = useState<ConfirmationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const verifierRef = useRef<RecaptchaVerifier | null>(null);

  useEffect(() => () => { verifierRef.current?.clear(); verifierRef.current = null; }, []);

  const getVerifier = () => {
    if (!verifierRef.current && boxRef.current) {
      verifierRef.current = new RecaptchaVerifier(auth, boxRef.current, { size: "invisible" });
    }
    return verifierRef.current;
  };
  const resetVerifier = () => { verifierRef.current?.clear(); verifierRef.current = null; };

  const send = async () => {
    setBusy(true); onError("");
    try {
      const verifier = getVerifier();
      if (!verifier) throw new Error("Verification is still loading. Try again.");
      const confirmation = await signInWithPhoneNumber(auth, phone.trim(), verifier);
      setConfirm(confirmation);
    } catch (e) {
      onError(friendlyAuthError(e).message);
      resetVerifier();
    } finally { setBusy(false); }
  };
  const verify = async () => {
    if (!confirm) return;
    setBusy(true); onError("");
    try {
      const cred = await confirm.confirm(otp.trim());
      const me = await authApi.afterPhoneSignIn(cred.user);
      onAccount({ name: me.user.name, email: me.user.email, provider: "phone" });
    } catch (e) {
      onError(friendlyAuthError(e).message);
    } finally { setBusy(false); }
  };

  return (
    <div>
      <div ref={boxRef} />
      <Field label="Mobile number">
        <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" inputMode="tel" autoComplete="tel" />
      </Field>
      {confirm ? (
        <Field label="One-time code from SMS">
          <Input value={otp} onChange={(e) => setOtp(e.target.value)} placeholder="6-digit code" inputMode="numeric" autoComplete="one-time-code" />
        </Field>
      ) : null}
      {confirm ? (
        <div className="flex gap-2">
          <Button type="button" className="flex-1" disabled={busy || otp.trim().length < 6} onClick={() => void verify()}>{busy ? "Verifying…" : "Verify code"}</Button>
          <Button type="button" variant="outline" disabled={busy} onClick={() => { setConfirm(null); setOtp(""); resetVerifier(); }}>Change number</Button>
        </div>
      ) : (
        <Button type="button" variant="outline" className="w-full" disabled={busy || phone.trim().length < 10} onClick={() => void send()}>{busy ? "Sending code…" : "Send OTP to my phone"}</Button>
      )}
    </div>
  );
}

function OAuthButtons({ onAccount, onError }: { onAccount: (u: SessionUser) => void; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [showPhone, setShowPhone] = useState(false);
  const google = async () => {
    setBusy(true); onError("");
    try {
      const me = await authApi.signInWithGoogle();
      onAccount(sessionUserFromMe(me));
    } catch (e) {
      onError(friendlyAuthError(e).message);
    } finally { setBusy(false); }
  };
  return (
    <div>
      <Button type="button" variant="outline" className="w-full" disabled={busy} onClick={() => void google()}>
        <span style={{ fontWeight: 600, color: "#4285F4" }}>G</span> Continue with Google
      </Button>
      {showPhone ? (
        <>
          <div className="or">continue with phone</div>
          <PhoneAuth onAccount={onAccount} onError={onError} />
        </>
      ) : (
        <Button type="button" variant="outline" className="mt-2.5 w-full" onClick={() => setShowPhone(true)}>Continue with phone</Button>
      )}
      <div className="or">or continue with email</div>
    </div>
  );
}

export function LoginPage({ onAccount, onSignup, onForgot, onBack, initialError }: { onAccount: (u: SessionUser) => void; onSignup: () => void; onForgot: () => void; onBack: () => void; initialError?: string }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState(initialError ?? "");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      const me = await authApi.login(email.trim(), password);
      onAccount(sessionUserFromMe(me));
    } catch (err) {
      setErr(err instanceof ApiError ? err.message : (err as Error).message || "Sign-in failed. Please try again.");
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Sign in" sub="Sign in to your workspace." onBack={onBack}>
      <OAuthButtons onAccount={onAccount} onError={setErr} />
      <form onSubmit={submit}>
        <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        {err && <div className="notice notice-red">{err}</div>}
        <Button className="h-11 w-full" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
      </form>
      <div className="spread" style={{ marginTop: 16 }}>
        <Button variant="ghost" size="sm" onClick={onForgot}>Forgot password?</Button>
        <span className="small muted">New here? <Button variant="ghost" size="sm" onClick={onSignup}>Create a workspace</Button></span>
      </div>
    </AuthShell>
  );
}

export function SignupPage({ onAccount, onLogin, onBack }: { onAccount: (u: SessionUser) => void; onLogin: () => void; onBack: () => void }) {
  const [name, setName] = useState(""); const [email, setEmail] = useState("");
  const [org, setOrg] = useState(""); const [city, setCity] = useState("");
  const [password, setPassword] = useState(""); const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    if (password.length < 8) { setErr("Use at least 8 characters for your password."); return; }
    if (password !== confirm) { setErr("Passwords don’t match."); return; }
    setBusy(true);
    try {
      const me = await authApi.signup(name.trim(), email.trim(), password, org.trim(), city.trim());
      onAccount(sessionUserFromMe(me));
    } catch (err) {
      setErr(err instanceof ApiError ? err.message : (err as Error).message || "Could not create the workspace. Please try again.");
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Create your workspace" sub="You start as Finance Head. Add your team in Settings." onBack={onBack}>
      <OAuthButtons onAccount={onAccount} onError={setErr} />
      <form onSubmit={submit}>
        <Field label="Full name"><Input value={name} onChange={(e) => setName(e.target.value)} required /></Field>
        <Field label="Work email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
        <Field label="Organisation"><Input value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Company name" required /></Field>
        <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required /></Field>
        <Field label="Confirm password"><Input type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></Field>
        {err && <div className="notice notice-red">{err}</div>}
        <Button className="h-11 w-full" type="submit" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</Button>
      </form>
      <p className="small muted" style={{ marginTop: 16 }}>
        Already have an account? <Button variant="ghost" size="sm" onClick={onLogin}>Sign in</Button>
      </p>
    </AuthShell>
  );
}

export function OnboardPage({ user, onDone, onBack }: { user: SessionUser; onDone: () => void; onBack: () => void }) {
  const [name, setName] = useState(user.name);
  const [org, setOrg] = useState("");
  const [city, setCity] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try {
      await authApi.createOrg(org.trim(), city.trim(), name.trim());
      onDone();
    } catch (err) {
      setErr(err instanceof ApiError ? err.message : (err as Error).message || "Could not create the workspace. Please try again.");
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Set up your workspace" sub={user.email ? `Signed in as ${user.email}.` : "One last step."} onBack={onBack}>
      <form onSubmit={submit}>
        <Field label="Your name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" required /></Field>
        <Field label="Organisation"><Input value={org} onChange={(e) => setOrg(e.target.value)} placeholder="Company name" required /></Field>
        <Field label="City"><Input value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" /></Field>
        {err && <div className="notice notice-red">{err}</div>}
        <Button className="h-11 w-full" type="submit" disabled={busy}>{busy ? "Creating…" : "Create workspace"}</Button>
      </form>
    </AuthShell>
  );
}

export function ForgotPage({ onBack, onLogin }: { onBack: () => void; onLogin: () => void }) {
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try {
      await authApi.forgot(email.trim());
      setDone(true);
    } catch (err) {
      setErr(err instanceof ApiError ? err.message : (err as Error).message || "Could not send the reset email. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <AuthShell title="Reset your password" sub="Enter your account email. We'll send a reset link." onBack={onBack}>
      {done ? (
        <div>
          <div className="notice notice-green">If an account exists for <strong>{email}</strong>, a reset link is on its way. It works for one hour.</div>
          <Button className="w-full" style={{ padding: "12px" }} onClick={onLogin}>Back to sign in</Button>
        </div>
      ) : (
        <form onSubmit={submit}>
          <Field label="Account email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
          {err && <div className="notice notice-red">{err}</div>}
          <Button className="h-11 w-full" type="submit" disabled={busy}>{busy ? "Sending…" : "Send reset link"}</Button>
        </form>
      )}
    </AuthShell>
  );
}
