import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSetCohortLink, useReplaceCohortLink, type Cohort } from "@workspace/api-client-react";
import { Switch } from "@/components/ui/switch";
import { describeWriteError } from "@/lib/describeWriteError";
import { putCohort } from "./cohortCache";

const STEPS = ["Create your cohort", "Share the class link or send invitations", "Check the Students tab", "Turn off the labs you are not teaching"];

/** The class link and the four steps to a first class (spec §4.3). */
export function PrepareForClass({ cohort }: { cohort: Cohort }) {
  const queryClient = useQueryClient();
  const setLink = useSetCohortLink();
  const replaceLink = useReplaceCohortLink();
  const [copied, setCopied] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const refresh = (updated: Cohort) => putCohort(queryClient, updated);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 3000);
    return () => clearTimeout(t);
  }, [copied]);
  const fail = (err: unknown) => setError(describeWriteError(err, "Could not save the link."));

  return (
    <section aria-label="Prepare for class" className="grid gap-3 rounded-md border border-border p-4">
      <h3 className="text-sm font-semibold">Prepare for class</h3>
      <ol data-testid="prepare-steps" className="list-decimal pl-5 text-sm">{STEPS.map((s) => <li key={s}>{s}</li>)}</ol>
      {error && <p role="alert" className="text-sm text-destructive" data-testid="alert-link-error">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <input readOnly aria-label="Class link" value={cohort.linkUrl} data-testid="input-class-link" className="min-w-0 flex-1 rounded-md border border-input px-2 py-1 text-[13px]" />
        <button type="button" data-testid="button-copy-link" className="rounded-md border border-input px-3 py-1 text-[13px]"
          onClick={() => { setError(null); void Promise.resolve().then(() => navigator.clipboard.writeText(cohort.linkUrl)).then(() => setCopied(true), () => setError("Select the link to copy it.")); }}>Copy</button>
        {copied && <span role="status" data-testid="text-copied" className="text-[13px]">Copied</span>}
        <label className="flex items-center gap-2 text-[13px]">Link on
          <Switch checked={cohort.linkOn} data-testid="switch-link-on" aria-label="Link on" disabled={setLink.isPending}
            onCheckedChange={(on) => { setError(null); setLink.mutate({ id: cohort.id, data: { on } }, { onSuccess: refresh, onError: fail }); }} />
        </label>
      </div>
      {!cohort.linkOn && <p className="text-[13px]" data-testid="text-link-off">The class link is off. Students cannot join with it.</p>}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2 text-[13px]">
          <span data-testid="text-replace-warning">The old link stops working immediately.</span>
          <button type="button" data-testid="button-confirm-replace-link" className="rounded-md border border-input px-3 py-1" disabled={replaceLink.isPending}
            onClick={() => { setError(null); replaceLink.mutate({ id: cohort.id }, { onSuccess: (updated) => { setConfirming(false); setCopied(false); refresh(updated); }, onError: fail }); }}>Replace Now</button>
          <button type="button" data-testid="button-cancel-replace-link" className="rounded-md border border-input px-3 py-1" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      ) : (
        <div><button type="button" data-testid="button-replace-link" className="rounded-md border border-input px-3 py-1 text-[13px]" onClick={() => setConfirming(true)}>Replace Link</button></div>
      )}
    </section>
  );
}
