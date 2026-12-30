import { AlertTriangle } from "lucide-react";
import type { Scenario } from "@workspace/api-client-react";
import type { CanonicalUnit } from "@workspace/units";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";
import { overrideSource, type DistanceSource } from "@/components/data-table/entityCells";
import { useEntityFileMenus } from "@/components/data-table/useEntityFileMenus";
import { EntityIdCell } from "@/components/tables/EntityIdCell";
import { formatDistance } from "@/components/data-table/formatCell";
import { HEADER } from "@/components/data-table/vocabulary";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { SOURCE_LABELS, useDistanceMethodUi, type DistanceMethodProps } from "./DistanceMethodToggle";

export interface LaneCostOverride {
  fromId: string;
  toId: string;
  cost: number;
  /** MUX-10 — the server-stated Source under a non-Textbook method. */
  source?: DistanceSource;
}

export interface LaneCostColumnCtx {
  unit: string | null;
  pref: string;
  canonicalUnit: CanonicalUnit | null;
  toDisplay: (v: number, unit: CanonicalUnit) => number;
  resolvedDisplayId: (id: string) => string;
  resolvedLocation: (id: string) => { city: string; state: string } | undefined;
  mineIdSet: Set<string>;
  stationIdSet: Set<string>;
}

/** Pure column set, registered in `TABLE_TABS`. */
export function laneCostColumns(c: LaneCostColumnCtx): ColumnDef<LaneCostOverride>[] {
  return [
    {
      id: "from",
      header: HEADER.mine,
      filterLabel: "From",
      kind: "place",
      filter: "text",
      value: o => c.resolvedDisplayId(o.fromId),
      cell: o => (
        <div className="flex items-center gap-1">
          <EntityIdCell entityId={o.fromId} displayId={c.resolvedDisplayId(o.fromId)} location={c.resolvedLocation(o.fromId)} />
          {!c.mineIdSet.has(o.fromId) && (
            <span
              title="Unknown mine ID — not found in this scenario's mines"
              data-testid={`warning-unknown-from-${o.fromId}-${o.toId}`}
            >
              <AlertTriangle className="w-3 h-3 text-warning" />
            </span>
          )}
        </div>
      ),
    },
    {
      id: "to",
      header: HEADER.station,
      filterLabel: "To",
      kind: "place",
      filter: "text",
      value: o => c.resolvedDisplayId(o.toId),
      cell: o => (
        <div className="flex items-center gap-1">
          <EntityIdCell entityId={o.toId} displayId={c.resolvedDisplayId(o.toId)} location={c.resolvedLocation(o.toId)} />
          {!c.stationIdSet.has(o.toId) && (
            <span
              title="Unknown station ID — not found in this scenario's stations"
              data-testid={`warning-unknown-to-${o.fromId}-${o.toId}`}
            >
              <AlertTriangle className="w-3 h-3 text-warning" />
            </span>
          )}
        </div>
      ),
    },
    {
      id: "cost",
      header: HEADER.cost,
      unit: c.unit,
      kind: "distance",
      filterResetKey: c.pref,
      value: o => (c.canonicalUnit == null ? null : c.toDisplay(o.cost, c.canonicalUnit)),
      cell: o => (c.canonicalUnit == null ? "" : formatDistance(c.toDisplay(o.cost, c.canonicalUnit))),
    },
    {
      id: "source",
      header: HEADER.source,
      term: "Override",
      kind: "text",
      value: o => o.source ?? overrideSource({}),
      cell: o => o.source ?? overrideSource({}),
    },
  ];
}

interface LaneCostsTabProps extends DistanceMethodProps {
  /** The scenario's CURRENT laneCostOverrides array (localInputs draft) —
   * unlike Mines/Stations, there's no fixed baseline to enumerate (mirrors
   * DistancesTab's own reasoning, B4.3): this grid shows exactly what the
   * student has explicitly set, not a merged full dataset. */
  laneCostOverrides: LaneCostOverride[];
  /** Known mine ids (base dataset + any scenario-local addedMines) — used
   * only for a cheap client-side existence check ("does this fromId look
   * resolvable"). B6.1 stage 3's server-side precheck remains the
   * authoritative check the Solve flow actually gates on; this is a
   * nice-to-have early warning, not a duplicate of that authority. */
  mineIds: string[];
  stationIds: string[];
  onChange: (next: LaneCostOverride[]) => void;
  /** Undefined while the scenario hasn't resolved yet — Upload/Download stay disabled until it has. */
  scenarioId?: number;
  /** Fired after a successful import apply, with the updated scenario — the caller (Workspace.tsx) refreshes its inputs draft from it. */
  onImportApplied?: (scenario: Scenario) => void;
  /** Phase 3.2, Task 4 — when set, scroll/highlight the row(s) referencing this entity id (the post-Save precheck toast's "jump to it" action). Cleared by the consumer after use — this component doesn't clear it itself. */
  focusEntityId?: string | null;
  /** Followup — scenario-local added entities' `id -> displayCode` map (Workspace.tsx builds this from addedMines/addedStations). From/To cells look up through this for DISPLAY ONLY — the underlying stored fromId/toId (the uuid) stays the join key everywhere else. Base dataset ids have no entry here and fall back to showing the raw id, unchanged. */
  displayCodeById?: Record<string, string>;
  /** T11 (workspace-fixups-2, item 2) — canonical id -> {city, state,
   * displayId} (base dataset ∪ scenario-local added entities), built by
   * Workspace.tsx's `buildEntityIdentityById(modelId, dataset, localInputs)`
   * (the LIVE draft — this is an INPUT tab). Renders the stacked
   * City/State + mono display-id cell (matching Open WHs) at every row count
   * whenever this map is present; unset is bare-id. */
  identityById?: Record<string, { city: string; state: string; displayId: string }>;
  /** chen-bands-units, Task 12 — the active model's canonical distance unit.
   * `laneCostOverrides.cost` values ARE distances in miles
   * (`transportLp.ts:18-25`: named `cost` for transport-coal's own chapter
   * vocabulary only — the objective is literally distance × flow) — they
   * convert exactly like every other distance field in this bundle, despite
   * carrying no unit label anywhere in the pre-existing UI and no "mi"/"km"
   * string anywhere in this file for a unit-literal grep to find. `null`/
   * undefined while unresolved — no fallback (Part D). Wired by
   * Workspace.tsx (Task 14). */
  canonicalUnit?: CanonicalUnit | null;
}

function pairKey(fromId: string, toId: string): string {
  return `${fromId}|${toId}`;
}

// Task 30 (B6.1 stage 4) — transport-coal's "Lane costs" grid tab, the
// mine/station analogue of B5.1's DistancesTab.tsx (long-format
// {fromId, toId, cost} grid, from/to filters, changed-row highlight, add-row,
// Upload/Download wired to the new laneCosts backend entity) — closely
// mirrors that component's structure, field name (`cost` not `distance`) and
// vocabulary ("mine"/"station") aside, per stage 1-3's own established
// naming decision for this model.
// SCU-2.P4.6 (B2.1/B2.2) — rendered by the shared DataTable (FilterMenu
// replaces the From/To boxes, pager above 50, numbers centred, D2).
export function LaneCostsTab({
  laneCostOverrides,
  mineIds,
  stationIds,
  onChange,
  scenarioId,
  onImportApplied,
  focusEntityId,
  displayCodeById,
  identityById,
  canonicalUnit = null,
  ...methodProps
}: LaneCostsTabProps) {
  const method = useDistanceMethodUi(methodProps, scenarioId, {
    labelOf: id => ({ name: nameOf(id), id: resolvedDisplayId(id) }),
    onSaveOverrides: rows => onChange([
      ...laneCostOverrides.filter(o => !rows.some(r => r.fromId === o.fromId && r.toId === o.toId)),
      ...rows.map(r => ({ fromId: r.fromId, toId: r.toId, cost: r.value })),
    ]),
  });
  const files = useEntityFileMenus({
    entity: "laneCosts",
    testIdEntity: "lanecosts",
    modelId: "transport-coal",
    scenarioId,
    onImportApplied,
    clearOverrides: { count: laneCostOverrides.length, onClear: () => onChange([]), noun: "lane cost override" },
  });
  const { effectiveUnit, toDisplay, pref } = useDisplayUnit();
  const unit = canonicalUnit == null ? null : effectiveUnit(canonicalUnit);

  const mineIdSet = new Set(mineIds);
  const stationIdSet = new Set(stationIds);

  // T11 (workspace-fixups-2, item 2) — `identityById` location cell at every row count (DU-2.R1).
  function resolvedLocation(id: string): { city: string; state: string } | undefined {
    if (identityById) {
      const entry = identityById[id];
      if (entry && (entry.city || entry.state)) return { city: entry.city, state: entry.state };
    }
    return undefined;
  }
  function resolvedDisplayId(id: string): string {
    return identityById?.[id]?.displayId ?? displayCodeById?.[id] ?? id;
  }
  const nameOf = (id: string) => { const l = resolvedLocation(id); return l?.city ? `${l.city}, ${l.state}` : resolvedDisplayId(id); };


  // Rebuilt every render: cells close over live props (see DistancesTab).
  const columns = laneCostColumns({
    unit, pref, canonicalUnit, toDisplay, resolvedDisplayId, resolvedLocation, mineIdSet, stationIdSet,
  });

  const rows: LaneCostOverride[] = method.active
    ? method.rows.map(p => ({ fromId: p.fromId, toId: p.toId, cost: p.distance, source: SOURCE_LABELS[p.source] }))
    : laneCostOverrides;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="lanecosts-tab">
      {method.note}
      <DataTable<LaneCostOverride>
        rows={rows}
        loading={method.loading}
        rowKey={o => pairKey(o.fromId, o.toId)}
        columns={columns}
        testIds={{
          toolbar: "lanecosts-tab-toolbar",
          row: o => `row-lanecost-${o.fromId}-${o.toId}`,
          pagerPrev: "button-lanecosts-prev",
          pagerNext: "button-lanecosts-next",
          pageIndicator: "lanecosts-page-indicator",
          empty: "lanecosts-tab-empty",
        }}
        toolbar={{ extra: method.toggle, upload: files.upload, download: files.download }}
        tableId="lane-costs"
        countNoun="lane costs"
        rowLabel={o => `${nameOf(o.fromId)} to ${nameOf(o.toId)}`}
        search={o => `${resolvedDisplayId(o.fromId)} ${resolvedDisplayId(o.toId)} ${resolvedLocation(o.fromId)?.city ?? ""} ${resolvedLocation(o.toId)?.city ?? ""}`}
        emptyState={
          <p className="text-sm text-muted-foreground">No imported lane cost overrides. Use Import to add some.</p>
        }
        focus={
          focusEntityId ? { token: focusEntityId, matches: o => o.fromId === focusEntityId || o.toId === focusEntityId } : null
        }
      />
      {files.dialog}
    </div>
  );
}
