// MUX-10 (D-3) — the distance-method radiogroup and the hook that gives a distance tab its method-driven rows.
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import {
  useGetScenarioDistanceTable,
  getGetScenarioDistanceTableQueryKey,
  type DistanceTableRow,
} from "@workspace/api-client-react";
import { READ_ONLY_TITLE, type DistanceSource } from "@/components/data-table/entityCells";
import { useExport } from "@/contexts/ExportContext";
import { cn } from "@/lib/utils";
import { DISTANCE_METHOD_LABELS, type DistanceMethodKey } from "@/lib/distanceMethod";

export interface DistanceMethodToggleProps {
  value: DistanceMethodKey;
  /** From `capabilities.distanceMethods`, never from modelId. */
  options: ReadonlyArray<DistanceMethodKey>;
  onChange: (m: DistanceMethodKey) => void;
  /** History browsing. */
  readOnly: boolean;
}

// Roving tabindex, the same keyboard model as Super's MethodSegments: arrows move AND select (wrapping), Home/End jump.
export function DistanceMethodToggle({ value, options, onChange, readOnly }: DistanceMethodToggleProps) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(e: KeyboardEvent, i: number) {
    const last = options.length - 1;
    const next =
      e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i === 0 ? last : i - 1)
        : e.key === "ArrowRight" || e.key === "ArrowDown" ? (i === last ? 0 : i + 1)
          : e.key === "Home" ? 0
            : e.key === "End" ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(options[next]);
  }
  return (
    <div className="inline-flex items-center gap-2">
    <span className="text-xs text-muted-foreground" data-testid="distance-method-label" aria-hidden="true">Distance method</span>
    <div role="radiogroup" aria-label="Distance method" data-testid="distance-method" className="inline-flex rounded-md border p-0.5">
      {options.map((m, i) => {
        const checked = m === value;
        return (
          <button
            key={m}
            ref={el => { refs.current[i] = el; }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            disabled={readOnly}
            title={readOnly ? READ_ONLY_TITLE : undefined}
            data-testid={`distance-method-${m}`}
            onClick={() => onChange(m)}
            onKeyDown={e => onKeyDown(e, i)}
            className={cn(
              "h-6 rounded px-2 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
              checked ? "bg-primary text-primary-foreground" : "hover:bg-muted",
            )}
          >
            {DISTANCE_METHOD_LABELS[m]}
          </button>
        );
      })}
    </div>
    </div>
  );
}

/** MUX-18c — the read-only note every distance tab shows; the switch sits in the toolbar below it. */
export function DistancesReadOnlyNote({ canSwitch }: { canSwitch: boolean }) {
  return (
    <p className="text-xs text-muted-foreground mb-2" data-testid="distances-read-only-note">
      {canSwitch
        ? "This table is read only. Use the Distance method switch below, or Import a file to override pairs. Haversine (straight-line) distances change the solve and differ from the textbook answer."
        : "This table is read only. Import a file to override pairs."}
    </p>
  );
}

/** The props a distance tab takes to offer the toggle; all absent means no toggle (no capability). */
export interface DistanceMethodProps {
  distanceMethods?: ReadonlyArray<DistanceMethodKey>;
  /** The draft's current method (absent = Textbook). */
  distanceMethod?: DistanceMethodKey;
  onDistanceMethodChange?: (m: DistanceMethodKey) => void;
}

export const SOURCE_LABELS: Record<DistanceTableRow["source"], DistanceSource> = {
  textbook: "Textbook",
  haversine: "Haversine",
  road: "Road",
  override: "Imported override",
  entered: "Entered override",
  estimated: "Estimated",
};

/**
 * Toggle node (for `toolbar.extra`) plus, under a non-Textbook method, the server's per-pair table.
 * Textbook keeps each tab's own rows, so `active` is false and nothing is fetched.
 * Pairs with no number under the method are left out and counted in `note` (never shown as zero).
 */
export function useDistanceMethodUi(p: DistanceMethodProps, scenarioId: number | undefined) {
  const { inputDisabledReason } = useExport();
  const method = p.distanceMethod ?? "textbook";
  const active = !!p.distanceMethods?.length && method !== "textbook" && scenarioId != null;
  const params = { method };
  const q = useGetScenarioDistanceTable(scenarioId ?? 0, params, {
    query: { enabled: active, queryKey: getGetScenarioDistanceTableQueryKey(scenarioId ?? 0, params) },
  });
  const rows = (active ? q.data?.pairs ?? [] : []).filter((r): r is DistanceTableRow & { distance: number } => r.distance != null);
  const missing = q.data?.missing ?? 0;
  const toggle: ReactNode = p.distanceMethods?.length ? (
    <DistanceMethodToggle
      value={method}
      options={p.distanceMethods}
      onChange={m => p.onDistanceMethodChange?.(m)}
      readOnly={!!inputDisabledReason || !p.onDistanceMethodChange}
    />
  ) : null;
  const note: ReactNode = active && (q.isError || missing > 0) ? (
    <p className={cn("text-xs mb-2", q.isError ? "text-destructive" : "text-muted-foreground")} data-testid="distance-method-missing-note">
      {q.isError
        ? "Failed to load distances for this method."
        : `${missing} ${missing === 1 ? "pair has" : "pairs have"} no distance under ${DISTANCE_METHOD_LABELS[method]} and ${missing === 1 ? "is" : "are"} not shown.`}
    </p>
  ) : null;
  return { toggle, active, rows, loading: active && q.isLoading, note };
}
