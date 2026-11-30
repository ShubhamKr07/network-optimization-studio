import { ChevronRight, X } from "lucide-react";
import { getGetAdminWatBotQuestionsQueryKey, useGetAdminWatBotQuestions, type GetAdminWatBotQuestionsMessageType } from "@workspace/api-client-react";
import { chicagoToday, dayLabel, num, REASON } from "@/lib/adminMetrics";

export type CellRange = { from: string; to: string; includeAdmins?: boolean };
const tag = "rounded border border-input bg-card px-1.5 text-xs";

/** The questions behind one heatmap cell (QFB-1): newest first, each expands to the answer and the rating. */
export function CellQuestions({ modelId, modelLabel, messageType, typeLabel, range, onClose }: {
  modelId: string; modelLabel: string; messageType: GetAdminWatBotQuestionsMessageType; typeLabel: string; range: CellRange; onClose: () => void;
}) {
  const params = { ...range, modelId, messageType };
  const q = useGetAdminWatBotQuestions(params, { query: { queryKey: getGetAdminWatBotQuestionsQueryKey(params), retry: false } });
  const d = q.data;
  return (
    <div data-testid="cell-questions" role="region" aria-label={`${modelLabel} × ${typeLabel}`} className="mt-3 border-t border-border pt-3">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h4 className="text-[13px] font-semibold">{modelLabel} × {typeLabel}{d && ` — showing ${num(d.items.length)} of ${num(d.total)}`}</h4>
        <button type="button" aria-label="Close questions" onClick={onClose} className="rounded p-0.5 text-muted-foreground hover:text-foreground"><X size={14} aria-hidden="true" /></button>
      </div>
      {q.isError ? (
        <p className="text-[13px]">Couldn't load these questions. <button type="button" className="ml-1 underline" onClick={() => void q.refetch()}>Retry</button></p>
      ) : !d ? (
        <p className="text-[13px] text-muted-foreground">Loading…</p>
      ) : d.items.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">No questions in this cell.</p>
      ) : d.items.map((it, i) => (
        <details key={i} className="group mb-2 rounded-lg border border-border bg-card">
          <summary className="cursor-pointer list-none rounded-lg p-3 hover:bg-secondary [&::-webkit-details-marker]:hidden">
            <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
              <ChevronRight size={14} aria-hidden="true" className="shrink-0 transition-transform group-open:rotate-90" />
              <span>{dayLabel(chicagoToday(new Date(it.at)))}</span>
            </span>
            <span className="mt-1.5 block font-serif text-base">“{it.question}”</span>
          </summary>
          <div className="space-y-2 border-t border-border p-3 text-[13px]">
            {it.answer ? (
              <p className="font-serif text-[15px] leading-relaxed">{it.answer.text}{" "}
                {it.answer.citations.map((c) => <span key={c} className="mr-1 whitespace-nowrap rounded bg-secondary px-1.5 font-sans text-xs text-primary">{c}</span>)}</p>
            ) : <p className="text-muted-foreground">No answer was recorded.</p>}
            {it.rating && <p><span className={tag}>{it.rating.helped ? "Helped" : `Not helped · ${it.rating.reason ? REASON[it.rating.reason] ?? it.rating.reason : "no reason given"}`}</span>{it.rating.note && <span className="ml-2 font-serif">“{it.rating.note}”</span>}</p>}
          </div>
        </details>
      ))}
    </div>
  );
}
