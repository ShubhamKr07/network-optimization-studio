import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useGetJoinLinkInfo, getGetJoinLinkInfoQueryKey, useGetCurrentAuthUser, useJoinCohortByLink, getGetCurrentAuthUserQueryKey } from "@workspace/api-client-react";
import { CoverShell } from "@/components/auth/CoverShell";
import { PrivacyNoticeNote } from "@/components/PrivacyNoticeNote";
import { describeWriteError } from "@/lib/describeWriteError";

// The server's machine codes, each turned into one plain sentence here; anything else goes through describeWriteError.
const JOIN_SENTENCES: Record<string, string> = {
  domain: "This class link is only for school email addresses. Use the one your school gave you.",
  needs_invite: "You left this class earlier. Ask your instructor to invite you again.",
  not_student: "Only student accounts can join a class.",
};

/** `/join/:code`: a student opens the class link. Signed out, the page hands them to log-in or sign-up and comes back. */
export function JoinPage({ code }: { code: string }) {
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const info = useGetJoinLinkInfo(code, { query: { queryKey: getGetJoinLinkInfoQueryKey(code), retry: false } });
  const me = useGetCurrentAuthUser();
  const join = useJoinCohortByLink();
  const [error, setError] = useState<string | null>(null);

  if (info.isLoading) return <CoverShell><p className="note">Loading…</p></CoverShell>;
  if (info.isError || !info.data) return <CoverShell><p className="note" data-testid="join-inactive">This class link is not active.</p></CoverShell>;
  const { cohortName, instructorName, domainRequired } = info.data;
  const signedIn = !!me.data?.user;

  return (
    <CoverShell>
      <p className="note">You are invited to join <strong data-testid="text-join-class">{cohortName}</strong>, taught by <span data-testid="text-join-instructor">{instructorName}</span>.</p>
      {domainRequired && <p className="note" data-testid="text-join-domain">This class needs your school email address.</p>}
      <PrivacyNoticeNote />
      {error && <p className="note error" role="alert" data-testid="alert-join-error">{error}</p>}
      {signedIn ? (
        <button type="button" className="go" data-testid="button-join-class" disabled={join.isPending} onClick={() => {
          setError(null);
          join.mutate({ code }, {
            onSuccess: () => { void queryClient.invalidateQueries({ queryKey: getGetCurrentAuthUserQueryKey() }); navigate("/", { replace: true }); },
            onError: (err) => setError(JOIN_SENTENCES[(err as { data?: { error?: string } } | null)?.data?.error ?? ""] ?? describeWriteError(err, "Could not join the class.")),
          });
        }}>Join This Class</button>
      ) : (
        <p className="hint">
          <Link href={`/login?next=/join/${code}`} data-testid="link-join-login">Log in to join</Link>{" or "}
          <Link href={`/register?join=${code}`} data-testid="link-join-register">create an account</Link>
        </p>
      )}
    </CoverShell>
  );
}
