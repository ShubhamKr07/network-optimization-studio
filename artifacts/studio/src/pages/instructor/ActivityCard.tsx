import { useGetCohortActivity } from "@workspace/api-client-react";
import { chapterForModelId } from "@/lib/chapters";

/** Distinct students per lab over the last 7 days (spec §4.5). Counts only: the API carries no name, email or id. */
export function ActivityCard({ cohortId }: { cohortId: number }) {
  const q = useGetCohortActivity(cohortId);
  if (q.isError) return <div className="text-sm">Couldn't load the activity. <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button></div>;
  if (!q.data) return <div className="text-sm text-muted-foreground">Loading…</div>;
  const { joined, labs } = q.data;
  const quiet = labs.every((l) => l.active === 0);
  return (
    <section aria-label="Activity" className="grid gap-2">
      <h3 className="text-sm font-semibold">Last 7 days</h3>
      {quiet ? (
        <p data-testid="activity-empty" className="text-sm text-muted-foreground">No activity in the last 7 days.</p>
      ) : (
        <table className="w-full text-sm">
          <thead><tr className="text-left text-muted-foreground"><th>Lab</th><th>Active</th><th>Solved</th><th>Stuck or asked for the answer</th></tr></thead>
          <tbody>
            {labs.map((l) => {
              const ch = chapterForModelId(l.modelId);
              return (
                <tr key={l.modelId} data-testid={`activity-row-${l.modelId}`}>
                  <td>{ch ? <><span>{ch.chapter}</span>: {ch.title}</> : l.modelId}</td><td>{l.active}</td><td>{l.solved}</td><td>{l.stuck}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <p data-testid="activity-note" className="text-[13px] text-muted-foreground">Counts are students, never names. Active, solved and stuck are out of {joined} students in the class.</p>
    </section>
  );
}
