import type { ReactNode } from "react";

// MPR-4b — the active scenario in the header: name, P, then autosave state, or
// the running-solve clock while a solve is in flight (even with the overlay hidden).
export function ScenarioChip({ name, p, autosaveSlot, solving, onShowProgress }: {
  name: string; p: number | null; autosaveSlot: ReactNode; solving: { seconds: number; fetching?: boolean } | null;
  /** MPF-1 (F10) — reopen the progress overlay hidden by Keep working. */
  onShowProgress?: () => void;
}) {
  // ROAD-6b — the road fetch runs before any job exists: say so, not "Solving…".
  const chipText = solving?.fetching ? "Fetching road distances…" : `Solving… ${solving?.seconds} s`;
  return (
    <div data-testid="scenario-chip" className="flex items-center gap-2 min-w-0 text-xs text-[color:var(--surface-band-fg)]">
      <div className="flex items-center gap-2 min-w-0 max-w-[12rem]">
      <span data-testid="scenario-chip-name" className="truncate font-medium" title={name}>{name}</span>
      {p != null && <span data-testid="scenario-chip-p" className="shrink-0 rounded border border-[color:var(--ink-500)] px-1.5 font-mono">P {p}</span>}
      </div>
      {solving
        ? onShowProgress
          ? <button type="button" data-testid="scenario-chip-solving" aria-label="Show solve progress" onClick={onShowProgress}
              className="shrink-0 rounded px-1 text-[color:var(--ink-300)] underline decoration-dotted underline-offset-2 hover:text-[color:var(--surface-band-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              {chipText}
            </button>
          : <span data-testid="scenario-chip-solving" role="status" className="shrink-0 text-[color:var(--ink-300)]">{chipText}</span>
        : autosaveSlot}
    </div>
  );
}
