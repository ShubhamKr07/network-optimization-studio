import { useState, type ReactNode } from "react";
import { AskChip } from "@/components/workspace/watbot/AskChip";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ResultFacts, ResultNarrative } from "@/lib/resultNarrative";

// MPR-6 (O1, F3, F18, F26) — the plain-language answer leads the result; the
// solver's own numbers sit behind "Solver details". One definition per term,
// read on hover or focus.
export const TERMS: Record<string, string> = {
  "Proven optimal": "The solver proved no better plan exists for these settings.",
  Objective: "The number the solver minimised (or maximised) to pick these sites.",
  "demand-mi": "Demand times distance, summed over every customer: lower means customers are closer.",
  bounds: "The best the solver could prove: the true best plan lies between the lower and upper bound.",
  gap: "How far apart the bounds are. 0% means the plan is proven optimal.",
  "Warehouses opened (P)": "P is how many sites the plan opens. You set it on Optimization Parameters.",
  "Weighted avg. distance": "The average distance between a customer and its serving site, counting each customer by its demand.",
  "Avg distance to customers": "The average distance between a customer and its serving site, counting each customer by its demand.",
  Quality: "Whether the solver proved this plan is the best possible, or stopped early with a close one.",
  Runtime: "How long the solver ran.",
  "% of demand within high service": "The share of all demand served from a site inside the high-service distance.",
  "Distance band": "A range of distances from a site, such as 0 to 200 miles. Each bar is the share of demand served inside it.",
};

/** A dotted-underline word with a one-line definition on hover or keyboard focus. */
export function Term({ term, children }: { term: string; children?: ReactNode }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" data-testid={`term-${term.toLowerCase().replace(/[^a-z]+/g, "-")}`}
            className="underline decoration-dotted underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
            {children ?? term}
          </button>
        </TooltipTrigger>
        <TooltipContent className="max-w-64">{TERMS[term]}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/** A table's metric label as a Term when it has a definition; a trailing unit "(mi)" is shown but not part of the key. */
export function MetricLabel({ label }: { label: string }) {
  const key = TERMS[label] ? label : label.replace(/ \([^)]*\)$/, "");
  return TERMS[key] ? <Term term={key}>{label}</Term> : <>{label}</>;
}

const LONG_LEAD = 90;

interface ResultCardProps {
  narrative: ResultNarrative | null;
  facts: ResultFacts;
  /** Bounds, gap, solver and timing: rendered inside the collapsed "Solver details". */
  details: ReactNode;
  askQuestion: string;
  /** MPR-10c (F2) — a result with no plan: the likely cause and the way back to the settings. */
  noPlan?: { cause: string; onChangeSettings?: () => void } | null;
}

export function ResultCard({ narrative, facts, details, askQuestion, noPlan }: ResultCardProps) {
  const proven = facts.quality === "Proven optimal";
  // MPR-10b (F21): the lead sentence holds to two lines until expanded; the
  // control only appears for text long enough to overflow two lines.
  const [expanded, setExpanded] = useState(false);
  const longLead = (narrative?.text.length ?? 0) > LONG_LEAD;
  return (
    <section aria-label="Result" data-testid="result-card" className="flex-shrink-0 rounded-md border bg-card px-4 py-2">
      {narrative && (
        <p data-testid="output-map-narrative-summary" className={`font-serif text-[18px] leading-snug ${expanded ? "" : "line-clamp-2"}`}>{narrative.text}</p>
      )}
      {noPlan && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="result-card-no-plan">
          <p data-testid="result-card-cause">{noPlan.cause}</p>
          {noPlan.onChangeSettings && <Button type="button" size="sm" variant="outline" onClick={noPlan.onChangeSettings} data-testid="button-change-settings">Change settings</Button>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="result-card-facts">
        {!noPlan && <span className="inline-flex items-center gap-1 font-medium" data-testid="result-card-quality">
          {proven ? <><Check className="size-4 text-success" aria-hidden="true" /><Term term="Proven optimal" /></> : facts.quality}
        </span>}
        {facts.objectiveText && <span data-testid="result-card-objective"><Term term="Objective" />: <span className="font-mono">{facts.objectiveText}</span></span>}
        {facts.serviceText && <span data-testid="result-card-service">{facts.serviceText}</span>}
        <span className="text-muted-foreground" data-testid="result-card-time">{facts.timeText}</span>
        {longLead && (
          <button type="button" data-testid="result-card-expand" aria-expanded={expanded} onClick={() => setExpanded(e => !e)}
            className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
            {expanded ? "Show less" : "Show full summary"}
          </button>
        )}
        {!noPlan && <AskChip question={askQuestion} data-testid="button-ask-result" className="ml-auto">Ask why these sites</AskChip>}
      </div>
      <details className="mt-1 text-xs" data-testid="solver-details">
        <summary className="cursor-pointer select-none text-muted-foreground" data-testid="solver-details-toggle">Solver details</summary>
        <div className="mt-2 flex flex-wrap items-start gap-4">{details}</div>
      </details>
    </section>
  );
}
