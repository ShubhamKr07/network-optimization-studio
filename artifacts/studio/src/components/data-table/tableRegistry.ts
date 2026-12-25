// MPR-1 (spec §4.6) — the registry tableStandard.test.ts walks. MPR-2 registers every table tab.
// A tab's columns come from its own exported pure builder, called here with a minimal sample context
// (no-op handlers, no products): the guard checks the column contract, not the data.
import { assignmentColumns } from "../workspace/tabs/AssignmentsTab";
import { capabilityMatrixColumns } from "../workspace/tabs/CapabilityMatrixTab";
import { summaryColumns } from "../workspace/tabs/CostSummaryTab";
import { customerColumns } from "../workspace/tabs/CustomersTab";
import { deliveryCostColumns } from "../workspace/tabs/DeliveryCostsTab";
import { distanceColumns } from "../workspace/tabs/DistancesTab";
import { flowColumns } from "../workspace/tabs/FlowsTab";
import { jadeAssignmentColumns } from "../workspace/tabs/JadeAssignmentsTab";
import { jadeDistanceColumns } from "../workspace/tabs/JadeDistancesTab";
import { jadePlantWarehouseColumns, jadeWarehouseCustomerColumns } from "../workspace/tabs/JadeFlowsTab";
import { laneCostColumns } from "../workspace/tabs/LaneCostsTab";
import { legDistanceColumns } from "../workspace/tabs/LegDistancesTab";
import { mineColumns } from "../workspace/tabs/MinesTab";
import { openWarehouseColumns } from "../workspace/tabs/OpenWarehousesTab";
import { plantColumns } from "../workspace/tabs/PlantsTab";
import { plantProductionColumns } from "../workspace/tabs/ServiceStatsTab";
import { stationColumns } from "../workspace/tabs/StationsTab";
import { transportCostColumns } from "../workspace/tabs/TransportCostsTab";
import { warehouseColumns } from "../workspace/tabs/WarehousesTab";
import { superAssignmentColumns, superFlowColumns } from "../workspace/super/SuperResultTabs";
import { gridColumns, SPECS, superColumns } from "../workspace/super/superTables";
import { TEXTBOOK_TRANSPORT_COSTS } from "@/lib/transportCosts";
import type { UnitApi } from "@/contexts/UnitContext";
import type { ColumnDef } from "./types";

export interface RegisteredTable {
  tab: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: () => ColumnDef<any>[];
  countNoun: string;
}

const noop = () => {};
const unit: UnitApi = { pref: "auto", setPref: noop, effectiveUnit: u => u, toDisplay: v => v, fromDisplay: v => v, format: v => String(v) };
const ids = new Set<string>();
const loc = () => undefined;
const label = (s: string) => s;

const warehouses = (header: string) => () => {
  const ctx = { header, hasStateColumn: true, hasZip: true, showCapacity: true, demandUnit: "units", disabled: false, precheckErrors: [], upsertBase: noop, upsertAdded: noop };
  return [...warehouseColumns(ctx, false), ...warehouseColumns(ctx, true)];
};
const superTable = (table: keyof typeof SPECS) => () => superColumns(table, {}, false, noop, noop);
const grid = (table: "plantProducts" | "demand") => () => gridColumns({ table, products: [], places: [], readOnly: false, edit: noop, editCost: noop });

const superResultCtx = { unit, distanceUnit: "mi" as const, productName: label };

export const TABLE_TABS: RegisteredTable[] = [
  { tab: "customers", countNoun: "customers", columns: () => {
    const ctx = { productMode: false, products: [], demandUnit: "units" as const, integerDemand: false, disabled: false, demandEditable: true, hasZip: true, hasStateColumn: true, precheckErrors: [], upsertScalar: noop, upsertProduct: noop, setProductDemand: noop, upsertAdded: noop };
    return [...customerColumns(ctx, false), ...customerColumns(ctx, true)];
  } },
  { tab: "warehouses", countNoun: "warehouses", columns: warehouses("Warehouse") },
  { tab: "refineries", countNoun: "refineries", columns: warehouses("Refinery") },
  { tab: "plants", countNoun: "plants", columns: () => [...plantColumns(false, false), ...plantColumns(true, false)] },
  { tab: "mines", countNoun: "mines", columns: () => {
    const ctx = { precheckErrors: [], readOnly: false, hasZip: true, upsertBase: noop, upsertAdded: noop };
    return [...mineColumns(ctx, false), ...mineColumns(ctx, true)];
  } },
  { tab: "stations", countNoun: "stations", columns: () => {
    const ctx = { precheckErrors: [], readOnly: false, demandUnit: "tons" as const, hasZip: true, upsertBase: noop, upsertAdded: noop };
    return [...stationColumns(ctx, false), ...stationColumns(ctx, true)];
  } },
  { tab: "distances", countNoun: "distances", columns: () => distanceColumns({
    unit: "mi", pref: "auto", canonicalUnit: "mi", readOnly: false, displayValue: label, resolvedDisplayId: label, resolvedLocation: loc,
    warehouseIdSet: ids, customerIdSet: ids, displayNumber: v => v ?? null, baseCell: () => null, isChangedRow: () => false, commitOverride: noop, clearOverride: noop,
  }) },
  { tab: "legDistances", countNoun: "distances", columns: () => legDistanceColumns({
    unit: "mi", pref: "auto", canonicalUnit: "mi", toDisplay: v => v, readOnly: false, resolvedDisplayId: label, resolvedLocation: loc, isChanged: () => false, commitDistance: noop, removeRow: noop,
  }) },
  { tab: "jadeDistances", countNoun: "distances", columns: () => jadeDistanceColumns({
    unit: "mi", pref: "auto", canonicalUnit: "mi", readOnly: false, searchText: label, resolvedDisplayId: label, resolvedLocation: loc,
    fromRoleId: () => ids, toRoleId: () => ids, displayNumber: v => v ?? null, baseCell: () => null, laneCost: () => null, isChangedRow: () => false, commitOverride: noop, clearOverride: noop,
  }) },
  { tab: "laneCosts", countNoun: "lane costs", columns: () => laneCostColumns({
    unit: "mi", pref: "auto", canonicalUnit: "mi", toDisplay: v => v, readOnly: false, resolvedDisplayId: label, resolvedLocation: loc,
    mineIdSet: ids, stationIdSet: ids, isChanged: () => false, commitCost: noop, removeRow: noop,
  }) },
  { tab: "deliveryCosts", countNoun: "lanes", columns: () => deliveryCostColumns({ readOnly: false, commitOverride: noop, clearOverride: noop }) },
  { tab: "transportCosts", countNoun: "legs", columns: () => transportCostColumns({
    canonicalUnit: "mi", transportCosts: TEXTBOOK_TRANSPORT_COSTS, rateConvert: { toDisplay: v => v, fromDisplay: v => v }, rateLabel: "$ per ton-mi", disabled: false, commitField: noop,
  }) },
  { tab: "capability-matrix", countNoun: "plants", columns: () => capabilityMatrixColumns({
    products: [], baseCapabilities: [], demandUnit: "tons", readOnly: false, resolvedPlantLocation: () => ({ city: "", state: "" }), resolvedPlantDisplayId: p => p.id, effectiveEnabled: () => false, toggle: noop,
  }) },
  { tab: "open-warehouses", countNoun: "warehouses", columns: () => openWarehouseColumns({ codeById: {}, showUtilization: true, demandUnit: "units" }) },
  { tab: "customer-assignments", countNoun: "customers", columns: () => assignmentColumns({ codeById: {}, unit, distanceUnit: "mi", demandUnit: "units" }) },
  { tab: "jade-assignments", countNoun: "customers", columns: () => jadeAssignmentColumns({ effectiveBands: [200, 400], bandsKey: "200,400", unit, distanceUnit: "mi" }) },
  { tab: "flows", countNoun: "flows", columns: () => flowColumns({ hasProduct: true, unit, distanceUnit: "mi", demandUnit: "units" }) },
  { tab: "jade-flows-pw", countNoun: "flows", columns: () => jadePlantWarehouseColumns({ unit, distanceUnit: "mi", resolvedUnitLabel: "mi" }, [200, 400], "200,400") },
  { tab: "jade-flows-wc", countNoun: "flows", columns: () => jadeWarehouseCustomerColumns({ unit, distanceUnit: "mi", resolvedUnitLabel: "mi" }, [200, 400], "200,400") },
  { tab: "service-stats", countNoun: "plant–products", columns: () => plantProductionColumns(undefined) },
  { tab: "cost-summary", countNoun: "metrics", columns: () => summaryColumns("Scenario") },
  { tab: "super-flows", countNoun: "flows", columns: () => superFlowColumns(superResultCtx) },
  { tab: "super-assignments", countNoun: "customer–products", columns: () => superAssignmentColumns(superResultCtx) },
  { tab: "super-products", countNoun: "products", columns: superTable("products") },
  { tab: "super-plants", countNoun: "plants", columns: superTable("plants") },
  { tab: "super-warehouses", countNoun: "warehouses", columns: superTable("warehouses") },
  { tab: "super-customers", countNoun: "customers", columns: superTable("customers") },
  { tab: "super-plantProducts", countNoun: "plants", columns: grid("plantProducts") },
  { tab: "super-demand", countNoun: "customers", columns: grid("demand") },
  { tab: "super-distances", countNoun: "distances", columns: superTable("distanceOverrides") },
];
