import { AlertTriangle } from "lucide-react";
import { describeWriteError } from "@/lib/describeWriteError";
import type { WriteQueueState } from "@/lib/autosave";

export function AutosaveIndicator({ state, onRetry }: { state: WriteQueueState; onRetry: () => void }) {
  if (state.status === "idle") return null;
  if (state.status === "error") {
    // MPF-9 (N1): a fixed-size chip. The full sentence lives once in the RunStatusStrip (autosaveBlockedReason).
    return (
      <span role="alert" data-testid="autosave-status" data-status="error" title={describeWriteError(state.error)}
        className="flex shrink-0 items-center gap-1 whitespace-nowrap text-xs text-[color:var(--surface-band-fg)]">
        <AlertTriangle aria-hidden className="w-3.5 h-3.5 shrink-0" />
        <span>Not saved ·</span>
        <button type="button" onClick={onRetry} data-testid="button-autosave-retry"
          className="min-h-6 px-1 underline underline-offset-2 hover:bg-white/10 rounded">
          Retry
        </button>
      </span>
    );
  }
  return (
    <span role="status" aria-live="polite" data-testid="autosave-status" data-status={state.status}
      className="text-xs text-[color:var(--ink-300)]">
      {state.status === "saving" ? "Saving…" : "Saved"}
    </span>
  );
}
