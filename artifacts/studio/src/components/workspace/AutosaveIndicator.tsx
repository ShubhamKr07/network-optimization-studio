import { AlertTriangle } from "lucide-react";
import { describeWriteError } from "@/lib/describeWriteError";
import type { WriteQueueState } from "@/lib/autosave";

export function AutosaveIndicator({ state, onRetry }: { state: WriteQueueState; onRetry: () => void }) {
  if (state.status === "idle") return null;
  if (state.status === "error") {
    const sentence = describeWriteError(state.error);
    return (
      <span role="alert" data-testid="autosave-status" data-status="error"
        className="flex items-center gap-1.5 max-w-xs text-xs text-[color:var(--surface-band-fg)]">
        <AlertTriangle aria-hidden className="w-3.5 h-3.5 shrink-0" />
        <span>{sentence}</span>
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
