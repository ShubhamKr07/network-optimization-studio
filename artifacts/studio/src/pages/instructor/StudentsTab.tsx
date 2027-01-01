import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListCohortMembers, useAddCohortInvites, useSendCohortInvite, useCancelCohortMember, useRemoveCohortMember, getListCohortMembersQueryKey, getListCohortsQueryKey, type Cohort,
} from "@workspace/api-client-react";
import { describeWriteError } from "@/lib/describeWriteError";

const STATUS_LABEL: Record<string, string> = { joined: "Joined", invited: "Invited", not_sent: "Not sent", link_ended: "Link ended", left: "Left" };
const MAX_AT_ONCE = 200; // the server's own limit and sentence

const fmt = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString() : "");
const dateOf = (m: { status: string; joinedAt?: string | null; leftAt?: string | null; inviteEndsAt?: string | null; inviteSentAt?: string | null }) =>
  m.status === "joined" ? fmt(m.joinedAt) : m.status === "left" ? fmt(m.leftAt) : m.status === "invited" ? `Ends ${fmt(m.inviteEndsAt)}` : m.status === "link_ended" ? `Ended ${fmt(m.inviteEndsAt)}` : "";

/** The roster (email, status, dates) and the add-students box. No name or student id is ever shown or taken. */
export function StudentsTab({ cohort }: { cohort: Cohort }) {
  const queryClient = useQueryClient();
  const list = useListCohortMembers(cohort.id);
  const add = useAddCohortInvites();
  const send = useSendCohortInvite();
  const cancel = useCancelCohortMember();
  const remove = useRemoveCohortMember();
  const [text, setText] = useState("");
  const [summary, setSummary] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The panel's joined count comes from the cohort list, so a roster change refreshes both.
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: getListCohortMembersQueryKey(cohort.id) });
    void queryClient.invalidateQueries({ queryKey: getListCohortsQueryKey() });
  };
  const act = (m: typeof send, memberId: number, fallback: string) => {
    setError(null);
    m.mutate({ id: cohort.id, memberId }, { onSuccess: refresh, onError: (err) => setError(describeWriteError(err, fallback)) });
  };

  function submit() {
    const emails = text.split(/[\s,;]+/).filter(Boolean);
    setError(null); setSummary(null);
    if (emails.length > MAX_AT_ONCE) { setError("At most 200 addresses at a time."); return; }
    add.mutate({ id: cohort.id, data: { emails } }, {
      onSuccess: (r) => {
        setText("");
        setSummary(`${r.added} added, ${r.sent} sent`
          + (r.alreadyInClass ? `, ${r.alreadyInClass} already in the class` : "")
          + (r.invalid.length ? `, ${r.invalid.length} not valid: ${r.invalid.join(", ")}` : "")
          + (r.failed ? `, ${r.failed} could not be sent` : "") + "."
          + (r.limited ? " Daily invitation limit reached. The rest are saved as Not sent." : ""));
        refresh();
      },
      onError: (err) => setError(describeWriteError(err, "Could not add the invitations.")),
    });
  }

  return (
    <section aria-label="Students" className="grid gap-4">
      <div className="grid gap-2">
        <label htmlFor="invite-emails" className="text-sm font-semibold">Add students by email</label>
        <textarea id="invite-emails" rows={3} value={text} onChange={(e) => setText(e.target.value)} data-testid="input-invite-emails"
          className="rounded-md border border-input px-2 py-1 text-[13px]" placeholder="One address per line, or separated by commas" />
        <div><button type="button" data-testid="button-send-invites" className="rounded-md border border-input px-3 py-1 text-[13px]" disabled={!text.trim() || add.isPending} onClick={submit}>Send Invitations</button></div>
        {summary && <p role="status" className="text-[13px]" data-testid="text-invite-summary">{summary}</p>}
        {error && <p role="alert" className="text-[13px] text-destructive" data-testid="alert-students-error">{error}</p>}
      </div>
      {list.isError ? (
        <p className="text-sm">Couldn't load your students. <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></p>
      ) : !list.data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.data.items.length === 0 ? (
        <p className="text-sm" data-testid="text-no-members">No students yet. Share the class link or add their email addresses above.</p>
      ) : (
        <table className="w-full text-left text-[13px]">
          <thead><tr><th className="py-1 font-medium">Email</th><th className="py-1 font-medium">Status</th><th className="py-1 font-medium">Date</th><th className="py-1 font-medium"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {list.data.items.map((m) => (
              <tr key={m.id} data-testid={`member-row-${m.id}`} className="border-t border-border">
                <td className="py-1">{m.email}</td>
                <td className="py-1" data-testid={`member-status-${m.id}`}>{STATUS_LABEL[m.status] ?? m.status}</td>
                <td className="py-1">{dateOf(m)}</td>
                <td className="py-1 text-right">
                  {m.status === "joined" && <button type="button" data-testid={`button-remove-${m.id}`} aria-label={`Remove ${m.email}`} disabled={remove.isPending} className="underline disabled:opacity-50" onClick={() => act(remove, m.id, "Could not remove the student.")}>Remove</button>}
                  {(m.status === "invited" || m.status === "not_sent" || m.status === "link_ended") && (
                    <>
                      <button type="button" data-testid={`button-resend-${m.id}`} aria-label={`Resend invitation to ${m.email}`} disabled={send.isPending} className="mr-3 underline disabled:opacity-50" onClick={() => act(send, m.id, "Could not send the invitation.")}>Resend</button>
                      <button type="button" data-testid={`button-cancel-${m.id}`} aria-label={`Cancel invitation for ${m.email}`} disabled={cancel.isPending} className="underline disabled:opacity-50" onClick={() => act(cancel, m.id, "Could not cancel the invitation.")}>Cancel</button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
