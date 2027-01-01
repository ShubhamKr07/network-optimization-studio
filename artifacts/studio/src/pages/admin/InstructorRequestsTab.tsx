import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type AdminInstructorRequest, getGetAdminInstructorRequestsQueryKey, useDecideInstructorRequest, useGetAdminInstructorRequests,
} from "@workspace/api-client-react";
import { describeWriteError } from "@/lib/describeWriteError";

const btn = "rounded-md border border-input px-3 py-1 text-[13px] hover:bg-secondary disabled:opacity-50";
const HAS_COHORTS = "This instructor still has cohorts. Ask them to delete their cohorts first.";
const GROUPS = [["waiting", "Waiting"], ["approved", "Approved"], ["declined", "Declined"]] as const;

export function InstructorRequestsTab() {
  const queryClient = useQueryClient();
  const q = useGetAdminInstructorRequests();
  const decide = useDecideInstructorRequest();
  const [error, setError] = useState<string | null>(null);

  function act(id: number, decision: "approve" | "decline" | "undo") {
    decide.mutate({ id, data: { decision } }, {
      onSuccess: () => { setError(null); void queryClient.invalidateQueries({ queryKey: getGetAdminInstructorRequestsQueryKey() }); },
      onError: (e) => setError((e as { data?: { error?: string } } | null)?.data?.error === "has_cohorts" ? HAS_COHORTS : describeWriteError(e, "Could not save the decision.")),
    });
  }
  if (q.isError) return <div className="py-10 text-center text-sm">Couldn't load the requests. <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button></div>;
  if (!q.data) return <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>;
  const data = q.data;

  const row = (r: AdminInstructorRequest) => (
    <li key={r.id} data-testid={`request-${r.id}`} className="rounded-lg border border-border bg-card p-3 text-[13px]">
      <div className="flex flex-wrap items-baseline gap-2">
        <strong>{[r.firstName, r.lastName].filter(Boolean).join(" ") || "No name given"}</strong>
        <span>{r.email}</span>
        <span className="rounded border border-border px-1.5 text-xs">{r.checkResult === "flag" ? "Flagged" : "Passed the email check"}</span>
      </div>
      <a href={r.facultyUrl} target="_blank" rel="noopener noreferrer" className="break-all underline">{r.facultyUrl}</a>
      {r.flagReason && <p className="mt-1 text-muted-foreground">{r.flagReason}</p>}
      <div className="mt-2 flex gap-2">
        {r.status === "waiting"
          ? <><button type="button" className={btn} disabled={decide.isPending} onClick={() => act(r.id, "approve")}>Approve</button>
              <button type="button" className={btn} disabled={decide.isPending} onClick={() => act(r.id, "decline")}>Decline</button></>
          : <button type="button" className={btn} disabled={decide.isPending} onClick={() => act(r.id, "undo")}>Undo</button>}
      </div>
    </li>
  );
  return (
    <section aria-label="Instructor requests" className="col-span-full grid gap-4">
      <div role="alert" className="text-[13px] text-destructive">{error}</div>
      {GROUPS.map(([k, label]) => (
        <div key={k} data-testid={`requests-${k}`}>
          <h3 className="mb-2 text-sm font-semibold">{label} ({data[k].length})</h3>
          <ul className="grid gap-2">{data[k].map(row)}</ul>
        </div>
      ))}
    </section>
  );
}
