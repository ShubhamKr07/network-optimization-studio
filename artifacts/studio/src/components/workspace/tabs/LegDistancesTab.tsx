import { AlertTriangle } from "lucide-react";
import type { Scenario } from "@workspace/api-client-react";
import type { CanonicalUnit } from "@workspace/units";
import { Badge } from "@/components/ui/badge";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";
import { overrideSource, type DistanceSource } from "@/components/data-table/entityCells";
import { useEntityFileMenus } from "@/components/data-table/useEntityFileMenus";
import { EntityIdCell } from "@/components/tables/EntityIdCell";
import { formatDistance } from "@/components/data-table/formatCell";
import { HEADER } from "@/components/data-table/vocabulary";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { SOURCE_LABELS, useDistanceMethodUi, type DistanceMethodProps } from "./DistanceMethodToggle";

export interface LegDistanceOverride {
  fromId: string;
  toId: string;
  distance: number;
  /** MUX-10 — the server-stated Source under a non-Textbook method. */
  source?: DistanceSource;
}

type Leg = "mine_to_refinery" | "refinery_to_customer" | "unknown";

export interface LegDistanceColumnCtx {
  unit: string | null;
  pref: string;
  canonicalUnit: CanonicalUnit | null;
  resolvedDisplayId: (id: string) => string;
  resolvedLocation: (id: string) => { city: string; state: string } | undefined;
  toDisplay: (v: number, unit: CanonicalUnit) => number;
}

/** Pure column set, registered in `TABLE_TABS`. */
export function legDistanceColumns(c: LegDistanceColumnCtx): ColumnDef<LegDistanceOverride>[] {
  return [
    {
      id: "from",
      header: HEADER.from,
      kind: "place",
      filter: "text",
      value: o => c.resolvedDisplayId(o.fromId),
      cell: o => <EntityIdCell entityId={o.fromId} displayId={c.resolvedDisplayId(o.fromId)} location={c.resolvedLocation(o.fromId)} />,
    },
    {
      id: "to",
      header: HEADER.to,
      kind: "place",
      filter: "text",
      value: o => c.resolvedDisplayId(o.toId),
      cell: o => <EntityIdCell entityId={o.toId} displayId={c.resolvedDisplayId(o.toId)} location={c.resolvedLocation(o.toId)} />,
    },
    {
      id: "distance",
      header: HEADER.distance,
      unit: c.unit,
      kind: "distance",
      filterResetKey: c.pref,
      value: o => (c.canonicalUnit == null ? null : c.toDisplay(o.distance, c.canonicalUnit)),
      cell: o => (c.canonicalUnit == null ? "" : formatDistance(c.toDisplay(o.distance, c.canonicalUnit))),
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

interface LegDistancesTabProps extends DistanceMethodProps {
  /** The scenario's CURRENT distanceOverrides array (localInputs draft) —
   * same field name/shape as p-median-us's DistancesTab (a deliberate B6.2
   * stage 1 naming choice — this model's own vocabulary is unambiguously
   * "distance", not transport-coal's "cost"), but covering BOTH legs (mine
   * -> refinery and refinery -> customer) in one flat array. There's no
   * fixed baseline to enumerate (B4.3's same reasoning): this grid shows
   * exactly what the student has explicitly set. */
  distanceOverrides: LegDistanceOverride[];
  /** Known mine/refinery/customer ids (base dataset + any scenario-local
   * addedRefineries/addedCustomers — no addedMines, the mine is fixed) —
   * used for a cheap client-side existence check AND to derive each row's
   * leg-type badge. B6.2 stage 3's server-side precheck remains the
   * authoritative check the Solve flow actually gates on. */
  mineIds: string[];
  refineryIds: string[];
  customerIds: string[];
  onChange: (next: LegDistanceOverride[]) => void;
  /** Undefined while the scenario hasn't resolved yet — Upload/Download stay disabled until it has. */
  scenarioId?: number;
  /** Fired after a successful import apply, with the updated scenario — the caller (Workspace.tsx) refreshes its inputs draft from it. */
  onImportApplied?: (scenario: Scenario) => void;
  /** Phase 3.2, Task 4 — when set, scroll/highlight the row(s) referencing this entity id (the post-Save precheck toast's "jump to it" action). Cleared by the consumer after use — this component doesn't clear it itself. */
  focusEntityId?: string | null;
  /** Followup — scenario-local added entities' `id -> displayCode` map (Workspace.tsx builds this from addedRefineries/addedCustomers — no addedMines, the mine is fixed). From/To cells look up through this for DISPLAY ONLY — the underlying stored fromId/toId (the uuid) stays the join key everywhere else (existence checks, leg resolution, edits, removal). Base dataset ids have no entry here and fall back to showing the raw id, unchanged. */
  displayCodeById?: Record<string, string>;
  /** T11 (workspace-fixups-2, item 2/Codex P1) — canonical id -> {city,
   * state, displayId} (base dataset ∪ scenario-local added entities), built
   * by Workspace.tsx's `buildEntityIdentityById(modelId, dataset,
   * localInputs)` (the LIVE draft — this is an INPUT tab). Renders the
   * stacked City/State + mono display-id cell (matching Open WHs) at every
   * row count whenever this map is present; unset is bare-id. */
  identityById?: Record<string, { city: string; state: string; displayId: string }>;
  /** chen-bands-units, Task 12 — the active model's canonical distance unit
   * ("km" | "mi"), sourced from the manifest. `null`/undefined while it
   * hasn't resolved yet — there is NO fallback: values/labels stay gated (no
   * number, no unit suffix, disabled input) until this is authoritative
   * (Part D, "No fallback unit"). Wired by Workspace.tsx (Task 14). */
  canonicalUnit?: CanonicalUnit | null;
}

function pairKey(fromId: string, toId: string): string {
  return `${fromId}|${toId}`;
}

// B6.2 stage 4 — two-echelon-gold-au's "Leg distances" grid tab, the
// three-id-space analogue of B5.1's DistancesTab.tsx / Task 30's
// LaneCostsTab.tsx (long-format {fromId, toId, distance} grid, from/to
// filters, changed-row highlight, add-row, Upload/Download wired to the new
// legDistances backend entity). Own component, not a fork of either sibling
// tab — this model's rows span TWO structurally different legs sharing one
// flat array (verified directly against solve_two_echelon/merge_inputs.py's
// build_merged_two_echelon_dataset, not a string-prefix convention), so
// every row needs a visual cue for WHICH leg it represents — neither sibling
// tab's single from/to role pairing has anything to adapt for that.
export function LegDistancesTab({
  distanceOverrides,
  mineIds,
  refineryIds,
  customerIds,
  onChange,
  scenarioId,
  onImportApplied,
  focusEntityId,
  displayCodeById,
  identityById,
  canonicalUnit = null,
  ...methodProps
}: LegDistancesTabProps) {
  const method = useDistanceMethodUi(methodProps, scenarioId, {
    labelOf: id => ({ name: nameOf(id), id: resolvedDisplayId(id) }),
    onSaveOverrides: rows => onChange([
      ...distanceOverrides.filter(o => !rows.some(r => r.fromId === o.fromId && r.toId === o.toId)),
      ...rows.map(r => ({ fromId: r.fromId, toId: r.toId, distance: r.value })),
    ]),
  });
  const files = useEntityFileMenus({
    entity: "legDistances",
    testIdEntity: "legdistances",
    modelId: "two-echelon-gold-au",
    scenarioId,
    onImportApplied,
    clearOverrides: { count: distanceOverrides.length, onClear: () => onChange([]) },
  });
  const { effectiveUnit, toDisplay, pref } = useDisplayUnit();
  const unit = canonicalUnit == null ? null : effectiveUnit(canonicalUnit);

  const mineIdSet = new Set(mineIds);
  const refineryIdSet = new Set(refineryIds);
  const customerIdSet = new Set(customerIds);

  // Leg resolved purely by id-space membership — mirrors merge_inputs.py's
  // build_merged_two_echelon_dataset exactly.
  function legFor(fromId: string, toId: string): Leg {
    if (mineIdSet.has(fromId) && refineryIdSet.has(toId)) return "mine_to_refinery";
    if (refineryIdSet.has(fromId) && customerIdSet.has(toId)) return "refinery_to_customer";
    return "unknown";
  }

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

  const LEG_LABEL: Record<Leg, string> = {
    mine_to_refinery: "Mine → Refinery",
    refinery_to_customer: "Refinery → Customer",
    unknown: "Unrecognized pair",
  };


  // Rebuilt every render: cells close over live props (see DistancesTab).
  const columns = legDistanceColumns({
    unit, pref, canonicalUnit, toDisplay, resolvedDisplayId, resolvedLocation,
  });

  const rows: LegDistanceOverride[] = method.active
    ? method.rows.map(p => ({ fromId: p.fromId, toId: p.toId, distance: p.distance, source: SOURCE_LABELS[p.source] }))
    : distanceOverrides;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="legdistances-tab">
      <p className="text-xs text-muted-foreground mb-2">
        One flat list covers both legs — each row is auto-labeled Mine → Refinery or Refinery → Customer based on which IDs it
        references.
      </p>
      {method.note}
      <DataTable<LegDistanceOverride>
        rows={rows}
        loading={method.loading}
        rowKey={o => pairKey(o.fromId, o.toId)}
        columns={columns}
        testIds={{
          toolbar: "legdistances-tab-toolbar",
          row: o => `row-legdistance-${o.fromId}-${o.toId}`,
          pagerPrev: "button-legdistances-prev",
          pagerNext: "button-legdistances-next",
          pageIndicator: "legdistances-page-indicator",
          empty: "legdistances-tab-empty",
        }}
        toolbar={{ extra: method.toggle, upload: files.upload, download: files.download }}
        tableId="leg-distances"
        countNoun="distances"
        rowLabel={o => `${nameOf(o.fromId)} to ${nameOf(o.toId)}`}
        search={o => `${resolvedDisplayId(o.fromId)} ${resolvedDisplayId(o.toId)} ${resolvedLocation(o.fromId)?.city ?? ""} ${resolvedLocation(o.toId)?.city ?? ""}`}
        // Q6 — the leg is a group header, not a column (one filter/sort/pager across all legs).
        sections={(Object.keys(LEG_LABEL) as Leg[]).map(leg => ({
          id: leg,
          title:
            leg === "unknown" ? (
              <Badge variant="destructive">
                <AlertTriangle className="w-3 h-3 mr-1" />
                {LEG_LABEL[leg]}
              </Badge>
            ) : (
              LEG_LABEL[leg]
            ),
          testId: `section-leg-${leg}`,
          includes: (o: LegDistanceOverride) => legFor(o.fromId, o.toId) === leg,
        }))}
        emptyState={
          <p className="text-sm text-muted-foreground">
            No imported distance overrides. Use Import to add some.
          </p>
        }
        // The precheck toast's "jump to it" (was a DOM scroll only): now also
        // clears filters and pages, like Distances (B2.2).
        focus={
          focusEntityId ? { token: focusEntityId, matches: o => o.fromId === focusEntityId || o.toId === focusEntityId } : null
        }
      />
      {files.dialog}
    </div>
  );
}
