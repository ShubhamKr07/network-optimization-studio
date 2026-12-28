import { useState } from "react";

const key = (id: number) => `nos:next-step-dismissed:${id}`;

// F28 — one-time cue after "Create scenario". Dismissal is a per-viewer convenience: storage may be unavailable.
export function NextStepStrip({ scenarioId, supportsP }: { scenarioId: number; supportsP: boolean }) {
  const [dismissed, setDismissed] = useState(() => {
    try { return window.localStorage.getItem(key(scenarioId)) === "1"; } catch { return false; }
  });
  if (dismissed) return null;
  return (
    <p role="note" data-testid="next-step-strip" className="flex flex-shrink-0 items-center gap-2 border-b bg-muted/30 px-4 py-1.5 text-xs text-muted-foreground">
      <span>{supportsP ? "Next: set P on Optimization Parameters, then Run Optimizer." : "Next: review the inputs, then Run Optimizer."}</span>
      <button
        type="button"
        className="ml-auto min-h-6 px-1 underline hover:text-foreground"
        onClick={() => {
          setDismissed(true);
          try { window.localStorage.setItem(key(scenarioId), "1"); } catch { /* per-viewer convenience */ }
        }}
      >
        Dismiss
      </button>
    </p>
  );
}
