// SCU-2.P1 (spec B2.1) — the public contract of the shared Workspace table
// shell. P3/P4 adapters are written against these types only; DataTable.tsx
// is the single renderer. Kept in its own file so an adapter module can
// import the types without importing React components.

import type { ReactNode } from "react";

/** Drives alignment (numeric kinds → right) and filter auto-derivation (B2.2). MPR-1 (spec §4.2). */
export type ColumnKind =
  | "text" | "name" | "place" | "distance" | "quantity" | "money" | "rate" | "share"
  | "band" | "status" | "editNumber" | "reference" | "actions";

export const NUMERIC_KINDS: ReadonlySet<ColumnKind> = new Set<ColumnKind>(
  ["distance", "quantity", "money", "rate", "share", "editNumber"],
);

/** Explicit filter override. "range" maps to `useTableFilters`' "number". */
export type ColumnFilterKind = "text" | "select" | "range";

/** Raw value used for filtering and client export — never display text. */
export type CellValue = string | number | null;

export interface ColumnDef<T> {
  /** Stable id. Also the filter descriptor key, so FilterMenu emits
   * `filter-control-{id}`, `input-filter-{id}`, `checkbox-filter-{id}-{value}`. */
  id: string;
  header: ReactNode;
  /** MPF-9 (F19) — a TERMS key: shows a small info button after the header (a sibling of the sort button, never nested in it). */
  term?: string;
  /** FilterMenu label. Defaults to `header` when it is a string, else `id`. */
  filterLabel?: string;
  kind: ColumnKind;
  cell: (row: T) => ReactNode;
  value: (row: T) => CellValue;
  /** Overrides auto-derivation; `false` = this column is not filterable. */
  filter?: false | ColumnFilterKind;
  /** data-testid on this column's <td> for `row`. */
  cellTestId?: (row: T) => string;
  /** data-testid on this column's <th>. */
  headerTestId?: string;
  /** Extra classes on the <td> (e.g. "font-mono text-xs"); alignment and padding are the shell's. */
  cellClassName?: string;
  /** Filter-only column: never rendered (no <th>/<td>), still gets a filter descriptor
   * (e.g. CapabilityMatrix `state`, `CapabilityMatrixTab.tsx:65`). */
  hidden?: boolean;
  /** When this value changes, ONLY this column's active filter is cleared (e.g. the
   * JADE `band` filter when bands or the unit change, `JadeAssignmentsTab.tsx:277-280`). */
  filterResetKey?: string | number;
  /** QFX-4 — the header is a button cycling ascending → descending → off, ordering by
   * `value()`. Default true. Every empty-header (delete/action) column sets `false`
   * (`sortableEmptyHeaders.test.ts`). */
  sortable?: boolean;
  /** Rendered as " (unit)" after the header; null = explicitly unitless (counts). */
  unit?: string | null;
  /** Hidden until switched on in the Columns menu (coordinates, ZIP). */
  optional?: boolean;
}

/** Explicit literal testid mapping — nothing is auto-prefixed. Omitted = no attribute. */
export interface DataTableTestIds<T> {
  /** Outer wrapper <div> that holds toolbar + table(s) + pager. */
  root?: string;
  toolbar?: string;
  /** The <table> element (single-table mode; sections use `DataTableSection.tableTestId`). */
  table?: string;
  /** The single scroll wrapper <div> around the table(s) and pager, in both flat and sections mode. */
  scroll?: string;
  /** Always-visible counter in the toolbar (e.g. `text-jadeassignments-count`): "{filtered} of {total}", or the `countNoun` form ("4 plants" / "1 of 4 plants"). Omitted = no counter. */
  count?: string;
  row?: (row: T) => string;
  pager?: string;
  pagerPrev?: string;
  pagerNext?: string;
  pageIndicator?: string;
  /** Defaults to FilterMenu's own `button-filter-menu-trigger`. */
  filterTrigger?: string;
  /** Element rendered when `rows` is empty. */
  empty?: string;
  /** Skeleton rendered while `loading` (default `data-table-loading`). */
  loading?: string;
  /** The single full-width row rendered when the filter matches nothing. */
  noMatch?: string;
}

export interface DataTableToolbar {
  upload?: ReactNode;
  download?: ReactNode;
  add?: ReactNode;
  extra?: ReactNode;
}

/** Base + added rows rendered as titled groups under ONE toolbar, filter menu and pager. */
export interface DataTableSection<T> {
  id: string;
  title?: ReactNode;
  /** data-testid on the section wrapper <div>. */
  testId?: string;
  /** data-testid on this section's <table>. */
  tableTestId?: string;
  /** data-testid on this section's wrapper <div> around its <table> (not a scroll container). */
  scrollTestId?: string;
  /** Row testid for this section; overrides `testIds.row`. */
  rowTestId?: (row: T) => string;
  /** A row renders in the FIRST section whose `includes` is true; a row matching none is not rendered. */
  includes: (row: T) => boolean;
  /** Section-specific columns (e.g. added rows carry a delete column). Defaults to the table's `columns`. */
  columns?: ColumnDef<T>[];
  /** Rendered after this section's table (e.g. an inline add-row form + its error text). Always rendered. */
  footer?: ReactNode;
  /** Rendered in place of this section's table when NO row in `rows` belongs to it. */
  emptyState?: ReactNode;
}

/** Focus jump (`DistancesTab.tsx:459-479`, `JadeDistancesTab.tsx:441-505`). A new
 * `token` clears every filter, moves to the page holding the first matching row
 * and scrolls that row into view. */
export interface DataTableFocus<T> {
  token: string | number;
  matches: (row: T) => boolean;
}

export interface DataTableProps<T> {
  /** Already-effective rows (base ⊕ saved overrides ⊕ current edits ⊕ added), base rows first. */
  rows: T[];
  /** Unique per row; composite keys allowed (e.g. `${fromId}|${toId}`). Keep it stable and cheap: `pageResetKey` calls it for every row and sorts all keys on each render. */
  rowKey: (row: T) => string;
  /** May be rebuilt each render; DataTable/FilterMenu must not key effects on this array's identity. */
  columns: ColumnDef<T>[];
  testIds?: DataTableTestIds<T>;
  rowClassName?: (row: T) => string | undefined;
  toolbar?: DataTableToolbar;
  /** Rendered INSTEAD of table(s)/pager when `rows` is empty (toolbar slots still render).
   * With `sections` and no top-level emptyState, each section's own emptyState renders instead. */
  emptyState?: ReactNode;
  /** Text of the full-width row shown when the filter matches nothing. Default "No rows match the current filter." */
  noMatchText?: ReactNode;
  sections?: DataTableSection<T>[];
  focus?: DataTableFocus<T> | null;
  /** While true a skeleton replaces the body; it wins over `emptyState` and rows. */
  loading?: boolean;
  /** MPF-7 — rendered directly under the toolbar row, above the table: the inline add form. */
  belowToolbar?: ReactNode;
  /** Rendered inside the root after the pager (e.g. CostSummary's bands note). */
  footer?: ReactNode;
  /** Plural noun for the toolbar count: "4 plants" unfiltered, "1 of 4 plants" filtered. Without it: "N of M". */
  countNoun: string;
  /** WQF-C5 — rendered in the toolbar after `toolbar.extra`, given every row that matches the current filter
   * across ALL pages (before sort and paging) — for bulk actions such as Delivery Costs' Base multiplier. */
  renderToolbarAction?: (filteredRows: T[]) => ReactNode;
  /** Enables the Columns menu and names its localStorage key. */
  tableId?: string;
  /** Search haystack; default = visible columns' value() joined. */
  search?: (row: T) => string;
  /** Names a row in each cell's accessible name ("<column> for <rowLabel>"). Defaults to the first column's value. Needed when the first column is not unique (pair tables: many rows share one From). */
  rowLabel?: (row: T) => string;
  /** MUX-2: never render the search box, whatever the row count. */
  hideSearch?: boolean;
  /** Placeholder noun, e.g. "customers" → "Search customers". Defaults to countNoun. */
  searchNoun?: string;
  /** MPR-10b (F11) — the sort the table opens with (a column id, 1 = ascending, -1 = descending); clicking cycles as usual. */
  defaultSort?: { id: string; dir: 1 | -1 };
}
