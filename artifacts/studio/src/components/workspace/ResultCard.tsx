import { useState, type ReactNode } from "react";
import { AskChip } from "@/components/workspace/watbot/AskChip";
import { Check, ChevronDown, ChevronUp } from "lucide-react";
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
  "Warehouses to open (P)": "P is how many warehouses the plan opens. The solver picks the best P sites.",
  "Optimization gap": "How close to the best possible plan the solver must get before it stops. 0 means keep going until it proves the best plan.",
  "Max time": "The longest the solver may run. It stops at this time with the best plan it has found.",
  "Demand served": "The total demand this site ships to the customers assigned to it.",
  Utilization: "Demand served as a share of the site's capacity.",
  Distance: "The distance between the two places in a row: a plant and a warehouse, or a warehouse and a customer.",
  "Distance source": "Where the number comes from. Textbook: the book's own distance. Haversine (straight-line): computed from coordinates. Imported override: a distance you imported for this pair.",
  Flow: "How much demand moves from the warehouse to the customer.",
  Capacity: "The most demand a warehouse can serve. Blank uses the uniform capacity.",
  "Warehouse status": "Candidate: the solver may open it. Force open: it must be open. Excluded: it cannot be open.",
  Demand: "How much this customer needs. The solver counts each customer's distance by its demand.",
  Base: "The distance in the dataset's own matrix.",
  Override: "A distance you set to replace the base distance for this pair.",
  "Demand by product": "How much of each product this customer needs. The Total column adds the products together.",
  "Plant capability": "The most of each product this plant can make. A zero means the plant does not make that product.",
  "Cost per unit": "What it costs this plant to make one unit of a product.",
  "Distance band": "A range of distances from a site, such as 0 to 200 miles. Each bar is the share of demand served inside it.",
};

/** A dotted-underline word with a one-line definition on hover or keyboard focus. */
export function Term({ term, children, ariaLabel }: { term: string; children?: ReactNode; ariaLabel?: string }) {
  return (
    <TooltipProvider delayDuration={150}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" aria-label={ariaLabel} data-testid={`term-${term.toLowerCase().replace(/[^a-z]+/g, "-")}`}
            className="inline-flex min-h-6 min-w-6 items-center justify-center underline decoration-dotted underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm">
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

interface ResultCardProps {
  narrative: ResultNarrative | null;
  facts: ResultFacts;
  /** Always visible under the summary: the average-distance lines (the Objective comes from `facts`). */
  metrics: ReactNode;
  /** Collapsed "Solver details": quality, service text, solve time, then solver, bounds, gap, timing, overall average. */
  details: ReactNode;
  askQuestion: string;
  /** MPR-10c (F2) — a result with no plan: the likely cause and the way back to the settings. */
  noPlan?: { cause: string; onChangeSettings?: () => void } | null;
}

export function ResultCard({ narrative, facts, metrics, details, askQuestion, noPlan }: ResultCardProps) {
  const proven = facts.quality === "Proven optimal";
  // MUX-4 (D-1): the lead sentence is 13 px (the body-small floor) with one chevron that collapses it.
  const [open, setOpen] = useState(true);
  const Chevron = open ? ChevronUp : ChevronDown;
  return (
    <section aria-label="Result" data-testid="result-card" className="flex-shrink-0 rounded-md border bg-card px-4 py-2">
      {narrative && (
        <div className="flex items-start gap-2">
          <button type="button" data-testid="result-card-summary-toggle" aria-expanded={open} aria-label={open ? "Collapse summary" : "Expand summary"}
            onClick={() => setOpen(o => !o)}
            className="mt-0.5 inline-flex min-h-6 min-w-6 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Chevron className="size-4" aria-hidden="true" />
          </button>
          {open ? <p data-testid="output-map-narrative-summary" className="font-serif text-[13px] leading-snug">{narrative.text}</p>
            : <span className="text-[13px] text-muted-foreground">Summary</span>}
        </div>
      )}
      {noPlan && (
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="result-card-no-plan">
          <p data-testid="result-card-cause">{noPlan.cause}</p>
          {noPlan.onChangeSettings && <Button type="button" size="sm" variant="outline" onClick={noPlan.onChangeSettings} data-testid="button-change-settings">Change Settings</Button>}
        </div>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm" data-testid="result-card-facts">
        {facts.objectiveText && <span data-testid="result-card-objective"><Term term="Objective" />: <span className="font-mono">{facts.objectiveText}</span></span>}
        <div data-testid="output-map-metrics" className="contents">{metrics}</div>
        {/* S-11 / D-21: an unproven plan must not hide inside the collapsed section. */}
        {!noPlan && !proven && <span className="text-warning" data-testid="result-card-quality-warning">{facts.quality}: the solver did not prove this plan is the best possible.</span>}
        {!noPlan && <AskChip question={askQuestion} data-testid="button-ask-result" className="ml-auto">Ask why these sites</AskChip>}
      </div>
      <details className="mt-1 text-xs" data-testid="solver-details">
        <summary className="cursor-pointer select-none py-1 text-muted-foreground" data-testid="solver-details-toggle">Solver details</summary>
        <div className="mt-2 flex flex-wrap items-start gap-4">
          {!noPlan && <span className="inline-flex items-center gap-1 font-medium" data-testid="result-card-quality">
            {proven ? <><Check className="size-4 text-success" aria-hidden="true" /><Term term="Proven optimal" /></> : facts.quality}
          </span>}
          {facts.serviceText && <span data-testid="result-card-service">{facts.serviceText}</span>}
          <span className="text-muted-foreground" data-testid="result-card-time">{facts.timeText}</span>
          {details}
        </div>
      </details>
    </section>
  );
}
