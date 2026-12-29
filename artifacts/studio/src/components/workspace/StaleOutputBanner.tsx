import { Button } from "@/components/ui/button";

// The scenario has no result at all: there is nothing to keep viewable, so this blocks the view.
export function NoResultsNotice({ onRunOptimizer, disabledReason }: { onRunOptimizer: () => void; disabledReason?: string | null }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-3 text-center px-4" data-testid="no-results-notice">
      <p className="text-sm font-medium text-[color:var(--text-body)]">No results yet</p>
      <p className="text-xs text-[color:var(--text-muted)] max-w-sm">Run the optimizer to see this view.</p>
      <Button size="sm" onClick={onRunOptimizer} disabled={!!disabledReason} data-testid="button-no-results-run-optimizer">
        Run Optimizer
      </Button>
      {disabledReason && <p className="sr-only" data-testid="no-results-reason">{disabledReason}</p>}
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
        Go to Latest Run
      </Button>
      {onSaveAsScenario && (
        <Button size="sm" variant="outline" data-testid="button-save-as-scenario" onClick={onSaveAsScenario} disabled={saveDisabled}>
          Save This Run As a New Scenario
        </Button>
      )}
    </div>
  );
}
