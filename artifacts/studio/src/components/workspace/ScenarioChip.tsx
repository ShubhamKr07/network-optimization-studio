import type { ReactNode } from "react";

// MPR-4b — the active scenario in the header: name, P, then autosave state, or
// the running-solve clock while a solve is in flight (even with the overlay hidden).
export function ScenarioChip({ name, p, autosaveSlot, solving }: {
  name: string; p: number | null; autosaveSlot: ReactNode; solving: { seconds: number } | null;
}) {
  return (
    <div data-testid="scenario-chip" className="flex items-center gap-2 min-w-0 max-w-xs text-xs text-[color:var(--surface-band-fg)]">
      <span data-testid="scenario-chip-name" className="truncate font-medium" title={name}>{name}</span>
      {p != null && <span data-testid="scenario-chip-p" className="shrink-0 rounded border border-[color:var(--ink-500)] px-1.5 font-mono">P {p}</span>}
      {solving
        ? <span data-testid="scenario-chip-solving" role="status" className="shrink-0 text-[color:var(--ink-300)]">Solving… {solving.seconds} s</span>
        : autosaveSlot}
    </div>
  );
}
