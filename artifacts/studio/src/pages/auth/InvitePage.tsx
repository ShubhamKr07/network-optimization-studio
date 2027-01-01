import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useGetCurrentAuthUser, usePreviewInvite, useAcceptInvite, useRegisterWithInvite, getGetCurrentAuthUserQueryKey } from "@workspace/api-client-react";
import { CoverShell } from "@/components/auth/CoverShell";
import { TermsConsent } from "@/components/auth/TermsConsent";
import { PrivacyNoticeNote } from "@/components/PrivacyNoticeNote";
import { describeWriteError } from "@/lib/describeWriteError";

// The fragment does not survive a navigation, so a log-in detour carries the token in sessionStorage (tab-scoped).
const TOKEN_KEY = "nos_invite_token";
const tokenFromHash = () => new URLSearchParams(window.location.hash.replace(/^#/, "")).get("token") ?? "";
// sessionStorage throws in some private modes; the detour then simply does not carry the token.
const store = {
  get: () => { try { return sessionStorage.getItem(TOKEN_KEY); } catch { return null; } },
  set: (t: string) => { try { sessionStorage.setItem(TOKEN_KEY, t); } catch { /* no detour storage */ } },
  clear: () => { try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* nothing stored */ } },
};
type Preview = { email: string; cohortName: string; instructorName: string };

/** `/invite#token=...`: an emailed invitation. The invited address is locked; a new student sets a password, an existing one accepts. */
export function InvitePage() {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const me = useGetCurrentAuthUser();
  const preview = usePreviewInvite();
  const accept = useAcceptInvite();
  const register = useRegisterWithInvite();
  const [token] = useState(() => tokenFromHash() || store.get() || "");
  const [invite, setInvite] = useState<Preview | null>(null);
  const [failure, setFailure] = useState<"gone" | "retry" | null>(token ? null : "gone");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Keep the token out of history and any later Referer; it lives in component state from here on.
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    if (token) preview.mutate({ data: { token } }, { onSuccess: setInvite, onError: (err) => setFailure((err as { status?: number } | null)?.status === 404 ? "gone" : "retry") });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  const done = () => { store.clear(); navigate("/", { replace: true }); };

  if (failure === "retry") return <CoverShell><p className="note" data-testid="invite-retry">We could not check this invitation. Reload the page to try again.</p></CoverShell>;
  if (failure) return <CoverShell><p className="note" data-testid="invite-inactive">This invitation is no longer valid. Ask your instructor to send a new one.</p></CoverShell>;
  if (!invite) return <CoverShell><p className="note">Loading…</p></CoverShell>;

  const user = me.data?.user;
  return (
    <CoverShell>
      <p className="note">{invite.instructorName} invited you to <strong data-testid="text-invite-class">{invite.cohortName}</strong>.</p>
      <PrivacyNoticeNote />
      {error && <p className="note error" role="alert" data-testid="alert-invite-error">{error}</p>}
      {user ? (
        user.email.toLowerCase() === invite.email.toLowerCase() ? (
          <button type="button" className="go" data-testid="button-accept-invite" disabled={accept.isPending} onClick={() => {
            setError(null);
            accept.mutate({ data: { token } }, {
              onSuccess: () => { void queryClient.invalidateQueries({ queryKey: getGetCurrentAuthUserQueryKey() }); done(); },
              onError: (err) => setError(describeWriteError(err, "Could not accept the invitation.")),
            });
          }}>Accept Invitation</button>
        ) : (
          <p className="note error" data-testid="invite-wrong-email">This invitation is for {invite.email}. Log out and open it again with that address.</p>
        )
      ) : (
        <form onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          register.mutate({ data: { token, password, acceptTerms: true } }, {
            onSuccess: (data) => { queryClient.setQueryData(getGetCurrentAuthUserQueryKey(), data); done(); },
            onError: (err) => setError(describeWriteError(err, "Could not create the account.")),
          });
        }}>
          <div>
            <label htmlFor="invite-email">Email</label>
            <input id="invite-email" type="email" value={invite.email} disabled readOnly data-testid="input-invite-email" />
          </div>
          <div>
            <label htmlFor="invite-password">Password</label>
            <input id="invite-password" type="password" maxLength={128} minLength={8} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} data-testid="input-invite-password" />
          </div>
          <TermsConsent checked={terms} onCheckedChange={setTerms} />
          <button type="submit" className="go" data-testid="button-create-invite-account" disabled={register.isPending || !terms || password.length < 8}>Create Account</button>
          <p className="hint">
            Already have an account?{" "}
            <Link href="/login?next=/invite" data-testid="link-invite-login" onClick={() => store.set(token)}>Log in</Link>
          </p>
        </form>
      )}
    </CoverShell>
  );
}
