import type { ReactNode } from "react";
import { Check } from "lucide-react";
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

interface ResultCardProps {
  narrative: ResultNarrative | null;
  facts: ResultFacts;
  /** Bounds, gap, solver and timing: rendered inside the collapsed "Solver details". */
  details: ReactNode;
  onAsk: (question: string) => void;
  askQuestion: string;
}

export function ResultCard({ narrative, facts, details, onAsk, askQuestion }: ResultCardProps) {
  const proven = facts.quality === "Proven optimal";
  return (
    <section aria-label="Result" data-testid="result-card" className="flex-shrink-0 rounded-md border bg-card px-4 py-3">
      {narrative && (
        <p data-testid="output-map-narrative-summary" className="font-serif text-[18px] leading-snug">{narrative.text}</p>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="result-card-facts">
        <span className="inline-flex items-center gap-1 font-medium" data-testid="result-card-quality">
          {proven ? <><Check className="size-4 text-success" aria-hidden="true" /><Term term="Proven optimal" /></> : facts.quality}
        </span>
        {facts.objectiveText && <span data-testid="result-card-objective"><Term term="Objective" />: <span className="font-mono">{facts.objectiveText}</span></span>}
        {facts.serviceText && <span data-testid="result-card-service">{facts.serviceText}</span>}
        <span className="text-muted-foreground" data-testid="result-card-time">{facts.timeText}</span>
        <button type="button" data-testid="button-ask-result" onClick={() => onAsk(askQuestion)}
          className="ml-auto rounded-full border px-3 py-1 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Ask why these sites
        </button>
      </div>
      <details className="mt-2 text-xs" data-testid="solver-details">
        <summary className="cursor-pointer select-none text-muted-foreground" data-testid="solver-details-toggle">Solver details</summary>
        <div className="mt-2 flex flex-wrap items-start gap-4">{details}</div>
      </details>
    </section>
  );
}
