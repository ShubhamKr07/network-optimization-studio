import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useKeepCohort, getListCohortsQueryKey } from "@workspace/api-client-react";
import { describeWriteError } from "@/lib/describeWriteError";

const CHICAGO_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", year: "numeric", month: "long", day: "numeric" });

/** Shown only once the 7-day warning has gone out (the server sends `deletesOn` only then). Keep restarts the 90 days. */
export function ExpiryBanner({ cohortId, deletesOn }: { cohortId: number; deletesOn: string | null }) {
  const queryClient = useQueryClient();
  const keep = useKeepCohort();
  const [error, setError] = useState<string | null>(null);
  if (!deletesOn) return null;
  return (
    <div role="status" data-testid="expiry-banner" className="mt-3 flex flex-wrap items-center gap-3 rounded-md border border-input px-3 py-2 text-sm">
      <span>This cohort will be deleted on {CHICAGO_DATE.format(new Date(deletesOn))} because it has had no activity for 90 days.</span>
      <button type="button" data-testid="button-keep-cohort" disabled={keep.isPending} className="rounded-md border border-input px-3 py-1 text-[13px]"
        onClick={() => { setError(null); keep.mutate({ id: cohortId }, {
          onSuccess: () => void queryClient.invalidateQueries({ queryKey: getListCohortsQueryKey() }),
          onError: (err) => setError(describeWriteError(err, "Could not keep the cohort.")),
        }); }}>Keep This Cohort</button>
      {error && <p role="alert" data-testid="alert-keep-error" className="w-full text-sm text-destructive">{error}</p>}
    </div>
  );
}
