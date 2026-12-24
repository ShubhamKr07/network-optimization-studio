import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useSearch, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { type CanonicalUnit, resolveMaxCoverageRun } from "@workspace/units";
import {
  useListScenarios,
  useGetScenario,
  useGetDataset,
  useUpdateScenario,
  useUpdateDistanceBands,
  useUpdateInboundDistanceBands,
  useSolveScenario,
  useCreateScenario,
  useCloneScenario,
  useDeleteScenario,
  useGetSolveJob,
  useListModels,
  useGetWatBotStatus,
  getGetWatBotStatusQueryKey,
  usePrecheckScenario,
  exportScenarioNetwork,
  precheckScenario,
  getGetScenarioQueryKey,
  getListScenariosQueryKey,
  getGetSolveJobQueryKey,
  getGetDatasetQueryKey,
  getPrecheckScenarioQueryKey,
  type Scenario,
  type SolveResult,
  type Plant,
  type Dataset,
  type SolveJob,
  getWatBotConversation,
} from "@workspace/api-client-react";
import { ArrowLeft, ChevronLeft, ChevronRight, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DownloadMenu } from "@/components/data-table/DownloadMenu";
import { ToolbarSaveSlot } from "@/components/data-table/ToolbarSaveSlot";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ToastAction } from "@/components/ui/toast";
import { SidebarTree, type SidebarEntry } from "@/components/workspace/SidebarTree";
import { SolveDialog } from "@/components/workspace/SolveDialog";
import { WatBotPanel } from "@/components/workspace/watbot/WatBotPanel";
import { useWatBotConversation } from "@/components/workspace/watbot/useWatBotConversation";
import { WatBotMessages } from "@/components/workspace/watbot/WatBotMessages";
import { WatBotHistory } from "@/components/workspace/watbot/WatBotHistory";
import watbotIconUrl from "@/assets/watbot-icon.svg";
import { SolveProgressOverlay, type SolvePhase } from "@/components/workspace/SolveProgressOverlay";
import { WarehousesTab, type AddedWarehouse } from "@/components/workspace/tabs/WarehousesTab";
import { CustomersTab, type AddedCustomer } from "@/components/workspace/tabs/CustomersTab";
import { MinesTab, type AddedMine } from "@/components/workspace/tabs/MinesTab";
import { StationsTab, type AddedStation } from "@/components/workspace/tabs/StationsTab";
import {
  OptimizationParametersTab,
  type OptimizationParametersField,
  type OptimizationParametersTabProps,
} from "@/components/workspace/tabs/OptimizationParametersTab";
import { DistancesTab } from "@/components/workspace/tabs/DistancesTab";
import { LaneCostsTab } from "@/components/workspace/tabs/LaneCostsTab";
import { DeliveryCostsTab } from "@/components/workspace/tabs/DeliveryCostsTab";
import { LegDistancesTab } from "@/components/workspace/tabs/LegDistancesTab";
import { InputMapTab, type TransportMapInputs, type TwoEchelonMapInputs, type JadeMapInputs } from "@/components/workspace/tabs/InputMapTab";
import { OutputMapTab, type SolveTiming } from "@/components/workspace/tabs/OutputMapTab";
import { AssignmentsTab } from "@/components/workspace/tabs/AssignmentsTab";
import { OpenWarehousesTab } from "@/components/workspace/tabs/OpenWarehousesTab";
import { CostSummaryTab } from "@/components/workspace/tabs/CostSummaryTab";
import { ServiceStatsTab } from "@/components/workspace/tabs/ServiceStatsTab";
import { FlowsTab } from "@/components/workspace/tabs/FlowsTab";
import { JadeAssignmentsTab } from "@/components/workspace/tabs/JadeAssignmentsTab";
import { JadeFlowsTab } from "@/components/workspace/tabs/JadeFlowsTab";
import { PlantsTab, type AddedPlant } from "@/components/workspace/tabs/PlantsTab";
import { CapabilityMatrixTab, type CapabilityOverride } from "@/components/workspace/tabs/CapabilityMatrixTab";
import { JadeDistancesTab, type JadeDistanceOverride } from "@/components/workspace/tabs/JadeDistancesTab";
import { TransportCostsTab } from "@/components/workspace/tabs/TransportCostsTab";
import { SuperTableTab } from "@/components/workspace/super/SuperTableTab";
import { SuperDistancesTab } from "@/components/workspace/super/SuperDistancesTab";
import { isEntityTable } from "@/components/workspace/super/superTables";
import { SuperNetworkImportDialog } from "@/components/workspace/super/SuperNetworkImportDialog";
import { SuperRoadDistancesDialog } from "@/components/workspace/super/SuperRoadDistancesDialog";
import { SuperReadinessPanel } from "@/components/workspace/super/SuperReadinessPanel";
import { cascadeDelete, downloadSuperFile, referencingRows, superTablesEmpty, type SuperFileFormat, type SuperInputsLike, type SuperTable } from "@/lib/superNetwork";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { hasCustomTransportCosts, transportCostsFromInputs, TEXTBOOK_TRANSPORT_COSTS, TRANSPORT_COST_KEYS } from "@/lib/transportCosts";
import { StaleOutputBanner } from "@/components/workspace/StaleOutputBanner";
import { DirtyNavPrompt } from "@/components/workspace/DirtyNavPrompt";
import { ExportProvider, type ExportProviderValue } from "@/contexts/ExportContext";
import { useDisplayUnit } from "@/contexts/UnitContext";
import { UnitToggle } from "@/components/UnitToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import type { WarehouseOverride } from "@/components/tables/WarehouseTable";
import type { CustomerOverride } from "@/components/tables/CustomerTable";
import type { MineOverride } from "@/components/tables/MineTable";
import type { StationOverride } from "@/components/tables/StationTable";
import { hasIntegerCustomerDemand } from "@/lib/integerDemand";
import type { DistanceOverride } from "@/components/workspace/tabs/DistancesTab";
import type { LaneCostOverride } from "@/components/workspace/tabs/LaneCostsTab";
import type { CustomerProductOverride } from "@/components/workspace/tabs/CustomersTab";
import type {
  MapWarehouse,
  MapCustomer,
  MapPlant,
  PMedianMapInputs,
  AddedWarehouseInput,
  AddedCustomerInput,
} from "@/components/workspace/map/types";
import type { WhStatus } from "@/components/workspace/map/statusPresentation";
import { workspaceViewId, type WorkspaceView } from "@/lib/workspaceView";
import { chapterForModelId, type StudioModelType } from "@/lib/chapters";
import { hasInboundBands, bandLaneLabels } from "@/lib/inboundBands";
import superDefaults from "@/lib/superDefaults.json";
import { buildEntityIdentityById } from "@/lib/entityIdentity";
import { toast } from "@/hooks/use-toast";
import { describeWriteError } from "@/lib/describeWriteError";
import { rowsThatFit } from "@/lib/deliveryCosts";
import { MAX_IMPORT_BYTES } from "@workspace/import-schema";
import {
  completenessCountForWarehouse,
  completenessCountForCustomer,
  completenessCountForMine,
  completenessCountForStation,
  type PrecheckErrorLike,
} from "@/lib/precheckDisplay";
import { track } from "@/lib/analytics";

// A5.1-A5.3 — every model's default `inputs` shape for a brand-new scenario,
// copied verbatim from Studio.tsx's handleCreateConfirm switch
// (Studio.tsx:681-690) rather than invented — one branch per model, matching
// that switch's own structure so a future model flip only needs a new case
// here, not a rewrite.
// C4.12 — max-coverage-us mode-field seed defaults, mirroring
// defaultInputsForModel's max-coverage-us case exactly. The mode toggle
// seeds the newly-required field with these when toggling into a mode whose
// field is currently absent (D1).
// CH4O-8: the seed params are now MILES (§2.1 — Chapter 4 is miles-canonical
// like every other model; the dataset is Chapter 3's integer-mile matrix
// re-keyed). Round teaching numbers, NOT exact conversions of the old km
// seeds. The authoritative recomputed goldens for these defaults live beside
// the assertions in solver/tests/test_max_coverage.py, each with the solve.py
// command that produced it.
// CH4-17 — `MAX_COVERAGE_DEFAULT_COVERAGE_FLOOR_DEMAND` (the former
// min-distance-mode seed default) is deleted along with `setChenObjectiveMode`:
// the floor is now produced solely by the server from Step 1's achieved
// `coveredDemand` (Task 4/CH4-21), so no client-side default for it can
// exist without becoming dead configuration a later reader could mistake
// for live behavior.
//
// ch4-2s-7 — `MAX_COVERAGE_DEFAULT_AVG_SERVICE_CAP_KM` (this constant's own
// former neighbor) is ALSO removed here: Task 6 deleted its only consumer
// (`setChenObjectiveMode`) but kept the constant declaration itself, which
// left it dead (verified zero remaining references in artifacts/studio/src).

export function defaultInputsForModel(modelId: StudioModelType): Record<string, unknown> {
  switch (modelId) {
    // C4.11 — Al's Athletics — Max Coverage (Chapter 4). CH4O-5 — BOTH
    // avgServiceDistCapMi and coverageFloorDemand are unconditionally
    // required. CH4OS — no `objective`: a new scenario starts with nothing
    // selected, so the student must choose before solving (spec §6.1). No capacity concept
    // (capacityMode "none").
    case "max-coverage-us":
      return {
        p: 3,
        highServiceDistMi: 450,
        maxDistMi: 3400,
        avgServiceDistCapMi: 650,
        coverageFloorDemand: 0,
        gap: 0,
        timeLimitSec: 120,
        capacityMode: "none",
        // Miles-canonical (§2.1/§2.5). Round teaching numbers, not exact
        // conversions of the old km seeds. maxDistMi 3400 clears the dataset's
        // longest pair (3219 mi) so no customer is unassignable.
        // highServiceDistMi and avgServiceDistCapMi must NEVER be made equal --
        // Workspace.test.tsx guards it, because equal values tighten the default
        // solve to a different open set.
        // `objective` is deliberately absent: the server derives it (§2.3) and
        // the write guard REFUSES a client-sent one.
        distanceBands: [450, 900, 1800, 3400],
        warehouseOverrides: [],
        customerOverrides: [],
        addedWarehouses: [],
        addedCustomers: [],
        distanceOverrides: [],
      };
    case "transport-coal":
      return { distanceBands: [500, 1000, 1500, 2000], gap: 0, timeLimitSec: 120, capacityFactor: 1.0, singleSource: false, capacityInactive: false };
    case "p-median-brazil":
      return { p: 7, distanceBands: [500, 1000, 2000, 4000], capacityMode: "uniform", uniformCapacity: 20000000, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120, singleSource: true };
    case "two-echelon-gold-au":
      return { bomRatio: 1.1, refineryOverrides: [], customerOverrides: [], distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120 };
    // jade-T15.5 (Chapter 9 JADE) — no static p.max (jadeInputsSchema's own
    // comment: "the semantic max ... is a T6 precheck concern, not a shape
    // rule"), so a modest starting p is fine; every array field defaults
    // empty, matching every other model's own new-scenario convention.
    case "two-echelon-jade-us":
      return {
        p: 3,
        distanceBands: [200, 400, 800, 1600],
        gap: 0,
        timeLimitSec: 120,
        warehouseOverrides: [],
        customerOverrides: [],
        plantProductCapability: [],
        addedPlants: [],
        addedWarehouses: [],
        addedCustomers: [],
        distanceOverrides: [],
      };
    case "delivery-teaching-us":
      return {
        p: 3,
        distanceBands: [400, 800, 1200, 1600],
        gap: 0,
        timeLimitSec: 120,
        costAdjustEnabled: false,
        distanceThreshold: 800,
        costPerMile: 1,
        costPerMileOver: 10,
        laneCostOverrides: [],
        // review M5 — matches every other model's new-scenario convention
        // (p-median-us/brazil, JADE, two-echelon-gold-au above all list
        // their array fields empty). Harmless today via Zod's `.default([])`
        // (pmedian.ts:193-201's delivery branch calls `.filter()` on both
        // with no `?? []` guard), but listing them here removes that trap.
        warehouseOverrides: [],
        customerOverrides: [],
      };
    case "super-model":
      return structuredClone(superDefaults);
    case "p-median-us":
    default:
      return { p: 3, distanceBands: [200, 400, 800, 1600], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 };
  }
}

function warehouseOverridesFromInputs(inputs: Record<string, unknown> | null): WarehouseOverride[] {
  const raw = inputs?.warehouseOverrides;
  return Array.isArray(raw) ? (raw as WarehouseOverride[]) : [];
}

function customerOverridesFromInputs(inputs: Record<string, unknown> | null): CustomerOverride[] {
  const raw = inputs?.customerOverrides;
  return Array.isArray(raw) ? (raw as CustomerOverride[]) : [];
}

// POSTHOG-6 — best-effort field-name inference for the "override edited"
// event. WarehouseTable/CustomerTable's own upsert() always patches exactly
// one field per onChange call, but they hand back the FULL next overrides
// array (not a {id, field} delta) — diff against the array just before this
// call to recover which field changed, without ever reading (let alone
// capturing) the row's actual new value, which is never allowlisted (see
// the plan's Global Constraints — status/capacity/demand VALUES are
// forbidden, only the field NAME is captured). A row dropping out of the
// array entirely (reverted to the "active"/no-capacity no-op WarehouseTable/
// CustomerTable already collapse to) is reported as "status" — the common
// case — since which field a removed row's now-inaccessible prior state
// changed last isn't recoverable from the array alone; this is telemetry,
// not business logic, so an approximate default here is acceptable.
function overrideEditedField(
  prev: { id: string; status?: string; capacity?: number | null; demand?: number | null }[],
  next: { id: string; status?: string; capacity?: number | null; demand?: number | null }[],
): string {
  for (const n of next) {
    const p = prev.find(x => x.id === n.id);
    if ((p?.status ?? "active") !== (n.status ?? "active")) return "status";
    if ((p?.capacity ?? null) !== (n.capacity ?? null)) return "capacity";
    if ((p?.demand ?? null) !== (n.demand ?? null)) return "demand";
  }
  return "status";
}

function capacityModeFromInputs(inputs: Record<string, unknown> | null): "none" | "uniform" | "per_wh" {
  const raw = inputs?.capacityMode;
  return raw === "uniform" || raw === "per_wh" ? raw : "none";
}

// A1.2 — `p` is undefined (not 0) for models with no P concept
// (transport-coal, two-echelon-gold-au), so OptimizationParametersTab can
// omit that section entirely rather than showing a misleading "0".
function pFromInputs(inputs: Record<string, unknown> | null): number | undefined {
  const raw = inputs?.p;
  return typeof raw === "number" ? raw : undefined;
}

function gapFromInputs(inputs: Record<string, unknown> | null): number {
  const raw = inputs?.gap;
  return typeof raw === "number" ? raw : 0;
}

// CH4O-5 — max-coverage-us's coverage floor. 0 is both the real coverage-mode
// value and the right reading of a legacy payload written before the field
// became required, so the `gapFromInputs` fallback shape applies unchanged.
function coverageFloorDemandFromInputs(inputs: Record<string, unknown> | null): number {
  const raw = inputs?.coverageFloorDemand;
  return typeof raw === "number" ? raw : 0;
}

// CH4OS — max-coverage-us's student-chosen objective. Anything but the two
// valid strings (absent, or a malformed legacy value) reads as "not chosen".
function objectiveFromInputs(inputs: Record<string, unknown> | null): "coverage" | "min_distance" | undefined {
  const raw = inputs?.objective;
  return raw === "coverage" || raw === "min_distance" ? raw : undefined;
}

const OBJECTIVE_REQUIRED_HINT = "Choose an objective — Max coverage or Min distance — before solving.";

function timeLimitSecFromInputs(inputs: Record<string, unknown> | null): number {
  const raw = inputs?.timeLimitSec;
  return typeof raw === "number" ? raw : 120;
}

function distanceBandsFromInputs(inputs: Record<string, unknown> | null): number[] {
  const raw = inputs?.distanceBands;
  return Array.isArray(raw) ? (raw as number[]) : [];
}

// DU-4.1 — null = the key is absent (inbound lanes fall back to distanceBands).
function inboundBandsFromInputs(inputs: Record<string, unknown> | null | undefined): number[] | null {
  const raw = inputs?.inboundDistanceBands;
  return Array.isArray(raw) ? (raw as number[]) : null;
}

function optionalNumberFromInputs(inputs: Record<string, unknown> | null, key: string): number | undefined {
  const raw = inputs?.[key];
  return typeof raw === "number" ? raw : undefined;
}

// A5.1 — transport-coal's mineCapacities/stationDemands persist as sparse
// dicts (`Record<string, number>`), not arrays with a status field — unlike
// warehouseOverrides/customerOverrides/refineryOverrides. Mirrors Studio.tsx's
// configFromScenario translation (Studio.tsx:127-128) exactly.
function mineOverridesFromInputs(inputs: Record<string, unknown> | null): MineOverride[] {
  const raw = inputs?.mineCapacities as Record<string, number> | undefined;
  return raw ? Object.entries(raw).map(([id, capacity]) => ({ id, capacity })) : [];
}

function stationOverridesFromInputs(inputs: Record<string, unknown> | null): StationOverride[] {
  const raw = inputs?.stationDemands as Record<string, number> | undefined;
  return raw ? Object.entries(raw).map(([id, demand]) => ({ id, demand })) : [];
}

// A5.3 — two-echelon-gold-au's refineryOverrides is array-shaped exactly
// like warehouseOverrides ({id, status}, no capacity field in its schema —
// see solvers/two-echelon-gold-au/manifest.json) — reuse WarehouseOverride's
// reader/shape rather than inventing a parallel type.
function refineryOverridesFromInputs(inputs: Record<string, unknown> | null): WarehouseOverride[] {
  const raw = inputs?.refineryOverrides;
  return Array.isArray(raw) ? (raw as WarehouseOverride[]) : [];
}

// A5.1/A5.3 — model-specific scalar solve parameters, each undefined when
// the active model's inputs shape has no such field (same convention as
// `pFromInputs`).
function capacityFactorFromInputs(inputs: Record<string, unknown> | null): number | undefined {
  const raw = inputs?.capacityFactor;
  return typeof raw === "number" ? raw : undefined;
}

function singleSourceFromInputs(inputs: Record<string, unknown> | null): boolean | undefined {
  const raw = inputs?.singleSource;
  return typeof raw === "boolean" ? raw : undefined;
}

function capacityInactiveFromInputs(inputs: Record<string, unknown> | null): boolean | undefined {
  const raw = inputs?.capacityInactive;
  return typeof raw === "boolean" ? raw : undefined;
}

function bomRatioFromInputs(inputs: Record<string, unknown> | null): number | undefined {
  const raw = inputs?.bomRatio;
  return typeof raw === "number" ? raw : undefined;
}

// ch5-del-10 — delivery-teaching-us's Adjust Cost Table toggle. There is no
// generic boolean reader in this file; the convention is one named reader
// per field, same as singleSourceFromInputs/capacityInactiveFromInputs above.
function costAdjustEnabledFromInputs(inputs: Record<string, unknown> | null): boolean | undefined {
  const raw = inputs?.costAdjustEnabled;
  return typeof raw === "boolean" ? raw : undefined;
}

// B5.1 — Distances tab. `distanceOverrides` (B1.1) has no fixed baseline to
// enumerate (same reasoning B4.3 already applied to the distances export) —
// unlike warehouseOverridesFromInputs/customerOverridesFromInputs, there's no
// merged-with-dataset counterpart, just this array read straight off inputs.
function distanceOverridesFromInputs(inputs: Record<string, unknown> | null): DistanceOverride[] {
  const raw = inputs?.distanceOverrides;
  return Array.isArray(raw) ? (raw as DistanceOverride[]) : [];
}

// B5.1 — cheap client-side existence check for DistancesTab's inline
// reference-integrity warning: base dataset ids plus any scenario-local
// addedWarehouses/addedCustomers (B1.1) the student has already created
// (B5.2 builds the UI for creating them; read here defensively in case any
// already exist, e.g. from an import). The authoritative check stays B2.1's
// server-side precheck, gating the Solve flow — this is a non-blocking
// early warning only.
function knownWarehouseIds(dataset: { warehouses: { id: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = Array.isArray(inputs?.addedWarehouses) ? (inputs!.addedWarehouses as { id: string }[]) : [];
  return [...(dataset?.warehouses ?? []).map(w => w.id), ...added.map(w => w.id)];
}

function knownCustomerIds(dataset: { customers: { id: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = Array.isArray(inputs?.addedCustomers) ? (inputs!.addedCustomers as { id: string }[]) : [];
  return [...(dataset?.customers ?? []).map(c => c.id), ...added.map(c => c.id)];
}

// Task 30 (B6.1 stage 4) — transport-coal analogues of the two helpers
// above, for the new Lane costs tab's client-side existence check.
// `dataset.warehouses`/`dataset.customers` carry transport-coal's mine/
// station rows (GET /dataset's own description — see the Mines/Stations
// render branches below).
function knownMineIds(dataset: { warehouses: { id: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = Array.isArray(inputs?.addedMines) ? (inputs!.addedMines as { id: string }[]) : [];
  return [...(dataset?.warehouses ?? []).map(m => m.id), ...added.map(m => m.id)];
}

function knownStationIds(dataset: { customers: { id: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = Array.isArray(inputs?.addedStations) ? (inputs!.addedStations as { id: string }[]) : [];
  return [...(dataset?.customers ?? []).map(s => s.id), ...added.map(s => s.id)];
}

// B6.2 — two-echelon-gold-au analogues for the new Leg distances tab's
// client-side existence check and leg-type badge. `dataset.warehouses`
// carries BOTH the fixed mine and the refinery candidates (same
// WarehouseCandidate.kind field WarehousesTab's own mine-filter already
// reads) — split by kind rather than reusing knownWarehouseIds/
// knownMineIds, since neither of those existing helpers distinguishes a
// third role the way this model needs. No addedMines concept (the mine is
// fixed) so mine ids are base-dataset-only.
function knownGoldMineIds(dataset: { warehouses: { id: string; kind?: string }[] } | undefined): string[] {
  return (dataset?.warehouses ?? []).filter(w => w.kind === "mine").map(w => w.id);
}

function knownGoldRefineryIds(dataset: { warehouses: { id: string; kind?: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = Array.isArray(inputs?.addedRefineries) ? (inputs!.addedRefineries as { id: string }[]) : [];
  return [...(dataset?.warehouses ?? []).filter(w => w.kind !== "mine").map(w => w.id), ...added.map(r => r.id)];
}

function knownGoldCustomerIds(dataset: { customers: { id: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = Array.isArray(inputs?.addedCustomers) ? (inputs!.addedCustomers as { id: string }[]) : [];
  return [...(dataset?.customers ?? []).map(c => c.id), ...added.map(c => c.id)];
}

// jade-T15.5 (Chapter 9 JADE) — readers for two-echelon-jade-us's own
// entity families: plants (a genuinely new echelon, `Dataset.plants`/
// `addedPlants`), the plant x product capability matrix
// (`plantProductCapability`), and the per-product customer override
// (`customerOverrides`, CustomerProductOverride-shaped — NOT the scalar
// CustomerOverride every other model's `customerOverridesFromInputs` reads).
// `warehouseOverrides`/`addedWarehouses` reuse the existing generic readers
// unmodified (jadeInputsSchema's shapes match p-median-us's exactly, minus
// the never-set `capacity` field).
function jadeCustomerOverridesFromInputs(inputs: Record<string, unknown> | null): CustomerProductOverride[] {
  const raw = inputs?.customerOverrides;
  return Array.isArray(raw) ? (raw as CustomerProductOverride[]) : [];
}

function plantProductCapabilityFromInputs(inputs: Record<string, unknown> | null): CapabilityOverride[] {
  const raw = inputs?.plantProductCapability;
  return Array.isArray(raw) ? (raw as CapabilityOverride[]) : [];
}

function addedPlantsFromInputs(inputs: Record<string, unknown> | null): AddedPlant[] {
  const raw = inputs?.addedPlants;
  return Array.isArray(raw) ? (raw as AddedPlant[]) : [];
}

function jadeDistanceOverridesFromInputs(inputs: Record<string, unknown> | null): JadeDistanceOverride[] {
  const raw = inputs?.distanceOverrides;
  return Array.isArray(raw) ? (raw as JadeDistanceOverride[]) : [];
}

function knownJadePlantIds(dataset: { plants?: { id: string }[] } | undefined, inputs: Record<string, unknown> | null): string[] {
  const added = addedPlantsFromInputs(inputs);
  return [...(dataset?.plants ?? []).map(p => p.id), ...added.map(p => p.id)];
}

// A JADE added customer's schema carries only per-product `demands`
// (required, all 4 canonical product ids) — no scalar `demand` field at
// all (jadeInputs.ts's own file header: "an added customer has no base
// record to inherit from"). CustomersTab.tsx's/OutputMapTab.tsx's shared
// `AddedCustomer`/`EffectiveAddedCustomer` types both need a numeric
// `demand` though (bubble sizing, the "Added customers" grid's scalar
// fallback column), so this reader computes it as the sum of `demands`,
// same convention `Customer.demand` (the base dataset field) already
// documents at the contract level.
function jadeAddedCustomersFromInputs(inputs: Record<string, unknown> | null): AddedCustomer[] {
  const raw = inputs?.addedCustomers;
  if (!Array.isArray(raw)) return [];
  return (raw as { id: string; city: string; state: string; lat: number; lng: number; demands?: Record<string, number>; displayCode?: string }[]).map(c => {
    const demands = c.demands ?? {};
    return {
      id: c.id,
      city: c.city,
      state: c.state,
      lat: c.lat,
      lng: c.lng,
      demands,
      demand: Object.values(demands).reduce((sum, v) => sum + v, 0),
      displayCode: c.displayCode,
    };
  });
}

// jade-T15.5 — effective-row projections (Gate 6.5): base dataset row with
// its override applied, unioned with scenario-local added rows, mirroring
// pmedianMapWarehouses/pmedianMapCustomers's own pattern exactly. Plants are
// a genuinely third map-entity kind (no status, no capacity — PLANT_ROLE);
// warehouses have status but no capacity (`capacityModes: []`); a
// customer's effective scalar `demand` is derived from its per-product
// demands (base or overridden), never a bare scalar override.
function jadeMapPlants(
  dataset: { plants?: { id: string; name?: string; city: string; state: string; lat: number; lng: number }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapPlant[] {
  const base: MapPlant[] = (dataset?.plants ?? []).map(p => ({
    id: p.id,
    displayCode: p.name ?? p.id,
    city: p.city,
    state: p.state,
    lat: p.lat,
    lng: p.lng,
    isAdded: false,
  }));
  const added: MapPlant[] = addedPlantsFromInputs(inputs).map(p => ({
    id: p.id,
    displayCode: p.displayCode ?? p.id,
    city: p.city,
    state: p.state,
    lat: p.lat,
    lng: p.lng,
    isAdded: true,
  }));
  return [...base, ...added];
}

function jadeMapWarehouses(
  dataset: { warehouses: { id: string; name?: string; city: string; state: string; lat: number; lng: number }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapWarehouse[] {
  const overrideById = new Map(warehouseOverridesFromInputs(inputs).map(o => [o.id, o]));
  const base: MapWarehouse[] = (dataset?.warehouses ?? []).map(w => {
    const o = overrideById.get(w.id);
    return {
      id: w.id,
      displayCode: w.name ?? w.id,
      city: w.city,
      state: w.state,
      lat: w.lat,
      lng: w.lng,
      capacity: null,
      status: (o?.status ?? "active") as WhStatus,
      isAdded: false,
    };
  });
  const added: MapWarehouse[] = mapAddedWarehousesFromInputs(inputs).map(w => ({
    id: w.id,
    displayCode: w.displayCode ?? w.id,
    city: w.city,
    state: w.state,
    lat: w.lat,
    lng: w.lng,
    capacity: null,
    status: w.status,
    isAdded: true,
  }));
  return [...base, ...added];
}

// Merges a base customer's per-product `demands` with a sparse
// CustomerProductOverride's own `demands` (omitted product keys inherit the
// base value — mirrors solve.py's get_demands() merge, precheck.ts's own
// documented convention). Absent override -> the base's already-summed
// scalar `demand`, no recomputation needed.
function jadeEffectiveCustomerDemand(
  customer: { demand: number; demands?: Record<string, number> },
  override?: { demands?: Record<string, number> },
): number {
  if (!override?.demands) return customer.demand;
  const keys = new Set([...Object.keys(customer.demands ?? {}), ...Object.keys(override.demands)]);
  let total = 0;
  for (const k of keys) total += override.demands[k] ?? customer.demands?.[k] ?? 0;
  return total;
}

function jadeMapCustomers(
  dataset: { customers: { id: string; name?: string; city: string; state: string; lat: number; lng: number; demand: number; demands?: Record<string, number> }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapCustomer[] {
  const overrideById = new Map(jadeCustomerOverridesFromInputs(inputs).map(o => [o.id, o]));
  const base: MapCustomer[] = (dataset?.customers ?? []).map(c => {
    const o = overrideById.get(c.id);
    return {
      id: c.id,
      displayCode: c.name ?? c.id,
      city: c.city,
      state: c.state,
      lat: c.lat,
      lng: c.lng,
      demand: jadeEffectiveCustomerDemand(c, o),
      excluded: o?.status === "excluded",
      isAdded: false,
    };
  });
  const added: MapCustomer[] = jadeAddedCustomersFromInputs(inputs).map(c => ({
    id: c.id,
    displayCode: c.displayCode ?? c.id,
    city: c.city,
    state: c.state,
    lat: c.lat,
    lng: c.lng,
    demand: c.demand,
    excluded: false,
    isAdded: true,
  }));
  return [...base, ...added];
}

// The `inputs` slice InputMapTab's "jade" mode edits — same role
// pmedianMapInputsSlice/transportMapInputsSlice/twoEchelonMapInputsSlice
// play for their own modes.
function jadeMapInputsSlice(inputs: Record<string, unknown> | null): JadeMapInputs {
  return {
    ...(inputs ?? {}),
    addedPlants: addedPlantsFromInputs(inputs),
    addedWarehouses: mapAddedWarehousesFromInputs(inputs),
    addedCustomers: jadeAddedCustomersFromInputs(inputs),
    warehouseOverrides: warehouseOverridesFromInputs(inputs),
    customerOverrides: jadeCustomerOverridesFromInputs(inputs),
    plantProductCapability: plantProductCapabilityFromInputs(inputs),
    distanceOverrides: jadeDistanceOverridesFromInputs(inputs),
  } as JadeMapInputs;
}

// The ONE canonical effective-plants projection (workspace-fixups-2 review
// Minor-2 — consolidates the former `effectivePlantsForCapabilityMatrix`
// concat + the `effectiveFlowsPlants` deduped Map into a single helper):
// base dataset plants ∪ scenario-local addedPlants, keyed by id with **base
// winning on collision** (Map seeded base-first, added only if absent),
// translated to the api-client-react `Plant` shape. Dedup base-wins is
// correct for every consumer — the capability-matrix/service-stats grids
// iterate (a duplicate was harmless there) AND JadeFlowsTab's
// `resolvePlantLabel` does a `.find()` (where a duplicate is NOT harmless,
// order-dependent). An added plant has no `sourceId`.
function mergeEffectivePlants(
  dataset: { plants?: Plant[] } | undefined,
  inputs: Record<string, unknown> | null,
): Plant[] {
  const byId = new Map<string, Plant>();
  for (const p of dataset?.plants ?? []) byId.set(p.id, p);
  for (const p of addedPlantsFromInputs(inputs)) {
    if (!byId.has(p.id)) {
      byId.set(p.id, { id: p.id, name: p.displayCode ?? p.id, city: p.city, state: p.state, lat: p.lat, lng: p.lng });
    }
  }
  return [...byId.values()];
}

// jade-T15.5 — the P slider's semantic maximum for two-echelon-jade-us
// (jadeInputsSchema's own comment: no static p.max, the real bound is the
// effective active-warehouse count, INCLUDING scenario-local added
// warehouses). "Active" here means anything the solver could open — a
// forced-open warehouse counts, only "inactive" is excluded.
function jadeActiveWarehouseCount(
  dataset: { warehouses: { id: string }[] } | undefined,
  inputs: Record<string, unknown> | null,
): number {
  const overrideById = new Map(warehouseOverridesFromInputs(inputs).map(o => [o.id, o]));
  const baseActive = (dataset?.warehouses ?? []).filter(w => (overrideById.get(w.id)?.status ?? "active") !== "inactive").length;
  const addedActive = mapAddedWarehousesFromInputs(inputs).filter(w => w.status !== "inactive").length;
  return baseActive + addedActive;
}

// jade-T15.5 — folds base plants (and, at the Output Map's own added-entity
// call site, scenario-local addedPlants) into the `warehouses` array of the
// Dataset object handed to OutputMapTab/NetworkMap. NetworkMap has no
// concept of a plant marker kind (Gate 6.5's symbology work stopped at the
// Input Map, per T13's own commit note — the Output Map's leg-toggle
// checkboxes and any plant-square marker are an explicit, documented,
// out-of-scope-for-this-task follow-up, since both would require editing
// the OutputMapTab.tsx/NetworkMap.tsx leaf components this task must not
// touch); it DOES need every plant present in `warehouses` so a
// `plant_to_warehouse` edge's `fromId` (a plant id) resolves at all — see
// NetworkMap.tsx's own `dataset.warehouses.find((w) => w.id === edge.fromId)`
// route lookup. Since JADE's `supportsFacilityStatus` capability makes
// `hideClosedWarehouses` true for this model, and a plant is never in
// `openWarehouseIds`/`warehouseStatuses`, this folding has the (desirable)
// side effect of the plant MARKER being auto-hidden by the existing
// hide-closed behavior (NetworkMap.tsx:587) rather than rendering as a
// misleading "potential warehouse" pin — the route itself still draws
// (route lookup is independent of hideClosedWarehouses).
function jadePlantsAsWarehouseCandidates(
  dataset: { plants?: { id: string; city: string; state: string; lat: number; lng: number }[] } | undefined,
): { id: string; city: string; state: string; lat: number; lng: number }[] {
  return (dataset?.plants ?? []).map(p => ({ id: p.id, city: p.city, state: p.state, lat: p.lat, lng: p.lng }));
}

// SM-8 — super-model's GET /dataset is empty (every table is scenario-owned),
// so the Output Map's dataset is built from the SOLVED inputs snapshot. Plants
// fold into `warehouses` so plant_to_warehouse edges resolve their endpoint
// (same trade-off as jadePlantsAsWarehouseCandidates).
function superRowsFromInputs(inputs: Record<string, unknown> | null, key: string): Array<Record<string, any> & { id: string }> {
  const raw = inputs?.[key];
  return Array.isArray(raw) ? raw : [];
}
function superOutputDataset(inputs: Record<string, unknown> | null): Dataset {
  const pick = (r: Record<string, any> & { id: string }) => ({ id: r.id, city: r.city, state: r.state, lat: r.lat, lng: r.lng });
  const demand = new Map<string, number>();
  for (const d of superRowsFromInputs(inputs, "demand")) demand.set(d.customerId, (demand.get(d.customerId) ?? 0) + (d.demand ?? 0));
  return {
    warehouses: [...superRowsFromInputs(inputs, "warehouses"), ...superRowsFromInputs(inputs, "plants")].map(pick),
    customers: superRowsFromInputs(inputs, "customers").map(c => ({ ...pick(c), demand: demand.get(c.id) ?? 0 })),
    // DU-3.F2 — popups name products (productRoutesFor reads dataset.products).
    products: superRowsFromInputs(inputs, "products").map(p => ({ id: p.id, name: p.name })),
  };
}

// B5.2 — readers for the add/delete grids, same convention as
// warehouseOverridesFromInputs/customerOverridesFromInputs above.
function addedWarehousesFromInputs(inputs: Record<string, unknown> | null): AddedWarehouse[] {
  const raw = inputs?.addedWarehouses;
  return Array.isArray(raw) ? (raw as AddedWarehouse[]) : [];
}

function addedCustomersFromInputs(inputs: Record<string, unknown> | null): AddedCustomer[] {
  const raw = inputs?.addedCustomers;
  return Array.isArray(raw) ? (raw as AddedCustomer[]) : [];
}

// T8 (Input Map v2) — added-row readers typed against map/types.ts's own
// AddedWarehouseInput/AddedCustomerInput (which carry T1's `displayCode`
// field) rather than WarehousesTab.tsx/CustomersTab.tsx's own AddedWarehouse/
// AddedCustomer types (addedWarehousesFromInputs/addedCustomersFromInputs
// above) — those two type families describe the exact same JSON shape from
// two different call sites' points of view; kept separate rather than
// widening the *Tab types so this file's map-only surface doesn't force an
// unrelated prop-type change on WarehousesTab.tsx/CustomersTab.tsx (owned by
// T9 in this same wave).
function mapAddedWarehousesFromInputs(inputs: Record<string, unknown> | null): AddedWarehouseInput[] {
  const raw = inputs?.addedWarehouses;
  return Array.isArray(raw) ? (raw as AddedWarehouseInput[]) : [];
}

function mapAddedCustomersFromInputs(inputs: Record<string, unknown> | null): AddedCustomerInput[] {
  const raw = inputs?.addedCustomers;
  return Array.isArray(raw) ? (raw as AddedCustomerInput[]) : [];
}

// T8 — effective-row view models for the p-median-us Input Map tab: base
// dataset rows with warehouseOverrides/customerOverrides APPLIED (a
// warehouse's effective status/capacity, a customer's effective demand +
// excluded flag), UNIONED with scenario-local added rows (isAdded:true).
// This is the single source of truth EntityMarkers/the map's edit dialogs
// render from and write back to — mirrors Studio.tsx's own NetworkMap
// override-application pattern, just producing a MapWarehouse/MapCustomer
// instead of a color/status prop. A base row's `displayCode` is its id
// (dataset ids are already human-readable, e.g. "CHI") — only added rows
// carry a separately-generated display code (T3).
function pmedianMapWarehouses(
  dataset: { warehouses: { id: string; city: string; state: string; lat: number; lng: number }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapWarehouse[] {
  const overrideById = new Map(warehouseOverridesFromInputs(inputs).map(o => [o.id, o]));
  const base: MapWarehouse[] = (dataset?.warehouses ?? []).map(w => {
    const o = overrideById.get(w.id);
    return {
      id: w.id,
      displayCode: w.id,
      city: w.city,
      state: w.state,
      lat: w.lat,
      lng: w.lng,
      capacity: o?.capacity ?? null,
      status: (o?.status ?? "active") as WhStatus,
      isAdded: false,
    };
  });
  const added: MapWarehouse[] = mapAddedWarehousesFromInputs(inputs).map(w => ({
    id: w.id,
    displayCode: w.displayCode ?? w.id,
    city: w.city,
    state: w.state,
    lat: w.lat,
    lng: w.lng,
    capacity: w.capacity ?? null,
    status: w.status,
    isAdded: true,
  }));
  return [...base, ...added];
}

function pmedianMapCustomers(
  dataset: { customers: { id: string; city: string; state: string; lat: number; lng: number; demand: number }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapCustomer[] {
  const overrideById = new Map(customerOverridesFromInputs(inputs).map(o => [o.id, o]));
  const base: MapCustomer[] = (dataset?.customers ?? []).map(c => {
    const o = overrideById.get(c.id);
    return {
      id: c.id,
      displayCode: c.id,
      city: c.city,
      state: c.state,
      lat: c.lat,
      lng: c.lng,
      demand: o?.demand ?? c.demand,
      excluded: o?.status === "excluded",
      isAdded: false,
    };
  });
  // T9 (A3 projection) — an added customer's `excluded` flag is now derived
  // from its own `status` field (T1/T8's `AddedCustomerInput.status`),
  // instead of the old hardcoded `false`. This function is shared verbatim
  // by two-echelon-gold-au's Input Map customers render (see the
  // `customers={pmedianMapCustomers(...)}` call site below) — reusing
  // p-median-us's exact addedCustomers/status field name/shape (T7's own
  // comment on why no separate two-echelon wrapper exists) — so this one fix
  // covers both models' added-customer projection, not just p-median-us.
  const added: MapCustomer[] = mapAddedCustomersFromInputs(inputs).map(c => ({
    id: c.id,
    displayCode: c.displayCode ?? c.id,
    city: c.city,
    state: c.state,
    lat: c.lat,
    lng: c.lng,
    demand: c.demand,
    excluded: c.status === "excluded",
    isAdded: true,
  }));
  return [...base, ...added];
}

// The `inputs` slice InputMapTab's "pmedian" mode actually edits — a typed
// view over the same raw `localInputs` blob every other tab reads, carrying
// the extra fields (`[k: string]: unknown`) through untouched so a round
// trip via `onInputsChange` never silently drops an unrelated field (gap,
// timeLimitSec, distanceBands, p, ...).
function pmedianMapInputsSlice(inputs: Record<string, unknown> | null): PMedianMapInputs {
  return {
    ...(inputs ?? {}),
    addedWarehouses: mapAddedWarehousesFromInputs(inputs),
    addedCustomers: mapAddedCustomersFromInputs(inputs),
    warehouseOverrides: warehouseOverridesFromInputs(inputs),
    customerOverrides: customerOverridesFromInputs(inputs),
    distanceOverrides: distanceOverridesFromInputs(inputs),
    capacityMode: capacityModeFromInputs(inputs),
  } as PMedianMapInputs;
}

// T6 (Bundle 2) — transport-coal's sparse mineCapacities/stationDemands
// readers, Record-shaped (not array-of-{id,status,capacity} like
// warehouseOverrides/customerOverrides) — mirrors
// mineOverridesFromInputs/stationOverridesFromInputs's own raw-field read,
// just without the array translation those two do for MineTable/
// StationTable's own overrides prop (the map's TransportMapInputs slice
// wants the raw record, since its own mutators — editBaseMineCapacity/
// editBaseStationDemand in InputMapTab.tsx — operate on it directly, same
// as MineTable.tsx/StationTable.tsx's own `upsert` does).
function mineCapacitiesRecordFromInputs(inputs: Record<string, unknown> | null): Record<string, number> {
  const raw = inputs?.mineCapacities;
  return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
}

function stationDemandsRecordFromInputs(inputs: Record<string, unknown> | null): Record<string, number> {
  const raw = inputs?.stationDemands;
  return raw && typeof raw === "object" ? (raw as Record<string, number>) : {};
}

// T6 — effective-row view models for transport-coal's Input Map tab, the
// mine/station analogue of pmedianMapWarehouses/pmedianMapCustomers above:
// base dataset rows (dataset.warehouses = mines, dataset.customers =
// stations, per this file's own knownMineIds/knownStationIds comment) with
// mineCapacities/stationDemands overrides APPLIED, unioned with
// scenario-local addedMines/addedStations (isAdded:true). Mines never carry
// a `status` (MapWarehouse.status stays undefined — MINE_ROLE's
// hasStatus:false, see types.ts), and stations have no "excluded" concept
// at all (transport-coal has no equivalent), so it's always false.
function transportMapMines(
  dataset: { warehouses: { id: string; city: string; state: string; lat: number; lng: number }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapWarehouse[] {
  const capacities = mineCapacitiesRecordFromInputs(inputs);
  const base: MapWarehouse[] = (dataset?.warehouses ?? []).map(m => ({
    id: m.id,
    displayCode: m.id,
    city: m.city,
    state: m.state,
    lat: m.lat,
    lng: m.lng,
    capacity: capacities[m.id] ?? null,
    isAdded: false,
  }));
  const added: MapWarehouse[] = addedMinesFromInputs(inputs).map(m => ({
    id: m.id,
    displayCode: m.displayCode ?? m.id,
    city: m.city,
    state: m.state,
    lat: m.lat,
    lng: m.lng,
    capacity: m.capacity ?? null,
    isAdded: true,
  }));
  return [...base, ...added];
}

function transportMapStations(
  dataset: { customers: { id: string; city: string; state: string; lat: number; lng: number; demand: number }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapCustomer[] {
  const demands = stationDemandsRecordFromInputs(inputs);
  const base: MapCustomer[] = (dataset?.customers ?? []).map(s => ({
    id: s.id,
    displayCode: s.id,
    city: s.city,
    state: s.state,
    lat: s.lat,
    lng: s.lng,
    demand: demands[s.id] ?? s.demand,
    excluded: false,
    isAdded: false,
  }));
  const added: MapCustomer[] = addedStationsFromInputs(inputs).map(s => ({
    id: s.id,
    displayCode: s.displayCode ?? s.id,
    city: s.city,
    state: s.state,
    lat: s.lat,
    lng: s.lng,
    demand: s.demand,
    excluded: false,
    isAdded: true,
  }));
  return [...base, ...added];
}

// The `inputs` slice InputMapTab's "transport" mode edits — same role
// pmedianMapInputsSlice plays for "pmedian" mode, one level down (see
// TransportMapInputs's own comment for why the shapes genuinely differ).
function transportMapInputsSlice(inputs: Record<string, unknown> | null): TransportMapInputs {
  return {
    ...(inputs ?? {}),
    addedMines: addedMinesFromInputs(inputs),
    addedStations: addedStationsFromInputs(inputs),
    laneCostOverrides: laneCostOverridesFromInputs(inputs),
    mineCapacities: mineCapacitiesRecordFromInputs(inputs),
    stationDemands: stationDemandsRecordFromInputs(inputs),
  } as TransportMapInputs;
}

// T7 (Bundle 2) — two-echelon-gold-au's added-refinery reader, typed against
// map/types.ts's own AddedWarehouseInput (T1's displayCode field) rather
// than WarehousesTab.tsx's AddedWarehouse (addedRefineriesFromInputs
// above) — same "two type families, one JSON shape" reasoning
// mapAddedWarehousesFromInputs/mapAddedCustomersFromInputs already document
// for p-median-us.
function mapAddedRefineriesFromInputs(inputs: Record<string, unknown> | null): AddedWarehouseInput[] {
  const raw = inputs?.addedRefineries;
  return Array.isArray(raw) ? (raw as AddedWarehouseInput[]) : [];
}

// T7 — effective-row view model for two-echelon-gold-au's Input Map tab: base
// REFINERY candidates (dataset.warehouses filtered to kind !== "mine", same
// split knownGoldRefineryIds already uses) with refineryOverrides applied,
// unioned with scenario-local addedRefineries (isAdded:true). No capacity
// field at all — refineries have no capacity concept (TwoEchelonMapInputs's
// own comment). The Customers side reuses pmedianMapCustomers verbatim at
// the render call site below — customerOverrides/addedCustomers share
// p-median-us's exact field names/shape for this model too, so a dedicated
// wrapper here would just be a pass-through.
function twoEchelonMapRefineries(
  dataset: { warehouses: { id: string; city: string; state: string; lat: number; lng: number; kind?: string }[] } | undefined,
  inputs: Record<string, unknown> | null,
): MapWarehouse[] {
  const overrideById = new Map(refineryOverridesFromInputs(inputs).map(o => [o.id, o]));
  const base: MapWarehouse[] = (dataset?.warehouses ?? [])
    .filter(w => w.kind !== "mine")
    .map(w => {
      const o = overrideById.get(w.id);
      return {
        id: w.id,
        displayCode: w.id,
        city: w.city,
        state: w.state,
        lat: w.lat,
        lng: w.lng,
        status: (o?.status ?? "active") as WhStatus,
        isAdded: false,
      };
    });
  const added: MapWarehouse[] = mapAddedRefineriesFromInputs(inputs).map(r => ({
    id: r.id,
    displayCode: r.displayCode ?? r.id,
    city: r.city,
    state: r.state,
    lat: r.lat,
    lng: r.lng,
    status: r.status,
    isAdded: true,
  }));
  return [...base, ...added];
}

// T7 — the dataset's single fixed WarehouseCandidate.kind==="mine" row,
// translated to MapWarehouse purely for InputMapTab's read-only `mine` prop
// (displayCode/city/state/lat/lng only — see that prop's own comment on why
// status/isAdded/capacity are never read for it). Null when the dataset
// hasn't resolved a mine row yet.
function twoEchelonMapMine(
  dataset: { warehouses: { id: string; city: string; state: string; lat: number; lng: number; kind?: string }[] } | undefined,
): MapWarehouse | null {
  const mine = (dataset?.warehouses ?? []).find(w => w.kind === "mine");
  if (!mine) return null;
  return { id: mine.id, displayCode: mine.id, city: mine.city, state: mine.state, lat: mine.lat, lng: mine.lng, isAdded: false };
}

// The `inputs` slice InputMapTab's "twoEchelon" mode edits — same role
// pmedianMapInputsSlice/transportMapInputsSlice play for their own modes,
// one level down (see TwoEchelonMapInputs's own comment for why the shape
// genuinely differs from PMedianMapInputs). Every reader here (
// refineryOverridesFromInputs/customerOverridesFromInputs/
// distanceOverridesFromInputs) already exists and is already generic enough
// to read two-echelon-gold-au's own field names verbatim — no new readers
// needed beyond mapAddedRefineriesFromInputs above.
function twoEchelonMapInputsSlice(inputs: Record<string, unknown> | null): TwoEchelonMapInputs {
  return {
    ...(inputs ?? {}),
    addedRefineries: mapAddedRefineriesFromInputs(inputs),
    addedCustomers: mapAddedCustomersFromInputs(inputs),
    refineryOverrides: refineryOverridesFromInputs(inputs),
    customerOverrides: customerOverridesFromInputs(inputs),
    distanceOverrides: distanceOverridesFromInputs(inputs),
  } as TwoEchelonMapInputs;
}

// T8 — detects which added rows a map edit CREATED or MOVED (a new id, or an
// existing id whose lat/lng changed), so handlePMedianMapInputsChange can
// register a post-Save "N distances estimated" watch for exactly those
// entities (Workspace.tsx's own `pendingEstimateWatches`, a sibling of the
// existing `pendingPrecheckWatches` mechanism but answering a different
// question — see that state's own comment). Edits that only change
// status/capacity/demand (no coordinate change) and deletes are not watched.
function detectMapWatches(
  prevRows: { id: string; lat: number; lng: number; displayCode?: string }[],
  nextRows: { id: string; lat: number; lng: number; displayCode?: string }[],
): { id: string; displayCode: string }[] {
  const prevById = new Map(prevRows.map(r => [r.id, r]));
  const watched: { id: string; displayCode: string }[] = [];
  for (const row of nextRows) {
    const before = prevById.get(row.id);
    const displayCode = row.displayCode ?? row.id;
    if (!before) {
      watched.push({ id: row.id, displayCode });
    } else if (before.lat !== row.lat || before.lng !== row.lng) {
      watched.push({ id: row.id, displayCode });
    }
  }
  return watched;
}

// B6.2 — two-echelon-gold-au's addedRefineries reader. Reuses
// WarehousesTab's own AddedWarehouse type (its shape — id/city/state/lat/
// lng/status, optional capacity — matches addedRefinerySchema exactly minus
// the never-set capacity field, see WarehousesTab.tsx's own comment on this
// reuse) rather than inventing a parallel AddedRefinery type.
function addedRefineriesFromInputs(inputs: Record<string, unknown> | null): AddedWarehouse[] {
  const raw = inputs?.addedRefineries;
  return Array.isArray(raw) ? (raw as AddedWarehouse[]) : [];
}

// Task 30 (B6.1 stage 4) — transport-coal analogues.
function addedMinesFromInputs(inputs: Record<string, unknown> | null): AddedMine[] {
  const raw = inputs?.addedMines;
  return Array.isArray(raw) ? (raw as AddedMine[]) : [];
}

function addedStationsFromInputs(inputs: Record<string, unknown> | null): AddedStation[] {
  const raw = inputs?.addedStations;
  return Array.isArray(raw) ? (raw as AddedStation[]) : [];
}

// Task 30 — laneCostOverrides has no fixed baseline to enumerate, same
// reasoning distanceOverridesFromInputs already documents for p-median-us.
function laneCostOverridesFromInputs(inputs: Record<string, unknown> | null): LaneCostOverride[] {
  const raw = inputs?.laneCostOverrides;
  return Array.isArray(raw) ? (raw as LaneCostOverride[]) : [];
}

// Followup — `id -> displayCode` map for the distance-type grids
// (DistancesTab/LaneCostsTab/LegDistancesTab), so From/To columns show a
// scenario-local added entity's human-readable displayCode (e.g.
// "WH-CO-DENVER-01") instead of its opaque uid. Only added entities ever
// carry a displayCode (T3) — base dataset rows have none and simply have no
// entry here, so those grids' existing `?? id` fallback keeps showing the
// textbook id unchanged. Merges across all five added-entity arrays
// unconditionally rather than switching on modelId — each grid only ever
// looks up ids that actually appear in its own fromId/toId values, so the
// unused entries for other models' entity kinds are harmless.
function displayCodeMapFromInputs(inputs: Record<string, unknown> | null): Record<string, string> {
  const map: Record<string, string> = {};
  const sources = [
    addedWarehousesFromInputs(inputs),
    addedCustomersFromInputs(inputs),
    addedMinesFromInputs(inputs),
    addedStationsFromInputs(inputs),
    addedRefineriesFromInputs(inputs),
    // jade-T15.5 — plants are a genuinely new added-entity family (no prior
    // model has one), not covered by any of the five sources above.
    addedPlantsFromInputs(inputs),
  ];
  for (const rows of sources) {
    for (const row of rows) {
      if (row.displayCode) map[row.id] = row.displayCode;
    }
  }
  return map;
}

// JADE Distances tab — id -> {city, state} for the From/To columns' primary
// "City, ST" label. Base dataset (plants/warehouses/customers) ∪ scenario-local
// added entities (which carry their own city/state). DISPLAY ONLY — the stored
// fromId/toId uid stays the join key. Added rows override base on id collision
// (there are none in practice; added uids are prefixed).
function jadeLocationMapFromInputs(
  dataset:
    | {
        plants?: { id: string; city?: string; state?: string }[];
        warehouses?: { id: string; city?: string; state?: string }[];
        customers?: { id: string; city?: string; state?: string }[];
      }
    | undefined,
  inputs: Record<string, unknown> | null,
): Record<string, { city: string; state: string }> {
  const map: Record<string, { city: string; state: string }> = {};
  const rowsWithLocation: { id: string; city?: string; state?: string }[][] = [
    dataset?.plants ?? [],
    dataset?.warehouses ?? [],
    dataset?.customers ?? [],
    addedPlantsFromInputs(inputs) as { id: string; city?: string; state?: string }[],
    addedWarehousesFromInputs(inputs) as { id: string; city?: string; state?: string }[],
    addedCustomersFromInputs(inputs) as { id: string; city?: string; state?: string }[],
  ];
  for (const rows of rowsWithLocation) {
    for (const row of rows) {
      if (row.city && row.state) map[row.id] = { city: row.city, state: row.state };
    }
  }
  return map;
}

// ch4-tab-city-labels — max-coverage-us Open Warehouses/Customer
// Assignments/Distances id -> {city, state} map. Same shape and shared
// consumers as jadeLocationMapFromInputs above (single-echelon: only
// warehouses/customers, no plants echelon), but requires only `city` — the
// original chens-cosmetics-cn dataset this helper was written for carried
// `state: ""` for every row (China, no province backfill in scope), so
// gating on `row.city && row.state` the way JADE's map does would have
// dropped every row. max-coverage-us's own dataset (MIG-4) carries real US
// states, but the loose `city`-only gate is kept (still correct, just no
// longer load-bearing for this model) rather than narrowed, since a future
// added entity can still omit `state`. `state` is threaded through as-is —
// formatCityState() (lib/formatLocation.ts) is what turns an empty one into
// a city-only label with no trailing ", " at each render site.
function chenLocationMapFromInputs(
  dataset:
    | {
        warehouses?: { id: string; city?: string; state?: string }[];
        customers?: { id: string; city?: string; state?: string }[];
      }
    | undefined,
  inputs: Record<string, unknown> | null,
): Record<string, { city: string; state: string }> {
  const map: Record<string, { city: string; state: string }> = {};
  const rowsWithLocation: { id: string; city?: string; state?: string }[][] = [
    dataset?.warehouses ?? [],
    dataset?.customers ?? [],
    addedWarehousesFromInputs(inputs) as { id: string; city?: string; state?: string }[],
    addedCustomersFromInputs(inputs) as { id: string; city?: string; state?: string }[],
  ];
  for (const rows of rowsWithLocation) {
    for (const row of rows) {
      if (row.city) map[row.id] = { city: row.city, state: row.state ?? "" };
    }
  }
  return map;
}

// T9 (T6 wiring) — the snapshot shape OpenWarehousesTab.tsx's
// OpenWarehousesDisplayedInputs and AssignmentsTab.tsx's
// AssignmentsDisplayedInputs both accept (a structural superset covers
// both — capacityMode is simply unused by AssignmentsTab). Built from
// `displayedInputs` (the SAVED snapshot that produced `displayedResult`),
// NEVER `localInputs` — the snapshot invariant both tabs' own comments
// document. `addedWarehouses`/`addedRefineries` share the `aw-` uid family
// (two-echelon's added facilities are refineries), so both are always
// included regardless of the active model — the unused one is just empty.
// jade-T14's `capacityModes` param is deliberately only threaded through by
// the OpenWarehousesTab call site for two-echelon-jade-us — see that call
// site's own comment on why passing the manifest's `capacityModes` array
// generically to every model would silently flip two-echelon-gold-au's
// rendering too (its manifest also declares `capacityModes: []`).
function facilityDisplayedInputs(inputs: Record<string, unknown> | null, capacityModes?: string[]): {
  capacityMode: string;
  capacityModes?: string[];
  addedWarehouses: { id: string; displayCode?: string }[];
  addedRefineries: { id: string; displayCode?: string }[];
} {
  return {
    capacityMode: capacityModeFromInputs(inputs),
    capacityModes,
    addedWarehouses: addedWarehousesFromInputs(inputs),
    addedRefineries: addedRefineriesFromInputs(inputs),
  };
}

// T9 (T7 wiring) — base-dataset warehouse/customer ids currently inactive/
// excluded in the scenario's LIVE (unsaved) localInputs draft — DistancesTab's
// own view filter over its immutable reference matrix (never refetched, just
// hides rows whose endpoint is presently inactive/excluded). `warehouseOverrides`/
// `customerOverrides` only ever key base-dataset ids (added entities carry
// their own status on addedWarehouses/addedCustomers, never on these
// override arrays), so no separate dataset cross-reference is needed here.
function inactiveWarehouseIdsFromInputs(inputs: Record<string, unknown> | null): string[] {
  return warehouseOverridesFromInputs(inputs)
    .filter(o => o.status === "inactive")
    .map(o => o.id);
}

function excludedCustomerIdsFromInputs(inputs: Record<string, unknown> | null): string[] {
  return customerOverridesFromInputs(inputs)
    .filter(o => o.status === "excluded")
    .map(o => o.id);
}

// A3.1/A5.3 — same derivation Studio.tsx applies at its NetworkMap call site
// (`(localConfig?.warehouseOverrides ?? []).filter(o => o.status !==
// "active").map(...)`), generalized per model: two-echelon-gold-au's forced-
// open/inactive concept lives on `refineryOverrides`, not
// `warehouseOverrides`; transport-coal's mines/stations have no status
// concept at all (mineCapacities/stationDemands are plain value overrides).
// "active" overrides carry no marker-status meaning of their own
// (NetworkMap's getStatus already falls back to "potential" for anything
// absent from this list).
function warehouseStatusesFromInputs(
  inputs: Record<string, unknown> | null,
  modelId: StudioModelType,
): { warehouseId: string; status: "forced_open" | "inactive" }[] {
  if (modelId === "transport-coal") return [];
  // SM-9 — super-model keeps status on the warehouse rows themselves, not in an overrides array.
  if (modelId === "super-model") {
    return superRowsFromInputs(inputs, "warehouses")
      .filter(w => w.status === "forced_open" || w.status === "inactive")
      .map(w => ({ warehouseId: w.id, status: w.status as "forced_open" | "inactive" }));
  }
  const overrides = modelId === "two-echelon-gold-au" ? refineryOverridesFromInputs(inputs) : warehouseOverridesFromInputs(inputs);
  return overrides
    .filter(o => o.status !== "active")
    .map(o => ({ warehouseId: o.id, status: o.status as "forced_open" | "inactive" }));
}

// A5.1-A5.3 — per-model Inputs sidebar entries. p-median-us's original list
// (A0.1, matching the wireframe's example set verbatim, SCN Design.pdf
// screen 1a·1) is now one case among four rather than a single constant.
//
// p-median-brazil keeps "Warehouses"/"Customers" labels for naming parity
// with the pilot. T5 (Bundle 2) gave this model both a real Input Map (T3's
// own GET /dataset entry + T1's manifest parity) AND real
// Warehouses/Customers/Distances grid tabs (Step 2b — the SAME
// WarehousesTab/CustomersTab/DistancesTab components p-median-us already
// uses, incl. their Upload/Download CSV toolbars, T9's backend gate).
// Phase 3.2, Task 4 — "Input Map" is the first entry in every model's list.
// p-median-brazil shares this array with p-median-us (the switch's default
// case) so it gets the exact same sidebar entries — T5 (Bundle 2) wired
// every one of them to real content.
// SM-7 — the Super Model input tabs that edit `localInputs`.
const SUPER_INPUT_TABS = ["input-map", "products", "plants", "warehouses", "customers", "plantProducts", "demand", "distances", "transportCosts", "optimization-parameters"];

// WQF-C2 (spec Part C2) — input tabs whose Save renders today (`showToolbarSave`) AND whose content is a
// DataTable: there Save moves into the table toolbar beside Filter. Derived per model/tab in
// docs/superpowers/plans/2026-11-25-wqf-c-studio-ch5.md ("C2 — model/tab pairs"). A tab not listed keeps
// the toolbar row; Workspace.TabCoverage.test.tsx fails if a listed tab stops mounting a DataTable.
export const SAVE_BESIDE_FILTER_TABS: Record<string, readonly string[]> = {
  "p-median-us": ["customers", "warehouses", "distances"],
  "p-median-brazil": ["customers", "warehouses", "distances"],
  "max-coverage-us": ["customers", "warehouses", "distances"],
  "delivery-teaching-us": ["customers", "warehouses", "deliveryCosts"],
  "transport-coal": ["mines", "stations", "laneCosts"],
  "two-echelon-gold-au": ["refineries", "customers", "distances"],
  "two-echelon-jade-us": ["plants", "capability-matrix", "warehouses", "customers", "distances", "transportCosts"],
  "super-model": ["products", "plants", "warehouses", "customers", "plantProducts", "demand", "transportCosts"],
};

export function inputEntriesForModel(modelId: StudioModelType): SidebarEntry[] {
  switch (modelId) {
    // Super Model: written out so it never inherits p-median's tab set.
    case "super-model":
      return [
        { id: "input-map", label: "Input Map" },
        { id: "products", label: "Products" },
        { id: "plants", label: "Plants" },
        { id: "warehouses", label: "Warehouses" },
        { id: "customers", label: "Customers" },
        { id: "plantProducts", label: "Plant Capability" },
        { id: "demand", label: "Demand" },
        { id: "distances", label: "Distances" },
        { id: "transportCosts", label: "Transportation Costs" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
    // Chapter 5 (delivery-teaching-us) - §14 makes customer demand, customer
    // exclusion and warehouse open/close status editable via their own
    // Warehouses/Customers tabs (manifest capabilities demandEditable and
    // supportsFacilityStatus are both true now); Delivery Costs remains this
    // model's only editable DATASET-COST surface. This case stays explicit,
    // not tidiness: the switch's tail is `case "p-median-brazil": case
    // "p-median-us": default:`, so a model that is merely absent INHERITS
    // p-median's list — which now happens to be close to what this model
    // wants, making writing the case out MORE important, not less. No
    // "distances" entry: this model has no editable distance surface (its
    // Delivery Costs tab is the analogous editable-cost surface instead).
    case "delivery-teaching-us":
      return [
        { id: "input-map", label: "Input Map" },
        // QF-4 — Customers before Warehouses, matching the p-median default
        // case below. Demand comes first in how this chapter is taught: you
        // read the customers you must serve, then decide which warehouses
        // serve them.
        { id: "customers", label: "Customers" },
        { id: "warehouses", label: "Warehouses" },
        { id: "deliveryCosts", label: "Delivery Costs" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
    case "transport-coal":
      return [
        { id: "input-map", label: "Input Map" },
        { id: "mines", label: "Mines" },
        { id: "stations", label: "Stations" },
        // Task 30 — was a "distances" placeholder entry (B6.1 stages 1-3
        // shipped the backend; this task builds the tab). Named "Lane
        // costs" (its own entity id, not the shared "distances" one),
        // matching stage 1-3's established vocabulary for this model — see
        // laneCostOverrideSchema's own naming comment.
        { id: "laneCosts", label: "Lane costs" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
    case "two-echelon-gold-au":
      return [
        { id: "input-map", label: "Input Map" },
        { id: "refineries", label: "Refineries" },
        { id: "customers", label: "Customers" },
        { id: "distances", label: "Distances" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
    // jade-T15.5 (Chapter 9 JADE) — Plants/Capability Matrix are this
    // model's own two new entries (no other model has a plant echelon or a
    // plant x product capability matrix); Warehouses/Customers/Distances/
    // Optimization Parameters reuse the same components p-median-us's own
    // list does.
    case "two-echelon-jade-us":
      return [
        { id: "input-map", label: "Input Map" },
        { id: "plants", label: "Plants" },
        { id: "capability-matrix", label: "Plant Capability Matrix" },
        { id: "warehouses", label: "Warehouses" },
        { id: "customers", label: "Customers" },
        { id: "distances", label: "Distances" },
        // ch9-tc — Chapter 9's four transportation cost parameters. Its own
        // tab rather than four more fields on Optimization Parameters:
        // these are model cost DATA, not solver controls like gap/
        // timeLimitSec (spec §2.3, decided with the simpler alternative
        // costed out).
        { id: "transportCosts", label: "Transportation Costs" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
    // Registration point 12. Written out explicitly even though it matches the
    // p-median tail: the precheck is explicit that OMISSION is a silent defect,
    // because falling through GRANTS an editable dataset surface a model may
    // not support. The tail being close to what this model wants makes writing
    // the case out more important, not less.
    case "max-coverage-us":
      return [
        { id: "input-map", label: "Input Map" },
        { id: "customers", label: "Customers" },
        { id: "warehouses", label: "Warehouses" },
        { id: "distances", label: "Distances" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
    case "p-median-brazil":
    case "p-median-us":
    default:
      return [
        { id: "input-map", label: "Input Map" },
        { id: "customers", label: "Customers" },
        { id: "warehouses", label: "Warehouses" },
        { id: "distances", label: "Distances" },
        { id: "optimization-parameters", label: "Optimization Parameters" },
      ];
  }
}

// Phase 3.2, Task 4 — dispatches to precheckDisplay.ts's per-entity
// completeness readers (warehouses/refineries share the same "missing
// distances to N customers" message shape; mines have their own "missing
// lane costs" shape; customers/stations are the reverse-direction readers,
// which return a plain number rather than number|null).
function missingCountFor(kind: string, errors: PrecheckErrorLike[], id: string): number {
  if (kind === "warehouses" || kind === "refineries") return completenessCountForWarehouse(errors, id) ?? 0;
  if (kind === "mines") return completenessCountForMine(errors, id) ?? 0;
  if (kind === "customers") return completenessCountForCustomer(errors, id);
  if (kind === "stations") return completenessCountForStation(errors, id);
  return 0;
}

// A3.1 builds this view's real content (re-homed NetworkMap + layer toggles)
// — A2.1 only needs the sidebar entry to exist so a successful solve has
// something real to navigate to. (COSM-1: "sidebar/tab-bar entry" was the
// original wording; the tab strip is gone, so the sidebar is the only one.)
const OUTPUT_MAP_ENTRY: SidebarEntry = { id: "output-map", label: "Output Map" };

// T9 (B4) — Solution Summary immediately follows Output Map, matching the
// wireframe's tab order (was last-but-one).
const OUTPUT_ENTRIES: SidebarEntry[] = [
  OUTPUT_MAP_ENTRY,
  { id: "cost-summary", label: "Solution Summary" },
  { id: "open-warehouses", label: "Open Warehouses" },
  { id: "customer-assignments", label: "Customer Assignments" },
  { id: "flows", label: "Flows" },
  { id: "service-stats", label: "Service Stats" },
];

// T9 (B2) — single translation point between the sidebar's kebab-case
// entity ids and the manifest's camelCase `capabilities.outputGrids`
// strings (C6.1's own vocabulary) — hoisted to module scope so BOTH the
// SidebarTree gate (which entries even appear) and renderTabContent's
// content gate (defense-in-depth, unchanged) share one definition instead of
// two independently-maintained copies drifting apart.
const OUTPUT_ENTITY_TO_CAPABILITY: Record<string, string> = {
  "open-warehouses": "openWarehouses",
  "customer-assignments": "assignments",
  "cost-summary": "costSummary",
  "service-stats": "serviceStats",
  "flows": "flows",
};

interface WorkspaceProps {
  modelId: StudioModelType;
  /** Passed in by the routing layer (mirrors AppShellProps) rather than fetched here, so this page doesn't duplicate auth-fetching. */
  userEmail: string;
  /** WQF-C5 — the scenario write body limit the Base multiplier's size guard checks against. Defaults to the
   * server's own (`MAX_IMPORT_BYTES`, the shared constant `app.ts:97` passes to express.json); tests inject a small one. */
  writeLimitBytes?: number;
}

// Task 6 (C5.1) — mirrors Studio.tsx:48's `ResultHistoryEntry` exactly (same
// shape, module-scope declaration), adapted to Workspace.tsx's own
// `localInputs`-equivalent type (a plain `Record<string, unknown>`, not
// Studio.tsx's `LocalConfig`).
interface ResultHistoryEntry {
  result: SolveResult;
  inputs: Record<string, unknown>;
  // jade-INT (#8, spec §9 "terminal-time visibility") — frozen solve timing
  // for the job that produced THIS entry's result, attached at append time
  // (see the append effect below). Absent for the scenario's own
  // already-persisted result on first load/scenario-switch (session-local,
  // per spec's own "after reload, suppressed" resolution) and for any entry
  // a bands-only save resynced in place (that path never touches timing).
  timing?: SolveTiming;
  // chen-bands-units, Part F/G, Task 14 Step 7 (decision 1g) — the
  // `solve_jobs.id` that produced this entry's result, for run-addressed
  // export (T14b). The SEED entry (first load/scenario-switch) takes this
  // from `currentScenario.resultRunId`; a freshly appended entry takes it
  // from the polling job id independently of `timing`'s own presence
  // (timing is session-local and absent after reload; runId must not be
  // gated on it). Absent (undefined) for a legacy pre-migration result —
  // that entry is explicitly non-exportable once it's no longer the latest
  // (decision 1g), never a silently-wrong export.
  runId?: number;
}

// Limit/unavailable codes also have a panel Notice once the status refetches; the alert is then
// suppressed (watbotNoticeCovers) so the student sees one message, never two, and never none.
const WATBOT_ERROR_COPY: Record<string, string> = {
  watbot_refused: "I can't help with that one.",
  watbot_failed: "Something went wrong. Try again.",
  watbot_busy: "WatBot is still answering your last question.",
  watbot_feedback_locked: "That answer was already re-answered.",
  watbot_project_limit: "WatBot has reached its monthly limit. It will be back next month.",
  watbot_student_limit: "You've reached your question limit for now. Try again later.",
  watbot_unavailable: "WatBot is unavailable right now. Your conversation is saved.",
};

function watbotNoticeCovers(code: string | null, st: { available: boolean; studentRemaining: number; projectCapReached: boolean } | undefined) {
  if (!code || !st) return false;
  return (code === "watbot_unavailable" && !st.available) || (code === "watbot_student_limit" && st.studentRemaining === 0)
    || (code === "watbot_project_limit" && st.projectCapReached);
}

export function Workspace({ modelId, userEmail, writeLimitBytes = MAX_IMPORT_BYTES }: WorkspaceProps) {
  const search = useSearch();
  // A4.1 — `chapterPath` (was discarded) is needed as the "clear the
  // ?scenario= param" navigation target once the last scenario is deleted,
  // mirroring Studio.tsx's `navigate(chapterPath)`.
  const [chapterPath, navigate] = useLocation();
  const queryClient = useQueryClient();
  const scenarioIdStr = new URLSearchParams(search).get("scenario");
  const scenarioIdFromUrl = scenarioIdStr ? parseInt(scenarioIdStr, 10) : undefined;

  const { data: scenarios } = useListScenarios({ modelId });
  const { data: scenarioFromApi } = useGetScenario(scenarioIdFromUrl!, {
    query: { enabled: !!scenarioIdFromUrl, queryKey: getGetScenarioQueryKey(scenarioIdFromUrl!) },
  });
  // T3 (Bundle 2) — `GetDatasetModelId` now includes "p-median-brazil" (its
  // own GET /dataset entry, openapi.yaml's modelId enum), so this hook's
  // `modelId` param is structurally identical to StudioModelType again — no
  // cast, no per-model `enabled` carve-out needed any more.
  const datasetParams = { modelId };
  const { data: dataset } = useGetDataset(datasetParams, {
    query: { queryKey: getGetDatasetQueryKey(datasetParams) },
  });
  const updateScenario = useUpdateScenario();
  // chen-bands-units, Part G — field-scoped `distanceBands` PATCH.
  const updateDistanceBandsMutation = useUpdateDistanceBands();
  const updateInboundDistanceBandsMutation = useUpdateInboundDistanceBands();

  // Originally written for chens-cosmetics-cn — a China dataset where every
  // warehouse/customer row had `state: ""`. Gate WarehousesTab/CustomersTab's
  // State column + the add-form's state-required check on DATA PRESENCE
  // (does the resolved base dataset actually carry a non-blank state
  // anywhere), not `modelId === "max-coverage-us"` — CLAUDE.md's
  // most-recurring bug class is exactly a per-model gate a sibling model
  // silently misses. Defaults true while `dataset` hasn't resolved yet
  // (safer default — only hide once we've positively confirmed no state
  // data). MIG-4: max-coverage-us's own dataset carries real US states, so
  // this data-driven gate now resolves true for it too — no code change
  // needed, which is exactly the point of gating on data over modelId.
  const hasStateColumn = useMemo(() => {
    if (!dataset) return true;
    const rows = [...(dataset.warehouses ?? []), ...(dataset.customers ?? [])];
    return rows.some(row => row.state?.trim());
  }, [dataset]);

  // A3.1 — Output Map tab's countryBounds, sourced the same way Studio.tsx
  // sources activeModelManifest (Studio.tsx:225/239) — GET /api/models is
  // independent of GET /dataset with no ordering guarantee, so this can
  // resolve after NetworkMap's first mount; NetworkMap itself already
  // handles that (E5.1's remount-on-resolution fix), nothing extra needed
  // here beyond passing whatever's currently available.
  const { data: models } = useListModels();
  const activeModelManifest = models?.find(m => m.id === modelId);

  // chen-bands-units, Part D "No fallback unit — writes". The active model's
  // CANONICAL unit, or null until the manifest genuinely resolves. Threaded to
  // the four distance-editor tabs, whose useDistanceDraft stays disabled (and
  // commits nothing) while it is null — deliberately NOT the `?? "mi"` the
  // five older call sites below still use, because a guessed unit on a WRITE
  // path stores a wrongly-converted number rather than merely mislabelling it.
  // Removing those five remaining fallbacks is Task 14's own step.
  const canonicalUnit: CanonicalUnit | null =
    activeModelManifest?.distanceUnit === "km" || activeModelManifest?.distanceUnit === "mi"
      ? activeModelManifest.distanceUnit
      : null;

  // chen-bands-units, Task 14 Step 7b — resolves the effective display unit
  // for `ExportProviderValue.unit`. This is the one layer holding both the
  // display preference AND the model's canonical unit, so it's the right
  // place to resolve "auto -> canonical" (a real `ExportUnit`, never a
  // fallback — stays `null` until `canonicalUnit` itself resolves).
  const { effectiveUnit } = useDisplayUnit();

  // Bundle 6 T2 (item 1) — default scenario when there's no `?scenario=` in
  // the URL: prefer the most-recently-solved scenario (greatest non-null
  // `solvedAt`), falling back to the most-recently-updated one when none are
  // solved yet — replaces the old `scenarios?.[0]` (array order, not
  // meaningful) fallback.
  const defaultScenario = useMemo(() => {
    const list = scenarios ?? [];
    if (!list.length) return undefined;
    const solved = list.filter(s => s.solvedAt != null);
    if (solved.length) {
      return solved.reduce((best, s) => (s.solvedAt! > best.solvedAt! ? s : best));
    }
    return list.reduce((best, s) => (s.updatedAt > best.updatedAt ? s : best));
  }, [scenarios]);
  const currentScenario = scenarioFromApi ?? scenarios?.find(s => s.id === scenarioIdFromUrl) ?? defaultScenario;

  // B5.2 — B2.1's semantic precheck (completeness/id-collision/reference-
  // integrity), fetched whenever a p-median-us scenario is active (auto,
  // not gated to "only while the Warehouses/Customers tab is open" — a
  // single component-level query is simpler than per-tab fetching, and this
  // endpoint is cheap/read-only). Other models trivially get {ok:true,
  // errors:[]} server-side (B2.1's own doc note), so this is a no-op query
  // for them beyond the wasted round trip — narrowed to p-median-us here to
  // skip even that. Refetched after Save/import-apply (see
  // handleSaveInputs/handleImportApplied below) so the chips reflect the
  // scenario's just-persisted state, not a stale pre-save snapshot — this is
  // the "after save" half of the plan's "after save (or on-demand)" choice;
  // there's no separate manual "Check completeness" button (my call — see
  // task-22-report.md).
  // Task 30 (B6.1 stage 4) — transport-coal joins this query: stage 3 built
  // precheckTransportInputs and wired it into this same GET .../precheck
  // endpoint, but nothing fetched it from the frontend until MinesTab/
  // StationsTab's added-row precheck chips (this task) needed it.
  // B6.2 stage 4 — two-echelon-gold-au joins too, same reasoning: stage 3
  // built precheckTwoEchelonInputs, this task's Refineries/Customers
  // added-row precheck chips are the first frontend consumer.
  const { data: precheck } = usePrecheckScenario(currentScenario?.id ?? 0, {
    query: {
      // jade-T15.5 — two-echelon-jade-us joins: its Warehouses/Customers/
      // Plants tabs' added-row precheck chips are the first frontend
      // consumer of precheckJadeInputs (T6).
      // C4.13 — max-coverage-us joins: C4.8 built precheckMaxCoverageInputs
      // (zero_demand/no_feasible_route/objective_required +
      // completeness), and this task's Input-Map/Warehouses/Customers add-row
      // chips are its first frontend consumer.
      enabled: !!currentScenario?.id && (modelId === "p-median-us" || modelId === "transport-coal" || modelId === "two-echelon-gold-au" || modelId === "two-echelon-jade-us" || modelId === "max-coverage-us" || modelId === "super-model"),
      queryKey: getPrecheckScenarioQueryKey(currentScenario?.id ?? 0),
    },
  });

  // A3.2 — `result != null` (A0.1's `hasSolvedRun`) is necessary but not
  // sufficient: a scenario can have a non-null `result` and still be
  // `stale` (X1.1's `Scenario.stale` — derived server-side, always false
  // when `result` is null). The correct "outputs are fresh and viewable"
  // condition combines both; this drives BOTH the sidebar's Outputs
  // greying (SidebarTree's `hasSolvedRun` prop) AND, per-tab, whether
  // output-kind tab content renders for real or gets blanked behind
  // StaleOutputBanner (see renderTabContent's output-map branch below).
  const hasFreshSolvedRun = currentScenario?.result != null && !currentScenario?.stale;

  // A1.1 — local draft of the active scenario's `inputs` blob, decoupled
  // from the persisted row so an in-progress edit (e.g. a warehouse status
  // click) isn't visually reverted by a background refetch mid-edit — same
  // rationale as Studio.tsx's localConfig/savedConfig split
  // (configFromScenario/buildInputsForSave), scoped here to the raw inputs
  // object directly since PATCH replaces the whole `inputs` blob and A1.2's
  // Optimization Parameters tab (not yet built) owns the rest of its fields.
  //
  // Save is explicit (Studio.tsx's manual Save-button pattern), not
  // debounced/auto-saved: an earlier version of this file auto-saved on a
  // 600ms debounce, which review flagged as a real data-loss bug — a
  // pending edit inside the debounce window was silently dropped if the
  // student switched scenarios or navigated away before it fired. Manual
  // Save (this scenario's inputs blob is only ever written on an explicit
  // click) has no such window: nothing is ever "pending" without the
  // student knowing. This is now the standing pattern for every future
  // Workspace input tab (A1.2, B5.1, ...), not just this one.
  const [localInputs, setLocalInputs] = useState<Record<string, unknown> | null>(null);
  const savedInputsRef = useRef<Record<string, unknown> | null>(null);

  // chen-bands-units, Part A/G, Task 14 Step 2b — the dedicated band-LENS
  // state (decision 1f/1b). Deliberately NOT part of `localInputs`: bands
  // are a live visualization lens that spans history and is persisted via
  // its own field-scoped route (`useUpdateDistanceBands`), never folded
  // into the whole-input PATCH except as the last-write-wins override
  // `buildWholeInputPayload()` applies. Seeded ONLY on scenario switch
  // (this same effect) — history stepping (`stepResultBack`/`stepResultForward`
  // below) must NOT touch it, and a bands-only save
  // (`handleSaveBandsOnly`) updates `savedBandLensRef` directly rather than
  // re-running this effect.
  const [activeBandLens, setActiveBandLens] = useState<number[]>([]);
  const savedBandLensRef = useRef<number[]>([]);
  // DU-4.1 — the inbound-lane lens beside it. null = key absent = fallback to the
  // customer-facing set. Its saved ref is written from the SERVER's row at every
  // site the outbound ref is (seed, whole-input save, bands-only save, solve-save).
  const [activeInboundBandLens, setActiveInboundBandLens] = useState<number[] | null>(null);
  const savedInboundBandLensRef = useRef<number[] | null>(null);
  // DU-4.F1 — live scenario id, so a save response that lands after a scenario
  // switch cannot write the OLD scenario's saved lens into the new one's refs.
  const liveScenarioIdRef = useRef<number | undefined>(undefined);
  liveScenarioIdRef.current = currentScenario?.id;

  useEffect(() => {
    if (currentScenario) {
      setLocalInputs(currentScenario.inputs);
      savedInputsRef.current = currentScenario.inputs;
      const bands = distanceBandsFromInputs(currentScenario.inputs);
      setActiveBandLens(bands);
      savedBandLensRef.current = bands;
      const inbound = inboundBandsFromInputs(currentScenario.inputs);
      setActiveInboundBandLens(inbound);
      savedInboundBandLensRef.current = inbound;
    }
  }, [currentScenario?.id]);

  // Task 6 (C5.1) — result-history stepper. Session-local, non-persisted
  // history of this scenario's solve results AND the exact inputs that
  // produced each one (mirrors Studio.tsx:48/248/443-473's proven pattern,
  // ported here since Workspace.tsx had none — see the plan's own note that
  // this is real groundwork, not optional polish). This is deliberately a
  // THIRD, separate effect from BOTH the id-keyed localInputs-reset effect
  // immediately above (left untouched — see its own comment) and the
  // jobStatus-effect below (which only triggers the refetch; it has no
  // access to the fresh result itself — POST /solve's response is just
  // {jobId}, and the actual new `result` only becomes visible once
  // useGetScenario's query re-resolves and `currentScenario` gets a NEW
  // object with a new `.result` on a LATER render).
  //
  // Distinguishing "this result is new because the scenario switched"
  // (reseed to exactly one entry) from "this result is new because a solve
  // just completed on the SAME scenario" (append one entry) needs a ref
  // tracking which scenario id the history currently reflects, compared by
  // VALUE (id), not object identity — `currentScenario` itself is
  // recomputed each render from multiple possibly-changing sources
  // (scenarioFromApi ?? scenarios?.find(...) ?? scenarios?.[0]) and can
  // produce a new object reference for the same logical scenario.
  const [resultHistoryState, setResultHistoryState] = useState<{ items: ResultHistoryEntry[]; index: number }>({
    items: [],
    index: -1,
  });
  const historyScenarioIdRef = useRef<number | null | undefined>(undefined);

  // jade-INT (#8, spec §9 R-plan-3 "timing handoff race") — job success
  // (the poll effect below) is observed BEFORE the scenario refetch it
  // triggers lands a genuinely new `.result` and this append effect fires.
  // So the derived SolveTiming for a just-succeeded job is retained here,
  // keyed by {scenarioId, jobId}, and consumed by the append effect below
  // the FIRST time it appends a new entry for that same scenario — never
  // attached to the currently-displayed (older) entry.
  const retainedTimingRef = useRef<{ scenarioId: number; jobId: number; timing: SolveTiming } | null>(null);
  // chen-bands-units, Part F/G, Task 14 Step 7 — a SEPARATE retained ref for
  // the polling job id, deliberately NOT folded into `retainedTimingRef`:
  // that ref is only set when BOTH queuedAt/finishedAt are present, but
  // decision 1g requires runId threading "independently of timing" — a job
  // whose timestamps didn't resolve must still attach its runId.
  const retainedRunIdRef = useRef<{ scenarioId: number; jobId: number } | null>(null);

  useEffect(() => {
    if (!currentScenario) return;
    if (historyScenarioIdRef.current !== currentScenario.id) {
      // Scenario switched (including the very first render) — reseed to
      // exactly one entry (the scenario's already-persisted result), or
      // empty if it's unsolved. Mirrors Studio.tsx:443-450's own seeding
      // effect. `runId` comes from `scenarios.result_run_id`
      // (decision 1g) — deterministic, never a latest-succeeded-job guess.
      historyScenarioIdRef.current = currentScenario.id;
      if (currentScenario.result) {
        setResultHistoryState({
          items: [{
            result: currentScenario.result,
            inputs: currentScenario.inputs as Record<string, unknown>,
            runId: currentScenario.resultRunId ?? undefined,
          }],
          index: 0,
        });
      } else {
        setResultHistoryState({ items: [], index: -1 });
      }
      return;
    }
    // Same scenario as last time this effect ran — only append if this is a
    // genuinely NEW, non-null result (not the same one already recorded as
    // the newest entry). Comparing by object reference is sufficient and
    // deliberate: TanStack Query's default structural sharing means an
    // unrelated background refetch that returns byte-identical data keeps
    // the same `.result` reference, so this also naturally guards against
    // double-appending on e.g. a window-refocus refetch, not just literal
    // re-renders.
    const latest = currentScenario.result;
    if (!latest) return;
    // jade-INT (#8) — pre-check against the OUTER resultHistoryState (this
    // render's closure, already up to date from the previous run of this
    // same effect) so the retained-timing lookup/clear below only happens
    // when this really is a genuinely new result, not a duplicate
    // background-refetch re-render — mirrors the double-guard the updater
    // below already applies against `prev`.
    const newestExisting = resultHistoryState.items[resultHistoryState.items.length - 1];
    const willAppend = !newestExisting || newestExisting.result !== latest;
    const retained = retainedTimingRef.current;
    const timingForThisAppend =
      willAppend && retained && retained.scenarioId === currentScenario.id ? retained.timing : undefined;
    // chen-bands-units, Task 14 Step 7 — runId threading, independent of
    // whether timing resolved (see retainedRunIdRef's own comment).
    const retainedRun = retainedRunIdRef.current;
    const runIdForThisAppend =
      willAppend && retainedRun && retainedRun.scenarioId === currentScenario.id ? retainedRun.jobId : undefined;
    setResultHistoryState(prev => {
      const newest = prev.items[prev.items.length - 1];
      if (newest && newest.result === latest) return prev;
      const entry: ResultHistoryEntry = {
        result: latest,
        inputs: currentScenario.inputs as Record<string, unknown>,
        timing: timingForThisAppend,
        runId: runIdForThisAppend,
      };
      return { items: [...prev.items, entry], index: prev.items.length };
    });
    if (timingForThisAppend) {
      // Consumed — never re-attach the same retained timing to a LATER
      // append (e.g. an unrelated result change for the same scenario that
      // isn't this job's own success).
      retainedTimingRef.current = null;
    }
    if (runIdForThisAppend != null) {
      retainedRunIdRef.current = null;
    }
  }, [currentScenario?.result, currentScenario?.id]);

  // Stepping through history also restores the exact inputs that produced
  // that result — savedInputsRef is synced too (not just localInputs), so
  // navigating alone is never treated as an unsaved edit (mirrors
  // Studio.tsx's goResultBack/goResultForward, which syncs both localConfig
  // AND savedConfig for the same reason). Side effects happen in the event
  // handler body, not inside the setResultHistoryState updater, which must
  // stay pure. chen-bands-units, Part A (decision 1b) — the band LENS
  // (`activeBandLens`/`savedBandLensRef`) is deliberately NOT touched here;
  // it intentionally spans history.
  function performStep(direction: "back" | "forward") {
    const nextIndex =
      direction === "back"
        ? Math.max(0, resultHistoryState.index - 1)
        : Math.min(resultHistoryState.items.length - 1, resultHistoryState.index + 1);
    const entry = resultHistoryState.items[nextIndex];
    if (!entry) return;
    setResultHistoryState(prev => ({ ...prev, index: nextIndex }));
    setLocalInputs(entry.inputs);
    savedInputsRef.current = entry.inputs;
  }

  // chen-bands-units, Part A (decision 1i), Task 14 Step 5 — dirty-nav
  // prompt. Guards the STEP FUNCTIONS themselves (not merely the stepper
  // buttons), so a programmatic call can never discard an unsaved ordinary
  // edit either. `lensDirty` alone never triggers this prompt — the band
  // lens intentionally spans history (decision 1b) and is persisted by its
  // own field-scoped route, never blocking navigation.
  const [dirtyNavPrompt, setDirtyNavPrompt] = useState<{ open: boolean; direction: "back" | "forward" | null }>({
    open: false,
    direction: null,
  });

  function attemptStep(direction: "back" | "forward") {
    if (isDirty) {
      setDirtyNavPrompt({ open: true, direction });
      return;
    }
    performStep(direction);
  }

  function stepResultBack() {
    attemptStep("back");
  }

  function stepResultForward() {
    attemptStep("forward");
  }

  // Discard: revert the ordinary draft to the last-saved snapshot, then
  // proceed with the navigation that was intercepted.
  function handleDirtyNavDiscard() {
    setLocalInputs(savedInputsRef.current);
    const direction = dirtyNavPrompt.direction;
    setDirtyNavPrompt({ open: false, direction: null });
    if (direction) performStep(direction);
  }

  // Cancel: leaves both the index and the draft completely untouched.
  function handleDirtyNavCancel() {
    setDirtyNavPrompt({ open: false, direction: null });
  }

  // Save: only proceeds with navigation once the save has actually
  // RESOLVED — a rejected save must leave both the history index and the
  // draft exactly as they were (plan-review #7), never costing the user
  // both the edit and their place. `saveWholeInputsAsync` (below,
  // shared with the plain Save button) rejects on failure, which
  // propagates out of this function uncaught — DirtyNavPrompt itself
  // catches it to render the inline error and keep the dialog open.
  async function handleDirtyNavSave() {
    await saveWholeInputsAsync();
    const direction = dirtyNavPrompt.direction;
    setDirtyNavPrompt({ open: false, direction: null });
    if (direction) performStep(direction);
  }

  const canGoBackResult = resultHistoryState.index > 0;
  const canGoForwardResult = resultHistoryState.index >= 0 && resultHistoryState.index < resultHistoryState.items.length - 1;

  // C5.1 fix — every OUTPUT surface (Output Map, the four output grid tabs,
  // Reports) must render whatever the stepper is currently pointed at, not
  // always the scenario's latest solve. Mirrors Studio.tsx:475-478's
  // `result` derivation exactly: while the stepper is parked on a historical
  // entry (`resultHistoryState.index >= 0` — it's initialized to -1 only
  // before the seeding effect above has ever run), read that entry's own
  // `.result`; otherwise (including the common case where history hasn't
  // been seeded yet on first render) fall back to the live scenario's
  // `result`. Deliberately NOT used by `hasFreshSolvedRun` above — staleness
  // is a property of the scenario's LATEST solve vs. its LATEST saved
  // inputs, not of whichever historical entry a student happens to be
  // browsing.
  const displayedResult =
    resultHistoryState.index >= 0
      ? (resultHistoryState.items[resultHistoryState.index]?.result ?? null)
      : (currentScenario?.result ?? null);

  // T4 — `displayedInputs`: the inputs snapshot that PRODUCED
  // `displayedResult` above (same resultHistoryState index, same fallback to
  // the live scenario), per R5's `displayedInputs` principle — every OUTPUT
  // surface (Output Map band coloring today; R7's effective dataset next,
  // T6) reads THIS, never the editable `localInputs` draft. So editing bands
  // in the Run Optimizer dialog or Optimization Parameters, or stepping the
  // result-history stepper, never recolors/re-geometries a solve that's
  // already on screen — only a fresh solve (which snapshots its own
  // inputs into a new history entry, see the seeding effect above) changes
  // what these surfaces show.
  const displayedInputs: Record<string, unknown> | null =
    resultHistoryState.index >= 0
      ? (resultHistoryState.items[resultHistoryState.index]?.inputs ?? null)
      : ((currentScenario?.inputs as Record<string, unknown> | undefined) ?? null);

  const activeOutputResult: SolveResult | null = displayedResult;

  const activeOutputInputs: Record<string, unknown> | null = displayedInputs;

  // jade-INT (#8, spec §9) — the DISPLAYED history entry's own frozen solve
  // timing (undefined for the scenario's already-persisted result on first
  // load/scenario-switch, and for any entry stepped to before this session
  // ever solved it) — passed to the Output Map overlay, which suppresses
  // the timing line entirely when this is undefined rather than showing a
  // mismatched value.
  const displayedTiming: SolveTiming | undefined =
    resultHistoryState.index >= 0 ? resultHistoryState.items[resultHistoryState.index]?.timing : undefined;

  // jade-INT (Workspace fixups bundle, item 2) — deduped effective-plants
  // projection for JadeFlowsTab's P->W Plant column, resolved from the SAME
  // SOLVED snapshot (`displayedInputs`) every other JADE output surface
  // reads, NEVER `localInputs` (an unsaved draft edit must not change an
  // already-displayed solve's labels). Uses the canonical `mergeEffectivePlants`
  // (base wins on id collision — correct for `resolvePlantLabel`'s `.find()`).
  // Memoized on `[dataset, displayedInputs]` so unrelated Workspace renders
  // don't rebuild the array (keeps JadeFlowsTab's own `pwRows` memo, which
  // depends on a signature derived from this array, stable).
  const effectiveFlowsPlants: Plant[] = useMemo(
    () => mergeEffectivePlants(dataset, activeOutputInputs),
    [dataset, activeOutputInputs],
  );

  // jade-INT (workspace-fixups-2, item 2) — the one canonical-id -> {city,
  // state, displayId} identity projection (T3's buildEntityIdentityById),
  // built TWICE off two different snapshots so the input-live/output-solved
  // split (R5's `displayedInputs` principle) holds for identity resolution
  // too, exactly like `effectiveFlowsPlants`/`bands` above:
  //   - `outputIdentityById` (off `displayedInputs`, the SOLVED snapshot) —
  //     every OUTPUT/report table (Open Warehouses, Assignments, Flows,
  //     JADE's own Assignments/Flows, Service Stats) AND the Output Map's
  //     `displayIdById` (below) — an unsaved input edit must never relabel
  //     an already-displayed solve.
  //   - `inputIdentityById` (off `localInputs`, the LIVE editable draft) —
  //     every INPUT table (Distances, JADE Distances, Leg Distances, Lane
  //     costs, Capability Matrix) — an entity added/moved in the current
  //     unsaved draft must show its correct location/code immediately, not
  //     only after the next solve.
  const outputIdentityById = useMemo(
    () => buildEntityIdentityById(modelId, dataset, activeOutputInputs),
    [modelId, dataset, activeOutputInputs],
  );
  const inputIdentityById = useMemo(
    () => buildEntityIdentityById(modelId, dataset, localInputs),
    [modelId, dataset, localInputs],
  );
  // jade-INT (item 4) — ONE canonical-id -> displayId map derived from the
  // SOLVED `outputIdentityById` (covers warehouses/customers/plants, incl.
  // scenario-added rows), passed to `OutputMapTab` -> `NetworkMap` only.
  // Deliberately NOT passed to `InputMapTab`/`EntityMarkers` — the input map
  // self-formats each live row's own `displayCode ?? id` (T5/T9), so this
  // stays exclusive to the output path per the same input-live/output-solved
  // split above.
  const displayIdById = useMemo(() => {
    const map: Record<string, string> = {};
    for (const [id, identity] of Object.entries(outputIdentityById)) {
      map[id] = identity.displayId;
    }
    return map;
  }, [outputIdentityById]);

  // NAR-1 — newest history entry BEFORE the displayed one with the same
  // `details.objective` (Ch 4 steps differ; others are all undefined = equal).
  const previousSameObjectiveResult = useMemo(() => {
    const { items, index } = resultHistoryState;
    const objectiveOf = (r: SolveResult) => (r.details as Record<string, unknown> | undefined)?.objective;
    const shown = items[index]?.result;
    if (!shown) return null;
    return items.slice(0, index).reverse().find(e => objectiveOf(e.result) === objectiveOf(shown))?.result ?? null;
  }, [resultHistoryState]);

  const isDirty =
    localInputs != null &&
    savedInputsRef.current != null &&
    JSON.stringify(localInputs) !== JSON.stringify(savedInputsRef.current);

  // chen-bands-units, Part A — "ordinaryDirty" is exactly the pre-existing
  // `isDirty` above (unaffected by band edits, since those now write
  // `activeBandLens`, never `localInputs`, per decision 1f). `lensDirty` is
  // the lens's OWN independent dirty flag (decision 1f — `isBandsOnlyChange`
  // could not carry this, since history nav replaces both `localInputs` AND
  // `savedInputsRef`). `isBrowsingHistoryNow` mirrors `canGoForwardResult`
  // exactly ("the stepper is parked on a non-latest entry").
  const ordinaryDirty = isDirty;
  const outboundLensDirty = JSON.stringify(activeBandLens) !== JSON.stringify(savedBandLensRef.current);
  const inboundLensDirty = JSON.stringify(activeInboundBandLens) !== JSON.stringify(savedInboundBandLensRef.current);
  const lensDirty = outboundLensDirty || inboundLensDirty;
  const isBrowsingHistoryNow = canGoForwardResult;

  // Part A (decision 1h) — "ordinary input editing is disabled" while
  // browsing history, enforced at this single choke point (every generic
  // OptimizationParametersTab/DistancesTab/etc `onChange` routes through
  // here) PLUS a defense-in-depth guard on `handleSaveInputs` itself below,
  // so the whole-input PATCH is genuinely unreachable regardless of
  // whether every individual editor's own disabled-attribute wiring is
  // perfect. See Task 14's own report for the exact scope of this guard.
  function updateInputsField(key: string, value: unknown) {
    if (isBrowsingHistoryNow) return;
    if (!localInputs) return;
    setLocalInputs({ ...localInputs, [key]: value });
  }

  // ch9-tc — Reset DELETES the key instead of writing 0.07/0.12/10/10, so a
  // reset scenario is byte-identical to one that was never edited (and
  // hashes the same for the solve cache).
  function clearTransportCosts() {
    if (isBrowsingHistoryNow) return;
    if (!localInputs) return;
    const next = { ...localInputs };
    delete next.transportCosts;
    setLocalInputs(next);
  }

  // chen-bands-units, Part A/G (plan-review HIGH #5) — the ONE onChange
  // handler passed to BOTH OptimizationParametersTab and SolveDialog, so
  // the two surfaces can never drift onto two different band-editing
  // targets. `distanceBands` is special-cased to the dedicated lens
  // (`activeBandLens`), never `localInputs` — every other field is an
  // ordinary input, routed through `updateInputsField` (and therefore
  // subject to the same history-read-only guard). The lens itself is NOT
  // guarded by `isBrowsingHistoryNow` here — it stays editable while
  // browsing history (decision 1b/1h; the history action matrix's "Save
  // bands" row).
  function handleOptimizationParamsChange(field: OptimizationParametersField, value: number | number[] | boolean | null) {
    if (field === "distanceBands") {
      setActiveBandLens(Array.isArray(value) ? (value as number[]) : []);
      return;
    }
    if (field === "inboundDistanceBands") {
      setActiveInboundBandLens(Array.isArray(value) ? (value as number[]) : null);
      return;
    }
    if (value === null) return; // only the inbound lens reset sends null
    updateInputsField(field, value);
  }

  // CH4OS — the selector's write. Same history-read-only guard as every input.
  function handleObjectiveChange(objective: "coverage" | "min_distance") {
    updateInputsField("objective", objective);
  }

  // C4.12 — editing Chen's high-service / max distance.
  // chen-bands-units, Part A (amendment table: D13/D19 superseded) — this NO
  // LONGER re-derives `distanceBands`. Chen's bands are now a free,
  // independently-editable lens (`activeBandLens`), not a derived
  // `[high, max]` pair. The CONDITIONAL retarget of a band that happens to
  // equal the old high value lives inside `OptimizationParametersTab`'s own
  // `handleHighServiceDistChange` (T13), which calls `onChange("distanceBands",
  // ...)` — routed to `activeBandLens` by this component's wrapper below —
  // BEFORE calling this function, so the two updates compose correctly
  // without this function touching bands at all.
  function updateChenServiceDistance(field: "highServiceDistMi" | "maxDistMi", value: number) {
    if (isBrowsingHistoryNow) return;
    if (!localInputs) return;
    setLocalInputs({ ...localInputs, [field]: value });
  }

  // B5.2/B6.2 — deleting an added warehouse/customer/refinery must ALSO
  // purge any distanceOverrides referencing its id, in the SAME localInputs
  // update (not two separate setLocalInputs calls, which would both read
  // the same stale closure and the second could clobber the first — same
  // hazard Round 3's map-multi-select bulk-action fix already documents
  // elsewhere in this file's history). A deleted id is checked against BOTH
  // fromId and toId even though a real warehouse/refinery id only ever
  // appears as fromId (and a customer id only as toId, and for two-echelon
  // a refinery id can be EITHER side — the toId of a mine leg or the fromId
  // of a customer leg) in a VALID override — defensive/symmetric so one
  // function serves every caller without needing to know which role its id
  // plays. `"addedRefineries"` (B6.2) reuses this SAME function unmodified —
  // two-echelon-gold-au's `distanceOverrides` field shares the exact name
  // and `{fromId, toId, distance}` shape p-median-us's does (a deliberate
  // naming choice made in this task's stage 1, specifically so this
  // function would generalize without a third near-duplicate).
  function deleteAddedEntityAndOverrides(arrayKey: "addedWarehouses" | "addedCustomers" | "addedRefineries", id: string) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    if (!localInputs) return;
    const arr = Array.isArray(localInputs[arrayKey]) ? (localInputs[arrayKey] as { id: string }[]) : [];
    const overrides = Array.isArray(localInputs.distanceOverrides) ? (localInputs.distanceOverrides as DistanceOverride[]) : [];
    setLocalInputs({
      ...localInputs,
      [arrayKey]: arr.filter(e => e.id !== id),
      distanceOverrides: overrides.filter(o => o.fromId !== id && o.toId !== id),
    });
  }

  // Task 30 (B6.1 stage 4) — transport-coal analogue of the function above:
  // deleting an added mine/station must ALSO purge any laneCostOverrides
  // referencing its id, in the SAME atomic localInputs update. A separate
  // function (not a generalized `arrayKey`/`overridesKey` parameterization
  // of the one above) — kept as a close, explicit mirror rather than a
  // shared abstraction, matching how this codebase already treats
  // p-median-us and transport-coal's network-edit machinery as parallel but
  // independent (precheckTransportInputs is its own function, not a call
  // into precheckPMedianInputs, for the same reasoning).
  function deleteAddedTransportEntityAndOverrides(arrayKey: "addedMines" | "addedStations", id: string) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    setLocalInputs(prev => {
      if (!prev) return prev;
      const arr = Array.isArray(prev[arrayKey]) ? (prev[arrayKey] as { id: string }[]) : [];
      const overrides = Array.isArray(prev.laneCostOverrides) ? (prev.laneCostOverrides as LaneCostOverride[]) : [];
      return {
        ...prev,
        [arrayKey]: arr.filter(e => e.id !== id),
        laneCostOverrides: overrides.filter(o => o.fromId !== id && o.toId !== id),
      };
    });
  }

  // jade-T15.5 — plant delete/copy reconciliation (spec fix #5), the
  // PlantsTab grid-delete counterpart to T12's map-driven delete (already
  // handled internally by InputMapTab.tsx's own `deleteAddedJade`). Deleting
  // an added plant must ALSO purge every `plantProductCapability` override
  // referencing that plantId (else a stale capability reference persists in
  // `inputs` forever) AND its own plant->warehouse `distanceOverrides` rows
  // — all in the SAME atomic localInputs update, same hazard
  // deleteAddedEntityAndOverrides's own comment documents.
  function deleteAddedPlantAndOverrides(id: string) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    setLocalInputs(prev => {
      if (!prev) return prev;
      const arr = Array.isArray(prev.addedPlants) ? (prev.addedPlants as { id: string }[]) : [];
      const capability = Array.isArray(prev.plantProductCapability)
        ? (prev.plantProductCapability as { plantId: string; productId: string; enabled: boolean }[])
        : [];
      const overrides = Array.isArray(prev.distanceOverrides)
        ? (prev.distanceOverrides as { fromId: string; toId: string }[])
        : [];
      return {
        ...prev,
        addedPlants: arr.filter(p => p.id !== id),
        plantProductCapability: capability.filter(c => c.plantId !== id),
        distanceOverrides: overrides.filter(o => o.fromId !== id && o.toId !== id),
      };
    });
  }

  // chen-bands-units, Part A/G, Task 14 Step 3 (ninth-review #2) — EVERY
  // whole-input writer builds its payload through this ONE function
  // immediately before validation/PATCH, so the active band lens always
  // wins over whatever stale `distanceBands` sits in `localInputs`. Used by
  // `saveWholeInputsAsync` below AND by `handleSolve`'s save-before-solve
  // branch — a second whole-input writer that would otherwise persist a
  // stale `localInputs.distanceBands` over the active lens.
  function buildWholeInputPayload(): Record<string, unknown> {
    // Super Model has no distance bands (spec §6), and roadDistances is server-written (§8): never send either.
    if (modelId === "super-model") { const { roadDistances: _server, ...rest } = localInputs ?? {}; return rest; }
    // DU-4.1 — localInputs is seeded from the persisted row and may carry a stale
    // inboundDistanceBands: drop it and re-add from the lens, so a cleared lens
    // removes the key and an absent one stays absent.
    const { inboundDistanceBands: _persisted, ...rest } = localInputs ?? {};
    return { ...rest, distanceBands: activeBandLens, ...(activeInboundBandLens ? { inboundDistanceBands: activeInboundBandLens } : {}) };
  }

  // CH4OS (spec §6.1) — Solve is gated on the LOCAL draft, not the persisted
  // precheck query: GET .../precheck validates the SAVED row, while the
  // selector edits only `localInputs`. The server's `objective_required`
  // precheck stays the enqueue-time authority.
  const objectiveRequired =
    modelId === "max-coverage-us" &&
    localInputs != null &&
    resolveMaxCoverageRun(coverageFloorDemandFromInputs(localInputs), objectiveFromInputs(localInputs)) === null;

  // QFX-3 (decision L2) — super server precheck errors also block Solve, but
  // only on a CLEAN draft (precheck describes the SAVED row). Loading/failed
  // precheck (no data) never blocks; the server stays the enqueue authority.
  const superReadinessBlockedReason =
    modelId === "super-model" && !ordinaryDirty && precheck && precheck.errors.length > 0
      ? `Fix the readiness issues before solving: ${precheck.errors[0].message}`
      : null;
  // The ONE blocked reason both Solve buttons read; objective hint has priority.
  const solveBlockedReason = objectiveRequired ? OBJECTIVE_REQUIRED_HINT : superReadinessBlockedReason;

  // chen-bands-units, Task 14 Step 3/5 — the shared whole-input save,
  // Promise-wrapped so BOTH the plain Save control (`handleSaveInputs`,
  // fire-and-forget) and the dirty-nav prompt's Save action (awaited — a
  // rejection must propagate so the prompt can render the inline error and
  // leave the history index/draft untouched, per plan-review #7) drive the
  // exact same save. Part A (decision 1h) — refuses while browsing history
  // (defense-in-depth alongside `updateInputsField`'s own guard above), so
  // the whole-input PATCH is genuinely unreachable there regardless of
  // which caller invoked it.
  // WQF-C5 — the PATCH body a whole-input save sends (the generated client JSON.stringifies exactly this
  // `data`), built in ONE place so the Base multiplier's size guard measures what the save will send.
  // A caller may add keys on top of the draft (the Base multiplier passes laneCostOverrides).
  function wholeInputsBody(patch: Record<string, unknown> = {}): { inputs: Record<string, unknown> } {
    return { inputs: { ...buildWholeInputPayload(), ...patch } };
  }

  function saveWholeInputsAsync(patch: Record<string, unknown> = {}): Promise<Scenario> {
    return new Promise((resolve, reject) => {
      if (!currentScenario || !localInputs || isBrowsingHistoryNow) {
        reject(new Error("Nothing to save."));
        return;
      }
      const scenarioId = currentScenario.id;
      const { inputs } = wholeInputsBody(patch);
      // T8 — pre-save snapshot, diffed post-save against the response's own
      // distanceOverrides to compute the "N distances estimated" toast (see
      // reportEstimatedDistanceWatches's own comment) — captured here, not
      // read from `savedInputsRef` inside onSuccess, since by the time
      // onSuccess runs `inputs` is what was actually SENT.
      const preSaveDistanceOverrides = distanceOverridesFromInputs(inputs);
      // T6 (Bundle 2) — transport-coal analogue, captured the same way and
      // for the same reason. A no-op read for every other model
      // (laneCostOverridesFromInputs on a non-transport `inputs` blob is
      // always []).
      const preSaveLaneCostOverrides = laneCostOverridesFromInputs(inputs);
      updateScenario.mutate(
        { scenarioId, data: { inputs } },
        {
          onSuccess: updated => {
            // T8 (Input Map v2) — adopt the RESPONSE inputs, not the pre-send
            // `inputs`: T1's backend normalizer can add estimated
            // distanceOverrides rows for any newly-created/moved entity, and
            // trusting the pre-send value here would mean those rows don't
            // show up until an unrelated refetch happens to land, AND would
            // immediately re-flag the scenario dirty (savedInputsRef would
            // disagree with what the server actually persisted the moment a
            // background refetch of currentScenario lands).
            // DU-4.R1 — all per-scenario LOCAL writes are skipped when the user
            // has since switched scenario (the cache write below is id-keyed).
            // chen-bands-units — a whole-input save always carries the
            // active lens (buildWholeInputPayload), so the lens's own saved
            // ref advances too, keeping `lensDirty` correct afterward.
            if (liveScenarioIdRef.current === scenarioId) {
              setLocalInputs(updated.inputs);
              savedInputsRef.current = updated.inputs;
              savedBandLensRef.current = distanceBandsFromInputs(updated.inputs);
              savedInboundBandLensRef.current = inboundBandsFromInputs(updated.inputs);
            }
            queryClient.setQueryData(getGetScenarioQueryKey(scenarioId), updated);
            queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
            queryClient.invalidateQueries({ queryKey: getGetScenarioQueryKey(scenarioId) });
            // B5.2 — refetch precheck against the just-saved inputs (see the
            // usePrecheckScenario call site's comment above).
            queryClient.invalidateQueries({ queryKey: getPrecheckScenarioQueryKey(scenarioId) });
            // Phase 3.2, Task 4 — resolve any pending Input Map precheck
            // watches for this scenario now that its inputs are persisted.
            void reportPendingPrecheckWatches(scenarioId);
            // T8 — resolve any pending map create/move estimate watches.
            reportEstimatedDistanceWatches(scenarioId, preSaveDistanceOverrides, distanceOverridesFromInputs(updated.inputs));
            // T6 (Bundle 2) — transport-coal's own "N lane costs estimated" watch.
            reportEstimatedLaneCostWatches(scenarioId, preSaveLaneCostOverrides, laneCostOverridesFromInputs(updated.inputs));
            resolve(updated);
          },
          onError: err => {
            reject(err instanceof Error ? err : new Error("Save failed."));
          },
        },
      );
    });
  }

  // The plain Save control — fires the whole-input save and toasts on
  // rejection, matching every other mutation site in this file.
  // DirtyNavPrompt's own Save action (`handleDirtyNavSave` above) is the one
  // legitimate consumer that leaves a rejection unswallowed here: it awaits
  // `saveWholeInputsAsync()` uncaught so the error propagates to the dialog,
  // which surfaces it inline instead of via toast.
  function handleSaveInputs() {
    if (!currentScenario || !localInputs || isBrowsingHistoryNow || !ordinaryDirty) return;
    saveWholeInputsAsync().catch(err => {
      toast({
        title: "Couldn't save your changes",
        description: describeWriteError(err),
        variant: "destructive",
      });
    });
  }

  // WQF-C5 — Delivery Costs' Base multiplier: the new laneCostOverrides go out as ONE whole-input write and
  // the response becomes the draft (saveWholeInputsAsync's onSuccess). Blocked while anything else is unsaved
  // (applyBlockedReason below), so the write changes laneCostOverrides and nothing else.
  // Size guard (spec C5), BEFORE any state change: measure the exact body the save would send against the
  // server's limit; over it, write nothing, leave every row as it is, and say how many rows fit.
  function handleApplyDeliveryCosts(next: LaneCostOverride[], appliedKeys: ReadonlySet<string>) {
    const fit = rowsThatFit(o => wholeInputsBody({ laneCostOverrides: o }), next, appliedKeys, writeLimitBytes);
    if (fit !== null) {
      toast({
        title: "Too many rows to apply at once",
        description: `Filter to ${fit} rows or fewer, then apply again.`,
        variant: "destructive",
      });
      return;
    }
    saveWholeInputsAsync({ laneCostOverrides: next }).catch(err => {
      toast({
        title: "Couldn't apply the multiplier",
        description: describeWriteError(err),
        variant: "destructive",
      });
    });
  }

  // chen-bands-units, Part G, Task 14 — the field-scoped `distanceBands`
  // PATCH (decision 1f). Fired by the Save control precisely when
  // `lensDirty` is true and `ordinaryDirty` is not (the history action
  // matrix, Part A) — on EITHER the latest entry or while browsing history,
  // since the lens is a display-only reporting concern that spans both.
  function handleSaveBandsOnly() {
    if (!currentScenario) return;
    const scenarioId = currentScenario.id;
    const settle = (updated: Scenario) => {
      queryClient.setQueryData(getGetScenarioQueryKey(scenarioId), updated);
      queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetScenarioQueryKey(scenarioId) });
    };
    // DU-4.R1 — when both lenses are dirty the inbound save runs from the
    // outbound save's onSuccess, so the last setQueryData reflects both writes.
    const saveInbound = () => {
      // DU-4.1 — the inbound lens saves through its own field-scoped route; an
      // array writes the key, null removes it (Q4 reset). The ref is written from
      // the SERVER's row (PR4-2), never the pre-mutation local value.
      updateInboundDistanceBandsMutation.mutate(
        { scenarioId, data: { inboundDistanceBands: activeInboundBandLens } },
        {
          onSuccess: updated => {
            if (liveScenarioIdRef.current === scenarioId) savedInboundBandLensRef.current = inboundBandsFromInputs(updated.inputs);
            settle(updated);
          },
          onError: err => {
            toast({
              title: "Couldn't save the inbound distance bands",
              description: describeWriteError(err),
              variant: "destructive",
            });
          },
        },
      );
    };
    if (outboundLensDirty) {
      const bands = activeBandLens;
      updateDistanceBandsMutation.mutate(
        { scenarioId, data: { distanceBands: bands } },
        {
          onSuccess: updated => {
            if (liveScenarioIdRef.current === scenarioId) savedBandLensRef.current = bands;
            settle(updated);
            if (inboundLensDirty) saveInbound();
          },
          onError: err => {
            toast({
              title: "Couldn't save the distance bands",
              description: describeWriteError(err),
              variant: "destructive",
            });
          },
        },
      );
    } else if (inboundLensDirty) {
      saveInbound();
    }
  }

  // chen-bands-units, Part A — the history action matrix, implemented
  // exactly (eighth-review #1). `saveEnabled`/`saveLabel` drive the shared
  // toolbar Save control's disabled state and label; `handleSaveClick`
  // routes to whichever writer the matrix specifies for the current state:
  //   - historical, nothing dirty            -> disabled (unreachable click)
  //   - historical, lens dirty only          -> "Save bands", field-scoped
  //   - historical, ordinary "dirty"         -> genuinely unreachable
  //     (editors disabled in history + the dirty-nav prompt resolves any
  //     dirty draft before the index ever changes)
  //   - latest, lens dirty only              -> "Save bands", field-scoped
  //   - latest, ordinary dirty (± lens)      -> "Save", whole-input PATCH
  //     with `activeBandLens` merged last (`buildWholeInputPayload`)
  const saveEnabled = isBrowsingHistoryNow ? lensDirty : ordinaryDirty || lensDirty;
  // The road route reads the SAVED row, and the resync after it must not discard unsaved edits.
  const superFetchDisabledReason = saveEnabled ? "Save your changes first" : null;
  const saveLabel = !ordinaryDirty && lensDirty ? "Save bands" : "Save";
  const saveIsPending = updateScenario.isPending || updateDistanceBandsMutation.isPending || updateInboundDistanceBandsMutation.isPending;

  function handleSaveClick() {
    if (isBrowsingHistoryNow) {
      if (lensDirty) handleSaveBandsOnly();
      return;
    }
    if (ordinaryDirty) {
      handleSaveInputs();
    } else if (lensDirty) {
      handleSaveBandsOnly();
    }
  }

  // A1.3 — mirrors Studio.tsx's `handleImportApplied`: an import-apply
  // replaces the scenario's whole `inputs` blob server-side, so the local
  // draft (and its "last saved" snapshot) must be resynced from the
  // response directly, same as a fresh Save success — otherwise the grid
  // would keep showing pre-import data until an unrelated refetch happened
  // to land. Also invalidates both queries Studio.tsx invalidates, so any
  // other consumer (sidebar scenario list, a background refetch) doesn't
  // see stale data either.
  // SM2-1 (§6.1) — after any successful Super import: resync like every import, open the Input Map, refit.
  function handleSuperImportApplied(updated: Scenario) {
    handleImportApplied(updated);
    openTab("input", { id: "input-map", label: "Input Map" });
    setSuperFitKey(k => k + 1);
  }
  function handleImportApplied(updated: Scenario) {
    // DU-4.R1 — skip the local resync if the user has switched scenario.
    if (liveScenarioIdRef.current === updated.id) {
      setLocalInputs(updated.inputs);
      savedInputsRef.current = updated.inputs;
    }
    queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
    queryClient.invalidateQueries({ queryKey: getGetScenarioQueryKey(updated.id) });
    // B5.2 — same reasoning as handleSaveInputs's precheck invalidation.
    queryClient.invalidateQueries({ queryKey: getPrecheckScenarioQueryKey(updated.id) });
  }

  // COSM-1 — one active view at a time. The tab strip is gone, so there is no
  // multi-view state to reconcile: the sidebar is the only navigator and
  // openTab() below simply replaces what is on screen.
  const [activeView, setActiveView] = useState<WorkspaceView | null>(null);

  // A1.1/A5.1-A5.3 — the Save toolbar (below) shows for any input tab that's
  // actually wired to `localInputs` today.
  const isEditableInputTab =
    activeView?.kind === "input" &&
    (activeView.entity === "optimization-parameters" ||
      // SM-7 — every Super Model input tab writes into localInputs.
      (modelId === "super-model" && SUPER_INPUT_TABS.includes(activeView.entity)) ||
      // T8 (Input Map v2) — the map tab's own edits (add/move/copy/delete,
      // in-place override edits) write into localInputs exactly like every
      // other editable tab, so it needs the same manual-Save toolbar.
      // T5 (Bundle 2) — p-median-brazil joins p-median-us here: it shares
      // the exact same PMedianMapInputs shape (T1's manifest parity) and got
      // its own GET /dataset endpoint (T3), so it gets the real editor too.
      // C4.13 — max-coverage-us joins them: it's single-echelon
      // warehouse→customer like p-median (warehouseOverrides/customerOverrides/
      // addedWarehouses/addedCustomers/distanceOverrides share p-median-us's
      // exact field names/shape; only capacity is dropped, already suppressed
      // by capacityMode="none"), so it reuses the same "pmedian" mode editor
      // (renderTabContent's fallback branch) and needs the same Save gate.
      // ch5-edit-6b — delivery-teaching-us joins too: §14 made warehouse
      // status and customer demand/exclusion editable via the map. It renders
      // through this same "pmedian" arm with the exact same PMedianMapInputs
      // shape (pmedianMapInputsSlice/handlePMedianMapInputsChange). SCU-1.5
      // (spec B1.2) — its Save is the inline Layers-row one (`saveInLayersRow`
      // below lists it); `fixedGeography` governs geometry only.
      (activeView.entity === "input-map" && (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "max-coverage-us" || modelId === "delivery-teaching-us")) ||
      // T6 (Bundle 2) — transport-coal's own full-v2 editor
      // (mode="transport", InputMapTab.tsx) — a SEPARATE condition, not
      // folded into the pmedian check above: TransportLpInputs isn't
      // PMedianMapInputs-shaped (see TransportMapInputs's own comment).
      (activeView.entity === "input-map" && modelId === "transport-coal") ||
      // T7 (Bundle 2) — two-echelon-gold-au's own full-v2 editor
      // (mode="twoEchelon", InputMapTab.tsx) — a THIRD, separate condition
      // for the same reason: TwoEchelonMapInputs isn't PMedianMapInputs-
      // shaped either (refineryOverrides not warehouseOverrides, no
      // capacityMode/capacity concept at all — see TwoEchelonMapInputs's
      // own comment).
      (activeView.entity === "input-map" && modelId === "two-echelon-gold-au") ||
      // jade-T15.5 (Chapter 9 JADE) — its own full-v2 editor
      // (mode="jade", InputMapTab.tsx) — a FOURTH separate condition:
      // JadeMapInputs isn't PMedianMapInputs-shaped either (a third
      // interactive entity kind, plantProductCapability, explicit-leg
      // distanceOverrides — see JadeMapInputs's own comment).
      (activeView.entity === "input-map" && modelId === "two-echelon-jade-us") ||
      // T5 (Bundle 2, Step 2b) — p-median-brazil joins p-median-us: same
      // WarehousesTab/CustomersTab components, same entity shapes (T1's
      // manifest parity), same T3 GET /dataset entry.
      // jade-T15.5 — two-echelon-jade-us's Warehouses tab reuses the same
      // WarehousesTab component (its warehouseOverrideSchema matches
      // {id,status} exactly, no capacity field — capacityMode="none"
      // already suppresses that column).
      // C4.13 — max-coverage-us joins: its warehouseOverride shape is
      // {id,status} exactly (no capacity — capacityMode="none" suppresses that
      // column, same as JADE), so it reuses the same WarehousesTab.
      // ch5-edit-5 — delivery-teaching-us joins too (§14): its
      // warehouseOverrideSchema is {id,status} exactly (no capacity —
      // capacityModes:[], same as JADE/max-coverage-us), so it reuses the
      // same WarehousesTab. Without this row the shared toolbar Save never
      // appears and the dirty state is never tracked for this tab.
      (activeView.entity === "warehouses" && (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "two-echelon-jade-us" || modelId === "max-coverage-us" || modelId === "delivery-teaching-us")) ||
      // jade-T15.5 — two-echelon-jade-us's Customers tab reuses
      // CustomersTab too, in its per-product mode (products/productOverrides
      // wired at the render-content branch below).
      // C4.13 — max-coverage-us joins: same CustomerOverride {id,status,
      // demand} shape p-median-us uses (integer demand), same CustomersTab.
      // ch5-edit-5 — delivery-teaching-us joins too (§14): same
      // CustomerOverride {id,status,demand} shape (demandEditable is now
      // true), so it reuses the same CustomersTab. Without this row the
      // shared toolbar Save never appears and the dirty state is never
      // tracked for this tab.
      (activeView.entity === "customers" && (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "two-echelon-gold-au" || modelId === "two-echelon-jade-us" || modelId === "max-coverage-us" || modelId === "delivery-teaching-us")) ||
      (activeView.entity === "refineries" && modelId === "two-echelon-gold-au") ||
      (activeView.entity === "mines" && modelId === "transport-coal") ||
      (activeView.entity === "stations" && modelId === "transport-coal") ||
      // jade-T15.5 — Plants/Capability Matrix, two-echelon-jade-us only
      // (gated on the real capability, not modelId — a future sibling
      // multi-echelon model with the same plant/product concept inherits
      // this for free).
      (activeView.entity === "plants" && activeModelManifest?.capabilities?.supportsPlantProductCapability) ||
      (activeView.entity === "capability-matrix" && activeModelManifest?.capabilities?.supportsPlantProductCapability) ||
      // B5.1/B6.2/T5/jade-T15.5 — Distances grid. p-median-us AND
      // p-median-brazil (same {fromId,toId,distance} shape, T9's backend
      // gate) render DistancesTab; two-echelon-gold-au shares the same
      // sidebar entity id ("distances") but renders LegDistancesTab instead
      // (a structurally different three-id-space/two-leg component); JADE
      // shares the id too but renders JadeDistancesTab (explicit `leg`
      // field, composite-key identity) — see renderTabContent's own branch
      // below for all three.
      // C4.13 — max-coverage-us joins the p-median DistancesTab branch: its
      // distanceOverrides share p-median-us's exact {fromId,toId,distance}
      // shape, and its manifest declares supportsReferenceDistances (raw-mile
      // base matrix, C4.4), so it renders DistancesTab (see the render branch
      // below, extended in the same task).
      (activeView.entity === "distances" && (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "two-echelon-gold-au" || modelId === "two-echelon-jade-us" || modelId === "max-coverage-us")) ||
      // ch9-tc — the Transportation Costs tab writes into `localInputs` via
      // `updateInputsField` exactly like every other editable tab, so it
      // needs the same manual-Save toolbar. Without this entry the fields
      // edit the draft with no way to persist it.
      activeView.entity === "transportCosts" ||
      // Task 30 (B6.1 stage 4) — Lane costs grid, transport-coal only.
      (activeView.entity === "laneCosts" && modelId === "transport-coal") ||
      // Task 11 (Chapter 5) — Delivery Costs grid, delivery-teaching-us only
      // (its ONLY editable dataset surface, spec decision 11). Without this
      // row the shared toolbar Save never appears and the dirty state is
      // never tracked for this tab (flagged by a previous review).
      (activeView.entity === "deliveryCosts" && modelId === "delivery-teaching-us"));

  // R4 / SCU-1.5 (spec B1.2) — every "pmedian"-arm Input Map renders its OWN
  // inline Save in the Layers row (InputMapTab.tsx's `onSave`), so the shared
  // toolbar Save is suppressed on that view for all four models that render
  // the arm: p-median-us, p-median-brazil, max-coverage-us (inverts COSM-2)
  // and delivery-teaching-us (its map status/demand edits are real; geometry
  // stays fixed via `fixedGeography`). Other editable tabs keep the toolbar.
  const saveInLayersRow =
    activeView?.kind === "input" && activeView.entity === "input-map" &&
    (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "max-coverage-us" || modelId === "delivery-teaching-us");
  // T6 (Bundle 2) — transport-coal's own Save-in-Layers gate, a SEPARATE
  // condition from the pmedian one above (same reasoning as
  // isEditableInputTab's own third branch) — its Layers row is a
  // structurally different component (InputMapTab.tsx's TransportInputMap),
  // just reusing the same relocated-Save UX/testids.
  const saveInLayersRowTransport = activeView?.kind === "input" && activeView.entity === "input-map" && modelId === "transport-coal";
  // T7 (Bundle 2) — two-echelon-gold-au's own Save-in-Layers gate, same
  // reasoning as saveInLayersRowTransport above (InputMapTab.tsx's
  // TwoEchelonInputMap is its own structurally-different Layers row).
  const saveInLayersRowTwoEchelon = activeView?.kind === "input" && activeView.entity === "input-map" && modelId === "two-echelon-gold-au";
  // jade-T15.5 — two-echelon-jade-us's own Save-in-Layers gate, same
  // reasoning as saveInLayersRowTransport/saveInLayersRowTwoEchelon above
  // (InputMapTab.tsx's JadeInputMap is its own structurally-different
  // Layers row).
  const saveInLayersRowJade = activeView?.kind === "input" && activeView.entity === "input-map" && modelId === "two-echelon-jade-us";
  // COSM-2 — this expression VERBATIM used to be the shared toolbar row's
  // render condition. The row can now also render for Chapter 4's step toggle
  // alone (on views with nothing to save), so "should this row exist" and
  // "should it contain a Save" are no longer the same question and the Save
  // half needs its own name. Extracted, not changed: every model's Save is as
  // visible as it was before.
  const showToolbarSave =
    isEditableInputTab && !saveInLayersRow && !saveInLayersRowTransport && !saveInLayersRowTwoEchelon && !saveInLayersRowJade;

  // WFX-SEED — the modelId the user last navigated in; the one-shot seed below
  // yields to it. A model id (not a boolean) so a choice made in chapter A
  // never counts as a choice for chapter B (activeView itself is never reset).
  const navigatedModelRef = useRef<string | null>(null);
  function openTab(kind: WorkspaceView["kind"], entry: SidebarEntry) {
    navigatedModelRef.current = modelId;
    setActiveView({ id: workspaceViewId(kind, entry.id), kind, entity: entry.id, label: entry.label });
  }

  // Bundle 6 T2 (item 1, resolution #3) — one-shot Input Map seeding: opens
  // the Input Map view exactly once per model entry, keyed on `modelId`.
  // COSM-1 — the "don't reopen after the user closes the last tab" half of
  // this guard is moot now that the tab strip (and its close affordance) is
  // gone, but the ref is still load-bearing: keyed on `modelId` rather than
  // reactively on `activeView === null`, it seeds once on entry. WFX-SEED — it
  // yields to a view the user already opened for this model before the
  // scenario resolved (navigatedModelRef), and never fights later navigation.
  // Navigating to a different chapter re-seeds once.
  const didSeedTabRef = useRef<string | null>(null);
  useEffect(() => {
    if (!currentScenario) return;
    if (didSeedTabRef.current === modelId) return; // already seeded for this model
    didSeedTabRef.current = modelId;
    if (navigatedModelRef.current === modelId) return; // user already chose a view
    const entries = inputEntriesForModel(modelId);
    // SM-13 / SM2-1 — an empty super scenario opens on the import prompt (first table tab); a non-empty one on the Input Map.
    const entry = modelId === "super-model"
      ? entries.find(e => e.id === (superTablesEmpty(currentScenario.inputs as Record<string, unknown>) ? "products" : "input-map"))
      : entries.find(e => e.id === "input-map");
    if (entry) openTab("input", entry);
  }, [currentScenario, modelId]);

  // Phase 3.2, Task 4 — `pendingPrecheckWatches` tracks every entity we owe a
  // post-Save precheck toast to, scoped by scenario — a list, not one bare
  // id, since more than one entity can be added before the next Save, and
  // scoped so switching scenarios mid-flow can't cross-contaminate.
  // `focusEntityId` flows one shot into the currently-active Distances/Lane
  // costs/Leg distances tab (whichever renders for this model) so the
  // toast's "jump to it" action can scroll to the new entity's row —
  // cleared here (the consumer), not by those tabs themselves, via a short
  // timer once set.
  // (Workspace fixups bundle, item 4 cleanup) — the old `pendingPrefill`
  // state + every base tab's `prefillCoords`/`onPrefillConsumed` prop were
  // dead code: `setPendingPrefill` was never called anywhere. Input Map v2
  // places an entity in-place via `CreateEntityDialog`, writing directly to
  // `localInputs` — it never opens a base tab at all. Removed.
  const [pendingPrecheckWatches, setPendingPrecheckWatches] = useState<{ scenarioId: number; kind: string; id: string }[]>([]);
  const [focusEntityId, setFocusEntityId] = useState<string | null>(null);
  // T8 — entities created/moved via the p-median-us Input Map, watched so
  // the post-Save toast can report how many of THEIR distanceOverrides rows
  // came back `estimated:true` from T1's backend normalizer. Deliberately a
  // SEPARATE list/mechanism from pendingPrecheckWatches above (which reports
  // *Tab add-row flows' missing-distance PRECHECK errors) — by the time a
  // Save round-trips, the normalizer has already filled every gap, so
  // precheck always reports zero missing for a map-created/moved entity;
  // the useful post-Save signal here is how many of its distances are
  // estimated (i.e. worth reviewing), computed by diffing pre-/post-Save
  // distanceOverrides directly, not by re-querying precheck.
  const [pendingEstimateWatches, setPendingEstimateWatches] = useState<{ scenarioId: number; id: string; displayCode: string }[]>([]);

  useEffect(() => {
    if (!focusEntityId) return;
    const t = setTimeout(() => setFocusEntityId(null), 3000);
    return () => clearTimeout(t);
  }, [focusEntityId]);

  function handleEntityAdded(kind: string, id: string) {
    if (!currentScenario) return;
    setPendingPrecheckWatches(prev => [...prev, { scenarioId: currentScenario.id, kind, id }]);
  }

  // Detects a genuine ADD (array grew by one) among the possible edit/add
  // combinations each *Tab's onAddedXChange callback can carry, and reports
  // the newly-added id to handleEntityAdded above. An edit (same length) or
  // a delete (handled via a separate onDeleteX callback, never through this
  // path) don't register a watch.
  function handleAddedArrayChange<T extends { id: string }>(kind: string, fieldKey: string, current: T[], next: T[]) {
    updateInputsField(fieldKey, next);
    if (next.length > current.length) {
      track("map entity added", { entity: kind, model_id: modelId, scenario_id: currentScenario?.id });
      const currentIds = new Set(current.map(e => e.id));
      const added = next.find(e => !currentIds.has(e.id));
      if (added) handleEntityAdded(kind, added.id);
    }
  }

  // T8 — InputMapTab's "pmedian" mode onInputsChange. `next` is already a
  // full PMedianMapInputs (built by spreading the `inputs` prop it was
  // handed — see pmedianMapInputsSlice), so it's safe to adopt directly as
  // the new localInputs (PMedianMapInputs's own `[k: string]: unknown` index
  // signature makes it structurally a Record<string, unknown>). Before
  // adopting it, diffs the OLD added-warehouse/added-customer rows against
  // the NEW ones to detect a create or a coordinate change (move) and
  // registers a pendingEstimateWatches entry for each — status/capacity/
  // demand-only edits and deletes are not watched (see detectMapWatches's
  // own comment).
  function handlePMedianMapInputsChange(next: PMedianMapInputs) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    if (currentScenario) {
      const scenarioId = currentScenario.id;
      const watched = [
        ...detectMapWatches(mapAddedWarehousesFromInputs(localInputs), next.addedWarehouses),
        ...detectMapWatches(mapAddedCustomersFromInputs(localInputs), next.addedCustomers),
      ];
      if (watched.length > 0) {
        setPendingEstimateWatches(prev => [...prev, ...watched.map(w => ({ scenarioId, id: w.id, displayCode: w.displayCode }))]);
      }
    }
    setLocalInputs(next);
  }

  // T6 (Bundle 2) — InputMapTab's "transport" mode onInputsChange, the
  // mine/station analogue of handlePMedianMapInputsChange immediately
  // above. Watches addedMines/addedStations for a create/move the same way,
  // registering the SAME pendingEstimateWatches list (it's already
  // model-agnostic, id-scoped) — reportEstimatedLaneCostWatches (below)
  // resolves it against laneCostOverrides instead of distanceOverrides.
  function handleTransportMapInputsChange(next: TransportMapInputs) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    if (currentScenario) {
      const scenarioId = currentScenario.id;
      const watched = [
        ...detectMapWatches(addedMinesFromInputs(localInputs), next.addedMines),
        ...detectMapWatches(addedStationsFromInputs(localInputs), next.addedStations),
      ];
      if (watched.length > 0) {
        setPendingEstimateWatches(prev => [...prev, ...watched.map(w => ({ scenarioId, id: w.id, displayCode: w.displayCode }))]);
      }
    }
    setLocalInputs(next);
  }

  // T7 (Bundle 2) — InputMapTab's "twoEchelon" mode onInputsChange, the
  // refinery/customer analogue of handlePMedianMapInputsChange/
  // handleTransportMapInputsChange above. Watches addedRefineries/
  // addedCustomers for a create/move the same way — the mine is never
  // watched, since it can't be created/moved at all (it's never in either
  // array — see InputMapTab.tsx's own `mine` prop comment).
  function handleTwoEchelonMapInputsChange(next: TwoEchelonMapInputs) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    if (currentScenario) {
      const scenarioId = currentScenario.id;
      const watched = [
        ...detectMapWatches(mapAddedRefineriesFromInputs(localInputs), next.addedRefineries),
        ...detectMapWatches(mapAddedCustomersFromInputs(localInputs), next.addedCustomers),
      ];
      if (watched.length > 0) {
        setPendingEstimateWatches(prev => [...prev, ...watched.map(w => ({ scenarioId, id: w.id, displayCode: w.displayCode }))]);
      }
    }
    setLocalInputs(next);
  }

  // jade-T15.5 — InputMapTab's "jade" mode onInputsChange, the plant/
  // warehouse/customer analogue of the three handlers above. Watches
  // addedPlants/addedWarehouses/addedCustomers for a create/move the same
  // way — a plant's distances (plant->warehouse) are estimated by the same
  // backend normalizer (T12) as everything else, so it's watched too,
  // unlike two-echelon-gold-au's fixed mine (never watched — it can't be
  // created/moved).
  function handleJadeMapInputsChange(next: JadeMapInputs) {
    // chen-bands-units, Task 14 Step 4 (history action matrix) — ordinary
    // input editing is unreachable while an older result is displayed. The
    // whole-input PATCH is already blocked at the save/solve call sites, so
    // this is defence in depth: it stops a stale edit being written into
    // `localInputs` at all, which would otherwise survive a step back to the
    // latest entry and silently become part of the next save.
    if (isBrowsingHistoryNow) return;
    if (currentScenario) {
      const scenarioId = currentScenario.id;
      const watched = [
        ...detectMapWatches(addedPlantsFromInputs(localInputs), next.addedPlants),
        ...detectMapWatches(mapAddedWarehousesFromInputs(localInputs), next.addedWarehouses),
        ...detectMapWatches(jadeAddedCustomersFromInputs(localInputs), next.addedCustomers),
      ];
      if (watched.length > 0) {
        setPendingEstimateWatches(prev => [...prev, ...watched.map(w => ({ scenarioId, id: w.id, displayCode: w.displayCode }))]);
      }
    }
    setLocalInputs(next);
  }

  // Post-Save precheck toast (Input Map, Task 4). Called from
  // handleSaveInputs's onSuccess, after that handler's own existing
  // getPrecheckScenarioQueryKey invalidation — awaits a FRESH fetch of the
  // precheck result rather than trusting whatever's still in the query
  // cache from before the save, since a same-tick read of a stale closure
  // would silently show a pre-save (possibly incomplete) picture.
  async function reportPendingPrecheckWatches(scenarioId: number) {
    const relevant = pendingPrecheckWatches.filter(w => w.scenarioId === scenarioId);
    if (relevant.length === 0) return;
    await queryClient.invalidateQueries({ queryKey: getPrecheckScenarioQueryKey(scenarioId) });
    const fresh = await queryClient.fetchQuery({
      queryKey: getPrecheckScenarioQueryKey(scenarioId),
      queryFn: () => precheckScenario(scenarioId),
    });
    for (const watch of relevant) {
      const missing = missingCountFor(watch.kind, fresh.errors, watch.id);
      // Both p-median-us's "distances" and transport-coal's "laneCosts"
      // sidebar entries exist in inputEntriesForModel(modelId) for their
      // OWN model only — this lookup naturally resolves to whichever one
      // this model actually has, no per-kind branching needed.
      const targetEntityId = watch.kind === "mines" || watch.kind === "stations" ? "laneCosts" : "distances";
      const label = inputEntriesForModel(modelId).find(e => e.id === "distances" || e.id === "laneCosts")?.label ?? "Distances";
      if (missing > 0) {
        toast({
          description: `${watch.id}: missing ${missing} distance${missing === 1 ? "" : "s"} — see ${label}.`,
          action: (
            <ToastAction
              altText={`Go to ${label}`}
              onClick={() => {
                setFocusEntityId(watch.id);
                openTab("input", { id: targetEntityId, label });
              }}
            >
              {label}
            </ToastAction>
          ),
        });
      }
    }
    setPendingPrecheckWatches(prev => prev.filter(w => w.scenarioId !== scenarioId));
  }

  // T8 — post-Save "N distances estimated" toast for entities created/moved
  // via the Input Map (see pendingEstimateWatches's own comment on why this
  // is a separate mechanism from reportPendingPrecheckWatches above).
  // Synchronous (unlike reportPendingPrecheckWatches — no fresh fetch
  // needed): both the pre- and post-save distanceOverrides arrays are
  // already in hand from handleSaveInputs's onSuccess.
  function reportEstimatedDistanceWatches(
    scenarioId: number,
    preSaveOverrides: DistanceOverride[],
    postSaveOverrides: DistanceOverride[],
  ) {
    const relevant = pendingEstimateWatches.filter(w => w.scenarioId === scenarioId);
    if (relevant.length === 0) return;
    const preEstimatedKeys = new Set(preSaveOverrides.filter(o => o.estimated).map(o => `${o.fromId}|${o.toId}`));
    for (const watch of relevant) {
      const newlyEstimated = postSaveOverrides.filter(
        o => o.estimated && (o.fromId === watch.id || o.toId === watch.id) && !preEstimatedKeys.has(`${o.fromId}|${o.toId}`),
      ).length;
      if (newlyEstimated > 0) {
        toast({
          description: `${newlyEstimated} distance${newlyEstimated === 1 ? "" : "s"} estimated for ${watch.displayCode} — review.`,
          action: (
            <ToastAction
              altText="Go to Distances"
              onClick={() => {
                setFocusEntityId(watch.id);
                openTab("input", { id: "distances", label: "Distances" });
              }}
            >
              Distances
            </ToastAction>
          ),
        });
      }
    }
    setPendingEstimateWatches(prev => prev.filter(w => w.scenarioId !== scenarioId));
  }

  // T6 (Bundle 2) — transport-coal analogue of reportEstimatedDistanceWatches
  // immediately above, for its own "lane costs" vocabulary. Kept as its own
  // function (not a generalized merge of the two) — same "close mirror, not
  // shared abstraction" convention this file already applies to
  // transport-coal's network-edit machinery (see
  // deleteAddedTransportEntityAndOverrides's own comment). Typed
  // structurally rather than against LaneCostsTab.tsx's own exported
  // LaneCostOverride (which doesn't declare `estimated` — a pre-existing
  // gap in that component, out of this task's file list) — the real JSON
  // objects flowing through `inputs.laneCostOverrides` DO carry it
  // (laneCostOverrideSchema.estimated), this just widens the type enough to
  // read it here without touching that file.
  function reportEstimatedLaneCostWatches(
    scenarioId: number,
    preSaveOverrides: { fromId: string; toId: string; estimated?: boolean }[],
    postSaveOverrides: { fromId: string; toId: string; estimated?: boolean }[],
  ) {
    const relevant = pendingEstimateWatches.filter(w => w.scenarioId === scenarioId);
    if (relevant.length === 0) return;
    const preEstimatedKeys = new Set(preSaveOverrides.filter(o => o.estimated).map(o => `${o.fromId}|${o.toId}`));
    for (const watch of relevant) {
      const newlyEstimated = postSaveOverrides.filter(
        o => o.estimated && (o.fromId === watch.id || o.toId === watch.id) && !preEstimatedKeys.has(`${o.fromId}|${o.toId}`),
      ).length;
      if (newlyEstimated > 0) {
        toast({
          description: `${newlyEstimated} lane cost${newlyEstimated === 1 ? "" : "s"} estimated for ${watch.displayCode} — review.`,
          action: (
            <ToastAction
              altText="Go to Lane costs"
              onClick={() => {
                setFocusEntityId(watch.id);
                openTab("input", { id: "laneCosts", label: "Lane costs" });
              }}
            >
              Lane costs
            </ToastAction>
          ),
        });
      }
    }
    setPendingEstimateWatches(prev => prev.filter(w => w.scenarioId !== scenarioId));
  }

  function handleSelectScenario(id: number) {
    navigate(`?scenario=${id}`);
  }

  // A4.1 — sidebar scenario operations: create, rename, clone, delete,
  // reset-to-baseline. Create/clone/delete all replicate Studio.tsx's
  // documented cache-write-before-navigate fix (CLAUDE.md, "post-migration
  // bug audit," Task 2 finding): `queryClient.setQueryData` writes the
  // mutation's own response into the scenarios-list cache SYNCHRONOUSLY,
  // strictly BEFORE `navigate(...)`, so the destination renders against
  // fresh data instead of racing `invalidateQueries`' async refetch (which
  // is moved to strictly after navigate, as a non-blocking background
  // refresh). Do not reorder these — see Studio.tsx's handleClone/
  // handleDelete/handleCreateConfirm for the original fix and the bug it
  // replaced.
  const createScenario = useCreateScenario();
  const cloneScenario = useCloneScenario();
  const deleteScenario = useDeleteScenario();

  // SM-7 (D3) — a Super Model entity delete waits for this confirmation,
  // which states how many referencing rows go with it.
  const [superImportOpen, setSuperImportOpen] = useState(false);
  const [superRoadOpen, setSuperRoadOpen] = useState(false);
  const [superFitKey, setSuperFitKey] = useState(0);
  const superIsEmpty = modelId === "super-model" && superTablesEmpty(localInputs);
  // WQF-C2 — Save renders beside Filter instead of in the toolbar row. Never when no table is mounted:
  // no scenario (first-run CTA), no draft yet, or an empty super network (SuperReadinessPanel replaces the table).
  const saveBesideFilter =
    showToolbarSave &&
    currentScenario != null &&
    localInputs != null &&
    !superIsEmpty &&
    activeView != null &&
    (SAVE_BESIDE_FILTER_TABS[modelId] ?? []).includes(activeView.entity);
  // Replace overwrites the PERSISTED scenario, so the overwrite confirmation is decided from the saved inputs, never unsaved local edits.
  const superSavedIsEmpty = superTablesEmpty(currentScenario?.inputs as Record<string, unknown> | undefined);
  async function handleSuperExport(format: SuperFileFormat) {
    if (!currentScenario) return;
    try {
      await downloadSuperFile(`super-model-network-${currentScenario.id}`, format, await exportScenarioNetwork(currentScenario.id, { format: "json" }));
    } catch (err) {
      toast({ title: "Export failed", description: describeWriteError(err, "Could not export the network."), variant: "destructive" });
    }
  }
  const [superDeleteTarget, setSuperDeleteTarget] = useState<{ table: "products" | "plants" | "warehouses" | "customers"; id: string } | null>(null);
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [newScenarioName, setNewScenarioName] = useState("");

  function handleCreateScenario() {
    setNewScenarioName(`Scenario ${(scenarios?.length ?? 0) + 1}`);
    setShowCreateDialog(true);
  }

  function handleCreateConfirm() {
    const name = newScenarioName.trim() || `Scenario ${(scenarios?.length ?? 0) + 1}`;
    createScenario.mutate(
      { data: { name, modelId, inputs: defaultInputsForModel(modelId) } },
      {
        onSuccess: created => {
          setShowCreateDialog(false);
          queryClient.setQueryData<Scenario[]>(getListScenariosQueryKey({ modelId }), prev =>
            prev ? [...prev, created] : [created],
          );
          navigate(`?scenario=${created.id}`);
          queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
        },
        onError: err => {
          toast({
            title: "Couldn't create the scenario",
            description: describeWriteError(err),
            variant: "destructive",
          });
        },
      },
    );
  }

  function handleCloneScenario(id: number) {
    cloneScenario.mutate(
      { scenarioId: id },
      {
        onSuccess: cloned => {
          queryClient.setQueryData<Scenario[]>(getListScenariosQueryKey({ modelId }), prev =>
            prev ? [...prev, cloned] : [cloned],
          );
          navigate(`?scenario=${cloned.id}`);
          queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
        },
        onError: err => {
          toast({
            title: "Couldn't duplicate the scenario",
            description: describeWriteError(err),
            variant: "destructive",
          });
        },
      },
    );
  }

  function handleDeleteScenario(id: number) {
    deleteScenario.mutate(
      { scenarioId: id },
      {
        onSuccess: () => {
          queryClient.setQueryData<Scenario[]>(getListScenariosQueryKey({ modelId }), prev =>
            prev ? prev.filter(s => s.id !== id) : prev,
          );
          if (id === currentScenario?.id) {
            const remaining = (scenarios ?? []).filter(s => s.id !== id);
            if (remaining.length > 0) {
              navigate(`?scenario=${remaining[0].id}`);
            } else {
              navigate(chapterPath);
            }
          }
          // Purge the deleted scenario's per-id cache so a lingering
          // ?scenario=<deletedId> (or a stale scenarioFromApi read) can't
          // resurrect it as a truthy currentScenario — the delete-all-then-
          // reopen path that otherwise hid the "create your first scenario"
          // CTA behind a phantom scenario.
          queryClient.removeQueries({ queryKey: getGetScenarioQueryKey(id) });
          queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
        },
        onError: err => {
          toast({
            title: "Couldn't delete the scenario",
            description: describeWriteError(err),
            variant: "destructive",
          });
        },
      },
    );
  }

  // Rename — resolved design nuance (see task-9-brief.md): SidebarTree lists
  // EVERY scenario, not just the active one, so a sibling row's rename
  // cannot defer to the active scenario's input-editing Save button (that
  // button is scoped to `localInputs`, which has no meaning for a scenario
  // that isn't currently open). Rename fires its own immediate,
  // isolated `{name}`-only PATCH via useUpdateScenario — independent of
  // A1.1/A1.2's manual-Save-toolbar flow, and it deliberately never touches
  // `localInputs`/`savedInputsRef` (even when renaming the ACTIVE scenario)
  // so an in-progress unsaved input edit is never disturbed by a rename.
  function handleRenameScenario(id: number, name: string) {
    updateScenario.mutate(
      { scenarioId: id, data: { name } },
      {
        onSuccess: updated => {
          queryClient.setQueryData<Scenario[]>(getListScenariosQueryKey({ modelId }), prev =>
            prev ? prev.map(s => (s.id === id ? updated : s)) : prev,
          );
          queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
          queryClient.invalidateQueries({ queryKey: getGetScenarioQueryKey(id) });
        },
        onError: err => {
          toast({
            title: "Couldn't rename the scenario",
            description: describeWriteError(err),
            variant: "destructive",
          });
        },
      },
    );
  }

  // A2.1 — Run Optimizer / Solve dialog. Solve is async (G3.1): POST /solve
  // enqueues a job and returns {jobId} immediately; useGetSolveJob below
  // polls it until it leaves queued/running — same mechanics as
  // Studio.tsx's handleSolve/pollingJobId, replicated here rather than
  // reinvented.
  const solveScenario = useSolveScenario();
  const [solveDialogOpen, setSolveDialogOpen] = useState(false);
  // SCU-1.6 (spec B1.5) — the sidebar opens EXPANDED on every model-page
  // mount (App.tsx keys each chapter <Route> by path, so a model switch
  // remounts Workspace and resets this) and collapses when Run Optimizer
  // opens the solve dialog. Not persisted.
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [watbotOpen, setWatBotOpen] = useState(false);
  const [watbotHistoryOpen, setWatBotHistoryOpen] = useState(false);
  const watbot = useWatBotConversation(modelId);
  const [historyError, setHistoryError] = useState<string | null>(null);
  // Bumped by every pick/new/ask: a slow history fetch that resolves after one of them must not load over it.
  const pickGen = useRef(0);
  const { data: watbotStatus } = useGetWatBotStatus({ query: { queryKey: getGetWatBotStatusQueryKey(), refetchInterval: 60_000 } });
  // WatBot D11 — below 1280px the panel takes the sidebar's room: collapse it to the icon rail.
  const watbotButtonRef = useRef<HTMLButtonElement>(null);
  const closeWatBot = () => { setWatBotOpen(false); watbotButtonRef.current?.focus(); };
  const openWatBot = () => {
    setWatBotOpen((o) => !o);
    if (!watbotOpen && window.matchMedia?.("(max-width: 1279px)")?.matches) setSidebarCollapsed(true);
  };
  const [solvePhase, setSolvePhase] = useState<SolvePhase>("idle");
  const [solveError, setSolveError] = useState<string | null>(null);
  const [pollingJobId, setPollingJobId] = useState<number | null>(null);

  // CH4UX-6 — synchronous single-entry lock. `solvePhase` is the user-visible
  // guard; this ref is the one that actually holds within a single tick.
  // Cleared in exactly two places: `resetSolveState()` (which every dismissal
  // and reopen routes through) and the solve-success branch of the poll
  // effect, which sets the phase to "idle" directly rather than calling the
  // reset helper. Deliberately NOT cleared when the job fails — the failure
  // card is still up and Close/Adjust own that transition.
  const solveInFlightRef = useRef(false);

  // jade-INT (#8, spec §9) — a persisted mirror of the last polled solve-job
  // snapshot, threaded into the live solve clock — which CH4UX-6 moved from
  // the dialog onto SolveProgressOverlay. Needed because useGetSolveJob's
  // cached `data` disappears the instant `pollingJobId` resets to null (a
  // DIFFERENT queryKey, never fetched) — which happens on BOTH success and
  // failure, including the failure case where the surface is required to
  // keep showing the frozen total (spec §9; that surface is now the
  // overlay's error card).
  const [lastJobSnapshot, setLastJobSnapshot] = useState<SolveJob | null>(null);

  // CH4UX-6 — ONE reset list. `openSolveDialog` used to own it inline; the
  // overlay's two callbacks now reuse it, so a failed job's terminal
  // `lastJobSnapshot` can never leak into the next run's clock (which would
  // show the PREVIOUS job's frozen total until the first poll landed).
  function resetSolveState() {
    setSolveError(null);
    setSolvePhase("idle");
    setLastJobSnapshot(null);
    setPollingJobId(null);
    solveInFlightRef.current = false;
  }

  // Used by the overlay's "Adjust & re-solve": deliberately UNGUARDED,
  // because it is invoked from `phase === "failed"` and a guard on
  // `phase !== "idle"` would block exactly the case it exists for.
  function reopenSolveDialog() {
    resetSolveState();
    setSolveDialogOpen(true);
  }

  function openSolveDialog() {
    // Guarded: reopening the dialog resets the phase to "idle", so a keyboard
    // Enter reaching the header Run button mid-job would otherwise cancel the
    // in-flight guard and permit a second enqueue.
    if (solvePhase !== "idle") return;
    // SCU-1.6 — give the solve flow the width; the hamburger reopens it.
    setSidebarCollapsed(true);
    reopenSolveDialog();
  }

  // CH4UX-6 review (Finding 2) — THE enqueue path. Both callers route
  // through here (`handleSolve`'s runSolve, and `handleSaveAsScenario`'s
  // solve-the-clone step), so there is exactly ONE place that raises the
  // in-flight lock, the visible phase, and the failure surface.
  //
  // Before this, `handleSaveAsScenario` called `solveScenario.mutate` +
  // `setPollingJobId` directly, touching neither `solveInFlightRef` nor
  // `solvePhase`. Two consequences, the first NEW with CH4UX-6: that solve
  // ran with no overlay at all, yet if the job failed the poll effect still
  // set phase "failed" — so a modal error card appeared with no preceding
  // running state, and its "Adjust & re-solve" opened the Solve dialog for a
  // scenario the student had never opened a dialog for. Second (pre-existing):
  // the header Run button stayed enabled for the duration, so a second
  // enqueue could orphan the first job's poll.
  function enqueueSolve(scenarioId: number) {
    solveInFlightRef.current = true;
    setSolveError(null);
    // whole-branch review, M3 — `handleSaveAsScenario` calls this function
    // directly, bypassing `resetSolveState()`. Without clearing the previous
    // job's frozen snapshot here too, the overlay's clock shows the PRIOR
    // job's terminal elapsed time under "Solving…" for about one poll
    // round-trip, until the first poll for the NEW job overwrites it.
    setLastJobSnapshot(null);
    setSolvePhase("solving");
    solveScenario.mutate(
      { scenarioId },
      {
        onSuccess: job => setPollingJobId(job.jobId),
        onError: err => {
          // SEC-3 — 409 means this scenario already has a solve in flight (e.g.
          // started before a reload); its body carries that job's id, so attach
          // to it exactly like a fresh enqueue. Duck-typed: ApiError is not
          // exported (see lib/describeWriteError.ts).
          const conflict = err as { status?: unknown; data?: { jobId?: unknown } | null };
          if (conflict.status === 409 && typeof conflict.data?.jobId === "number") {
            setPollingJobId(conflict.data.jobId);
            return;
          }
          const message = describeWriteError(err, "Could not enqueue the solve. Try again.");
          // Lock deliberately still held — the failure card is up, and
          // Close/Adjust (`resetSolveState`) own that release.
          setSolvePhase("failed");
          setSolveError(message);
          toast({
            title: "Solve failed to start",
            description: message,
            variant: "destructive",
          });
        },
      },
    );
  }

  // CRITICAL — save-before-solve (CLAUDE.md's documented Round-2 bug):
  // POST /scenarios/:id/solve carries no body — it solves whatever is
  // ALREADY PERSISTED on the scenario row ("DB row is the source of truth").
  // Studio.tsx's handleSolve used to fire directly against that stale saved
  // value, silently discarding any dirty (unsaved) localConfig edit — e.g.
  // dragging a slider in this dialog or the Optimization Parameters tab,
  // then clicking Solve, solved the OLD value with zero indication anything
  // was wrong. Fix (now the standing pattern): if localInputs is dirty, save
  // it first and wait for that save to succeed, THEN enqueue the solve.
  // Never let this dialog become a second place where that bug can recur.
  function handleSolve() {
    // chen-bands-units, Part A (eighth-review #3) — `Run Optimizer` is
    // disabled at an older history index (the button itself, below), but
    // `handleSolve` ALSO rejects a historical position defensively, so
    // neither this save-before-solve branch nor the direct-solve branch can
    // ever run there even if invoked programmatically.
    // CH4UX-6 — THIS path is guarded in four layers, not just by the one
    // button that calls it: the header button's `disabled`, `openSolveDialog`'s
    // own guard, the modal overlay, and the check below — each alone has a
    // hole. `solveInFlightRef` is checked FIRST because it is the only one of
    // the four that holds within a single synchronous tick.
    //
    // CH4UX-6 review (Finding 2) — scoped to THIS path deliberately: the
    // shared `enqueueSolve` has a SECOND caller, `handleSaveAsScenario`, which
    // does not re-run this guard. That caller cannot RE-ENTER `enqueueSolve`
    // while one of its own calls is in flight, because `enqueueSolve` raises
    // the same modal overlay, which covers the button that reaches it — but
    // that overlay only appears after `createScenario`'s `onSuccess`, so two
    // rapid clicks on the save-as-scenario button still produce two `create`
    // calls and therefore two `enqueueSolve` calls, the second overwriting
    // `pollingJobId`. That double-submit hole is pre-existing and out of
    // scope here. Do not read this comment as "the enqueue helper is
    // single-entry" — it is not; the guard lives here.
    if (
      // QFX-3 — shared blocked reason (objective hint OR super readiness).
      solveBlockedReason != null ||
      !currentScenario ||
      isBrowsingHistoryNow ||
      solveInFlightRef.current ||
      solvePhase !== "idle"
    ) return;
    solveInFlightRef.current = true;
    setSolveError(null);
    // CH4UX-6 — the dialog hands off to SolveProgressOverlay immediately;
    // every progress/error surface now lives there.
    setSolveDialogOpen(false);
    const scenarioId = currentScenario.id;

    track("solve triggered", { scenario_id: currentScenario.id, model_id: modelId });
    if (currentScenario.stale) {
      track("scenario stale resolved", { scenario_id: currentScenario.id, model_id: modelId });
    }

    const runSolve = () => enqueueSolve(scenarioId);

    if (ordinaryDirty && localInputs) {
      setSolvePhase("saving");
      // chen-bands-units, Part A (ninth-review #2) — this is the SECOND
      // whole-input writer `buildWholeInputPayload()` exists for: without
      // it, this branch would persist `localInputs`' stale `distanceBands`
      // over the active lens. A lens-only-dirty Run does NOT reach this
      // branch at all (ordinaryDirty is false) — it enqueues the solve
      // directly, with no whole-input PATCH, deliberately leaving the lens
      // dirty (bands never reach the solver, so nothing needs saving first).
      const inputs = buildWholeInputPayload();
      updateScenario.mutate(
        { scenarioId, data: { inputs } },
        {
          // CH4O-P1 — adopt the RESPONSE inputs, exactly as
          // `saveWholeInputsAsync` does (:2089), NEVER the pre-send `inputs`.
          // The response is the persisted row, which can differ from the
          // request (CH4OS: a positive floor with no objective is stored
          // as "min_distance" server-side), and `isDirty` is a
          // JSON.stringify comparison — so adopting the request would leave
          // the draft permanently "Unsaved changes".
          // DU-4.R1 — local writes guarded against a scenario switch; the
          // solve still enqueues for the captured id (the overlay is already
          // up, skipping would strand it).
          onSuccess: updated => {
            if (liveScenarioIdRef.current === scenarioId) {
              setLocalInputs(updated.inputs);
              savedInputsRef.current = updated.inputs;
              savedBandLensRef.current = distanceBandsFromInputs(updated.inputs);
              savedInboundBandLensRef.current = inboundBandsFromInputs(updated.inputs);
            }
            queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
            queryClient.invalidateQueries({ queryKey: getGetScenarioQueryKey(scenarioId) });
            runSolve();
          },
          // A save failing (e.g. a rejected input) used to fail completely
          // silently in Studio.tsx before that was fixed — Solve just quietly
          // did nothing. Surface it the same way here.
          onError: err => {
            const message = describeWriteError(err, "The scenario was not solved — fix the invalid input and try again.");
            setSolvePhase("failed");
            setSolveError(message);
            toast({
              title: "Couldn't save your changes",
              description: message,
              variant: "destructive",
            });
          },
        },
      );
    } else {
      runSolve();
    }
  }

  // CH4UX-6 review (Finding 1) — `isError` is NOT optional bookkeeping here.
  // `refetchInterval` below returns `false` whenever `query.state.data?.status`
  // is undefined, which is exactly what a failed or 404'd poll produces: the
  // polling STOPS SILENTLY. Before CH4UX-6 that was a soft annoyance (the
  // dialog still had a Close button); CH4UX-6 removed both escape hatches —
  // the dialog's Close, and `openSolveDialog`'s old unconditional phase reset
  // (now guarded, with the header button disabled) — so an unobserved poll
  // error would strand the student at phase "solving" behind a modal with no
  // Close and a prevented Escape. Page reload only. Hence the branch at the
  // top of the poll effect below.
  const { data: jobStatus, isError: jobPollFailed } = useGetSolveJob(currentScenario?.id!, pollingJobId!, {
    query: {
      enabled: !!currentScenario && !!pollingJobId,
      queryKey: getGetSolveJobQueryKey(currentScenario?.id!, pollingJobId!),
      refetchInterval: query => {
        const status = query.state.data?.status;
        return status === "queued" || status === "running" ? 800 : false;
      },
    },
  });

  // jade-INT (#8, spec §9) — mirror every poll tick into a state that
  // survives `pollingJobId` resetting to null (see `lastJobSnapshot`'s own
  // comment above for why useGetSolveJob's own `data` can't be trusted past
  // that point), so SolveDialog's live clock keeps its queuedAt/startedAt/
  // finishedAt/status even once polling stops (terminal success — the
  // dialog closes anyway — or terminal failure — the dialog stays open and
  // must keep showing the frozen total).
  useEffect(() => {
    if (jobStatus) setLastJobSnapshot(jobStatus);
  }, [jobStatus]);

  useEffect(() => {
    // CH4UX-6 review (Finding 1) — checked BEFORE the status branches,
    // because a poll error is precisely the case where `jobStatus` is
    // undefined and the `!jobStatus` guard below would return early, leaving
    // the phase pinned at "solving" with polling already stopped. Routed onto
    // the overlay's EXISTING failure surface rather than a new one: the error
    // card's Close and Adjust are the two release sites for
    // `solveInFlightRef`, so this turns an unrecoverable modal lock into a
    // dismissible failure. Clearing `pollingJobId` also changes the query key,
    // so `jobPollFailed` reads false on the next render — no re-entry.
    if (jobPollFailed) {
      setSolvePhase("failed");
      setSolveError("Lost contact with the solve job. Reload to see whether it finished.");
      setPollingJobId(null);
      return;
    }
    if (!jobStatus || !currentScenario) return;
    if (jobStatus.status === "succeeded") {
      // jade-INT (#8, spec §9 R-plan-3) — retain this job's derived
      // SolveTiming BEFORE resetting pollingJobId/invalidating queries: the
      // append effect that will eventually create the new ResultHistoryEntry
      // for this result runs on a LATER render (once the refetch below
      // lands), by which point jobStatus/pollingJobId may already be gone.
      if (pollingJobId != null) {
        // chen-bands-units, Task 14 Step 7 — retained UNCONDITIONALLY
        // (independently of whether the timestamps below resolve into a
        // usable SolveTiming), per decision 1g.
        retainedRunIdRef.current = { scenarioId: currentScenario.id, jobId: pollingJobId };
        const queuedMs = jobStatus.queuedAt ? new Date(jobStatus.queuedAt).getTime() : null;
        const startedMs = jobStatus.startedAt ? new Date(jobStatus.startedAt).getTime() : null;
        const finishedMs = jobStatus.finishedAt ? new Date(jobStatus.finishedAt).getTime() : null;
        if (queuedMs != null && finishedMs != null) {
          const activeStartMs = startedMs ?? queuedMs;
          retainedTimingRef.current = {
            scenarioId: currentScenario.id,
            jobId: pollingJobId,
            timing: {
              totalSec: (finishedMs - queuedMs) / 1000,
              queuedSec: (activeStartMs - queuedMs) / 1000,
              activeSec: (finishedMs - activeStartMs) / 1000,
            },
          };
        }
      }
      setSolvePhase("idle");
      // CH4UX-6 — the one release site the reset helper does not cover: this
      // branch sets the phase directly (it also opens the Output Map tab and
      // invalidates queries) rather than routing through resetSolveState().
      solveInFlightRef.current = false;
      setPollingJobId(null);
      setSolveDialogOpen(false);
      openTab("output", OUTPUT_MAP_ENTRY);
      queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
      queryClient.invalidateQueries({ queryKey: getGetScenarioQueryKey(currentScenario.id) });
    } else if (jobStatus.status === "failed") {
      // A9 (SCND correctness, §2.11/A5) — prefer the permanent `errorMessage`
      // over the DEPRECATED transitional `error` alias; both are
      // server-owned safe messages (never a raw diagnostic), so falling back
      // to `error` when `errorMessage` is absent (older API builds, or a
      // pre-A5 historical row) is safe and keeps this reading correctly
      // either way. CH4UX-6 — `errorCode` is no longer tracked in state: the
      // overlay's Adjust/Close actions are unconditional, so nothing derives
      // UI from the code any more (and the message was never parsed).
      const message = jobStatus.errorMessage ?? jobStatus.error ?? "The solver did not complete. Try again.";
      setSolvePhase("failed");
      setSolveError(message);
      setPollingJobId(null);
      toast({
        title: "Solve failed",
        description: message,
        variant: "destructive",
      });
    }
  }, [jobStatus, jobPollFailed, currentScenario?.id, queryClient]);

  // Task 7 (C5.1) — "Save as scenario" from a history entry (DD-7). Creates a
  // NEW scenario from the CURRENTLY-VIEWED history entry's inputs (not
  // necessarily the scenario's latest saved inputs — the whole point of the
  // stepper is to let a student land on an earlier entry first), then
  // triggers a solve on it. Reuses the exact same createScenario/
  // solveScenario mutation hooks and cache-write-before-navigate pattern as
  // handleCreateConfirm/handleSolve above — no new API surface, no
  // mutateAsync (this codebase's established style is .mutate + onSuccess/
  // onError callbacks, see handleCreateConfirm and handleSolve's runSolve).
  // A freshly-created scenario's inputs are exactly the entry's inputs, so
  // it's never dirty — safe to go straight to `enqueueSolve` without
  // handleSolve's save-before-solve branch (which is the only thing this
  // path skips; the solve lifecycle itself is shared — see Finding 2).
  function handleSaveAsScenario() {
    const entry = resultHistoryState.items[resultHistoryState.index];
    if (!entry) return;
    const name = `${currentScenario?.name ?? "Scenario"} (saved run)`;
    // chen-bands-units, Part A (eighth-review #3) — "clone what I am
    // looking at": the active DRAFT lens, not the entry's own (possibly
    // stale) stored bands, since a student may be looking at a live unsaved
    // band edit on top of this historical entry's other inputs. Draft
    // rather than saved lens deliberately — the clone is a brand-new
    // scenario, so persisting an unsaved lens edit here is harmless.
    const { inboundDistanceBands: _entryInbound, ...entryRest } = entry.inputs as Record<string, unknown>;
    const inputs = { ...entryRest, distanceBands: activeBandLens, ...(activeInboundBandLens ? { inboundDistanceBands: activeInboundBandLens } : {}) };
    createScenario.mutate(
      { data: { name, modelId, inputs } },
      {
        onSuccess: created => {
          queryClient.setQueryData<Scenario[]>(getListScenariosQueryKey({ modelId }), prev =>
            prev ? [...prev, created] : [created],
          );
          navigate(`?scenario=${created.id}`);
          queryClient.invalidateQueries({ queryKey: getListScenariosQueryKey() });
          // CH4UX-6 review (Finding 2) — routed through the shared
          // `enqueueSolve` instead of calling `solveScenario.mutate` +
          // `setPollingJobId` inline, so this solve gets the SAME lifecycle
          // as the dialog's: the overlay shows "Solving…" while it runs, the
          // header Run button is disabled for the duration, and a failure
          // lands on an error card the student has actually seen a running
          // state precede.
          enqueueSolve(created.id);
        },
        onError: err => {
          toast({
            title: "Couldn't save as a new scenario",
            description: describeWriteError(err),
            variant: "destructive",
          });
        },
      },
    );
  }

  // WF-5 — the manifest's own `inputsSchema.required[]` is the authority for
  // which fields a scenario row of this model MUST have, and it is already
  // served on /api/models — verified against production: all nine Chapter 4
  // keys arrive intact. But the generated type is
  // `ModelInfoInputsSchema = { [key: string]: unknown }` (the OpenAPI schema
  // calls inputsSchema "opaque to this contract"), so this is a GUARDED read
  // that fails closed: an unreadable manifest renders no notice rather than a
  // scary one.
  const missingRequiredInputs = useMemo<string[]>(() => {
    if (!localInputs) return [];
    const req = (activeModelManifest?.inputsSchema as { required?: unknown } | undefined)?.required;
    if (!Array.isArray(req)) return [];
    const values = localInputs as Record<string, unknown>;
    return req.filter((k): k is string => {
      if (typeof k !== "string") return false;
      // By VALUE, not key presence: `in` treats a present-but-null key as
      // fine, and a required input whose value is null is just as unusable.
      // Written as a statement (not a chained `&&`/`||` expression) so
      // precedence can't quietly make the `k is string` predicate a lie.
      return values[k] === undefined || values[k] === null;
    });
  }, [activeModelManifest, localInputs]);

  // CH4UX-4 — ONE base prop object, consumed by two renders: the
  // Optimization Parameters tab itself and the Solve dialog's embedded copy.
  // Every expression below is moved verbatim from the tab's former inline
  // call site; none was rewritten. `step` is deliberately NOT here — it is
  // the one prop that legitimately differs between the two renders (see
  // below). `showBandEditor` is deliberately absent because the tab's call
  // site does not pass it either; adding it would be a behaviour change
  // smuggled in under a verbatim move. (SM-7 is the one exception:
  // `showBandEditor` is false for super-model, which has no distance bands.)
  const optimizationParamsBaseProps = localInputs && {
    modelId,
    p: pFromInputs(localInputs),
    gap: gapFromInputs(localInputs),
    timeLimitSec: timeLimitSecFromInputs(localInputs),
    distanceBands: activeBandLens,
    showBandEditor: modelId !== "super-model",
    capacityFactor: capacityFactorFromInputs(localInputs),
    singleSource: singleSourceFromInputs(localInputs),
    capacityInactive: capacityInactiveFromInputs(localInputs),
    bomRatio: bomRatioFromInputs(localInputs),
    canonicalUnit,
    // CH4UX-4 — kept on ONE line (not wrapped as brief-drafted): the
    // MIG-8 regression test greps this exact source text for the
    // max-coverage-us cap and would otherwise stop matching this
    // occurrence if it were split across lines.
    pMax: modelId === "super-model" ? (Array.isArray(localInputs.warehouses) ? (localInputs.warehouses as { status?: string }[]).filter(w => w.status !== "inactive").length : 0) : modelId === "two-echelon-jade-us" ? jadeActiveWarehouseCount(dataset, localInputs) : modelId === "max-coverage-us" ? 26 : modelId === "delivery-teaching-us" ? 33 : undefined,
    // CH4OS — the student's objective (any floor) and its writer; the model line
    // and Solve gating both read `resolveMaxCoverageRun` (never a second copy).
    objective: modelId === "max-coverage-us" ? objectiveFromInputs(localInputs) : undefined,
    onObjectiveChange: handleObjectiveChange,
    highServiceDistMi:
      modelId === "max-coverage-us" ? optionalNumberFromInputs(localInputs, "highServiceDistMi") : undefined,
    maxDistMi:
      modelId === "max-coverage-us" ? optionalNumberFromInputs(localInputs, "maxDistMi") : undefined,
    avgServiceDistCapMi:
      modelId === "max-coverage-us" ? optionalNumberFromInputs(localInputs, "avgServiceDistCapMi") : undefined,
    // CH4O-5 — the coverage floor is now a student-authored input (and the
    // objective's discriminator), read with the same reader pattern as `gap`.
    coverageFloorDemand: modelId === "max-coverage-us" ? coverageFloorDemandFromInputs(localInputs) : undefined,
    onServiceDistanceChange: updateChenServiceDistance,
    // ch5-del-10 (carried through the CH4UX merge) — delivery-teaching-us's
    // Adjust Cost Table fields. These live in the SHARED base object, so both
    // the tab mount and the Solve dialog's embedded mount get them; dropping
    // them during conflict resolution would delete delivery's cost controls
    // with no test failure.
    costAdjustEnabled: modelId === "delivery-teaching-us" ? costAdjustEnabledFromInputs(localInputs) : undefined,
    distanceThreshold: modelId === "delivery-teaching-us" ? optionalNumberFromInputs(localInputs, "distanceThreshold") : undefined,
    costPerMile: modelId === "delivery-teaching-us" ? optionalNumberFromInputs(localInputs, "costPerMile") : undefined,
    costPerMileOver: modelId === "delivery-teaching-us" ? optionalNumberFromInputs(localInputs, "costPerMileOver") : undefined,
    onChange: handleOptimizationParamsChange,
    // WF-5 — in the shared base object so both the tab mount and the Solve
    // dialog's embedded mount surface the same notice.
    missingRequiredInputs,
  } satisfies OptimizationParametersTabProps | null;

  // The tab follows what the student is LOOKING AT.
  const optimizationTabProps: OptimizationParametersTabProps | null =
    optimizationParamsBaseProps && {
      ...optimizationParamsBaseProps,
      // QFX-3 — standalone tab ONLY (not the shared base): the dialog has its own Solve.
      showSolveButton: true,
      onSolve: handleSolve,
      solveDisabled: !currentScenario || isBrowsingHistoryNow || solvePhase !== "idle",
      solveBlockedReason,
      // DU-4.1 (Q5) — the inbound editor lives on this tab ONLY; the Solve dialog
      // configures the solve and inbound bands never reach the solver.
      ...(hasInboundBands(activeModelManifest?.inputsSchema as Record<string, unknown> | undefined) && {
        showInboundBandEditor: true,
        inboundDistanceBands: activeInboundBandLens ?? activeBandLens,
        inboundUsesFallback: activeInboundBandLens === null,
        inboundBandsLabel: bandLaneLabels(modelId).inbound,
        outboundBandsLabel: bandLaneLabels(modelId).outbound,
      }),
    };

  const solveDialogParamsProps: OptimizationParametersTabProps | null =
    optimizationParamsBaseProps && {
      ...optimizationParamsBaseProps,
      idPrefix: "solve-dialog-",
      testIdPrefix: "solve-dialog-",
    };

  function renderTabContent(): ReactNode {
    if (!activeView) return null;

    // T8 (Input Map v2) — Input Map tab. Every model now gets a real full-v2
    // map (T5/T6, Bundle 2, and T7 closing the last gap for
    // two-echelon-gold-au): effective-row refineries/mines/stations or
    // warehouses/customers (base dataset + overrides applied, unioned with
    // added rows) wired to their own onInputsChange so every map edit lands
    // in localInputs exactly like every other editable tab. Every mode below
    // (twoEchelon/transport/pmedian) has fully superseded the original
    // Phase 3.2 Task 4 click-to-place "legacy"/"placeholder" pin map — no
    // model routes to either anymore, so both were removed from
    // InputMapTab.tsx's mode union (cleanup pass) along with this file's own
    // now-unreferenced pinsForModel/placementOptionsForModel/handlePlacePoint.
    if (activeView.kind === "input" && activeView.entity === "input-map") {
      if (modelId === "super-model") {
        if (!localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
        return (
          <InputMapTab mode="super" inputs={localInputs as SuperInputsLike} fitKey={superFitKey} readOnly={isBrowsingHistoryNow}
            onInputsChange={next => { if (!isBrowsingHistoryNow) setLocalInputs(next); }}
            onRequestDelete={(table, id) => { if (!isBrowsingHistoryNow) setSuperDeleteTarget({ table, id }); }} />
        );
      }
      if (modelId === "two-echelon-gold-au") {
        if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
        return (
          <InputMapTab
            mode="twoEchelon"
            countryBounds={activeModelManifest?.countryBounds}
            mine={twoEchelonMapMine(dataset)}
            refineries={twoEchelonMapRefineries(dataset, localInputs)}
            // Two-echelon's customers share p-median-us's exact
            // customerOverrides/addedCustomers field names/shape — reused
            // directly rather than a pass-through wrapper (see
            // twoEchelonMapRefineries's own comment).
            customers={pmedianMapCustomers(dataset, localInputs)}
            inputs={twoEchelonMapInputsSlice(localInputs)}
            onInputsChange={handleTwoEchelonMapInputsChange}
            // R4 — Save moves into this tab's own Layers row for
            // two-echelon-gold-au too; saveInLayersRowTwoEchelon (below)
            // suppresses the shared toolbar Save exactly when this prop is
            // wired, so there is never a duplicate.
            // bands-save — the Layers-row Save is the ONLY Save on this tab
            // (the shared toolbar one is suppressed exactly when these props
            // are wired), so it must carry the SAME contract: `saveEnabled`
            // and `handleSaveClick` cover the lens-only case too, which
            // `isDirty`/`handleSaveInputs` (ordinaryDirty alone) did not.
            isDirty={saveEnabled}
            onSave={handleSaveClick}
            saving={saveIsPending}
            saveLabel={saveLabel}
          />
        );
      }
      if (modelId === "transport-coal") {
        if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
        return (
          <InputMapTab
            mode="transport"
            countryBounds={activeModelManifest?.countryBounds}
            mines={transportMapMines(dataset, localInputs)}
            stations={transportMapStations(dataset, localInputs)}
            inputs={transportMapInputsSlice(localInputs)}
            onInputsChange={handleTransportMapInputsChange}
            // R4 — Save moves into this tab's own Layers row for
            // transport-coal too; saveInLayersRowTransport (below)
            // suppresses the shared toolbar Save exactly when this prop is
            // wired, so there is never a duplicate.
            // bands-save — the Layers-row Save is the ONLY Save on this tab
            // (the shared toolbar one is suppressed exactly when these props
            // are wired), so it must carry the SAME contract: `saveEnabled`
            // and `handleSaveClick` cover the lens-only case too, which
            // `isDirty`/`handleSaveInputs` (ordinaryDirty alone) did not.
            isDirty={saveEnabled}
            onSave={handleSaveClick}
            saving={saveIsPending}
            saveLabel={saveLabel}
          />
        );
      }
      if (modelId === "two-echelon-jade-us") {
        if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
        return (
          <InputMapTab
            mode="jade"
            countryBounds={activeModelManifest?.countryBounds}
            products={dataset.products ?? []}
            plants={jadeMapPlants(dataset, localInputs)}
            warehouses={jadeMapWarehouses(dataset, localInputs)}
            customers={jadeMapCustomers(dataset, localInputs)}
            inputs={jadeMapInputsSlice(localInputs)}
            onInputsChange={handleJadeMapInputsChange}
            // R4 — Save moves into this tab's own Layers row for
            // two-echelon-jade-us too; saveInLayersRowJade (below)
            // suppresses the shared toolbar Save exactly when this prop is
            // wired, so there is never a duplicate.
            // bands-save — the Layers-row Save is the ONLY Save on this tab
            // (the shared toolbar one is suppressed exactly when these props
            // are wired), so it must carry the SAME contract: `saveEnabled`
            // and `handleSaveClick` cover the lens-only case too, which
            // `isDirty`/`handleSaveInputs` (ordinaryDirty alone) did not.
            isDirty={saveEnabled}
            onSave={handleSaveClick}
            saving={saveIsPending}
            saveLabel={saveLabel}
          />
        );
      }
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <InputMapTab
          mode="pmedian"
          countryBounds={activeModelManifest?.countryBounds}
          warehouses={pmedianMapWarehouses(dataset, localInputs)}
          customers={pmedianMapCustomers(dataset, localInputs)}
          inputs={pmedianMapInputsSlice(localInputs)}
          // ch5-edit-6 (§14.5) / SCU-1.5 — delivery-teaching-us's Input Map
          // keeps fixed geography (add/copy/move/delete stay refused —
          // InputMapTab.tsx's `fixedGeography` prop
          // suppresses every geometry-changing affordance at its own
          // render sites), but status and demand ARE editable now, so this
          // model routes through the same real `handlePMedianMapInputsChange`
          // every other "pmedian"-mode model uses — a status/demand edit
          // writes into `warehouseOverrides`/`customerOverrides` exactly
          // like the Warehouses/Customers tabs' own edits do (same
          // `localInputs` slice), and is picked up by isDirty/the shared
          // toolbar Save the same way. Previously this model got a
          // module-level no-op (`PMEDIAN_MAP_READONLY_NOOP`, deleted here)
          // instead of the real handler; §14.5 retires it rather than
          // re-scoping it, per that constant's own former comment — keeping
          // it around would let a future model get wired to it by
          // copy-paste and inherit the same silent-discard bug.
          onInputsChange={handlePMedianMapInputsChange}
          fixedGeography={modelId === "delivery-teaching-us"}
          // R4 — Save moves into this tab's own Layers row for p-median-us/
          // p-median-brazil; saveInLayersRow (below) suppresses the toolbar
          // Save exactly when this prop is wired, so there is never a
          // duplicate.
          // bands-save — the Layers-row Save is the ONLY Save on this tab
          // (the shared toolbar one is suppressed exactly when these props
          // are wired), so it must carry the SAME contract: `saveEnabled`
          // and `handleSaveClick` cover the lens-only case too, which
          // `isDirty`/`handleSaveInputs` (ordinaryDirty alone) did not.
          isDirty={saveEnabled}
          onSave={handleSaveClick}
          saving={saveIsPending}
          saveLabel={saveLabel}
          // T5 (Bundle 2, Step 1b) — p-median-brazil's manifest declares
          // demandEditable:false (textbook-fixed region demand); every other
          // model on this branch (only p-median-us today) defaults true.
          demandEditable={activeModelManifest?.capabilities?.demandEditable ?? true}
          // T9 (T8 wiring) — "pmedian" mode is shared by p-median-us AND
          // p-median-brazil, so an explicit modelId is needed to resolve
          // `capabilities.supportsAddedCustomerExclusion` for the added-
          // customer status control (brazil's own capability is false — see
          // InputMapTab.tsx's own comment on this prop).
          modelId={modelId}
        />
      );
    }

    // A5.1 — p-median-us's real Warehouses tab. two-echelon-gold-au's
    // Refineries tab reuses the SAME component below (entity="refineries")
    // rather than forking one — see WarehousesTab's own comment on why.
    // T5 (Bundle 2, Step 2b) — p-median-brazil joins p-median-us here too:
    // same WarehouseCandidate shape (T3's own GET /dataset entry), same
    // warehouseOverrides field, same T9 backend import/export gate — no
    // per-model divergence needed beyond the condition itself.
    // jade-T15.5 — two-echelon-jade-us joins too: its warehouseOverrideSchema
    // is {id,status} exactly (no capacity field — capacityMode="none",
    // already resolved generically by capacityModeFromInputs's default,
    // suppresses the Capacity column with zero change here).
    // C4.13 — max-coverage-us reuses the same WarehousesTab (its
    // warehouseOverrides is {id,status}; capacityMode="none" already
    // suppresses the Capacity column via capacityModeFromInputs).
    // ch5-edit-5 — delivery-teaching-us joins too (§14): its
    // warehouseOverrideSchema is {id,status} exactly (no capacity field —
    // capacityModes:[], capacityModeFromInputs's default already resolves
    // to "none"). UNLIKE every other model on this branch, it has no
    // addedWarehouses concept at all (no such field in deliveryInputsSchema,
    // no supportsAddedCustomerExclusion) — the spread below deliberately
    // omits addedWarehouses/onAddedWarehousesChange/onDeleteWarehouse for
    // it, since NOT wiring onAddedWarehousesChange is what hides
    // WarehousesTab's own "Added warehouses" section (see that component's
    // addedSection gate), rather than giving it an inert no-op.
    if (activeView.kind === "input" && activeView.entity === "warehouses" && (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "two-echelon-jade-us" || modelId === "max-coverage-us" || modelId === "delivery-teaching-us")) {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <WarehousesTab
          warehouses={dataset.warehouses}
          overrides={warehouseOverridesFromInputs(localInputs)}
          capacityMode={capacityModeFromInputs(localInputs)}
          onChange={next => {
            track("override edited", {
              scenario_id: currentScenario?.id,
              model_id: modelId,
              entity: "warehouses",
              field: overrideEditedField(warehouseOverridesFromInputs(localInputs), next),
            });
            updateInputsField("warehouseOverrides", next);
          }}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          {...(modelId !== "delivery-teaching-us"
            ? {
                addedWarehouses: addedWarehousesFromInputs(localInputs),
                onAddedWarehousesChange: (next: AddedWarehouse[]) => handleAddedArrayChange("warehouses", "addedWarehouses", addedWarehousesFromInputs(localInputs), next),
                onDeleteWarehouse: (id: string) => deleteAddedEntityAndOverrides("addedWarehouses", id),
              }
            : {})}
          precheckErrors={precheck?.errors}
          hasStateColumn={hasStateColumn}
          // jade-INT (#9) — JADE-only FilterMenu on the ImportDialog preview
          // grids. SCU-2.P4.10 (B2.2): the table's own FilterMenu now shows on
          // every model above 10 rows and no longer reads this.
          enableFilters={modelId === "two-echelon-jade-us"}
          modelId={modelId}
          demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"}
          // chen-bands-units follow-up (QA defect) — decision 1h's "ordinary
          // editors are disabled while browsing history" was only enforced
          // at the write layer (`updateInputsField`'s no-op above); this
          // makes it visible too.
          disabled={isBrowsingHistoryNow}
        />
      );
    }

    // A5.3/B6.2 — two-echelon-gold-au's Refineries tab. `dataset.warehouses`
    // carries both the fixed mine and the refinery candidates
    // (WarehouseCandidate.kind) — WarehousesTab already filters out the
    // mine-kind row regardless of entity, so this is a straight reuse.
    // B6.2: addedRefineries/onAddedRefineriesChange/onDeleteRefinery/
    // precheckErrors join the props (WarehousesTab's addedSection is
    // capability-gated on onAddedWarehousesChange being wired, not on
    // `entity` — see that component's own comment), reusing
    // deleteAddedEntityAndOverrides unmodified since twoEchelonInputsSchema's
    // distanceOverrides shares p-median-us's exact field name/shape.
    if (activeView.kind === "input" && activeView.entity === "refineries" && modelId === "two-echelon-gold-au") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <WarehousesTab
          warehouses={dataset.warehouses}
          overrides={refineryOverridesFromInputs(localInputs)}
          capacityMode="none"
          onChange={next => updateInputsField("refineryOverrides", next)}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          entity="refineries"
          modelId={modelId}
          addedWarehouses={addedRefineriesFromInputs(localInputs)}
          onAddedWarehousesChange={next => handleAddedArrayChange("refineries", "addedRefineries", addedRefineriesFromInputs(localInputs), next)}
          onDeleteWarehouse={id => deleteAddedEntityAndOverrides("addedRefineries", id)}
          precheckErrors={precheck?.errors}
          hasStateColumn={hasStateColumn}
          // chen-bands-units follow-up (QA defect) — see the Warehouses tab
          // call site above for the full rationale.
          disabled={isBrowsingHistoryNow}
        />
      );
    }

    // jade-T15.5 (Chapter 9 JADE) — Plants tab. Gated on the real
    // `supportsPlantProductCapability` capability, never modelId ===, per
    // Gate 6.5 — a future sibling multi-echelon model with the same plant
    // echelon inherits this branch automatically.
    if (activeView.kind === "input" && activeView.entity === "plants" && activeModelManifest?.capabilities?.supportsPlantProductCapability) {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <PlantsTab
          readOnly={isBrowsingHistoryNow}
          plants={dataset.plants ?? []}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          addedPlants={addedPlantsFromInputs(localInputs)}
          onAddedPlantsChange={next => handleAddedArrayChange("plants", "addedPlants", addedPlantsFromInputs(localInputs), next)}
          onDeletePlant={id => deleteAddedPlantAndOverrides(id)}
        />
      );
    }

    // jade-T15.5 — Capability Matrix tab. `plants` is the effective-row
    // projection (base ∪ added, Gate 6.5) built by
    // mergeEffectivePlants; an added plant defaults every
    // capability cell to disabled (baseCapabilities has no row for it,
    // baseEnabled's own `?? 0 > 0` fallback in CapabilityMatrixTab.tsx).
    if (activeView.kind === "input" && activeView.entity === "capability-matrix" && activeModelManifest?.capabilities?.supportsPlantProductCapability) {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <CapabilityMatrixTab
          demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"}
          readOnly={isBrowsingHistoryNow}
          plants={mergeEffectivePlants(dataset, localInputs)}
          products={dataset.products ?? []}
          baseCapabilities={dataset.plantProductCapabilities ?? []}
          overrides={plantProductCapabilityFromInputs(localInputs)}
          onChange={next => {
            track("override edited", { scenario_id: currentScenario?.id, model_id: modelId, entity: "capability-matrix", field: "enabled" });
            updateInputsField("plantProductCapability", next);
          }}
          // This tab is only ever reached when supportsPlantProductCapability
          // is true (currently JADE-only), but the prop is still built from
          // `localInputs` (this tab's own input-side snapshot, matching every
          // other prop passed here) rather than an unconditional modelId
          // check, per the "gate at the call site" pattern used for the
          // output grids above.
          locationById={jadeLocationMapFromInputs(dataset, localInputs)}
          identityById={inputIdentityById}
        />
      );
    }

    // A1.1/A5.3 — Customers tab, shared by p-median-us, two-echelon-gold-au,
    // (T5, Bundle 2, Step 2b) p-median-brazil, AND (jade-T15.5)
    // two-echelon-jade-us — all four use entity "customers" (the backend
    // disambiguates the shared entity name via the scenario's own modelId,
    // not a client-side param). JADE alone switches CustomersTab into its
    // per-product mode (`products`/`productOverrides`/
    // `onProductOverridesChange`) — its `customerOverrides` field is
    // CustomerProductOverride-shaped (sparse per-product `demands` + status),
    // not the scalar `CustomerOverride` the other three models use, so
    // `overrides`/`onChange` (still required props) are wired as an inert
    // no-op for JADE: CustomersTab's own productMode switch never renders
    // the scalar `<CustomerTable>` that would otherwise read them.
    // C4.13 — max-coverage-us reuses CustomersTab: scalar CustomerOverride
    // {id,status,demand} shape (not JADE's per-product), so it takes the
    // non-JADE props path below.
    // ch5-edit-5 — delivery-teaching-us joins too (§14): same scalar
    // CustomerOverride {id,status,demand} shape p-median-us uses
    // (demandEditable is now true). It has no addedCustomers concept (no
    // such field in deliveryInputsSchema) — deliberately left OUT of the
    // "addedCustomers" spread ternary below (alongside isJade), so
    // onAddedCustomersChange stays unwired for it and CustomersTab's own
    // "Added customers" section stays hidden, same reasoning as the
    // Warehouses tab call site above.
    if (
      activeView.kind === "input" &&
      activeView.entity === "customers" &&
      (modelId === "p-median-us" || modelId === "two-echelon-gold-au" || modelId === "p-median-brazil" || modelId === "two-echelon-jade-us" || modelId === "max-coverage-us" || modelId === "delivery-teaching-us")
    ) {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      const isJade = modelId === "two-echelon-jade-us";
      return (
        <CustomersTab
          demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"}
          customers={dataset.customers}
          overrides={isJade ? [] : customerOverridesFromInputs(localInputs)}
          onChange={
            isJade
              ? () => {}
              : next => {
                  track("override edited", {
                    scenario_id: currentScenario?.id,
                    model_id: modelId,
                    entity: "customers",
                    field: overrideEditedField(customerOverridesFromInputs(localInputs), next),
                  });
                  updateInputsField("customerOverrides", next);
                }
          }
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          hasStateColumn={hasStateColumn}
          // jade-INT (#9) — JADE-only FilterMenu on the ImportDialog preview
          // grids. SCU-2.P4.11 (B2.2): the table's own FilterMenu shows on
          // every model above 10 rows and no longer reads this.
          enableFilters={isJade}
          modelId={modelId}
          // History read-only (decision 1h; SCU-2.P4.11 D2) — base, added AND
          // JADE per-product rows.
          disabled={isBrowsingHistoryNow}
          // T5 (Step 1b/2b) — p-median-brazil's manifest declares
          // demandEditable:false (textbook-fixed region demand); every other
          // model here defaults true. Never applied to the "Added customers"
          // section below (a new region has no textbook demand to protect).
          demandEditable={activeModelManifest?.capabilities?.demandEditable ?? true}
          // D30 — max-coverage-us demand is a whole-number domain (manifest-derived).
          integerDemand={hasIntegerCustomerDemand(activeModelManifest?.inputsSchema)}
          // B5.2/B6.2 — addedCustomers used to be a p-median-us-only concept
          // (twoEchelonInputsSchema had no such field); B6.2 gave
          // two-echelon-gold-au its own real addedCustomers field with the
          // exact same shape, so it joins this spread too now — all three
          // models read/write `addedCustomers` and `distanceOverrides` under
          // their own exact field names, so `addedCustomersFromInputs`/
          // `deleteAddedEntityAndOverrides` need no per-model branching here.
          // jade-T15.5 handles JADE separately below (its own added-customer
          // shape needs the per-product reader/computed `demand`).
          {...(modelId === "p-median-us" || modelId === "two-echelon-gold-au" || modelId === "p-median-brazil" || modelId === "max-coverage-us"
            ? {
                addedCustomers: addedCustomersFromInputs(localInputs),
                onAddedCustomersChange: (next: AddedCustomer[]) => handleAddedArrayChange("customers", "addedCustomers", addedCustomersFromInputs(localInputs), next),
                onDeleteCustomer: (id: string) => deleteAddedEntityAndOverrides("addedCustomers", id),
                precheckErrors: precheck?.errors,
              }
            : {})}
          {...(isJade
            ? {
                products: dataset.products ?? [],
                productOverrides: jadeCustomerOverridesFromInputs(localInputs),
                onProductOverridesChange: (next: CustomerProductOverride[]) => {
                  track("override edited", { scenario_id: currentScenario?.id, model_id: modelId, entity: "customers", field: "demand" });
                  updateInputsField("customerOverrides", next);
                },
                addedCustomers: jadeAddedCustomersFromInputs(localInputs),
                onAddedCustomersChange: (next: AddedCustomer[]) => handleAddedArrayChange("customers", "addedCustomers", jadeAddedCustomersFromInputs(localInputs), next),
                onDeleteCustomer: (id: string) => deleteAddedEntityAndOverrides("addedCustomers", id),
                precheckErrors: precheck?.errors,
              }
            : {})}
        />
      );
    }

    // A5.1 — transport-coal's Mines tab. `dataset.warehouses` carries mine
    // rows for this model (GET /dataset's own description: "transport-coal's
    // mines/stations mapped onto the same [warehouse/customer] shape").
    // Task 30 (B6.1 stage 4) — addedMines/onAddedMinesChange/onDeleteMine/
    // precheckErrors join the props, mirroring WarehousesTab's own added-* wiring.
    if (activeView.kind === "input" && activeView.entity === "mines" && modelId === "transport-coal") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <MinesTab
          readOnly={isBrowsingHistoryNow}
          mines={dataset.warehouses}
          overrides={mineOverridesFromInputs(localInputs)}
          onChange={next => updateInputsField("mineCapacities", Object.fromEntries(next.filter(o => o.capacity != null).map(o => [o.id, o.capacity])))}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          addedMines={addedMinesFromInputs(localInputs)}
          onAddedMinesChange={next => handleAddedArrayChange("mines", "addedMines", addedMinesFromInputs(localInputs), next)}
          onDeleteMine={id => deleteAddedTransportEntityAndOverrides("addedMines", id)}
          precheckErrors={precheck?.errors}
        />
      );
    }

    // A5.1 — transport-coal's Stations tab. `dataset.customers` carries
    // station rows for this model. Task 30 — addedStations/
    // onAddedStationsChange/onDeleteStation/precheckErrors join the props.
    if (activeView.kind === "input" && activeView.entity === "stations" && modelId === "transport-coal") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <StationsTab
          demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"}
          readOnly={isBrowsingHistoryNow}
          stations={dataset.customers}
          overrides={stationOverridesFromInputs(localInputs)}
          onChange={next => updateInputsField("stationDemands", Object.fromEntries(next.filter(o => o.demand != null).map(o => [o.id, o.demand])))}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          addedStations={addedStationsFromInputs(localInputs)}
          onAddedStationsChange={next => handleAddedArrayChange("stations", "addedStations", addedStationsFromInputs(localInputs), next)}
          onDeleteStation={id => deleteAddedTransportEntityAndOverrides("addedStations", id)}
          precheckErrors={precheck?.errors}
        />
      );
    }

    // SM-7 — Super Model input tabs. Written before the generic
    // transportCosts / optimization-parameters branches so they win for this model.
    if (activeView.kind === "input" && modelId === "super-model") {
      const e = activeView.entity;
      if (!localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      const rowsOf = (k: string) => (Array.isArray(localInputs[k]) ? (localInputs[k] as Record<string, unknown>[]) : []);
      const idsOf = (k: string) => rowsOf(k).map(r => String(r.id));
      // Reference selects list names with the ID as a hint (spec §4.2).
      const superLabels: Record<string, string> = {};
      for (const k of ["products", "plants", "warehouses", "customers"])
        for (const r of rowsOf(k)) {
          const nm = k === "products" ? r.name : r.city ? `${String(r.city)}${r.state ? `, ${String(r.state)}` : ""}` : null;
          if (nm) superLabels[String(r.id)] = String(nm);
        }
      if (e === "products" || e === "plants" || e === "warehouses" || e === "customers" || e === "plantProducts" || e === "demand") {
        return (
          <SuperTableTab
            table={e}
            rows={rowsOf(e)}
            onChange={rows => updateInputsField(e, rows)}
            onDelete={row => isEntityTable(e) && !isBrowsingHistoryNow && setSuperDeleteTarget({ table: e, id: String(row.id) })}
            readOnly={isBrowsingHistoryNow}
            options={{ productIds: idsOf("products"), plantIds: idsOf("plants"), customerIds: idsOf("customers"), labels: superLabels }}
            network={localInputs as SuperInputsLike}
          />
        );
      }
      if (e === "distances") {
        return (
          <SuperDistancesTab
            distanceMethod={localInputs.distanceMethod === "circuity" || localInputs.distanceMethod === "road" ? localInputs.distanceMethod : "haversine"}
            onFetchRoad={() => setSuperRoadOpen(true)}
            fetchDisabledReason={superFetchDisabledReason}
            circuityFactor={typeof localInputs.circuityFactor === "number" ? localInputs.circuityFactor : 1.17}
            overrides={rowsOf("distanceOverrides")}
            onChange={patch => {
              if (!isBrowsingHistoryNow) setLocalInputs(prev => (prev ? { ...prev, ...patch } : prev));
            }}
            readOnly={isBrowsingHistoryNow}
            plantIds={idsOf("plants")}
            warehouseIds={idsOf("warehouses")}
            customerIds={idsOf("customers")}
            labels={superLabels}
            network={localInputs as SuperInputsLike}
          />
        );
      }
      if (e === "transportCosts") {
        const tc = transportCostsFromInputs(localInputs);
        return (
          <TransportCostsTab
            canonicalUnit={canonicalUnit}
            transportCosts={tc}
            isCustom={TRANSPORT_COST_KEYS.some(k => tc[k] !== TEXTBOOK_TRANSPORT_COSTS[k])}
            onChange={next => updateInputsField("transportCosts", next)}
            // transportCosts is required for super, so Reset writes the textbook values instead of deleting the key.
            onReset={() => updateInputsField("transportCosts", { ...TEXTBOOK_TRANSPORT_COSTS })}
            disabled={isBrowsingHistoryNow}
            scenarioId={currentScenario?.id}
          />
        );
      }
    }

    if (activeView.kind === "input" && activeView.entity === "optimization-parameters") {
      if (!optimizationTabProps) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return <OptimizationParametersTab {...optimizationTabProps} />;
    }

    // B5.1/T5 — Distances grid tab, p-median-us AND p-median-brazil (T5,
    // Bundle 2, Step 2b — same {fromId,toId,distance} shape, T9's backend
    // gate). Long-format rows read straight off localInputs.distanceOverrides
    // (no fixed baseline to enumerate, unlike Warehouses/Customers — B4.3's
    // same reasoning). `savedDistanceOverrides` is read from
    // savedInputsRef.current (not localInputs) purely to drive the
    // changed-row highlight — reading a ref during render is safe here
    // because it's only ever mutated inside handlers that themselves trigger
    // a re-render (handleSaveInputs/handleImportApplied/the scenario-switch
    // effect), so this value is never stale at paint time.
    // C4.13 — max-coverage-us joins the p-median DistancesTab: same
    // {fromId,toId,distance} override shape, and supportsReferenceDistances
    // true (raw-mile base×base matrix from GET /models/max-coverage-us/
    // reference-distances, C4.4), so `referenceCapable` drives the base column.
    if (activeView.kind === "input" && activeView.entity === "distances" && (modelId === "p-median-us" || modelId === "p-median-brazil" || modelId === "max-coverage-us")) {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <DistancesTab
          readOnly={isBrowsingHistoryNow}
          canonicalUnit={canonicalUnit}
          distanceOverrides={distanceOverridesFromInputs(localInputs)}
          savedDistanceOverrides={distanceOverridesFromInputs(savedInputsRef.current)}
          warehouseIds={knownWarehouseIds(dataset, localInputs)}
          customerIds={knownCustomerIds(dataset, localInputs)}
          onChange={next => {
            track("distance override set", { scenario_id: currentScenario?.id, model_id: modelId });
            updateInputsField("distanceOverrides", next);
          }}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          focusEntityId={focusEntityId}
          displayCodeById={displayCodeMapFromInputs(localInputs)}
          modelId={modelId}
          referenceCapable={activeModelManifest?.capabilities?.supportsReferenceDistances}
          inactiveWarehouseIds={inactiveWarehouseIdsFromInputs(localInputs)}
          excludedCustomerIds={excludedCustomerIdsFromInputs(localInputs)}
          // ch4-tab-city-labels — max-coverage-us-only city label (its
          // 5200 raw-mile ids are opaque ids with no separate city column on
          // this grid, unlike the base Warehouses/Customers tabs). p-median-us/
          // brazil pass undefined here, unchanged (DistancesTab's own
          // "no city column" design, Bundle 6.1 resolution #5).
          locationById={modelId === "max-coverage-us" ? chenLocationMapFromInputs(dataset, localInputs) : undefined}
          identityById={inputIdentityById}
        />
      );
    }

    // B6.2 stage 4 — Leg distances grid tab, two-echelon-gold-au only.
    // Shares the sidebar's "distances" entity id with p-median-us's own
    // Distances tab (inputEntriesForModel already lists it per-model, no
    // change needed there) but renders a DIFFERENT component — this
    // model's `distanceOverrides` spans two structurally different legs
    // (mine->refinery, refinery->customer) sharing one flat array, not one
    // single warehouse/customer role pairing. `distanceOverridesFromInputs`
    // is reused as-is (not a new reader) — twoEchelonInputsSchema's
    // distanceOverrides shares p-median-us's exact field name/shape
    // ({fromId, toId, distance}), a deliberate stage-1 naming choice.
    if (activeView.kind === "input" && activeView.entity === "distances" && modelId === "two-echelon-gold-au") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <LegDistancesTab
          readOnly={isBrowsingHistoryNow}
          canonicalUnit={canonicalUnit}
          distanceOverrides={distanceOverridesFromInputs(localInputs)}
          savedDistanceOverrides={distanceOverridesFromInputs(savedInputsRef.current)}
          mineIds={knownGoldMineIds(dataset)}
          refineryIds={knownGoldRefineryIds(dataset, localInputs)}
          customerIds={knownGoldCustomerIds(dataset, localInputs)}
          onChange={next => {
            track("distance override set", { scenario_id: currentScenario?.id, model_id: modelId });
            updateInputsField("distanceOverrides", next);
          }}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          focusEntityId={focusEntityId}
          displayCodeById={displayCodeMapFromInputs(localInputs)}
          identityById={inputIdentityById}
        />
      );
    }

    // jade-T15.5 — Distances grid tab, two-echelon-jade-us only. Shares the
    // sidebar's "distances" entity id with p-median-us/two-echelon-gold-au
    // but renders JadeDistancesTab: distanceOverrides carries an EXPLICIT
    // required `leg` (unlike two-echelon-gold-au's purely id-space-inferred
    // leg), so row identity here is the TRIPLE (leg, fromId, toId), not the
    // pair — jadeDistanceOverridesFromInputs/knownJadePlantIds are the
    // leg-aware readers this component needs.
    // inactiveWarehouseIds/excludedCustomerIds reuse the exact same generic
    // readers p-median-us's own DistancesTab call site uses below — JADE's
    // warehouseOverrides/customerOverrides share the same {id,status} shape
    // at the raw-JSON level (CustomerProductOverride's `status` field reads
    // identically to CustomerOverride's).
    if (activeView.kind === "input" && activeView.entity === "distances" && modelId === "two-echelon-jade-us") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <JadeDistancesTab
          readOnly={isBrowsingHistoryNow}
          canonicalUnit={canonicalUnit}
          distanceOverrides={jadeDistanceOverridesFromInputs(localInputs)}
          savedDistanceOverrides={jadeDistanceOverridesFromInputs(savedInputsRef.current)}
          plantIds={knownJadePlantIds(dataset, localInputs)}
          warehouseIds={knownWarehouseIds(dataset, localInputs)}
          customerIds={knownCustomerIds(dataset, localInputs)}
          onChange={next => {
            track("distance override set", { scenario_id: currentScenario?.id, model_id: modelId });
            updateInputsField("distanceOverrides", next);
          }}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          focusEntityId={focusEntityId}
          displayCodeById={displayCodeMapFromInputs(localInputs)}
          locationById={jadeLocationMapFromInputs(dataset, localInputs)}
          modelId={modelId}
          referenceCapable={activeModelManifest?.capabilities?.supportsReferenceDistances}
          inactiveWarehouseIds={inactiveWarehouseIdsFromInputs(localInputs)}
          excludedCustomerIds={excludedCustomerIdsFromInputs(localInputs)}
          identityById={inputIdentityById}
          transportCosts={transportCostsFromInputs(localInputs)}
        />
      );
    }

    // ch9-tc — Transportation Costs tab, two-echelon-jade-us only. Four
    // global scalars under `inputs.transportCosts`; absence means the
    // textbook values, which is why `transportCostsFromInputs` resolves the
    // EFFECTIVE values while `hasCustomTransportCosts` separately reports
    // whether the key is actually there (Reset must clear, not rewrite).
    if (activeView.kind === "input" && activeView.entity === "transportCosts" && modelId === "two-echelon-jade-us") {
      if (!localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <TransportCostsTab
          canonicalUnit={canonicalUnit}
          transportCosts={transportCostsFromInputs(localInputs)}
          isCustom={hasCustomTransportCosts(localInputs)}
          onChange={next => updateInputsField("transportCosts", next)}
          onReset={clearTransportCosts}
          disabled={isBrowsingHistoryNow}
          scenarioId={currentScenario?.id}
        />
      );
    }

    // Task 30 (B6.1 stage 4) — Lane costs grid tab, transport-coal only —
    // the mine/station analogue of the Distances tab immediately above.
    // `dataset.warehouses`/`dataset.customers` carry transport-coal's mine/
    // station rows (same dataset the Mines/Stations tabs above already use).
    if (activeView.kind === "input" && activeView.entity === "laneCosts" && modelId === "transport-coal") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <LaneCostsTab
          readOnly={isBrowsingHistoryNow}
          canonicalUnit={canonicalUnit}
          laneCostOverrides={laneCostOverridesFromInputs(localInputs)}
          savedLaneCostOverrides={laneCostOverridesFromInputs(savedInputsRef.current)}
          mineIds={knownMineIds(dataset, localInputs)}
          stationIds={knownStationIds(dataset, localInputs)}
          onChange={next => updateInputsField("laneCostOverrides", next)}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          focusEntityId={focusEntityId}
          displayCodeById={displayCodeMapFromInputs(localInputs)}
          identityById={inputIdentityById}
        />
      );
    }

    // Task 11 (Chapter 5) — Delivery Costs grid tab, delivery-teaching-us
    // only — this model's ONLY editable dataset surface (spec decision 11).
    // `laneCostOverrides` is the exact same field name/shape transport-coal's
    // LaneCostsTab uses (a stage-1-style deliberate naming choice, per
    // defaultInputsForModel's own delivery-teaching-us case), so the same
    // `laneCostOverridesFromInputs` reader applies unchanged. Unlike
    // LaneCostsTab, this tab reads its base matrix from Task 7's
    // GET /models/:id/reference-costs (via DeliveryCostsTab's own internal
    // useGetReferenceCosts call, modelId-gated) — a cost here is billable
    // miles, not a distance, so no canonicalUnit wiring. SCU-2.P4.7 — Upload ▾/
    // Download ▾ use the sparse `deliveryCosts` entity (spec B2.7, D1).
    if (activeView.kind === "input" && activeView.entity === "deliveryCosts" && modelId === "delivery-teaching-us") {
      if (!dataset || !localInputs) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      return (
        <DeliveryCostsTab
          laneCostOverrides={laneCostOverridesFromInputs(localInputs)}
          onChange={next => updateInputsField("laneCostOverrides", next)}
          modelId={modelId}
          scenarioId={currentScenario?.id}
          onImportApplied={handleImportApplied}
          readOnly={isBrowsingHistoryNow}
          locationById={chenLocationMapFromInputs(dataset, localInputs)}
          onApplyCosts={handleApplyDeliveryCosts}
          applyBlockedReason={saveIsPending ? "Saving…" : saveEnabled ? "Save your changes first" : null}
        />
      );
    }

    // A3.1 — Output Map tab. `result` is passed only while this tab is
    // actually the active one (mirrors Studio.tsx's `activeTab === "output"
    // ? result : null` guard, Studio.tsx:1544/1554) even though
    // renderTabContent() itself is only invoked for the active tab — belt
    // and suspenders so a stale result can never bleed into an unrelated
    // tab if this component's mounting rules ever change.
    if (activeView.kind === "output" && activeView.entity === "output-map") {
      // A3.2 — blank this tab's real content behind the stale banner
      // whenever the scenario's outputs aren't trustworthy (unsolved or
      // stale), even if the tab was already open+active from before the
      // scenario transitioned to stale (e.g. solved once, then an input was
      // edited+saved again without re-solving). Checked before the dataset
      // loading guard so the banner never has to wait on the map's own data.
      if (!hasFreshSolvedRun) {
        return <StaleOutputBanner onRunOptimizer={openSolveDialog} />;
      }
      // T5 (Bundle 2) — p-median-brazil migrated off BrazilMap (which needed
      // no `dataset`) onto the shared NetworkMap, same as every other model —
      // it now genuinely needs the dataset query to resolve first too (T3's
      // own GET /dataset entry).
      if (!dataset) return <span className="text-muted-foreground" data-testid="tab-content-loading">Loading…</span>;
      // T6/R7 (fast-followed to p-median-brazil by T5) — hide closed
      // candidates, and build the effective output dataset from THIS
      // solve's own added warehouses/customers (displayedInputs, not
      // localInputs — same snapshot principle as `bands` above), so an
      // unsaved add/move or a stepped-back history result renders the
      // geometry that solve actually used, not today's draft.
      //
      // T6 (Bundle 2) — these are TWO separate booleans, not one:
      // `projectsAddedEntities` (fold this solve's added rows into the
      // effective dataset so NetworkMap can resolve edges whose endpoints
      // are scenario-local — every model that HAS an added-entity concept
      // needs this) vs `hidesClosedFacilities` (R7's own hide-closed-
      // candidates behavior, meaningful only for models with a real facility
      // open/close concept — capabilities.supportsFacilityStatus's target
      // group. transport-coal is R7 N/A: solve_transport's openWarehouseIds
      // is always "all mines", so hiding "closed" ones would be a no-op at
      // best and a misleading concept at worst — stays false for it.
      // T7 (Bundle 2) — two-echelon-gold-au joins BOTH flags: it needs
      // added-entity projection for BOTH legs (an added refinery's
      // mine->refinery AND refinery->customer routes both need their
      // endpoints in the effective dataset — see NetworkMap.tsx's own
      // isMineLeg lookup comment) AND R7 hide-closed on refineries
      // (supportsFacilityStatus:true, same target group as p-median-us/
      // brazil — the fixed mine is retained regardless, via NetworkMap's
      // own `kind === "mine"` guard, T4 Step 2).
      // Cleanup pass — every model projects its added entities into the
      // output map (unlike hidesClosedFacilities below, this isn't a
      // capability gate at all: there's no model without an added-entity
      // concept to exclude), so the old modelId===A||B||C||D allowlist
      // (already covering all 4 models) simplified to a flat constant.
      const projectsAddedEntities = true;
      // R7 gate is capability-driven, NOT a hardcoded model list — a 5th
      // facility-status model must inherit hide-closed with zero changes
      // here (plan Global Constraint; the exact bug class this repo keeps
      // hitting). supportsFacilityStatus is true for p-median-us/brazil +
      // two-echelon (refineries), false for transport-coal (no open/close).
      const hidesClosedFacilities = activeModelManifest?.capabilities?.supportsFacilityStatus ?? false;
      // jade-T15.5 — JADE's plants are a genuinely third echelon
      // (`Dataset.plants`, not mixed into `dataset.warehouses` the way
      // Ch10's fixed mine is) — NetworkMap.tsx has no plant-marker kind of
      // its own (that's an explicit, documented, out-of-scope-for-this-task
      // OutputMapTab.tsx/NetworkMap.tsx follow-up, see
      // jadePlantsAsWarehouseCandidates's own comment), so plants are folded
      // into the `warehouses` array here so a plant_to_warehouse edge's
      // fromId still resolves for route drawing. hidesClosedFacilities
      // (true for JADE, supportsFacilityStatus) then hides the resulting
      // plant MARKERS automatically (never "open"), leaving only the routes
      // visible — not a full plant-square-marker treatment, but the
      // functionally correct outcome within this task's stated scope.
      const outputDataset =
        modelId === "two-echelon-jade-us"
          ? { warehouses: [...dataset.warehouses, ...jadePlantsAsWarehouseCandidates(dataset)], customers: dataset.customers, products: dataset.products }
          : modelId === "super-model"
            ? superOutputDataset(activeOutputInputs)
            : dataset;
      return (
        <OutputMapTab
          dataset={outputDataset}
          // B2.1-T2 — the metric overlay resolves its distance unit from the
          // model's manifest (useListModels), so the tab needs the active id.
          modelId={modelId}
          // T6 — also activeOutputInputs, not localInputs: an unsaved
          // forced-open/inactive edit shouldn't retroactively re-style a
          // solve that's already on screen, for the same reason `bands`
          // reads activeOutputInputs (R5's displayedInputs principle, P1 —
          // ch4-2s-8 (R4) generalizes this to the step-toggle-aware adapter).
          warehouseStatuses={warehouseStatusesFromInputs(activeOutputInputs, modelId)}
          result={activeView.entity === "output-map" ? activeOutputResult : null}
          // jade-INT (#1 live band recolor, spec §2) — LIVE
          // localInputs.distanceBands, all models, OVERRIDING T4's
          // displayedInputs-only rule for this one lens: requirement #1
          // demands a band edit recolor lanes/legend/report columns
          // immediately, with zero network calls, and without invalidating
          // the on-screen solve. Geometry (edges/assignments/added
          // entities, everywhere else in this call) still comes from
          // displayedResult/displayedInputs — only the band color/label
          // lens is live. A distanceBands-only save is classified
          // non-geometric server-side (scenarios.ts, A4) and the displayed
          // history entry is resynced in place on save (handleSaveInputs
          // above), so persisting this edit never staleifies the scenario
          // or reverts on step-away/step-back either.
          bands={activeBandLens}
          inboundBands={activeInboundBandLens ?? undefined}
          countryBounds={activeModelManifest?.countryBounds}
          addedWarehouses={
            !projectsAddedEntities
              ? []
              : modelId === "transport-coal"
                ? addedMinesFromInputs(activeOutputInputs)
                : modelId === "two-echelon-gold-au"
                  ? addedRefineriesFromInputs(activeOutputInputs)
                  : modelId === "two-echelon-jade-us"
                    ? [...addedWarehousesFromInputs(activeOutputInputs), ...addedPlantsFromInputs(activeOutputInputs)]
                    : addedWarehousesFromInputs(activeOutputInputs)
          }
          addedCustomers={
            !projectsAddedEntities
              ? []
              : modelId === "transport-coal"
                ? addedStationsFromInputs(activeOutputInputs)
                : modelId === "two-echelon-jade-us"
                  ? jadeAddedCustomersFromInputs(activeOutputInputs)
                  : addedCustomersFromInputs(activeOutputInputs)
          }
          hideClosedWarehouses={hidesClosedFacilities}
          // jade-INT (#2, spec §3 R2-4) — base dataset plants ∪ this solve
          // snapshot's scenario-local addedPlants (reuses
          // mergeEffectivePlants's identical base∪added
          // projection — same union the Capability Matrix tab already
          // builds, just off displayedInputs here instead of localInputs,
          // matching every other prop on this call). undefined for every
          // non-JADE model — OutputMapTab's own `plants = []` default
          // keeps them unaffected.
          plants={modelId === "two-echelon-jade-us" ? mergeEffectivePlants(dataset, activeOutputInputs) : modelId === "super-model" ? superRowsFromInputs(activeOutputInputs, "plants") as Plant[] : undefined}
          // jade-INT (#8, spec §9) — the displayed history entry's own
          // frozen timing; suppressed by OutputMapTab itself when absent.
          timing={displayedTiming}
          // jade-INT (workspace-fixups-2, item 4) — canonical-id -> displayId
          // map, forwarded verbatim to NetworkMap so an added output marker
          // (warehouse/customer/plant) shows its display code instead of its
          // raw `aw-`/`ac-`/`ap-` uid. Sourced from the SOLVED
          // `outputIdentityById` (see that memo's own comment) — never
          // `localInputs`, so this never relabels an already-displayed solve.
          displayIdById={displayIdById}
          // NAR-1 — "City, ST" names + the newest earlier same-objective run
          // from the in-memory result history (no fetch).
          identityById={outputIdentityById}
          previousResult={previousSameObjectiveResult}
        />
      );
    }

    // C6.1, Task 4 — Open Warehouses/Customer Assignments/Flows/Cost Summary/
    // Service Stats output grid tabs, gated by the active model's real
    // capabilities.outputGrids (Task 1's manifest field) instead of a
    // hardcoded modelId === "p-median-us" check — closes the "shared
    // component's per-model gate updated for one model, forgotten for a
    // sibling" bug class by construction. Every model×grid combination not
    // in its own outputGrids list falls through to the generic placeholder.
    if (
      activeView.kind === "output" &&
      ["open-warehouses", "customer-assignments", "cost-summary", "service-stats", "flows"].includes(activeView.entity)
    ) {
      if (!hasFreshSolvedRun) {
        return <StaleOutputBanner onRunOptimizer={openSolveDialog} />;
      }
      const outputGrids = activeModelManifest?.capabilities?.outputGrids ?? [];
      if (!outputGrids.includes(OUTPUT_ENTITY_TO_CAPABILITY[activeView.entity])) {
        return (
          <span className="text-muted-foreground" data-testid="tab-content-placeholder">
            {activeView.label} — not available for this model.
          </span>
        );
      }
      const result = activeOutputResult;
      // JADE output "City, ST" labels — built from the SAME snapshot
      // (activeOutputInputs, never localInputs) each output grid already
      // reads for added-entity display codes, so added entities resolve
      // consistently between the two. JADE-only per explicit scope: every
      // other model's call site below passes `undefined`, which each
      // component's own `locationById` prop treats as "unchanged ID-only
      // rendering" (back-compat default) — the gate lives HERE, never inside
      // the shared components themselves.
      const jadeOutputLocationById =
        modelId === "two-echelon-jade-us"
          ? jadeLocationMapFromInputs(dataset, activeOutputInputs)
          : modelId === "super-model"
            ? jadeLocationMapFromInputs({ plants: superRowsFromInputs(activeOutputInputs, "plants"), warehouses: superRowsFromInputs(activeOutputInputs, "warehouses"), customers: superRowsFromInputs(activeOutputInputs, "customers") }, null)
            : undefined;
      // ch4-tab-city-labels — same SAME-snapshot pattern as jadeOutputLocationById
      // above, Chen-only. Only wired into Open Warehouses/Customer Assignments
      // (this task's explicit scope) — Solution Summary/Flows stay JADE-only,
      // unchanged. Mutually exclusive with jadeOutputLocationById by modelId,
      // so `??` below always resolves to at most one non-undefined map.
      const chenOutputLocationById =
        modelId === "max-coverage-us" ? chenLocationMapFromInputs(dataset, activeOutputInputs) : undefined;
      if (activeView.entity === "open-warehouses")
        return (
          <OpenWarehousesTab
            result={result}
            scenarioId={currentScenario!.id}
            // jade-T15.5 — capacityModes passed ONLY for two-echelon-jade-us
            // (facilityDisplayedInputs's own comment: passing the manifest's
            // capacityModes array generically would silently flip
            // two-echelon-gold-au's rendering too, since its manifest ALSO
            // declares capacityModes:[] but has never shown "Demand Served").
            // Task 12 (Chapter 5) — delivery-teaching-us widens this same
            // gate (it also has no capacity concept, manifest
            // capacityModes:[]); gold-au stays excluded by name, unaffected.
            displayedInputs={facilityDisplayedInputs(
              activeOutputInputs,
              modelId === "two-echelon-jade-us" || modelId === "delivery-teaching-us"
                ? activeModelManifest?.capabilities?.capacityModes
                : undefined,
            )}
            locationById={jadeOutputLocationById ?? chenOutputLocationById}
            identityById={outputIdentityById}
            demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"}
          />
        );
      // jade-INT (#4/#5, spec §5) — JADE gets its own product-level
      // Customer Assignments table (`JadeAssignmentsTab`), NOT the shared
      // `AssignmentsTab` — the shared component stays byte-identical for
      // transport-coal/two-echelon-gold-au (spec's explicit "no regression
      // to shared tabs"). Snapshot props (`displayedResult`/`displayedInputs`
      // /`dataset`), never `localInputs`; `bands` is the LIVE
      // `localInputs.distanceBands` presentation lens (same source the map
      // reads, §2), not the frozen snapshot's bands, so this column's labels
      // always agree with the map's colors.
      if (activeView.entity === "customer-assignments" && modelId === "two-echelon-jade-us")
        return (
          <JadeAssignmentsTab
            result={result}
            dataset={dataset}
            bands={activeBandLens}
            distanceUnit={canonicalUnit}
            scenarioId={currentScenario!.id}
            displayedInputs={{
              addedWarehouses: addedWarehousesFromInputs(activeOutputInputs),
              addedCustomers: jadeAddedCustomersFromInputs(activeOutputInputs),
            }}
            identityById={outputIdentityById}
          />
        );
      if (activeView.entity === "customer-assignments")
        return (
          <AssignmentsTab
            result={result}
            scenarioId={currentScenario!.id}
            displayedInputs={facilityDisplayedInputs(activeOutputInputs)}
            locationById={jadeOutputLocationById ?? chenOutputLocationById}
            distanceUnit={canonicalUnit}
            identityById={outputIdentityById}
            demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"}
          />
        );
      // T5 — Solution Summary compare (R6+R8). `scenarios` is the same-model
      // list already fetched at the top of this component
      // (`useListScenarios({ modelId })`); each row already carries the full
      // `result`/`stale` envelope (toApiScenario), so no separate
      // per-scenario fetch is needed. `isBrowsingHistory` reuses
      // `canGoForwardResult` verbatim — it's already exactly "the stepper is
      // parked on a non-latest entry" (see that variable's own comment).
      if (activeView.entity === "cost-summary") {
        const costSummary = (
          <CostSummaryTab
            result={result}
            scenarioId={currentScenario!.id}
            modelId={modelId}
            scenarios={scenarios ?? []}
            isBrowsingHistory={canGoForwardResult}
            locationById={jadeOutputLocationById}
          />
        );
        return costSummary;
      }
      // jade-INT (#4/#5, spec §5b) — JADE gets its own two-inner-tab Flows
      // component (`JadeFlowsTab`), NOT the shared `FlowsTab` — same
      // "no regression to shared tabs" reasoning as Customer Assignments
      // above. Live `bands` lens, same as JadeAssignmentsTab.
      if (activeView.entity === "flows" && modelId === "two-echelon-jade-us")
        return (
          <JadeFlowsTab
            result={result}
            dataset={dataset}
            effectivePlants={effectiveFlowsPlants}
            bands={activeBandLens}
            inboundBands={activeInboundBandLens ?? undefined}
            distanceUnit={canonicalUnit}
            scenarioId={currentScenario!.id}
            identityById={outputIdentityById}
          />
        );
      if (activeView.entity === "flows")
        return <FlowsTab result={result} scenarioId={currentScenario!.id} locationById={jadeOutputLocationById} identityById={outputIdentityById} distanceUnit={canonicalUnit} demandUnit={chapterForModelId(modelId)?.demandUnit ?? "units"} />;
      // T3 wired ServiceStatsTab's modelId prop (R9's per-model distance
      // unit) but left this call site unwired — closing that gap here.
      // jade-INT (#4/#5, spec §6) — JADE-only Plant Production snapshot
      // props (effective plants/products/base capabilities from
      // dataset/displayedInputs — never localInputs — same snapshot
      // contract every other output report honors). These four stay
      // `undefined` for every non-JADE model, unaffected.
      //
      // SSC-T1 (spec §4b) — the LIVE `presentationBands` lens drives the
      // ServiceStats coverage-bar recompute (spec §2 R2-3/§4a). It does NOT
      // gate the Plant Production section — that gates separately on
      // `supportsPlantProductCapability` + its snapshot props.
      // chen-bands-units, Part A/D (decision 1d), Task 14 Step C — the
      // Chen carve-out is REMOVED: T13 already deleted ServiceStatsTab's
      // own internal Chen guard (its `useLiveCoverage` gate is now purely
      // "did the caller pass presentationBands", nothing modelId-specific),
      // but this call site still special-cased Chen to `undefined`, which
      // left Chen's live cumulative coverage dormant even after that fix —
      // T13's own commit note flagged this as waiting on Task 14. Chen now
      // computes live like its five siblings, cumulative + overflow labels
      // (range labels: `≤ 600 / 600–1,200 / … / > last`), from the SAME dedicated band
      // lens every other live-band surface on this page reads.
      // Chen's SEPARATE coverage-% KPIs (`result.details.coveragePct`) are
      // untouched — this only wires the distance-band coverage bars.
      return (
        <ServiceStatsTab
          result={result}
          scenarioId={currentScenario!.id}
          modelId={modelId}
          effectivePlants={modelId === "two-echelon-jade-us" ? mergeEffectivePlants(dataset, activeOutputInputs) : undefined}
          products={modelId === "two-echelon-jade-us" ? (dataset?.products ?? []) : undefined}
          baseCapabilities={modelId === "two-echelon-jade-us" ? (dataset?.plantProductCapabilities ?? []) : undefined}
          capabilityOverrides={modelId === "two-echelon-jade-us" ? plantProductCapabilityFromInputs(activeOutputInputs) : []}
          presentationBands={activeBandLens}
          inboundBands={activeInboundBandLens ?? undefined}
          identityById={outputIdentityById}
        />
      );
    }

    // Every other entry (every remaining Output grid not already handled
    // above) is a later task (C1.1-C6.1) — unchanged placeholder. Task 30
    // closed transport-coal's own Distances gap (now the Lane costs tab,
    // handled above, not this fallback); T5 (Bundle 2, Step 2b) closed
    // p-median-brazil's Warehouses/Customers/Distances gap the same way.
    return (
      <span className="text-muted-foreground" data-testid="tab-content-placeholder">
        {activeView.label} — content wired in a later task (A1.2-A3.1).
      </span>
    );
  }

  // chen-bands-units, Task 14 Step 7b — ExportProviderValue derivation
  // (plan-review-8 #1: this is a complete `ExportProviderValue`, deliberately
  // NOT an `ExportApi` — `disabledReasonFor`/`download` are added by the
  // provider itself). Task 14b converts the 26 export controls to consume
  // this; at this commit it has zero consumers, so it is inert by
  // construction (a provider with no consumers cannot regress anything).
  const displayedHistoryEntryForExport =
    resultHistoryState.index >= 0 ? resultHistoryState.items[resultHistoryState.index] : undefined;
  const activeOutputRunId: number | undefined =
    isBrowsingHistoryNow ? displayedHistoryEntryForExport?.runId : undefined;
  const exportValue: ExportProviderValue = {
    scenarioId: currentScenario?.id ?? null,
    // No fallback — stays null until `canonicalUnit` itself resolves,
    // matching every other distance surface Step 6a touched.
    unit: canonicalUnit == null ? null : effectiveUnit(canonicalUnit),
    runId: activeOutputRunId,
    // decision 1g — set only for an UNADDRESSABLE historical entry (a
    // legacy latest result stays exportable via the latest-result path with
    // runId omitted, exactly as before this bundle).
    resultDisabledReason:
      isBrowsingHistoryNow && displayedHistoryEntryForExport?.runId == null
        ? "This solve's result wasn't retained"
        : undefined,
    // decision 1k — set for ANY historical entry: the run's inputs snapshot
    // is never persisted server-side, so an input export while browsing
    // history would silently emit the scenario's CURRENT saved inputs
    // rather than what's on screen.
    inputDisabledReason: isBrowsingHistoryNow ? "Input exports reflect the current scenario" : undefined,
  };

  // WQF-C2 — the Save cluster (unchanged content, moved verbatim from the toolbar row): rendered either in
  // the toolbar row or, on SAVE_BESIDE_FILTER_TABS, inside the tab's DataTable via ToolbarSaveSlot.
  const saveCluster = (
    <div className="flex items-center gap-2" data-testid="workspace-save-cluster">
      {(ordinaryDirty || lensDirty) && (
        <span className="text-xs text-muted-foreground" data-testid="text-unsaved-changes">
          Unsaved changes
        </span>
      )}
      <Button
        size="sm"
        variant="outline"
        onClick={handleSaveClick}
        disabled={!saveEnabled || saveIsPending}
        data-testid="button-save"
        className={saveEnabled ? "border-primary text-[var(--text-primary)] hover:bg-primary/10" : ""}
      >
        <Save className="w-3.5 h-3.5 mr-1" />
        {saveIsPending ? "Saving…" : saveLabel}
      </Button>
      {/* QFX-1 — super's whole-network Import / Export sit right of Save. Import is hidden while browsing
          history (it writes); Export stays (user decision C2) and exports the latest SAVED network. */}
      {modelId === "super-model" && currentScenario && (
        <>
          {!isBrowsingHistoryNow && (
            <Button size="sm" variant="outline" onClick={() => setSuperImportOpen(true)} data-testid="super-toolbar-import">
              Import network
            </Button>
          )}
          <DownloadMenu
            label="Export"
            testId="super-toolbar-export"
            itemTestIds={{ csv: "super-toolbar-export-csv", json: "super-toolbar-export-json", xlsx: "super-toolbar-export-xlsx" }}
            onDownload={format => void handleSuperExport(format)}
          />
        </>
      )}
    </div>
  );

  return (
    <div className="h-screen flex flex-col overflow-hidden" data-testid="workspace-page">
      {/* Bundle 6 T2 (items 1/2/3) — the old 3-track grid (scenario
          selector / centered chapter summary / email+logout+stepper) is
          gone: the scenario dropdown, user-email span, and logout button
          are all removed (Workspace no longer offers logout — Landing's
          own header still does), and the chapter/description summary moves
          into the LEFT zone next to the back-arrow instead of being
          centered. What's left is a responsive two-track grid — left
          (back-arrow + chapter summary) / right (result-history stepper +
          "Save as scenario" + Run Optimizer) — that stacks to one column
          below `md` (768px) so nothing overflows a 375px viewport. */}
      {/* Bundle 3 (T6) — book-cover dark band, matching the AppShell/auth
          band motif (T1's .scnd-band utility) instead of the plain
          bg-background bar. */}
      <header className="scnd-band flex-shrink-0">
        {/* Responsive grid (resolution #2): two tracks at md+ (summary | controls),
            collapses to one stacked column below md so nothing overflows 375px. */}
        <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_auto] items-center gap-2 md:gap-4 px-4 py-1.5 min-h-14">
          {/* Left — back + chapter/summary */}
          <div className="flex items-center gap-2 min-w-0">
            <button onClick={() => navigate("/")} data-testid="button-page-back" title="Back to models"
              className="w-8 h-8 rounded flex items-center justify-center flex-shrink-0 text-[color:var(--ink-300)] hover:text-[color:var(--surface-band-fg)] hover:bg-white/10 transition-colors">
              <ArrowLeft className="w-4 h-4" />
            </button>
            {(() => {
              const activeChapter = chapterForModelId(modelId);
              if (!activeChapter) return null;
              return (
                <div data-testid="workspace-chapter-summary" className="min-w-0">
                  <div className="flex items-baseline gap-1.5 min-w-0">
                    <span className="scnd-kicker shrink-0">{activeChapter.chapter}</span>
                    <span data-testid="workspace-chapter-title" className="scnd-display truncate text-[color:var(--surface-band-fg)]">{activeChapter.title}</span>
                  </div>
                  <div data-testid="workspace-chapter-subtitle" className="truncate text-2xs text-[color:var(--ink-300)]" title={activeChapter.description}>{activeChapter.description}</div>
                </div>
              );
            })()}
          </div>
          {/* Right — stepper + save-as + run (own grid track at md+; wraps/stacks
              below md, never forces horizontal overflow). */}
          <div className="flex items-center gap-2 flex-wrap justify-end">
            {resultHistoryState.items.length > 0 && (
              <div className="flex items-center gap-1 text-xs">
                {resultHistoryState.items.length > 1 && (<>
                <button type="button" data-testid="button-result-back" disabled={!canGoBackResult} onClick={stepResultBack} title="Previous result"
                  className="w-8 h-8 rounded flex items-center justify-center border border-[color:var(--ink-500)] text-[color:var(--surface-band-fg)] hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent transition-colors">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[color:var(--ink-300)] min-w-16 text-center font-mono" data-testid="text-result-history-position">
                  {`Run ${resultHistoryState.index + 1} of ${resultHistoryState.items.length}`}
                </span>
                <button type="button" data-testid="button-result-forward" disabled={!canGoForwardResult} onClick={stepResultForward} title="Next result"
                  className="w-8 h-8 rounded flex items-center justify-center border border-[color:var(--ink-500)] text-[color:var(--surface-band-fg)] hover:bg-white/10 disabled:opacity-30 disabled:hover:bg-transparent transition-colors">
                  <ChevronRight className="w-4 h-4" />
                </button>
                </>)}
                <button type="button" data-testid="button-save-as-scenario" onClick={handleSaveAsScenario} disabled={createScenario.isPending}
                  className="text-xs border border-[color:var(--ink-500)] text-[color:var(--ink-300)] rounded px-2 py-1 hover:bg-white/10 hover:text-[color:var(--surface-band-fg)]">
                  Save as scenario
                </button>
              </div>
            )}
            {/* chen-bands-units, Task 14 Step 7a — the model-page mount of
                UnitToggle (AppShell owns the Landing-header mount, T10). */}
            <UnitToggle />
            <ThemeToggle />
            <Button type="button" size="sm" variant={watbotOpen ? "secondary" : "outline"} aria-pressed={watbotOpen}
              disabled={watbotStatus ? !watbotStatus.available && !watbotOpen : false}
              ref={watbotButtonRef} onClick={openWatBot} data-testid="button-watbot">
              <img src={watbotIconUrl} alt="" width={16} height={16} className="size-4" />
              WatBot{watbotStatus && !watbotStatus.available && <span aria-label="unavailable" className="ml-1.5 inline-block size-2 rounded-full bg-warning" />}
            </Button>
            {/* chen-bands-units, Part A (eighth-review #3) — disabled while
                browsing an older history entry: POST /solve carries no
                body and solves whatever is ALREADY PERSISTED, not the
                historical inputs on screen, so running from history would
                be misleading. `handleSolve` itself also refuses this
                defensively (see its own guard). */}
            {/* CH4UX-6 — also disabled while a solve is in flight: the
                overlay is modal, but this header button is the one control
                a keyboard user could still reach mid-run. */}
            <Button
              size="sm"
              disabled={!currentScenario || isBrowsingHistoryNow || solvePhase !== "idle" || objectiveRequired}
              title={objectiveRequired ? OBJECTIVE_REQUIRED_HINT : undefined}
              onClick={openSolveDialog}
              data-testid="button-run-optimizer"
            >
              Run Optimizer
            </Button>
          </div>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex overflow-hidden">
        <SidebarTree
          scenarios={(scenarios ?? []).map(s => ({ id: s.id, name: s.name }))}
          activeScenarioId={currentScenario?.id ?? null}
          onSelectScenario={handleSelectScenario}
          onCreateScenario={handleCreateScenario}
          inputs={inputEntriesForModel(modelId)}
          // T9 (B2) — gate the sidebar's Outputs list by the active model's
          // real capabilities.outputGrids (Output Map itself is always
          // listed — it's not a "grid" entity and has no entry in
          // OUTPUT_ENTITY_TO_CAPABILITY). Closes the "Flows visible on
          // p-median-us" gap: renderTabContent's own content-level gate
          // (unchanged, defense-in-depth) already blocked its CONTENT, but
          // the sidebar entry itself was ungated until now.
          outputs={OUTPUT_ENTRIES.filter(
            e =>
              e.id === OUTPUT_MAP_ENTRY.id ||
              (activeModelManifest?.capabilities?.outputGrids ?? []).includes(OUTPUT_ENTITY_TO_CAPABILITY[e.id]),
          )}
          hasSolvedRun={hasFreshSolvedRun}
          collapsed={sidebarCollapsed}
          onCollapsedChange={setSidebarCollapsed}
          activeEntityId={activeView?.entity ?? null}
          onOpenInput={entry => openTab("input", entry)}
          onOpenOutput={entry => openTab("output", entry)}
          onRenameScenario={handleRenameScenario}
          onCloneScenario={handleCloneScenario}
          onDeleteScenario={handleDeleteScenario}
        />

        <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
          {showToolbarSave && !saveBesideFilter && (
            // A1.1 (fix) — explicit Save (isDirty-gated, useUpdateScenario on click). R4 — suppressed on the
            // Input Map tabs that render Save inline in their Layers row (saveInLayersRow*). WQF-C2 — also
            // suppressed on SAVE_BESIDE_FILTER_TABS, where the same cluster renders beside the table's Filter.
            <div className="flex flex-wrap items-center gap-2 px-4 py-2 border-b flex-shrink-0 bg-muted/10" data-testid="workspace-toolbar-row">
              <div className="ml-auto">{saveCluster}</div>
            </div>
          )}
          <div className="flex-1 min-h-0 flex overflow-hidden">
            {/* chen-bands-units, Task 14 Step 7b — wraps the tab area with
                the populated ExportProvider. T14b converts the 26 export
                controls inside `renderTabContent()`'s tab components to
                consume it; nothing does yet, so this is inert (a provider
                with no consumers cannot regress anything). */}
            <ExportProvider value={exportValue}>
              <ToolbarSaveSlot.Provider value={saveBesideFilter ? saveCluster : null}>
              <div className="flex min-w-0 flex-1 flex-col overflow-y-auto p-4 text-sm" data-testid="tab-content-region">
                {!currentScenario ? (
                  // First-run empty state: with no scenario, the input tabs'
                  // own `!localInputs` branches would otherwise sit on a
                  // permanent, misleading "Loading…" (localInputs only fills
                  // once a scenario exists). Show one clear centered call to
                  // action instead, from any tab, so the user's first move is
                  // obvious.
                  <div className="h-full flex flex-col items-center justify-center gap-3 text-center" data-testid="create-first-scenario-cta">
                    <p className="text-muted-foreground max-w-sm">
                      No scenarios yet — create one to start building and solving this model.
                    </p>
                    <Button size="sm" onClick={handleCreateScenario} data-testid="button-create-first-scenario">
                      Create your first scenario
                    </Button>
                  </div>
                ) : activeView ? (
                  modelId === "super-model" && activeView.kind === "input" && ((superIsEmpty && activeView.entity !== "input-map") || activeView.entity === "optimization-parameters") ? (
                    <>
                      <SuperReadinessPanel precheck={precheck} isEmpty={superIsEmpty} onImport={() => setSuperImportOpen(true)}
                        onFetchRoad={!isBrowsingHistoryNow && !superFetchDisabledReason && (currentScenario?.inputs as Record<string, unknown> | undefined)?.distanceMethod === "road" ? () => setSuperRoadOpen(true) : undefined} />
                      {!superIsEmpty && renderTabContent()}
                    </>
                  ) : (
                    renderTabContent()
                  )
                ) : (
                  <span className="text-muted-foreground">Pick an item from the sidebar to view it.</span>
                )}
              </div>
              </ToolbarSaveSlot.Provider>
            </ExportProvider>
          </div>
        </div>
        {watbotOpen && (
          <WatBotPanel status={watbotStatus} modelId={modelId} chapter={chapterForModelId(modelId)?.chapter ?? ""}
            tutor={activeModelManifest?.tutor} view={activeView}
            scenario={currentScenario ? { name: currentScenario.name, inputs: currentScenario.inputs } : null}
            busy={watbot.busy} hasMessages={watbot.items.length > 0}
            onAsk={(q, o) => { setWatBotHistoryOpen(false); setHistoryError(null); pickGen.current++; void watbot.ask(q, o.includeContext ? { tab: o.tab, scenarioId: currentScenario?.id ?? null } : null); }}
            onOpenHistory={() => setWatBotHistoryOpen((h) => !h)} onClose={closeWatBot}>
            {watbotHistoryOpen ? (
              <WatBotHistory modelId={modelId} onNew={() => { pickGen.current++; watbot.startNew(); setHistoryError(null); setWatBotHistoryOpen(false); }}
                onPick={async (id) => {
                  const g = ++pickGen.current;
                  try {
                    const conv = await getWatBotConversation(id);
                    if (g !== pickGen.current) return;
                    watbot.load(id, conv.messages.map((m) => ({ kind: m.role, id: m.role === "tutor" ? m.id : undefined, blocks: m.blocks })));
                    setHistoryError(null);
                  } catch {
                    if (g !== pickGen.current) return;
                    setHistoryError("Could not open that conversation. Try again.");
                  }
                  setWatBotHistoryOpen(false);
                }} />
            ) : (
              <>
                <WatBotMessages items={watbot.items} pending={watbot.pending} onStop={watbot.stop}
                  feedback={watbot.conversationId ? { conversationId: watbot.conversationId, onRepair: (id, label) => { void watbot.repair(id, label); } } : undefined} />
                {(historyError || (watbot.status && !watbotNoticeCovers(watbot.status, watbotStatus))) && (
                  <p role="alert" data-testid="watbot-error" className="text-sm text-danger">{historyError ?? WATBOT_ERROR_COPY[watbot.status!] ?? WATBOT_ERROR_COPY.watbot_failed}</p>
                )}
              </>
            )}
          </WatBotPanel>
        )}
      </div>

      <SolveDialog
        open={solveDialogOpen}
        onOpenChange={setSolveDialogOpen}
        modelId={modelId}
        p={pFromInputs(localInputs)}
        // CH4UX-6 — the max-coverage-us `pMax` arm that used to sit here is
        // DELETED as provably dead (and is deliberately NOT quoted verbatim
        // in this comment: MIG-8 greps this file as SOURCE TEXT, so a
        // quotation would count as a second declaration). Reason: this
        // dialog's whole built-in region is `{paramsSlot ?? (…)}`,
        // max-coverage-us is the only model that supplies a `paramsSlot`, so
        // the built-in `max={pMax}` slider never mounts for it. The one
        // fallback path (no `solveDialogParamsProps`, i.e. `localInputs ==
        // null`) can't render it either — that block is gated `p != null`
        // and `pFromInputs(null)` is undefined. Chapter 4's cap now lives in
        // exactly one place, the hoisted `optimizationParamsBaseProps`.
        // chen-bands-units, Part A (plan-review HIGH #5) — Chen's band
        // editor is re-enabled here too (`showBandEditor` omitted, defaults
        // true), edited through the SAME `activeBandLens`/
        // `handleOptimizationParamsChange` as OptimizationParametersTab, so
        // the two surfaces can never drift onto two different states.
        // CH4UX-4 — Chapter 4 renders the REAL parameter tab here. Every
        // other model passes nothing and keeps SolveDialog's built-in
        // controls verbatim.
        paramsSlot={
          modelId === "max-coverage-us" && solveDialogParamsProps
            ? <OptimizationParametersTab {...solveDialogParamsProps} />
            : undefined
        }
        // MERGE (CH4UX x ch5-del-10) — CH4UX-6 deleted this prop as dead
        // because max-coverage-us, its only consumer at the time, now renders
        // the embedded tab via `paramsSlot` and never mounts the built-in P
        // slider. Chapter 5 then added delivery-teaching-us as a SECOND
        // consumer, and delivery gets NO paramsSlot — so its built-in slider
        // does mount and does need the cap. Restored for delivery only.
        // Deliberately not `max-coverage-us ? 26` here: that would re-add the
        // dead arm AND give MIG-8's source grep a second match.
        pMax={modelId === "delivery-teaching-us" ? 33 : undefined}
        gap={gapFromInputs(localInputs)}
        timeLimitSec={timeLimitSecFromInputs(localInputs)}
        // chen-bands-units, Part A/G — the DEDICATED band lens (decision
        // 1f), same source `OptimizationParametersTab` reads — this dialog
        // and that tab are a single source of truth for bands too, not just
        // p/gap/timeLimitSec.
        distanceBands={activeBandLens}
        // chen-bands-units, Task 14 Step 6a — no `?? "mi"` fallback;
        // `canonicalUnit` supersedes the legacy `distanceUnit` label prop.
        canonicalUnit={canonicalUnit}
        onChange={handleOptimizationParamsChange}
        onSolve={handleSolve}
        solveBlockedReason={solveBlockedReason}
      />

      {/* CH4UX-6 — mounted UNCONDITIONALLY from this component's single main
          return and self-gated on `phase`, per this repo's documented
          dialog-in-an-unreachable-branch gotcha. The timing props come from
          `lastJobSnapshot`, which survives `pollingJobId` resetting to null
          on both success and failure (see that state's own comment), so a
          failed job's frozen total stays visible on the error card. */}
      <SolveProgressOverlay
        phase={solvePhase}
        queuedAt={lastJobSnapshot?.queuedAt ?? null}
        startedAt={lastJobSnapshot?.startedAt ?? null}
        finishedAt={lastJobSnapshot?.finishedAt ?? null}
        jobStatus={lastJobSnapshot?.status}
        errorMessage={solveError}
        onAdjust={reopenSolveDialog}
        onClose={resetSolveState}
      />

      {/* chen-bands-units, Part A (decision 1i), Task 14 Step 5 — rendered
          UNCONDITIONALLY (see this file's own documented Dialog-in-an-
          unreachable-branch gotcha, CLAUDE.md): Workspace.tsx has a single
          return with no early-return branches, so this is always reachable
          regardless of which branch would otherwise trigger it. */}
      <DirtyNavPrompt
        open={dirtyNavPrompt.open}
        onSave={handleDirtyNavSave}
        onDiscard={handleDirtyNavDiscard}
        onCancel={handleDirtyNavCancel}
      />

      {/* SM-7 (D3) — cascade-delete confirmation. Workspace has one
          unconditional return, so this is always reachable. */}
      {modelId === "super-model" && currentScenario && (
        <SuperNetworkImportDialog
          open={superImportOpen}
          onOpenChange={setSuperImportOpen}
          scenarioId={currentScenario.id}
          isEmpty={superSavedIsEmpty}
          onApplied={handleSuperImportApplied}
        />
      )}
      {modelId === "super-model" && currentScenario && (
        <SuperRoadDistancesDialog open={superRoadOpen} onOpenChange={setSuperRoadOpen} scenarioId={currentScenario.id} onApplied={handleImportApplied} />
      )}
      <AlertDialog open={superDeleteTarget != null} onOpenChange={o => { if (!o) setSuperDeleteTarget(null); }}>
        <AlertDialogContent data-testid="super-delete-confirm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {superDeleteTarget?.id}?</AlertDialogTitle>
            <AlertDialogDescription data-testid="super-delete-count">
              This also deletes {superDeleteTarget && localInputs ? referencingRows(localInputs as SuperInputsLike, superDeleteTarget.table, superDeleteTarget.id) : 0} referencing row(s).
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="super-delete-confirm-button"
              onClick={() => {
                const t = superDeleteTarget;
                setSuperDeleteTarget(null);
                if (t && !isBrowsingHistoryNow) setLocalInputs(prev => (prev ? cascadeDelete(prev as SuperInputsLike, t.table, t.id) : prev));
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* A4.1 — create-scenario dialog, triggered by SidebarTree's "+".
          Workspace.tsx has a single unconditional return (no early-return
          branches like Studio.tsx's empty-scenarios states), so — unlike
          Studio.tsx's documented Dialog-in-an-unreachable-branch bug
          (CLAUDE.md's gotchas) — there's only one place this needs to be
          rendered, and it's always reachable. */}
      <Dialog open={showCreateDialog} onOpenChange={setShowCreateDialog}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>New scenario</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1">
              <Label className="text-xs">Scenario name</Label>
              <Input
                value={newScenarioName}
                onChange={e => setNewScenarioName(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter") handleCreateConfirm();
                }}
                placeholder="e.g. 5 Warehouses – West Coast"
                className="text-sm"
                autoFocus
                data-testid="input-new-scenario-name"
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              Starts with P = 3, CBC solver, default settings. You can change everything in the configure panel.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" size="sm" onClick={() => setShowCreateDialog(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              onClick={handleCreateConfirm}
              disabled={createScenario.isPending}
              data-testid="button-create-confirm"
            >
              {createScenario.isPending ? "Creating..." : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

    </div>
  );
}
