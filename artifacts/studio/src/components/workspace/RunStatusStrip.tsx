import type { RunReasonKind } from "@/lib/runReason";

/** MPF-1 (F8/F10) — the one visible home of "why can't I run": under the header, never a live region (the seconds tick).
 *  MPF-9 (N2): an optional action sits beside the reason (an empty Super network: Import network). */
export function RunStatusStrip({ reason, action }: { reason: { kind: RunReasonKind; text: string } | null; action?: { label: string; onClick: () => void } }) {
  if (!reason) return null;
  return (
    <div id="run-optimizer-reason" data-testid="run-optimizer-reason" data-reason-kind={reason.kind}
      className="flex-shrink-0 border-b bg-muted/40 px-4 py-1 text-xs text-[color:var(--text-body)]">
      {reason.text}
      {action && (
        <button type="button" onClick={action.onClick} data-testid="run-reason-import" className="ml-2 min-h-6 rounded px-1 underline underline-offset-2 hover:bg-muted">
          {action.label}
        </button>
      )}
    </div>
  );
}
