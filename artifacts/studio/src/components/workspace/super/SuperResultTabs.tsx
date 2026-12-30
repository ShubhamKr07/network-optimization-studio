import { useMemo } from "react";
import type { Edge, SolveResult } from "@workspace/api-client-react";
import { bandRangeLabel, type CanonicalUnit } from "@workspace/units";
import { assignBandOrOverflow, computeExclusiveBandCoverage, OVERFLOW_BAND } from "@/lib/bands";
import { BandLabel } from "@/components/BandLabel";
import { DataTable } from "@/components/data-table/DataTable";
import { DownloadMenu } from "@/components/data-table/DownloadMenu";
import { formatDistance, formatQuantity } from "@/components/data-table/formatCell";
import type { ColumnDef } from "@/components/data-table/types";
import { HEADER } from "@/components/data-table/vocabulary";
import { resolveCell } from "@/components/workspace/tabs/FlowsTab";
import { Term } from "@/components/workspace/ResultCard";
import { useExport } from "@/contexts/ExportContext";
import { useDisplayUnit } from "@/contexts/UnitContext";
import type { EntityIdentity } from "@/lib/entityIdentity";
import { entityFilterText, formatCityState } from "@/lib/formatLocation";
import { getBandColor } from "@/lib/bandPalette";

// MPR-8a (spec §5) — Super Model Flows, Customer assignments and Service levels on the shared table standard.
// Dormant: Workspace only reaches these when the manifest's outputGrids lists the grid (MPR-8b adds it).

/** Spec §5: the Super Model's fixed service distances, canonical miles. Not the student's band lens. */
export const SUPER_BANDS = [200, 400, 800, 1600];

const SUPER_LEGS = { plant_to_warehouse: "Plant → warehouse", warehouse_to_customer: "Warehouse → customer" } as const;
const ALL_PRODUCTS = "All products";

type LocationById = Record<string, { city: string; state: string }>;

/** `details.assignments[]` as solve.py writes it — one row per (customer, product). */
export interface SuperAssignment { customerId: string; warehouseId: string; productId: string; flow: number; distanceMi: number }

export function superAssignmentsOf(result: SolveResult | null | undefined): SuperAssignment[] {
  return (result?.details as { assignments?: SuperAssignment[] } | undefined)?.assignments ?? [];
}

export interface SuperColumnCtx {
  unit: ReturnType<typeof useDisplayUnit>;
  distanceUnit?: CanonicalUnit | null;
  /** product id -> display name. Spec §5: "Product Family 1" reads "Family 1" in the table and its filter. */
  productName: (id: string) => string;
  locationById?: LocationById;
  identityById?: Record<string, EntityIdentity>;
}

const shortProductName = (name: string) => name.replace(/^Product Family/, "Family");

function distanceAndBand<T>(c: SuperColumnCtx, miOf: (r: T) => number): ColumnDef<T>[] {
  const { unit, distanceUnit } = c;
  const resolved = distanceUnit != null;
  const unitLabel = resolved ? unit.effectiveUnit(distanceUnit) : null;
  const displayBands = resolved ? SUPER_BANDS.map(b => unit.toDisplay(b, distanceUnit)) : SUPER_BANDS;
  return [
    {
      id: "distance", header: HEADER.distance, unit: unitLabel, kind: "distance",
      value: r => (resolved ? unit.toDisplay(miOf(r), distanceUnit) : null),
      filterResetKey: unit.pref,
      cell: r => (resolved ? formatDistance(unit.toDisplay(miOf(r), distanceUnit)) : "—"),
    },
    {
      id: "band", header: HEADER.distanceBand, kind: "band",
      value: r => (resolved ? bandRangeLabel(assignBandOrOverflow(miOf(r), SUPER_BANDS), displayBands, unitLabel!) : "—"),
      cell: r => (resolved ? <BandLabel index={assignBandOrOverflow(miOf(r), SUPER_BANDS)} bands={displayBands} unit={unitLabel!} /> : "—"),
      filterResetKey: `${distanceUnit ?? ""}|${unit.pref}`,
    },
  ];
}

const placeCol = <T,>(id: string, header: string, idOf: (r: T) => string, c: SuperColumnCtx): ColumnDef<T> => ({
  id, header, kind: "place",
  value: r => entityFilterText(idOf(r), idOf(r), c.locationById, c.identityById),
  cell: r => resolveCell(idOf(r), c.locationById, c.identityById),
});

/** Pure column set, registered in `TABLE_TABS`. */
export function superFlowColumns(c: SuperColumnCtx): ColumnDef<Edge>[] {
  return [
    // Filter-only: the leg is the filter, From/To already say which echelon a row is.
    { id: "leg", header: HEADER.leg, filterLabel: "Leg", kind: "text", filter: "select", hidden: true, value: e => (e.leg && SUPER_LEGS[e.leg as keyof typeof SUPER_LEGS]) || e.leg || null, cell: () => null },
    placeCol<Edge>("from", HEADER.from, e => e.fromId, c),
    placeCol<Edge>("to", HEADER.to, e => e.toId, c),
    { id: "product", header: HEADER.product, kind: "text", filter: "select", value: e => (e.productId ? shortProductName(c.productName(e.productId)) : ALL_PRODUCTS), cell: e => (e.productId ? shortProductName(c.productName(e.productId)) : ALL_PRODUCTS) },
    ...distanceAndBand<Edge>(c, e => e.distance),
    { id: "flow", header: HEADER.flow, unit: "units", kind: "quantity", value: e => e.flow, cell: e => formatQuantity(e.flow) },
  ];
}

/** Pure column set, registered in `TABLE_TABS`. */
export function superAssignmentColumns(c: SuperColumnCtx): ColumnDef<SuperAssignment>[] {
  return [
    placeCol<SuperAssignment>("customer", HEADER.customer, a => a.customerId, c),
    { id: "product", header: HEADER.product, kind: "text", filter: "select", value: a => shortProductName(c.productName(a.productId)), cell: a => shortProductName(c.productName(a.productId)) },
    placeCol<SuperAssignment>("warehouse", HEADER.warehouse, a => a.warehouseId, c),
    ...distanceAndBand<SuperAssignment>(c, a => a.distanceMi),
    { id: "flow", header: HEADER.flow, unit: "units", kind: "quantity", value: a => a.flow, cell: a => formatQuantity(a.flow) },
  ];
}

interface TabProps {
  result: SolveResult | null;
  distanceUnit?: CanonicalUnit | null;
  products?: { id: string; name: string }[];
  locationById?: LocationById;
  identityById?: Record<string, EntityIdentity>;
}

function useCtx({ distanceUnit, products, locationById, identityById }: TabProps): SuperColumnCtx {
  const unit = useDisplayUnit();
  const names = useMemo(() => new Map((products ?? []).map(p => [p.id, p.name])), [products]);
  return useMemo(
    () => ({ unit, distanceUnit, productName: (id: string) => names.get(id) ?? id, locationById, identityById }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [unit.pref, distanceUnit, names, locationById, identityById],
  );
}

const empty = (testId: string) => <div className="p-4 text-sm text-muted-foreground" data-testid={testId}>No solved result yet.</div>;

export function SuperFlowsTab(props: TabProps) {
  const { download, disabledReasonFor } = useExport();
  const ctx = useCtx(props);
  const rows = props.result?.edges ?? [];
  if (!props.result) return empty("flows-empty");
  return (
    <div className="flex min-h-0 flex-1 flex-col p-2">
      <DataTable<Edge>
        rows={rows}
        rowKey={e => `${e.leg}|${e.fromId}|${e.toId}|${e.productId ?? ""}`}
        columns={superFlowColumns(ctx)}
        tableId="flows"
        countNoun="flows"
        testIds={{ count: "text-flows-count", row: e => `flow-row-${e.fromId}-${e.toId}${e.productId ? `-${e.productId}` : ""}`, pager: "flows-pager", pagerPrev: "button-flows-prev", pagerNext: "button-flows-next", pageIndicator: "flows-page-indicator" }}
        toolbar={{
          download: (
            <DownloadMenu
              testId="button-download-flows"
              itemTestIds={{ csv: "button-download-flows-csv", json: "button-download-flows-json", xlsx: "button-download-flows-xlsx" }}
              onDownload={format => download("flows", format)}
              disabledReason={disabledReasonFor("flows")}
            />
          ),
        }}
      />
    </div>
  );
}

export function SuperAssignmentsTab(props: TabProps) {
  const { download, disabledReasonFor } = useExport();
  const ctx = useCtx(props);
  const rows = superAssignmentsOf(props.result);
  if (!props.result) return empty("assignments-empty");
  return (
    <div className="flex min-h-0 flex-1 flex-col p-2">
      <DataTable<SuperAssignment>
        rows={rows}
        rowKey={a => `${a.customerId}|${a.productId}`}
        columns={superAssignmentColumns(ctx)}
        tableId="customer-assignments"
        countNoun="customer–products"
        testIds={{ count: "text-assignments-count", row: a => `row-assignment-${a.customerId}-${a.productId}`, pagerPrev: "button-assignments-prev", pagerNext: "button-assignments-next", pageIndicator: "assignments-page-indicator" }}
        toolbar={{
          download: (
            <DownloadMenu
              testId="button-download-assignments"
              itemTestIds={{ csv: "button-download-assignments-csv", json: "button-download-assignments-json", xlsx: "button-download-assignments-xlsx" }}
              onDownload={format => download("assignments", format)}
              disabledReason={disabledReasonFor("assignments")}
            />
          ),
        }}
      />
    </div>
  );
}

/** Flow-weighted share (0-100) per EXCLUSIVE band (≤200, 200–400, … plus >1600), summing to 100; farthest assignment alongside. */
export function superServiceLevels(assignments: SuperAssignment[]) {
  const shares = computeExclusiveBandCoverage(assignments.map(a => ({ distance: a.distanceMi, flow: a.flow })), SUPER_BANDS);
  const farthest = assignments.reduce<SuperAssignment | null>((far, a) => (far == null || a.distanceMi > far.distanceMi ? a : far), null);
  return { shares, farthest };
}

const LEG_AVG_LABEL: Record<string, string> = { plant_to_warehouse: "Average plant → warehouse", warehouse_to_customer: "Average warehouse → customer" };

export function SuperServiceLevelsTab({ result, distanceUnit, locationById }: TabProps) {
  const { download, disabledReasonFor } = useExport();
  const unit = useDisplayUnit();
  const { shares, farthest } = useMemo(() => superServiceLevels(superAssignmentsOf(result)), [result]);
  if (!result) return empty("service-stats-empty");
  if (distanceUnit == null) return <div className="p-4 text-sm text-muted-foreground" data-testid="service-stats-unit-pending">Loading distance unit…</div>;
  const u = unit.effectiveUnit(distanceUnit);
  const dist = (mi: number) => `${formatDistance(unit.toDisplay(mi, distanceUnit))} ${u}`;
  const displayBands = SUPER_BANDS.map(b => unit.toDisplay(b, distanceUnit));
  const legs = (result.metrics as { avgDistanceByLeg?: { leg: string; avgDistance: number }[] }).avgDistanceByLeg ?? [];
  const loc = farthest ? locationById?.[farthest.customerId] : undefined;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-end border-b p-2">
        <DownloadMenu
          testId="button-download-service-stats"
          itemTestIds={{ csv: "button-download-service-stats-csv", json: "button-download-service-stats-json", xlsx: "button-download-service-stats-xlsx" }}
          onDownload={format => download("serviceStats", format)}
          disabledReason={disabledReasonFor("serviceStats")}
        />
      </div>
      <p className="px-2 pt-2 text-xs text-muted-foreground">Share of demand in each of these <Term term="Distance band">distance bands</Term> from the warehouse that serves it; every shipment falls in exactly one, so they add up to 100%</p>
      <div className="space-y-2 p-4">
        {shares.map((w, i) => {
          const pct = Math.round(w.percent);
          const index = i < SUPER_BANDS.length ? i : OVERFLOW_BAND; // rows are the sorted boundaries, then overflow
          const key = index === OVERFLOW_BAND ? "over" : w.band;
          return (
            <div key={key} data-testid={`service-levels-band-${key}`} className="flex items-center gap-2 text-sm">
              <span className="w-44 flex-shrink-0 font-mono"><BandLabel index={index} bands={displayBands} unit={u} /></span>
              <div className="h-3 flex-1 overflow-hidden rounded bg-muted" role="img" aria-label={`${pct}%`}>
                <div data-band-fill className="h-full" style={{ width: `${Math.min(w.percent, 100)}%`, backgroundColor: getBandColor(index) }} />
              </div>
              <span className="w-14 text-right font-mono" data-testid={`service-levels-band-${key}-value`}>{pct}%</span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-7 gap-y-1 px-4 pb-4 text-sm" data-testid="service-levels-summary">
        {legs.map(l => (
          <span key={l.leg}>{LEG_AVG_LABEL[l.leg] ?? l.leg}: <b className="font-mono">{dist(l.avgDistance)}</b></span>
        ))}
        {farthest && (
          <span data-testid="service-levels-farthest">Farthest customer: <b>{loc ? formatCityState(loc.city, loc.state) : farthest.customerId}</b>, {dist(farthest.distanceMi)}</span>
        )}
      </div>
    </div>
  );
}
