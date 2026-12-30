import { useMemo, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import type { Scenario } from "@workspace/api-client-react";
import { useGetReferenceDistances, getGetReferenceDistancesQueryKey } from "@workspace/api-client-react";
import type { CanonicalUnit } from "@workspace/units";
import { Spinner } from "@/components/ui/spinner";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";
import { overrideSource, type DistanceSource } from "@/components/data-table/entityCells";
import { formatDistance, formatRate } from "@/components/data-table/formatCell";
import { HEADER } from "@/components/data-table/vocabulary";
import { useEntityFileMenus } from "@/components/data-table/useEntityFileMenus";
import { entityFilterText } from "@/lib/formatLocation";
import { EntityIdCell } from "@/components/tables/EntityIdCell";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { SOURCE_LABELS, DistancesReadOnlyNote, useDistanceMethodUi, type DistanceMethodProps } from "./DistanceMethodToggle";
import { laneCostPerTon, minChargeBinds, TEXTBOOK_TRANSPORT_COSTS, type TransportCosts } from "@/lib/transportCosts";

// jade-T15 — Chapter 9 JADE's Distances tab: single `distances.json` covering
// BOTH legs (plant->warehouse, warehouse->customer) in one flat array, keyed
// by the TRIPLE (leg, fromId, toId) — not the pair. This is a genuinely
// different shape from both siblings, so it's its own component (matching
// this codebase's established per-model-shape precedent — LegDistancesTab
// for two-echelon-gold-au, DistancesTab for p-median-us) rather than an
// extension of either:
//   - unlike two-echelon-gold-au's LegDistancesTab (leg purely inferred from
//     which id-space fromId/toId belong to, no reference matrix at all),
//     JADE's `distanceOverrideSchema` carries an EXPLICIT, required `leg`
//     field (jadeInputs.ts's own header comment: the id spaces aren't
//     guaranteed to stay mutually exclusive once entities can be added
//     freely across three roles — defense in depth) and the
//     reference-distances endpoint tags every pair with `leg` too
//     (referenceDistances.ts's buildJadeReferenceDistancePairs).
//   - unlike p-median-us's DistancesTab (pair-keyed, one implicit leg), this
//     table's row identity is the triple, so two of its structural
//     invariants (pairKey, uniqueness) are widened to a triple.
// Otherwise mirrors DistancesTab.tsx's merged base+override single table
// exactly: pagination, From/To filters, `displayCode` substitution for
// scenario-local added entities, the 4 override transitions (add/edit/clear/
// clear-saved-stays-Changed), estimated-row chips, load/error states, and
// Upload/Download wired to T7's `legDistances` export/import entity (the
// SAME entity string two-echelon-gold-au's LegDistancesTab already uses —
// the backend reuses one route/service layer for both models' composite-key
// grid, see routes/scenarios.ts's `entityIsJade`/`entityIsTwoEchelon`
// branches).

export type JadeLeg = "plant_to_warehouse" | "warehouse_to_customer";

export interface JadeDistanceOverride {
  leg: JadeLeg;
  fromId: string;
  toId: string;
  distance: number;
  /** T1 (Input Map v2) precedent — true when this row was auto-filled by the
   * backend's haversine normalizer rather than entered or imported by the
   * student. Purely a display flag — editing the distance drops it,
   * treating the edit as a confirmation. */
  estimated?: boolean;
}

interface JadeDistancesTabProps extends DistanceMethodProps {
  /** The scenario's CURRENT distanceOverrides array (localInputs draft). */
  distanceOverrides: JadeDistanceOverride[];
  /** Known plant ids (base dataset + any scenario-local addedPlants) — used
   * for a cheap client-side existence check on a plant_to_warehouse row's
   * fromId. B2.1-style precheck remains the authoritative check the Solve
   * flow actually gates on; this is a nice-to-have early warning. */
  plantIds: string[];
  /** Known warehouse ids (base dataset + addedWarehouses) — the middle role,
   * adjacent to BOTH legs (toId of plant_to_warehouse, fromId of
   * warehouse_to_customer). */
  warehouseIds: string[];
  /** Known customer ids (base dataset + addedCustomers). */
  customerIds: string[];
  onChange: (next: JadeDistanceOverride[]) => void;
  /** Undefined while the scenario hasn't resolved yet — Upload/Download stay disabled until it has. */
  scenarioId?: number;
  /** Fired after a successful import apply, with the updated scenario. */
  onImportApplied?: (scenario: Scenario) => void;
  /** Phase 3.2, Task 4 pattern — when set, scroll/highlight the row(s)
   * referencing this entity id (the post-Save precheck toast's "jump to it"
   * action). Cleared by the consumer after use. */
  focusEntityId?: string | null;
  /** Scenario-local added entities' `id -> displayCode` map (Workspace.tsx
   * builds this from addedPlants/addedWarehouses/addedCustomers). From/To
   * cells look up through this for DISPLAY ONLY — the underlying stored
   * fromId/toId (the uid) stays the join key everywhere else. Base dataset
   * ids have no entry here and fall back to showing the raw id, unchanged. */
  displayCodeById?: Record<string, string>;
  /** Scenario id -> {city, state} map (base dataset ∪ added entities), built
   * by Workspace.tsx. From/To cells show "City, ST" as the primary label with
   * the id/displayCode as a sub-label. DISPLAY ONLY — the stored fromId/toId
   * uid stays the join key. Ids absent here fall back to id-only display. */
  locationById?: Record<string, { city: string; state: string }>;
  /** The active model's id (always "two-echelon-jade-us" in practice), used
   * to fetch its reference-distance matrix. Optional: absent (or
   * `referenceCapable` false) means the merged table becomes
   * override-rows-only. */
  modelId?: string;
  /** Mirrors `manifest.capabilities.supportsReferenceDistances`. The
   * reference fetch only fires when this is true AND `modelId` is set. */
  referenceCapable?: boolean;
  /** Base-dataset warehouse ids currently INACTIVE in the scenario's live
   * (unsaved) `localInputs` draft. Purely a view filter over the immutable
   * reference matrix — never refetched, just hides rows whose warehouse
   * endpoint is presently inactive (unless the pair carries a current or
   * saved override). Applies to BOTH legs a warehouse participates in. */
  inactiveWarehouseIds?: string[];
  /** Base-dataset customer ids currently EXCLUDED in the scenario's live
   * `localInputs` draft. Same filter semantics, applies only to the
   * warehouse_to_customer leg's toId (plants have no status concept at
   * all — jadeInputs.ts's own header comment). */
  excludedCustomerIds?: string[];
  /** T11 (workspace-fixups-2, item 2) — canonical id -> {city, state,
   * displayId}, built by Workspace.tsx's `buildEntityIdentityById(modelId,
   * dataset, localInputs)` (the LIVE draft — this is an INPUT tab). This
   * table is already-rich (JADE always passes `locationById`), so the
   * compatibility resolver is unconditional (no `>10` gate needed): prefer
   * `identityById`, else the existing `locationById`/`displayCodeById`
   * sources, else the canonical id — leaving this prop unset is
   * byte-unchanged. */
  identityById?: Record<string, { city: string; state: string; displayId: string }>;
  /** chen-bands-units, Task 12 — the active model's canonical distance unit
   * ("km" | "mi"), sourced from the manifest. `null`/undefined while it
   * hasn't resolved yet — there is NO fallback: every value/label below and
   * every editable cell stays gated (no number, no unit suffix, disabled
   * input) until this is authoritative (Part D, "No fallback unit"). Wired
   * by Workspace.tsx (Task 14). */
  canonicalUnit?: CanonicalUnit | null;
  /** ch9-tc — the scenario's EFFECTIVE transportation rates, used only to
   *  DERIVE the $/ton and Min? columns. Never stored per lane and never
   *  editable here — the Transportation Costs tab owns the four values, and
   *  these columns recompute from the same live draft, so they cannot
   *  drift. Defaults to the textbook values for a caller that omits it. */
  transportCosts?: TransportCosts;
}

const LEG_LABEL: Record<JadeLeg, string> = {
  plant_to_warehouse: "Plant → Warehouse",
  warehouse_to_customer: "Warehouse → Customer",
};

// ch9-tc — the lane's effective distance is the override when set, else the
// base; both are CANONICAL (miles for this model), which is also the rate's
// denominator, so the product is a plain $/ton with no distance unit.
function laneRates(leg: JadeLeg, tc: TransportCosts): { rate: number; min: number } {
  return leg === "plant_to_warehouse"
    ? { rate: tc.icTransCost, min: tc.icMinTrans }
    : { rate: tc.obTransCost, min: tc.obMinTrans };
}

function tripleKey(leg: string, fromId: string, toId: string): string {
  return `${leg}|${fromId}|${toId}`;
}


// `base === null` means there's genuinely no reference pair for this
// (leg, fromId, toId) — either it's a scenario-local added-entity pair, or
// the model has no reference matrix at all (referenceCapable false).
export interface MergedRow {
  leg: JadeLeg;
  fromId: string;
  toId: string;
  base: number | null;
  override?: JadeDistanceOverride;
  /** MUX-10 — the server-stated Source under a non-Textbook method. */
  source?: DistanceSource;
}

export interface JadeDistanceColumnCtx {
  unit: string | null;
  pref: string;
  searchText: (id: string) => string;
  resolvedDisplayId: (id: string) => string;
  resolvedLocation: (id: string) => { city: string; state: string } | undefined;
  fromRoleId: (leg: JadeLeg) => Set<string>;
  toRoleId: (leg: JadeLeg) => Set<string>;
  displayNumber: (v: number | null | undefined) => number | null;
  distanceCell: (r: MergedRow) => ReactNode;
  laneCost: (r: MergedRow) => { cost: number; binds: boolean } | null;
}

/** Pure column set, registered in `TABLE_TABS`. */
export function jadeDistanceColumns(c: JadeDistanceColumnCtx): ColumnDef<MergedRow>[] {
  return [
    {
      id: "from",
      header: HEADER.from,
      kind: "place",
      filter: "text",
      value: r => c.searchText(r.fromId),
      cell: r => (
        <div className="flex items-center gap-1">
          <EntityIdCell entityId={r.fromId} displayId={c.resolvedDisplayId(r.fromId)} location={c.resolvedLocation(r.fromId)} />
          {!c.fromRoleId(r.leg).has(r.fromId) && (
            <span title="Unknown ID for this leg's From role" data-testid={`warning-unknown-from-${r.leg}-${r.fromId}-${r.toId}`}>
              <AlertTriangle className="w-3 h-3 text-warning" />
            </span>
          )}
        </div>
      ),
    },
    {
      id: "to",
      header: HEADER.to,
      kind: "place",
      filter: "text",
      value: r => c.searchText(r.toId),
      cell: r => (
        <div className="flex items-center gap-1">
          <EntityIdCell entityId={r.toId} displayId={c.resolvedDisplayId(r.toId)} location={c.resolvedLocation(r.toId)} />
          {!c.toRoleId(r.leg).has(r.toId) && (
            <span title="Unknown ID for this leg's To role" data-testid={`warning-unknown-to-${r.leg}-${r.fromId}-${r.toId}`}>
              <AlertTriangle className="w-3 h-3 text-warning" />
            </span>
          )}
        </div>
      ),
    },
    {
      id: "distance",
      header: HEADER.distance,
      unit: c.unit,
      kind: "distance",
      filterResetKey: c.pref,
      value: r => c.displayNumber(r.override?.distance ?? r.base),
      cell: r => c.distanceCell(r),
    },
    {
      id: "source",
      header: HEADER.source,
      term: "Distance source",
      kind: "text",
      value: r => r.source ?? overrideSource(r.override),
      cell: r => r.source ?? overrideSource(r.override),
    },
    {
      id: "cost",
      header: HEADER.cost,
      unit: "$/ton",
      kind: "rate",
      value: r => c.laneCost(r)?.cost ?? null,
      cellTestId: r => `cell-jadedistance-cost-${r.leg}-${r.fromId}-${r.toId}`,
      cell: r => {
        const lc = c.laneCost(r);
        return lc == null ? "—" : formatRate(lc.cost);
      },
    },
    {
      id: "min",
      header: HEADER.minimum,
      kind: "text",
      value: r => (c.laneCost(r)?.binds ? "min" : null),
      cell: r =>
        c.laneCost(r)?.binds && (
          <span
            className="text-2xs text-muted-foreground bg-muted border border-border rounded px-1"
            title="The minimum charge, not the rate, is what this lane pays"
            data-testid={`badge-jadedistance-min-${r.leg}-${r.fromId}-${r.toId}`}
          >
            min
          </span>
        ),
    },
  ];
}

// SCU-2.P4.5 (B2.1/B2.2) — rendered by the shared DataTable: FilterMenu
// (from/to search "City, ST code" as before, plus auto-derived leg/number
// filters) above 10 rows, pager above 50, numbers centred, history read-only.
export function JadeDistancesTab({
  distanceOverrides,
  plantIds,
  warehouseIds,
  customerIds,
  onChange,
  scenarioId,
  onImportApplied,
  focusEntityId,
  displayCodeById,
  locationById,
  modelId,
  referenceCapable,
  inactiveWarehouseIds,
  excludedCustomerIds,
  identityById,
  canonicalUnit = null,
  transportCosts = TEXTBOOK_TRANSPORT_COSTS,
  ...methodProps
}: JadeDistancesTabProps) {
  const method = useDistanceMethodUi(methodProps, scenarioId, {
    labelOf: id => ({ name: nameOf(id), id: resolvedDisplayId(id) }),
    onSaveOverrides: rows => onChange([
      ...distanceOverrides.filter(o => !rows.some(r => r.fromId === o.fromId && r.toId === o.toId && r.leg === o.leg)),
      ...rows.map(r => ({ leg: r.leg as JadeDistanceOverride["leg"], fromId: r.fromId, toId: r.toId, distance: r.value })),
    ]),
  });
  const files = useEntityFileMenus({
    entity: "legDistances",
    testIdEntity: "legdistances",
    modelId,
    scenarioId,
    onImportApplied,
    clearOverrides: { count: distanceOverrides.length, onClear: () => onChange([]) },
  });
  const { effectiveUnit, toDisplay, pref } = useDisplayUnit();
  const unit = canonicalUnit == null ? null : effectiveUnit(canonicalUnit);

  const referenceEnabled = Boolean(referenceCapable && modelId);
  const referenceQuery = useGetReferenceDistances(modelId ?? "", undefined, {
    query: {
      enabled: referenceEnabled,
      staleTime: Infinity,
      queryKey: getGetReferenceDistancesQueryKey(modelId ?? ""),
    },
  });

  const plantIdSet = new Set(plantIds);
  const warehouseIdSet = new Set(warehouseIds);
  const customerIdSet = new Set(customerIds);

  const inactiveWarehouseIdSet = useMemo(() => new Set(inactiveWarehouseIds ?? []), [inactiveWarehouseIds]);
  const excludedCustomerIdSet = useMemo(() => new Set(excludedCustomerIds ?? []), [excludedCustomerIds]);
  const referencePairs = referenceQuery.data?.pairs ?? [];

  const baseByKey = useMemo(
    () => new Map(referencePairs.map(p => [tripleKey(p.leg ?? "warehouse_to_customer", p.fromId, p.toId), p])),
    [referencePairs],
  );
  const overrideByKey = useMemo(
    () => new Map(distanceOverrides.map(o => [tripleKey(o.leg, o.fromId, o.toId), o])),
    [distanceOverrides],
  );

  const displayValue = (id: string) => displayCodeById?.[id] ?? id;

  function resolvedLocation(id: string): { city: string; state: string } | undefined {
    const entry = identityById?.[id];
    if (entry && (entry.city || entry.state)) return { city: entry.city, state: entry.state };
    return locationById?.[id];
  }
  function resolvedDisplayId(id: string): string {
    return identityById?.[id]?.displayId ?? displayCodeById?.[id] ?? id;
  }

  // The from/to filters search "City, ST code" (unchanged from the pre-DataTable FilterMenu).
  const nameOf = (id: string) => { const l = resolvedLocation(id); return l?.city ? `${l.city}, ${l.state}` : resolvedDisplayId(id); };
  const searchText = (id: string) => entityFilterText(id, displayValue(id), locationById, identityById);

  function passesStatus(leg: JadeLeg, fromId: string, toId: string): boolean {
    if (leg === "plant_to_warehouse") return !inactiveWarehouseIdSet.has(toId);
    return !inactiveWarehouseIdSet.has(fromId) && !excludedCustomerIdSet.has(toId);
  }

  // Effective rows: base triples (status-filtered unless they carry a current
  //), then added triples.
  const mergedRowsAll: MergedRow[] = useMemo(() => {
    // MUX-10 — under a non-Textbook method the server's table already holds base, added and imported-override triples.
    const pairs: Array<{ fromId: string; toId: string; leg?: string; distance: number; source?: keyof typeof SOURCE_LABELS }> =
      method.active ? method.rows : referencePairs;
    const base: MergedRow[] = pairs
      .filter(p => {
        const leg = (p.leg ?? "warehouse_to_customer") as JadeLeg; // JADE has only these two legs
        const hasOverrideOrSaved = method.active ? p.source === "override" : overrideByKey.has(tripleKey(leg, p.fromId, p.toId));
        return passesStatus(leg, p.fromId, p.toId) || hasOverrideOrSaved;
      })
      .map(p => {
        const leg = (p.leg ?? "warehouse_to_customer") as JadeLeg;
        return p.source
          ? { leg, fromId: p.fromId, toId: p.toId, base: p.distance, source: SOURCE_LABELS[p.source] }
          : { leg, fromId: p.fromId, toId: p.toId, base: p.distance, override: overrideByKey.get(tripleKey(leg, p.fromId, p.toId)) };
      });
    const added: MergedRow[] = method.active ? [] : distanceOverrides
      .filter(o => !baseByKey.has(tripleKey(o.leg, o.fromId, o.toId)))
      .map(o => ({ leg: o.leg, fromId: o.fromId, toId: o.toId, base: null, override: o }));
    return [...base, ...added];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [referencePairs, method.active, method.rows, distanceOverrides, baseByKey, overrideByKey, inactiveWarehouseIdSet, excludedCustomerIdSet]);


  function distanceCell(r: MergedRow) {
    if (canonicalUnit == null) {
      return <Spinner className="w-3 h-3" data-testid={`spinner-jadedistance-unit-${r.leg}-${r.fromId}-${r.toId}`} />;
    }
    if (referenceCapable && referenceQuery.isError) return "unavailable";
    const d = r.override?.distance ?? r.base;
    if (d == null) return "—";
    return formatDistance(toDisplay(d, canonicalUnit));
  }

  function fromRoleId(leg: JadeLeg): Set<string> {
    return leg === "plant_to_warehouse" ? plantIdSet : warehouseIdSet;
  }
  function toRoleId(leg: JadeLeg): Set<string> {
    return leg === "plant_to_warehouse" ? warehouseIdSet : customerIdSet;
  }

  // ch9-tc — $/ton from the effective (override ?? base) CANONICAL distance.
  function laneCost(r: MergedRow): { cost: number; binds: boolean } | null {
    const effective = r.override?.distance ?? r.base;
    if (effective == null) return null;
    const { rate, min } = laneRates(r.leg, transportCosts);
    return { cost: laneCostPerTon(effective, rate, min), binds: minChargeBinds(effective, rate, min) };
  }

  const displayNumber = (v: number | null | undefined) =>
    v == null || canonicalUnit == null ? null : toDisplay(v, canonicalUnit);

  // Rebuilt every render: cells close over live props (see DistancesTab).
  const columns = jadeDistanceColumns({
    unit, pref, searchText, resolvedDisplayId, resolvedLocation,
    fromRoleId, toRoleId, displayNumber, distanceCell, laneCost,
  });

  const table = (
    <DataTable<MergedRow>
      rows={mergedRowsAll}
      rowKey={r => tripleKey(r.leg, r.fromId, r.toId)}
      columns={columns}
      rowClassName={(r) => (r.override?.estimated ? "bg-info-bg" : undefined)}
      testIds={{
        toolbar: "jadedistances-tab-toolbar",
        row: r => `row-jadedistance-${r.leg}-${r.fromId}-${r.toId}`,
        pagerPrev: "button-jadedistances-prev",
        pagerNext: "button-jadedistances-next",
        pageIndicator: "jadedistances-page-indicator",
        empty: "jade-distances-tab-empty",
      }}
      toolbar={{ extra: method.toggle, upload: files.upload, download: files.download }}
      tableId="jade-distances"
      countNoun="distances"
      rowLabel={r => `${nameOf(r.fromId)} to ${nameOf(r.toId)}`}
      search={r => `${searchText(r.fromId)} ${searchText(r.toId)}`}
      loading={method.loading || (referenceCapable && referenceQuery.isLoading)}
      // Q6 — the leg is a group header, not a column (one filter/sort/pager across both legs).
      sections={(Object.keys(LEG_LABEL) as JadeLeg[]).map(leg => ({
        id: leg,
        title: LEG_LABEL[leg],
        testId: `section-leg-${leg}`,
        includes: (r: MergedRow) => r.leg === leg,
      }))}
      emptyState={
        <p className="text-sm text-muted-foreground">No imported distance overrides. Use Import to add some.</p>
      }
      // Jump-to-it (today's behaviour): clear filters, page to the first
      // matching row of the unfiltered list, scroll it into view. A jump requested
      // before the reference matrix loaded is retried on `rows` (no row count in the token).
      focus={
        focusEntityId
          ? {
              token: focusEntityId,
              matches: r => r.fromId === focusEntityId || r.toId === focusEntityId,
            }
          : null
      }
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="jade-distances-tab">
      <DistancesReadOnlyNote canSwitch={!!method.toggle} />
      {method.note}
      {referenceCapable && referenceQuery.isError && (
        <p className="text-xs text-destructive mb-2" data-testid="jadedistances-reference-error">
          Failed to load reference distances.
        </p>
      )}
      {referenceCapable ? <div className="flex min-h-0 flex-1 flex-col" data-testid="jadedistances-reference-section">{table}</div> : table}
      {files.dialog}
    </div>
  );
}
