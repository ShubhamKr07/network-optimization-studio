import { getBandColor, getBandDash } from "@/lib/bandPalette";
import { OVERFLOW_BAND } from "@/lib/bands";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { bandRangeLabel, type CanonicalUnit } from "@workspace/units";

export interface DistanceBandBarProps {
  /** Canonical cut points (outbound / customer-facing lanes). */
  bands: number[];
  /** Second row for two-echelon models. */
  inboundBands?: number[];
  distanceUnit: CanonicalUnit | null | undefined;
  /** Keys "out:0", "in:2", "out:overflow" (see bandKey). */
  hidden: ReadonlySet<string>;
  onToggle: (key: string) => void;
}

/** Toggle key for a band: row prefix + band index ("overflow" for the sentinel). */
export const bandKey = (inbound: boolean, band: number): string =>
  `${inbound ? "in" : "out"}:${band === OVERFLOW_BAND ? "overflow" : band}`;

// D-24: a band toggle hides that band's lanes and fades its customers (NetworkMap).
// Test ids keep the old legend-* names (moved here from MapLegend) so the
// per-band assertions in the e2e specs only needed their container changed.
export function DistanceBandBar({ bands, inboundBands, distanceUnit, hidden, onToggle }: DistanceBandBarProps) {
  const unit = useDisplayUnit();
  const resolved = distanceUnit != null;
  const row = (title: string, sectionBands: number[], inbound: boolean) => {
    const display = resolved ? sectionBands.map((b) => unit.toDisplay(b, distanceUnit)) : sectionBands;
    const text = (i: number) => (resolved ? bandRangeLabel(i, display, unit.effectiveUnit(distanceUnit)) : "—");
    const idp = inbound ? "inbound-" : "";
    const indexes = [...sectionBands.map((_, i) => i), ...(sectionBands.length > 0 ? [OVERFLOW_BAND] : [])];
    return (
      <div className="flex flex-wrap items-center gap-x-1 gap-y-0" role="group" aria-label={title} key={title}>
        <span className="mr-1 text-xs uppercase tracking-wide text-muted-foreground">{title}</span>
        {indexes.map((i) => {
          const over = i === OVERFLOW_BAND;
          const off = hidden.has(bandKey(inbound, i));
          return (
            <button
              key={i}
              type="button"
              aria-pressed={!off}
              aria-label={`${title}: ${text(i)}`}
              onClick={() => onToggle(bandKey(inbound, i))}
              className={`inline-flex min-h-6 min-w-6 items-center gap-1 rounded px-1.5 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${off ? "opacity-50" : ""}`}
            >
              <span
                className="size-3 rounded-full"
                style={{ backgroundColor: getBandColor(i) }}
                data-testid={`legend-${idp}${over ? "overflow-band" : `band-${i}`}`}
              />
              <svg width="18" height="6" aria-hidden="true" data-testid={`legend-${idp}${over ? "overflow-dash" : `dash-${i}`}`}>
                <line x1="0" y1="3" x2="18" y2="3" stroke={getBandColor(i)} strokeWidth="2.5" strokeDasharray={getBandDash(i)} />
              </svg>
              <span className={`font-mono text-foreground ${off ? "line-through" : ""}`}>{text(i)}</span>
            </button>
          );
        })}
      </div>
    );
  };
  return (
    <div
      className="pointer-events-auto flex w-fit max-w-full flex-col gap-0 rounded-md border border-border bg-card px-1.5 py-0.5 text-xs shadow"
      data-testid="distance-band-bar"
    >
      {row(inboundBands ? "Customer-facing lanes" : "Distance bands", bands, false)}
      {inboundBands && row("Inbound lanes", inboundBands, true)}
    </div>
  );
}
