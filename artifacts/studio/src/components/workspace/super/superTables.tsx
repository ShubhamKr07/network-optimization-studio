import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";
import { useCellLabel } from "@/components/data-table/cellLabel";
import type { ColumnDef } from "@/components/data-table/types";
import { DeleteRowButton, DemandCell, DraftNumberInput, overrideSource, READ_ONLY_TITLE, StatusToggle } from "@/components/data-table/entityCells";
import { PlaceCell } from "@/components/data-table/PlaceCell";
import { formatDistance, formatQuantity } from "@/components/data-table/formatCell";
import { HEADER } from "@/components/data-table/vocabulary";
import type { SuperTable } from "@/lib/superNetwork";
import { superRowKey } from "@/lib/superFiles";

// F27 — the grid's own select/text/number controls take "<column> for <row>" from DataTable's CellLabelContext.
function CellSelect(props: ComponentProps<"select">) { return <select aria-label={useCellLabel()} {...props} />; }
function CellInput(props: ComponentProps<typeof Input>) { return <Input aria-label={useCellLabel()} {...props} />; }

export type Row = Record<string, unknown>;
/** DataTable row: the index is the React/row key, so editing an id cell never remounts its row. */
export type Item = { r: Row; i: number };
export interface SuperOptions {
  productIds?: string[]; plantIds?: string[]; customerIds?: string[];
  /** id -> display name (product name, "City, ST"); the select lists names with the ID as a hint. */
  labels?: Record<string, string>;
}

export type Spec =
  | { key: string; kind: "text" | "number" }
  | { key: string; kind: "select"; options: Exclude<keyof SuperOptions, "labels"> }
  | { key: "status"; kind: "status"; values: readonly string[] };

const ENTITY = (extra: Spec[]): Spec[] => [
  { key: "id", kind: "text" }, ...extra,
];
const SITE: Spec[] = [
  { key: "city", kind: "text" }, { key: "state", kind: "text" },
  { key: "lat", kind: "number" }, { key: "lng", kind: "number" },
];
export const SPECS: Record<SuperTable, Spec[]> = {
  products: ENTITY([{ key: "name", kind: "text" }]),
  plants: ENTITY(SITE),
  warehouses: ENTITY([...SITE, { key: "status", kind: "status", values: ["active", "forced_open", "inactive"] }]),
  customers: ENTITY([...SITE, { key: "status", kind: "status", values: ["active", "excluded"] }]),
  plantProducts: [
    { key: "plantId", kind: "select", options: "plantIds" },
    { key: "productId", kind: "select", options: "productIds" },
    { key: "capacity", kind: "number" }, { key: "costPerUnit", kind: "number" },
  ],
  demand: [
    { key: "customerId", kind: "select", options: "customerIds" },
    { key: "productId", kind: "select", options: "productIds" },
    { key: "demand", kind: "number" },
  ],
  distanceOverrides: [
    { key: "fromId", kind: "text" },
    { key: "toId", kind: "text" },
    { key: "miles", kind: "number" },
  ],
};

// MPR-2 — every word comes from the shared vocabulary (spec §4.5); the Add forms read this map too.
export const HEADERS: Record<string, string> = {
  id: HEADER.id, name: HEADER.name, city: HEADER.city, state: HEADER.state, lat: HEADER.latitude, lng: HEADER.longitude,
  status: HEADER.status, plantId: HEADER.plant, productId: HEADER.product, capacity: HEADER.capacity,
  costPerUnit: HEADER.costPerUnit, customerId: HEADER.customer, demand: HEADER.demand, fromId: HEADER.from, toId: HEADER.to,
  miles: HEADER.distance,
};
const UNIT: Record<string, string | null> = { capacity: "units", costPerUnit: "$", demand: "units", miles: "mi", lat: null, lng: null };
const STATUS_LABEL: Record<string, string> = {
  active: "Active", excluded: "Excluded", forced_open: "Force open", inactive: "Excluded",
};

/** MUX-17 (D-25): the TERMS shown in the note under each Super table; a table with no entry shows no note. */
export const SUPER_TABLE_TERMS: Partial<Record<SuperTable, readonly string[]>> = {
  warehouses: ["Warehouse status"],
  plantProducts: ["Plant capability", "Cost per unit"],
  demand: ["Demand by product"],
  distanceOverrides: ["Distance", "Override"],
};

export const ENTITY_TABLES = ["products", "plants", "warehouses", "customers"] as const;
export const isEntityTable = (t: SuperTable): t is (typeof ENTITY_TABLES)[number] => (ENTITY_TABLES as readonly string[]).includes(t);

const parseNum = (min: number | null) => (raw: string) => {
  if (raw === "") return null;
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return min == null ? n : Math.max(min, n);
};

export function superColumns(
  table: SuperTable,
  o: SuperOptions,
  readOnly: boolean,
  edit: (i: number, key: string, value: unknown) => void,
  remove: (item: Item) => void,
): ColumnDef<Item>[] {
  const tid = (it: Item, col: string) => `super-${table}-${superRowKey(table, it.r)}-${col}`;
  // MUX-8 (D-23): distance overrides are import-only — plain text, no editor and no per-row delete (Clear Overrides is the only removal).
  if (table === "distanceOverrides") {
    const name = (id: unknown) => { const l = o.labels?.[String(id)]; return l ? `${l} · ${id}` : String(id ?? ""); };
    return [
      { id: "fromId", header: HEADERS.fromId, kind: "reference", value: it => String(it.r.fromId ?? ""), cell: it => name(it.r.fromId) },
      { id: "toId", header: HEADERS.toId, kind: "reference", value: it => String(it.r.toId ?? ""), cell: it => name(it.r.toId) },
      { id: "miles", header: HEADERS.miles, kind: "distance", unit: UNIT.miles, filter: false, value: it => (it.r.miles as number) ?? null, cell: it => formatDistance(it.r.miles as number),
        cellTestId: it => `cell-${tid(it, "miles")}` },
      { id: "source", header: HEADER.source, kind: "text", filter: false, value: () => overrideSource({}), cell: () => overrideSource({}) },
    ];
  }
  const cols: ColumnDef<Item>[] = SPECS[table].map((s): ColumnDef<Item> => {
    const base = { id: s.key, header: HEADERS[s.key], value: (it: Item) => (it.r[s.key] as string | number | null) ?? null, cellTestId: (it: Item) => `cell-${tid(it, s.key)}` };
    if (s.kind === "number") {
      // lat/lng may be negative; every other number is >= 0 (miles > 0 is enforced server-side).
      const min = s.key === "lat" || s.key === "lng" ? null : 0;
      return { ...base, kind: "editNumber", unit: UNIT[s.key] ?? null, optional: s.key === "lat" || s.key === "lng", filter: false, cell: it => (
        <DraftNumberInput value={it.r[s.key] as number} parse={parseNum(min)} disabled={readOnly}
          onCommit={v => v != null && edit(it.i, s.key, v)} testId={tid(it, s.key)} />
      ) };
    }
    if (s.kind === "select") {
      const ids = o[s.options] ?? [];
      const labels = o.labels ?? {};
      const named = (id: string) => (labels[id] ? `${labels[id]} · ${id}` : id);
      return { ...base, kind: "reference", cell: it => (
        <CellSelect className="h-7 text-xs border rounded pl-1" value={String(it.r[s.key] ?? "")} disabled={readOnly}
          title={readOnly ? READ_ONLY_TITLE : undefined} data-testid={tid(it, s.key)}
          onChange={e => edit(it.i, s.key, e.target.value)}>
          {ids.includes(String(it.r[s.key] ?? "")) ? null : <option value={String(it.r[s.key] ?? "")}>{String(it.r[s.key] ?? "")}</option>}
          {ids.map(id => <option key={id} value={id}>{named(id)}</option>)}
        </CellSelect>
      ) };
    }
    if (s.kind === "status") {
      // Table words (spec §4.2): warehouses Candidate / Force open / Excluded; customers Active / Excluded. Stored values unchanged.
      const word = (v: string) => (table === "warehouses" && v === "active" ? "Candidate" : (STATUS_LABEL[v] ?? v));
      return { ...base, kind: "status", cell: it => (
        <StatusToggle options={s.values} value={String(it.r.status ?? "active")} disabled={readOnly}
          labelOf={word} activeClassOf={() => "bg-primary text-primary-foreground"}
          onChange={v => edit(it.i, "status", v)} testIdOf={v => `${tid(it, "status")}-${v}`} />
      ) };
    }
    // City and state are plain text here: edits go through the row dialog (map), not the grid.
    if (s.key === "city" || s.key === "state") return { ...base, kind: "text", cell: it => String(it.r[s.key] ?? "") };
    return { ...base, kind: "text", cell: it => (
      <CellInput className="h-7 text-xs min-w-24" value={String(it.r[s.key] ?? "")} disabled={readOnly}
        title={readOnly ? READ_ONLY_TITLE : undefined} data-testid={tid(it, s.key)}
        onChange={e => edit(it.i, s.key, e.target.value)} />
    ) };
  });
  cols.push({
    id: "delete", header: "", sortable: false, kind: "actions", filter: false, value: () => "",
    cell: it => <DeleteRowButton label="Delete row" disabled={readOnly} onClick={() => remove(it)} testId={tid(it, "delete")} />,
  });
  return cols;
}

// ---- Spec §4.4 — plant capability and customer demand as grids over the stored long rows ----

export type DemandRow = { customerId: string; productId: string; demand: number };
export type CapabilityRow = { plantId: string; productId: string; capacity: number; costPerUnit: number };
type Named = { id: string; city?: unknown; state?: unknown };

export function demandGrid(inputs: { products: { id: string }[]; customers: { id: string }[]; demand: DemandRow[] }) {
  const productIds = inputs.products.map(p => p.id);
  const by = new Map(inputs.demand.map(d => [`${d.customerId}\u0000${d.productId}`, d.demand]));
  const rows = inputs.customers.map(c => {
    const values = Object.fromEntries(productIds.map(p => [p, by.get(`${c.id}\u0000${p}`) ?? 0]));
    return { customerId: c.id, values, total: Object.values(values).reduce((sum, v) => sum + v, 0) };
  });
  return { productIds, rows };
}
export function setDemandCell(demand: DemandRow[], customerId: string, productId: string, value: number): DemandRow[] {
  const i = demand.findIndex(d => d.customerId === customerId && d.productId === productId);
  if (i < 0) return [...demand, { customerId, productId, demand: value }];
  return demand.map((d, j) => (j === i ? { ...d, demand: value } : d));
}

/** One cost per plant (the first stored row's); `setCapabilityCost` writes it to every row of that plant. */
export function capabilityGrid(inputs: { products: { id: string }[]; plants: { id: string }[]; plantProducts: CapabilityRow[] }) {
  const productIds = inputs.products.map(p => p.id);
  const by = new Map(inputs.plantProducts.map(r => [`${r.plantId}\u0000${r.productId}`, r.capacity]));
  const rows = inputs.plants.map(p => {
    const values = Object.fromEntries(productIds.map(k => [k, by.get(`${p.id}\u0000${k}`) ?? 0]));
    return {
      plantId: p.id, values, total: Object.values(values).reduce((sum, v) => sum + v, 0),
      costPerUnit: inputs.plantProducts.find(r => r.plantId === p.id)?.costPerUnit ?? 0,
    };
  });
  return { productIds, rows };
}
export function setCapabilityCell(rows: CapabilityRow[], plantId: string, productId: string, value: number): CapabilityRow[] {
  const i = rows.findIndex(r => r.plantId === plantId && r.productId === productId);
  if (i >= 0) return rows.map((r, j) => (j === i ? { ...r, capacity: value } : r));
  return [...rows, { plantId, productId, capacity: value, costPerUnit: rows.find(r => r.plantId === plantId)?.costPerUnit ?? 0 }];
}
export function setCapabilityCost(rows: CapabilityRow[], plantId: string, cost: number): CapabilityRow[] {
  return rows.map(r => (r.plantId === plantId ? { ...r, costPerUnit: cost } : r));
}

export type GridRow = { id: string; values: Record<string, number>; total: number; costPerUnit?: number };
export const demandGridRows = (g: ReturnType<typeof demandGrid>): GridRow[] => g.rows.map(r => ({ id: r.customerId, values: r.values, total: r.total }));
export const capabilityGridRows = (g: ReturnType<typeof capabilityGrid>): GridRow[] => g.rows.map(r => ({ id: r.plantId, values: r.values, total: r.total, costPerUnit: r.costPerUnit }));

/** F15 — grouped ("1,234") non-negative cell; an emptied field is not saved, the last value returns on blur. */
function GridNumber({ value, onCommit, disabled, testId }: { value: number; onCommit: (v: number) => void; disabled: boolean; testId: string }) {
  return <DemandCell value={value} onCommit={v => v != null && onCommit(v)} clearCommits={false} disabled={disabled}
    title={disabled ? READ_ONLY_TITLE : undefined} ariaLabel={useCellLabel()} testId={testId} />;
}

export interface GridColumnsCtx {
  table: "plantProducts" | "demand";
  products: { id: string; name: string }[];
  places: Named[];
  readOnly: boolean;
  /** Writes one product cell. */
  edit: (rowId: string, productId: string, value: number) => void;
  /** plantProducts only: writes the plant's cost to all its rows. */
  editCost: (rowId: string, value: number) => void;
}

/** Pure column set for the two grids, registered in `TABLE_TABS`. */
export function gridColumns(c: GridColumnsCtx): ColumnDef<GridRow>[] {
  const place = (id: string) => {
    const p = c.places.find(x => x.id === id);
    const name = p && p.city ? `${String(p.city)}${p.state ? `, ${String(p.state)}` : ""}` : id;
    return { name, id };
  };
  const tid = (id: string, col: string) => `super-${c.table === "plantProducts" ? "capability" : "demand"}-${id}-${col}`;
  return [
    {
      id: "place",
      header: c.table === "plantProducts" ? HEADER.plant : HEADER.customer,
      kind: "place",
      filter: "text",
      value: r => `${place(r.id).name} ${r.id}`,
      cell: r => { const p = place(r.id); return <PlaceCell name={p.name} id={p.id} />; },
    },
    ...c.products.map((k): ColumnDef<GridRow> => ({
      id: `product:${k.id}`,
      header: k.name,
      kind: "editNumber",
      unit: "units",
      filter: false,
      value: r => r.values[k.id] ?? 0,
      cell: r => (
        <GridNumber value={r.values[k.id] ?? 0} disabled={c.readOnly} onCommit={v => c.edit(r.id, k.id, v)} testId={tid(r.id, k.id)} />
      ),
    })),
    ...(c.table === "plantProducts"
      ? [{
          id: "costPerUnit", header: HEADER.costPerUnit, kind: "editNumber", unit: "$", filter: false,
          value: r => r.costPerUnit ?? 0,
          cell: r => (
            <GridNumber value={r.costPerUnit ?? 0} disabled={c.readOnly} onCommit={v => c.editCost(r.id, v)} testId={tid(r.id, "cost")} />
          ),
        } satisfies ColumnDef<GridRow>]
      : []),
    { id: "total", header: HEADER.total, kind: "quantity", unit: "units", filter: false, value: r => r.total, cell: r => formatQuantity(r.total) },
  ];
}
