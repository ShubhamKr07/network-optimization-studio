import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";

interface StaleOutputBannerProps {
  onRunOptimizer: () => void;
  /** P of the result on screen, when the model has one. */
  p?: number | null;
}

// O3 / MPR-5 — the banner shown ABOVE a result view whose scenario inputs changed after the
// solve. The result stays viewable underneath; `Scenario.stale` is surfaced here, not by hiding it.
export function StaleOutputBanner({ onRunOptimizer, p = null }: StaleOutputBannerProps) {
  return (
    <div
      role="status"
      className="flex flex-shrink-0 items-center gap-3 rounded border border-warning/40 bg-warning/10 px-3 py-2 text-xs"
      data-testid="stale-output-banner"
    >
      <AlertTriangle className="w-4 h-4 flex-shrink-0 text-warning" aria-hidden="true" />
      <p className="flex-1 text-[color:var(--text-body)]">
        Your inputs changed after this result. You&apos;re looking at the last solve{p != null ? ` (P ${p})` : ""}.
      </p>
      <Button size="sm" variant="outline" onClick={onRunOptimizer} data-testid="button-stale-banner-run-optimizer">
        Run optimizer
      </Button>
    </div>
  );
}

// The scenario has no result at all: there is nothing to keep viewable, so this blocks the view.
export function NoResultsNotice({ onRunOptimizer, disabledReason }: { onRunOptimizer: () => void; disabledReason?: string | null }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-3 text-center px-4" data-testid="no-results-notice">
      <p className="text-sm font-medium text-[color:var(--text-body)]">No results yet</p>
      <p className="text-xs text-[color:var(--text-muted)] max-w-sm">Run the optimizer to see this view.</p>
      <Button size="sm" onClick={onRunOptimizer} disabled={!!disabledReason} data-testid="button-no-results-run-optimizer">
        Run optimizer
      </Button>
      {disabledReason && <p className="text-xs text-[color:var(--text-muted)] max-w-sm" data-testid="no-results-reason">{disabledReason}</p>}
    </div>
  );
}

// Shown on every result view while the stepper is parked on an earlier run (spec §3.2).
export function OlderRunBanner({ run, total, onGoLatest, onSaveAsScenario, saveDisabled }: {
  run: number; total: number; onGoLatest: () => void;
  onSaveAsScenario?: () => void; saveDisabled?: boolean;
}) {
  return (
    <div
      role="status"
      className="flex flex-shrink-0 items-center gap-3 rounded border bg-muted/40 px-3 py-2 text-xs"
      data-testid="older-run-banner"
    >
      <p className="flex-1 text-[color:var(--text-body)]">
        You&apos;re viewing run {run} of {total}. This is an earlier result for this scenario.
      </p>
      <Button size="sm" variant="outline" onClick={onGoLatest} data-testid="button-go-latest-run">
        Go to latest run
      </Button>
      {onSaveAsScenario && (
        <Button size="sm" variant="outline" data-testid="button-save-as-scenario" onClick={onSaveAsScenario} disabled={saveDisabled}>
          Save this run as a new scenario
        </Button>
      )}
    </div>
  );
}
