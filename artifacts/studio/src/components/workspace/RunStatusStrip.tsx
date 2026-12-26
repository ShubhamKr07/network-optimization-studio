import type { RunReasonKind } from "@/lib/runReason";

/** MPF-1 (F8/F10) — the one visible home of "why can't I run": under the header, never a live region (the seconds tick). */
export function RunStatusStrip({ reason }: { reason: { kind: RunReasonKind; text: string } | null }) {
  if (!reason) return null;
  return (
    <div id="run-optimizer-reason" data-testid="run-optimizer-reason" data-reason-kind={reason.kind}
      className="flex-shrink-0 border-b bg-muted/40 px-4 py-1 text-xs text-[color:var(--text-body)]">
      {reason.text}
    </div>
  );
}
