import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useLoginUser, useRegisterUser, useConfirmRegistration, useCheckInstructorEmail, getGetCurrentAuthUserQueryKey } from "@workspace/api-client-react";
import { TermsConsent } from "@/components/auth/TermsConsent";
import { CodeStep } from "@/components/auth/CodeStep";
import { CoverShell } from "@/components/auth/CoverShell";
import { PrivacyNoticeNote } from "@/components/PrivacyNoticeNote";
import { describeWriteError } from "@/lib/describeWriteError";

/** Log in / Create Account, one page. `/login` and `/register` only pick the starting mode (L4). */
export function SignIn({ initialMode }: { initialMode: "login" | "register" }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const loginUser = useLoginUser();
  const registerUser = useRegisterUser();
  const confirm = useConfirmRegistration();
  const emailCheck = useCheckInstructorEmail();
  const [mode, setMode] = useState(initialMode);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [step, setStep] = useState<"form" | "code">("form");
  const [role, setRole] = useState<"student" | "instructor">("student");
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [facultyUrl, setFacultyUrl] = useState("");
  const [verdict, setVerdict] = useState<{ result: string; message?: string } | null>(null);
  const [retryAfterSec, setRetryAfterSec] = useState<number | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resent, setResent] = useState(false);
  const emailRef = useRef(email);
  emailRef.current = email;
  // WQF-B2 — ResetPassword lands here when the reset could not sign the
  // student in (terms not yet accepted). Read once; wouter's path excludes search.
  const [passwordChanged] = useState(() => new URLSearchParams(window.location.search).get("reset") === "done");

  // IPD1.10 — the class link and invitation hand-offs. Read once; `next` is honoured only for these two exact paths (no open redirect).
  const [joinCode] = useState(() => new URLSearchParams(window.location.search).get("join"));
  const [nextPath] = useState(() => {
    const n = new URLSearchParams(window.location.search).get("next");
    return n && /^\/(join\/[A-Za-z0-9_-]+|invite)$/.test(n) ? n : null;
  });

  // The resend wait is a fact about the next few seconds; when it is over the button and the sentence go with it.
  useEffect(() => {
    if (retryAfterSec === null) return;
    const t = setTimeout(() => setRetryAfterSec(null), retryAfterSec * 1000);
    return () => clearTimeout(t);
  }, [retryAfterSec]);

  const create = mode === "register";
  const mutation = create ? registerUser : loginUser;
  const passwordTooShort = create && password.length > 0 && password.length < 8;
  // Either request in flight locks both modes, so a second mutation can't race the first.
  const busy = loginUser.isPending || registerUser.isPending;
  const instructor = create && role === "instructor";
  const blockedByCheck = instructor && verdict?.result === "stop";
  const instructorIncomplete = instructor && !(firstName.trim() && lastName.trim() && facultyUrl.trim());

  function switchMode(next: "login" | "register") {
    loginUser.reset();
    registerUser.reset(); // a mode's old error must not reappear after the student has moved on
    setMode(next);
  }

  // The server repeats this check at register; the page runs it on blur so a personal address is stopped before the form is filled in.
  // A failed check fails open (the server repeats it at register); a reply for an address no longer in the field is dropped.
  function runCheck(isInstructor = instructor) {
    if (!isInstructor || !email) return;
    const asked = email;
    emailCheck.mutate({ data: { email } }, {
      onSuccess: (v) => { if (emailRef.current === asked) setVerdict(v); },
      onError: () => setVerdict(null),
    });
  }

  function buildRegisterBody() {
    return instructor
      ? { email, password, acceptTerms: true as const, wantsInstructor: true, firstName: firstName.trim(), lastName: lastName.trim(), facultyUrl: facultyUrl.trim() }
      : { email, password, acceptTerms: true as const, ...(joinCode && { joinLinkCode: joinCode }) };
  }

  const retryFrom = (err: unknown) => (err as { data?: { retryAfterSec?: number } } | null)?.data?.retryAfterSec ?? null;

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (passwordTooShort || !acceptedTerms || blockedByCheck || instructorIncomplete) return;
    if (create) {
      // No account exists yet: register answers "pending" and the code step finishes the sign-up.
      registerUser.mutate({ data: buildRegisterBody() }, { onSuccess: () => { setStep("code"); setRetryAfterSec(null); } });
      return;
    }
    loginUser.mutate(
      { data: { email, password, acceptTerms: true } },
      {
        onSuccess: (data) => {
          // Write the cache synchronously instead of invalidating + waiting
          // on a refetch: navigating to "/" immediately races Gate()'s
          // auth-gated render against that refetch, and on a slow enough
          // round trip (e.g. real cross-origin network latency), Gate()
          // still sees no user, redirects the new "/" URL to "/login", and
          // the app lands on the wrong page instead of Landing.
          queryClient.setQueryData(getGetCurrentAuthUserQueryKey(), data);
          navigate(nextPath ?? (joinCode && /^[A-Za-z0-9_-]+$/.test(joinCode) ? `/join/${joinCode}` : "/"), { replace: true });
        },
      },
    );
  }

  // describeWriteError turns the server's machine codes into sentences; only the class-link 404 needs page context.
  const errorMessage = mutation.isError
    ? create && joinCode && (mutation.error as { status?: number } | null)?.status === 404
      ? "This class link is not active."
      : describeWriteError(mutation.error, create ? "Could not create the account. Please try again." : "Could not log in. Please try again.")
    : null;
  const confirmError = confirm.isError ? describeWriteError(confirm.error, "Could not confirm the code. Please try again.") : null;

  if (step === "code") {
    return (
      <CoverShell>
        <CodeStep
          email={email}
          confirming={confirm.isPending}
          resending={registerUser.isPending}
          error={confirmError}
          retryAfterSec={retryAfterSec}
          resendError={resendError}
          resent={resent}
          onBack={() => { setStep("form"); registerUser.reset(); confirm.reset(); setRetryAfterSec(null); setResendError(null); setResent(false); }}
          onConfirm={(code) => confirm.mutate({ data: { email, code } }, {
            onSuccess: (data) => { queryClient.setQueryData(getGetCurrentAuthUserQueryKey(), data); navigate("/", { replace: true }); },
          })}
          onResend={() => {
            setResendError(null); setResent(false);
            registerUser.mutate({ data: buildRegisterBody() }, {
              onSuccess: () => { setRetryAfterSec(null); setResent(true); confirm.reset(); },
              onError: (e) => { const sec = retryFrom(e); setRetryAfterSec(sec); if (sec === null) setResendError(describeWriteError(e, "Could not send a new code. Please try again.")); },
            });
          }}
        />
      </CoverShell>
    );
  }

  return (
    <CoverShell>
      <div className="modes" role="group" aria-label="Log in or create an account">
        <button type="button" data-testid="mode-login" aria-pressed={!create} disabled={busy} onClick={() => switchMode("login")}>Log in</button>
        <button type="button" data-testid="mode-register" aria-pressed={create} disabled={busy} onClick={() => switchMode("register")}>Create Account</button>
      </div>
      {joinCode && <PrivacyNoticeNote />}
      <form onSubmit={handleSubmit}>
        {passwordChanged && !create && !errorMessage && (
          <p className="note" role="status" data-testid="alert-password-changed">Your password was changed. Log in to continue.</p>
        )}
        {errorMessage && (
          <p className="note error" role="alert" data-testid={create ? "alert-register-error" : "alert-login-error"}>{errorMessage}</p>
        )}
        {create && (
          <div role="radiogroup" aria-label="I am signing up as">
            <label><input type="radio" name="signup-role" checked={role === "student"} onChange={() => { setRole("student"); setVerdict(null); }} data-testid="signup-role-student" /> Student</label>{" "}
            <label><input type="radio" name="signup-role" checked={role === "instructor"} onChange={() => { setRole("instructor"); runCheck(true); }} data-testid="signup-role-instructor" /> Instructor</label>
          </div>
        )}
        {instructor && (
          <>
            <div>
              <label htmlFor="first-name">First name</label>
              <input id="first-name" required maxLength={80} autoComplete="given-name" value={firstName} onChange={(e) => setFirstName(e.target.value)} data-testid="input-first-name" />
            </div>
            <div>
              <label htmlFor="last-name">Last name</label>
              <input id="last-name" required maxLength={80} autoComplete="family-name" value={lastName} onChange={(e) => setLastName(e.target.value)} data-testid="input-last-name" />
            </div>
          </>
        )}
        <div>
          <label htmlFor="email">Email</label>
          <input id="email" type="email" required autoComplete="email" placeholder="you@example.com" value={email} onChange={(e) => { setEmail(e.target.value); setVerdict(null); }} onBlur={() => runCheck()} data-testid="input-email" />
        </div>
        {blockedByCheck && (
          <p className="note error" role="alert" data-testid="alert-email-stop">
            {verdict?.message}{" "}
            <button type="button" data-testid="button-continue-as-student" onClick={() => { setRole("student"); setVerdict(null); }}>Switch to Student</button>
          </p>
        )}
        {instructor && (
          <div>
            <label htmlFor="faculty-url">Your faculty page (web address)</label>
            <input id="faculty-url" type="url" required maxLength={2048} placeholder="https://" value={facultyUrl} onChange={(e) => setFacultyUrl(e.target.value)} data-testid="input-faculty-url" />
          </div>
        )}
        <div>
          <div className="row">
            <label htmlFor="password">Password</label>
            {/* One word, so the label row cannot wrap at phone width. */}
            {!create && <Link href="/forgot-password" data-testid="link-forgot-password">Forgot?</Link>}
          </div>
          {/* maxLength mirrors LoginRequest/RegisterRequest.password in openapi.yaml — the
              server rejects anything longer, so cap it rather than let the student type a
              password the API will refuse. */}
          <input id="password" type="password" required maxLength={128} minLength={create ? 8 : undefined} autoComplete={create ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} data-testid="input-password" />
          {passwordTooShort && <p className="field-error" data-testid="text-password-hint">Password must be at least 8 characters.</p>}
        </div>
        <TermsConsent checked={acceptedTerms} onCheckedChange={setAcceptedTerms} />
        <button type="submit" className="go" disabled={busy || !acceptedTerms || blockedByCheck || instructorIncomplete} data-testid={create ? "button-register" : "button-login"}>
          {create ? (mutation.isPending ? "Creating account…" : "Create Account") : (mutation.isPending ? "Logging in…" : "Log in")}
        </button>
      </form>
      <p className="hint">
        {create
          ? "Password: at least 8 characters. Free for students and instructors using the book; any email works, no invite code needed."
          : <>New here? Choose <strong>Create Account</strong> above.</>}
      </p>
    </CoverShell>
  );
}
