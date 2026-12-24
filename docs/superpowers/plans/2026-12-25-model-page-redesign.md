# Model Page Redesign and Table Standard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution in this repo** is agent-team dispatch per `AGENTS.md`, as in the Design Upgrade phases, not generic subagent-driven development (memory: next-phase orchestration).
> - **Worktrees:** the lead pre-creates one locked worktree per task:
>   ```bash
>   git worktree add --lock /Users/shubhamkr/nos-mpr-N -b mpr-N-work <mpr tip>
>   ```
>   The lead dispatches **without** `isolation`. The agent's first Bash command is `cd /Users/shubhamkr/nos-mpr-N && git rev-parse --abbrev-ref HEAD`, which must print `mpr-N-work`, else STOP. The lead fast-forwards or cherry-picks each commit onto the bundle branch `model-page-redesign`.
> - **Roles:** MPR-1 to MPR-8a use `frontend-engineer`. MPR-8b uses `solver-engineer` (manifest line + precheck) and `backend-engineer` (export rows). Each is reviewed by the lead on Opus plus `ponytail:ponytail-review`. MPR-9 uses `qa-sdet`, reviewed by a separate `fable` reviewer agent.
> - **Never delegate to GLM** (root hard rule #10).
> - Tasks run in the listed order, and every commit is green on its own.
> - If an agent stalls on the 600 s watchdog, inspect its worktree read-only and resume it with `SendMessage`. Never re-dispatch.

**Review:** a Codex adversarial review (2026-12-25, verdict needs-attention, 3 findings) is folded in. Findings CX1–CX3 are listed in the table below the technical decisions.

**Goal:** implement the approved spec `docs/superpowers/specs/2026-12-25-model-page-redesign-design.md` (owner decisions O1–O12). That means one table standard enforced in the shared table shell, autosave, a result-first model page with stale results kept visible, the WatBot docked layout, and three new Super Model result tabs, binding all eight models.

**Architecture:** every rule lives in a shared component:
- **Table:** `components/data-table/DataTable.tsx` plus its `ColumnDef` contract. Column kinds own alignment, format, units, the Columns menu and search. A guard test enforces it over one exported table registry.
- **Page shell:** `pages/Workspace.tsx` plus `SidebarTree`, the result card, and the WatBot panel.
- **Autosave:** Phase 6's `lib/autosave.ts` queue, carried over as written.
- **Per model:** tabs only supply columns and copy.

**Tech stack:** React 18 + Vite, TanStack Query v5 (Orval client, read-only), Tailwind, Leaflet, vitest + RTL (jsdom), Playwright. Python solver untouched, except one manifest field (MPR-8b).

## Global Constraints

Spec §1 and §6.2 bind every task. In addition:

**Rules**
- The standards bind every existing and future model (O10). Never add per-model alignment, formatting, header wording or toolbar layout. Extend the shared component instead.
- Desktop (1440) and tablet (768–1180 px) only; no phone layouts (O5).
- Never hand-edit `lib/api-zod/src/generated/**` or `lib/api-client-react/src/generated/**`. No task here needs a regen.
- No OpenAPI, DB or schema change. MPR-8b changes `solvers/super-model/manifest.json` and the server's export row builders (`services/templates.ts`), so it ships as a separate, second push (CX1).
- Every user-visible write failure goes through `describeWriteError` (`lib/describeWriteError.ts`), never `err.message`.
- Number formats (spec §4.2):
  - distance: whole numbers, one decimal under 10;
  - quantity and money: whole numbers with `en-US` separators;
  - rate: 2 decimals;
  - share: whole percent.
- Header vocabulary comes only from `components/data-table/vocabulary.ts` (MPR-1). Headers are sentence case.

**Repo guards** (keep green, never loosen a regex):
- `mutationErrorSurface.test.ts`, `historyReadOnlyGuards.test.ts`, `themeSurfaceGuard.test.ts`, `Workspace.TabCoverage.test.tsx`, `sortableEmptyHeaders.test.ts`, and the new `tableStandard.test.ts` (MPR-1).

**Per-task obligations**
- **Skills:** invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code, and `ponytail:ponytail-review` before committing (root hard rule #12; qa-sdet exempt).
- **Sweep:** `rg` `artifacts/studio/src` and `artifacts/studio/e2e/` for every testid, string and prop the task removes or renames. Fix every `src/` hit in the same commit. List the e2e hits in the task report; MPR-9 fixes them.
- **Changelog:** append `### MPR-N — …` to `docs/CHANGELOG-implementation.md` in the same commit. Measured numbers only; an unmeasured value is the literal `unknown`.
- **Gate (per task):**
  1. Zero concurrent vitest, checked without a `&&` chain:
     ```bash
     cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"
     ```
  2. `pnpm run typecheck`
  3. `pnpm --filter studio test`
  4. `pnpm --filter studio run typecheck:e2e`

  Run one suite at a time and never `pkill`. Check `docs/superpowers/flake-registry.md` before calling a failure a regression.
- **Affected e2e specs per task (CX3):**
  1. Every e2e spec the task's sweep hits is rewritten **in that task**.
  2. Those specs are run green locally with the two-server recipe (`artifacts/studio/e2e/CLAUDE.md`), always with `E2E_BASE_URL=http://localhost:<studio-port>`.
  3. Only then does the lead accept the task.

  MPR-9 is the final full sweep, not the first fix. No guard test is deleted or loosened to make an intermediate commit green.
- **Commit:**
  1. `[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN — commit refused"; exit 1; }`
  2. Build a static path list `P`, then run `git add -A -- ${=P}` and check that `git diff --cached --name-only` equals `P`.
  3. Run `git commit --only ${=P} -m "[MPR-N] …"`. The message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Technical decisions (no owner input needed)

| ID | Decision | Why / overkill check |
|---|---|---|
| D1 | **Kinds extend `ColumnKind`; `number` and `enum` stay as deprecated aliases until MPR-2.** `number` renders like `quantity` and `enum` like `text`. `tableStandard.test.ts` carries an asserted allow-list of tabs still using them. MPR-2 empties that list and deletes the aliases. | Keeps MPR-1 one green commit, so it doesn't have to touch 22 tabs. The allow-list is the repo's `ALLOWED_*` pattern, not a looser rule. |
| D2 | **Editable number inputs are a fixed 13 ch wide**, right-aligned with tabular figures. That fits values up to 999,999,999 with padding (the Super capacity 210,000,000 is 11 characters). | Spec §4.2 says "widest value + 3 ch". A fixed width is one CSS class, needs no per-render measuring, and gives every column the same rhythm. That's simpler with the same result for every value in the shipped datasets. |
| D3 | **Search is built into `DataTable`**: a `search?: (row) => string` prop, defaulting to the joined `value()` of visible columns. It shows past 10 rows (`FILTER_ROW_THRESHOLD`), is applied before the filter menu, and is part of the page reset key. | One implementation for every table. Without a search box, "search first" (O7) has nothing to stand on. |
| D4 | **The Columns menu** uses the existing `@/components/ui/popover`. Its state is a `localStorage` boolean per column, keyed `nos:table-cols:<tableId>:<columnId>`, read and written inside try/catch. Without `tableId`, optional columns stay hidden and no menu renders. | A per-viewer convenience, not shared state. Uses no new dependency. |
| D5 | **Fill height:** `tab-content-region` (`Workspace.tsx:4867`) becomes `flex flex-col`; the DataTable root becomes `flex min-h-0 flex-1 flex-col`, with its scroll body `min-h-[240px] flex-1 overflow-auto`. The `scrollClassName` prop is deleted, along with the `max-h-[55vh]` default (`DataTable.tsx:73`). | The spec removes every per-tab height; a prop left in place invites them back. |
| D6 | **`PAGE_SIZE` = 100** (`usePagedRows.ts:20`). The pager gains a range line: "Showing 1–100 of 2,600. Search to narrow it down." The existing testids are kept. | O7. Keeping the testids limits the e2e churn. |
| D7 | **Toolbar order** is fixed inside `DataTable`. Left: search, filter, count. Right: Columns, `renderToolbarAction`, `extra`, upload, download, action slot, add. `downloadAlign` is deleted. | Spec §4.1, T7. |
| D8 | **`PlaceCell`** is `EntityIdCell` (`components/tables/EntityIdCell.tsx`), restyled: name `font-medium`, ID `font-mono text-xs text-muted-foreground`. It moves to `components/data-table/PlaceCell.tsx`, and `EntityIdCell` re-exports it until MPR-2 removes the old import sites. | Reuse what's there (ponytail rung 2). |
| D9 | **Solve: no dialog.** `SolveDialog.tsx` is deleted. Run optimizer calls the solve path directly (`Workspace.tsx:3154-3165` area). The progress overlay's "Adjust & re-solve" navigates to `optimization-parameters`. A new "Keep working" button dismisses the overlay; the scenario chip then shows "Solving… n s" until the job settles (O11). | O11, spec §3.5. Every field the dialog held (P, gap, time limit, the Ch 4 objective) is already on `OptimizationParametersTab`. |
| D10 | **Stale is no longer a gate.** `SidebarTree` gets `hasAnyRun` instead of `hasSolvedRun` (`Workspace.tsx:4839`). The two `if (!hasFreshSolvedRun) return <StaleOutputBanner …/>` blocks (`:4322`, `:4473`) become "render the banner **above** the content". The banner's action calls `runOptimizer`. | O3. `hasFreshSolvedRun` stays as the source for the banner's visibility. |
| D11 | **Compare view** is a new output entity `compare` in the sidebar and `renderTabContent`. It reuses `CostSummaryTab`'s compare row model (`CostSummaryTab.tsx:154-221`), extracted into `components/workspace/tabs/CompareTab.tsx`, so `CostSummaryTab` loses its compare picker. | Spec §3.6. There's one row model and no duplicate. |
| D12 | **The result card** is `components/workspace/ResultCard.tsx`. It consumes `buildResultNarrative` (`lib/resultNarrative.ts:96`, which already covers every model including `super-model`) for the lead sentence, and the result's objective and status for the facts line. `OutputMapNarrative`'s popover is removed. | O1. It reuses the existing narrative, so there's no new copy engine. |
| D13 | **WatBot docked:** `WatBotPanel`'s `<aside>` (`WatBotPanel.tsx:44`, `w-[400px]`) becomes 380 px and sits in the body grid's third column at ≥ 1181 px. At ≤ 1180 px it is `fixed inset-y-0 right-0 z-[75] w-[min(420px,100%)]` with a shadow. The sidebar's auto-collapse (`Workspace.tsx:3114`, keyed on `max-width: 1279px`) is retuned to `1180px`. | O6. |

## Codex adversarial review findings (2026-12-25), folded in

| ID | Finding | Resolution |
|---|---|---|
| CX1 (high) | MPR-8's manifest change and its studio tabs aren't deploy-atomic. Render can run different revisions briefly. | **Verified and sharpened:**
- The studio shows result entries from the manifest that `GET /api/models` serves (`Workspace.tsx:1563-1564`, `:4476`).
- The export route also gates on it (`api-server/src/routes/scenarios.ts:684-689`).
- So the dangerous order is API first: an old studio would open Flows and Assignments for the Super Model with tabs that can't read its result shape. Studio first is safe, because without the manifest entry the new tabs never appear.

**Resolution:** MPR-8 is split.
- **MPR-8a** (studio Super branches, dormant) ships in the first push.
- **MPR-8b** (manifest `outputGrids` + server export support) ships in a **second push** after MPR-8a is verified live.
- **Rollback:** revert MPR-8b first, then the studio, never the reverse. |
| CX2 (medium) | `formatDistance` branched on the raw value, so 9.96 rendered "10.0". | Round to 0.1 first, then choose decimals. Boundary tests at ±9.94, ±9.95, ±9.96 and 10 were added to MPR-1 Step 1. |
| CX3 (medium) | Removing `SolveDialog` was under-scoped: 301 references across 7 source files, 15 unit and RTL test files and 21 e2e specs, with e2e fixes deferred to MPR-9. | Removing the dialog becomes its own task, **MPR-4a**. It carries the full inventory below and owns every hit, including the 21 e2e specs, run green inside the task. The rest of the header work becomes **MPR-4b**. The per-task affected-e2e rule (Global Constraints) applies to every task. |

## Writer and file inventory (verified on `1bd126e7`)

| Area | Files |
|---|---|
| Table shell | `components/data-table/{DataTable.tsx,types.ts,usePagedRows.ts,TablePager.tsx,entityCells.tsx}`, new `{formatCell.ts,PlaceCell.tsx,vocabulary.ts,ColumnsMenu.tsx,tableRegistry.ts}` |
| Table tabs (22) | `components/workspace/tabs/{Assignments,CapabilityMatrix,CostSummary,Customers,DeliveryCosts,Distances,Flows,JadeAssignments,JadeDistances,JadeFlows,LaneCosts,LegDistances,Mines,OpenWarehouses,Plants,ServiceStats,Stations,TransportCosts,Warehouses}Tab.tsx`, `components/workspace/super/{superTables.tsx,SuperTableTab.tsx,SuperDistancesTab.tsx}` |
| Shell | `pages/Workspace.tsx` (5,104 lines), `components/workspace/{SidebarTree,StaleOutputBanner,SolveProgressOverlay,SolveDialog}.tsx`, `components/{UnitToggle,ThemeToggle}.tsx`, `lib/chapters.ts` |
| Results | `components/workspace/tabs/{OutputMapTab,OutputMapNarrative,CostSummaryTab}.tsx`, `components/workspace/map/MapLegend.tsx`, `lib/resultNarrative.ts` |
| WatBot | `components/workspace/watbot/{WatBotPanel,WatBotStarters}.tsx` |
| Super outputs | `solvers/super-model/manifest.json`, `Workspace.tsx:4476` (`OUTPUT_ENTITY_TO_CAPABILITY`) |

Every table tab's current column ids, headers and kinds were extracted on `1bd126e7`. The per-tab change list in MPR-2 is built from that extraction; re-run `rg -n 'kind: "' <file>` at task time.

---

### Task MPR-1: the table standard in the shared shell

**Role:** frontend-engineer.

**Files:**
- Modify: `artifacts/studio/src/components/data-table/types.ts`, `DataTable.tsx`, `usePagedRows.ts`, `TablePager.tsx`, `entityCells.tsx`
- Create: `artifacts/studio/src/components/data-table/formatCell.ts`, `PlaceCell.tsx`, `vocabulary.ts`, `ColumnsMenu.tsx`, `tableRegistry.ts`
- Modify: `artifacts/studio/src/components/tables/EntityIdCell.tsx` (re-export only)
- Modify: `artifacts/studio/src/pages/Workspace.tsx:4867` (`tab-content-region` → `flex flex-col`)
- Modify (prop removals forced by the type change): `DeliveryCostsTab.tsx`, `DistancesTab.tsx`, `JadeDistancesTab.tsx`, `LaneCostsTab.tsx`, `LegDistancesTab.tsx`, `CapabilityMatrixTab.tsx` (`scrollClassName`); `AssignmentsTab.tsx`, `FlowsTab.tsx`, `JadeAssignmentsTab.tsx`, `JadeFlowsTab.tsx`, `OpenWarehousesTab.tsx` (`downloadAlign`)
- Test: create `src/__tests__/formatCell.test.ts`, `src/__tests__/tableStandard.test.ts`, `src/__tests__/DataTable.standard.test.tsx`; modify `src/__tests__/usePagedRows.test.tsx:11`

**Interfaces (Produces):**
```ts
// types.ts
export type ColumnKind =
  | "text" | "name" | "place" | "distance" | "quantity" | "money" | "rate" | "share"
  | "band" | "status" | "editNumber" | "reference" | "actions"
  | "number" /** @deprecated D1, removed in MPR-2 */ | "enum" /** @deprecated D1 */;
export const NUMERIC_KINDS: ReadonlySet<ColumnKind>;
export interface ColumnDef<T> {
  /* …existing fields… */
  /** Rendered as " (unit)" after the header; null = explicitly unitless (counts). */
  unit?: string | null;
  /** Hidden until switched on in the Columns menu (coordinates, ZIP). */
  optional?: boolean;
}
export interface DataTableProps<T> {
  /* …existing, minus scrollClassName, toolbar.downloadAlign… */
  /** Enables the Columns menu and names its localStorage key. */
  tableId?: string;
  /** Search haystack; default = visible columns' value() joined. */
  search?: (row: T) => string;
  /** Placeholder noun, e.g. "customers" → "Search customers". Defaults to countNoun. */
  searchNoun?: string;
}
// formatCell.ts
export function formatDistance(v: number): string;   // 1972.6 → "1,973"; 1.63 → "1.6"
export function formatQuantity(v: number): string;   // 138698 → "138,698"
export function formatMoney(v: number): string;      // 103466460.24 → "103,466,460"
export function formatRate(v: number): string;       // 0.07 → "0.07"
export function formatShare(v: number): string;      // 47.6 → "48%"
// PlaceCell.tsx
export function PlaceCell(props: { name: string; id: string }): JSX.Element;
// vocabulary.ts
export const HEADER: { readonly [key: string]: string };   // see Step 5
export const HEADER_VALUES: ReadonlySet<string>;
// tableRegistry.ts
export interface RegisteredTable { tab: string; columns: () => ColumnDef<any>[]; countNoun: string }
export const TABLE_TABS: RegisteredTable[];   // filled by MPR-2; empty array in MPR-1
```

- [ ] **Step 1: Write the failing formatter test** (`src/__tests__/formatCell.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { formatDistance, formatMoney, formatQuantity, formatRate, formatShare } from "@/components/data-table/formatCell";

describe("formatCell (spec §4.2)", () => {
  it("distance: whole numbers, one decimal under 10", () => {
    expect(formatDistance(1972.6675)).toBe("1,973");
    expect(formatDistance(389.42)).toBe("389");
    expect(formatDistance(1.63)).toBe("1.6");
    expect(formatDistance(0)).toBe("0.0");
  });
  it("distance: decides decimals on the ROUNDED value (CX2)", () => {
    expect(formatDistance(9.94)).toBe("9.9");
    expect(formatDistance(9.95)).toBe("10");
    expect(formatDistance(9.96)).toBe("10");
    expect(formatDistance(10)).toBe("10");
    expect(formatDistance(-9.96)).toBe("-10");
    expect(formatDistance(-9.94)).toBe("-9.9");
  });
  it("quantity and money: whole, en-US separators", () => {
    expect(formatQuantity(138698)).toBe("138,698");
    expect(formatQuantity(210000000)).toBe("210,000,000");
    expect(formatMoney(103466460.24)).toBe("103,466,460");
  });
  it("rate: two decimals; share: whole percent", () => {
    expect(formatRate(0.07)).toBe("0.07");
    expect(formatRate(10)).toBe("10.00");
    expect(formatShare(47.6)).toBe("48%");
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm --filter studio exec vitest run src/__tests__/formatCell.test.ts`
Expected: FAIL, `Failed to resolve import "@/components/data-table/formatCell"`.

- [ ] **Step 3: Implement `formatCell.ts`**

```ts
// MPR-1 (spec §4.2) — the one place table numbers are formatted. Adapters pass
// display-unit values (they already convert mi/km); this only formats.
const nf0 = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
// CX2 — decide decimals on the value as it will display (rounded to 0.1), so 9.96 shows "10", never "10.0".
export const formatDistance = (v: number) => {
  const r = Math.round(v * 10) / 10;
  return Math.abs(r) < 10 ? r.toFixed(1) : nf0.format(Math.round(v));
};
export const formatQuantity = (v: number) => nf0.format(Math.round(v));
export const formatMoney = (v: number) => nf0.format(Math.round(v));
export const formatRate = (v: number) => v.toFixed(2);
export const formatShare = (v: number) => `${Math.round(v)}%`;
```

Run the test again. Expected: PASS (4 tests).

- [ ] **Step 4: Write the failing shell test** (`src/__tests__/DataTable.standard.test.tsx`)

```tsx
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";

type R = { id: string; city: string; lat: number; flow: number };
const rows: R[] = Array.from({ length: 120 }, (_, i) => ({ id: `c-${i}`, city: i === 7 ? "Phoenix" : `City ${i}`, lat: 30 + i / 10, flow: 1000 * i }));
const cols: ColumnDef<R>[] = [
  { id: "city", header: "Customer", kind: "text", cell: r => r.city, value: r => r.city },
  { id: "lat", header: "Latitude", kind: "text", optional: true, cell: r => r.lat.toFixed(4), value: r => r.lat },
  { id: "flow", header: "Flow", unit: "units", kind: "quantity", cell: r => r.flow.toLocaleString("en-US"), value: r => r.flow },
];

describe("DataTable standard (spec §4.1–4.3)", () => {
  it("right-aligns numeric kinds and renders the unit in the header", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" testIds={{ table: "t" }} />);
    const th = screen.getByRole("columnheader", { name: /Flow/ });
    expect(th.textContent).toContain("(units)");
    expect(th.className).toContain("text-right");
    const firstFlowCell = within(screen.getByTestId("t")).getAllByRole("cell")[1];
    expect(firstFlowCell.className).toContain("text-right");
    expect(firstFlowCell.className).toContain("tabular-nums");
  });
  it("hides optional columns until switched on", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" tableId="test" />);
    expect(screen.queryByRole("columnheader", { name: /Latitude/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Columns/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Latitude" }));
    expect(screen.getByRole("columnheader", { name: /Latitude/ })).toBeTruthy();
  });
  it("searches before paging, counts, and pages at 100", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" testIds={{ count: "n" }} />);
    expect(screen.getByTestId("n").textContent).toBe("120 customers");
    expect(screen.getByText(/Showing 1–100 of 120/)).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Search customers" }), { target: { value: "phoenix" } });
    expect(screen.getByTestId("n").textContent).toBe("1 of 120 customers");
    expect(screen.queryByText(/Showing 1–100/)).toBeNull();
  });
  it("offers Clear search when nothing matches", () => {
    render(<DataTable rows={rows} rowKey={r => r.id} columns={cols} countNoun="customers" />);
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "zzz" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getAllByRole("row").length).toBeGreaterThan(2);
  });
});
```

Run: `pnpm --filter studio exec vitest run src/__tests__/DataTable.standard.test.tsx`
Expected: FAIL. The kind `quantity` doesn't exist yet, so typecheck fails, the header has no unit, and there's no searchbox.

- [ ] **Step 5: Implement types, vocabulary, PlaceCell and the paging change**

`types.ts`: replace `ColumnKind` and add the two fields and three props from **Interfaces**. Delete `scrollClassName` from `DataTableProps` and `downloadAlign` from `DataTableToolbar`. Add:

```ts
export const NUMERIC_KINDS: ReadonlySet<ColumnKind> = new Set<ColumnKind>(
  ["distance", "quantity", "money", "rate", "share", "editNumber", "number"],
);
```

`vocabulary.ts`:

```ts
// MPR-1 (spec §4.5) — the only source of table header words. Sentence case.
export const HEADER = {
  id: "ID", name: "Name", product: "Product", plant: "Plant", warehouse: "Warehouse", customer: "Customer",
  mine: "Mine", station: "Station", refinery: "Refinery", from: "From", to: "To", leg: "Leg", city: "City", state: "State",
  latitude: "Latitude", longitude: "Longitude", zip: "ZIP", status: "Status",
  demand: "Demand", demandServed: "Demand served", flow: "Flow", distance: "Distance", distanceBand: "Distance band",
  capacity: "Capacity", costPerUnit: "Cost per unit", rate: "Rate", minimum: "Minimum", cost: "Cost", base: "Base",
  override: "Override", utilization: "Utilization", share: "Share of demand", customersServed: "Customers served",
  actualProduction: "Actual production", enabledCapacity: "Enabled capacity", products: "Products", total: "Total",
} as const;
export const HEADER_VALUES: ReadonlySet<string> = new Set(Object.values(HEADER));
```

`PlaceCell.tsx`:

```tsx
// MPR-1 (spec §4.2 "place", D8) — "City, ST" with the ID as a quiet second line.
export function PlaceCell({ name, id }: { name: string; id: string }) {
  return (
    <span className="block leading-tight">
      <span className="block font-medium">{name}</span>
      <span className="block font-mono text-xs text-muted-foreground">{id}</span>
    </span>
  );
}
```

`EntityIdCell.tsx`: keep its props; render `location ? <PlaceCell name={formatCityState(location.city, location.state)} id={displayId} /> : <span className="font-mono">{displayId}</span>`.

`usePagedRows.ts:20`: `export const PAGE_SIZE = 100;`, and update the header comment ("fixed at 100 by spec 2026-12-25 §4.1"). Update `usePagedRows.test.tsx:11` to `expect(PAGE_SIZE).toBe(100)`.

`TablePager.tsx`: add a `total: number` prop and render it left-aligned:

```tsx
<span className="mr-auto text-xs text-muted-foreground">
  Showing {((page - 1) * PAGE_SIZE + 1).toLocaleString("en-US")}–{Math.min(total, page * PAGE_SIZE).toLocaleString("en-US")} of {total.toLocaleString("en-US")}. Search to narrow it down.
</span>
```

Rename the button label "Prev" to "Previous" and keep every testid.

`entityCells.tsx`:
- `DraftNumberInput`, `DemandCell` and `DistanceValueCell`: their input class becomes `"h-7 text-xs w-[13ch] text-right tabular-nums"` (D2; drop `font-mono`, `w-full`, `min-w-24` and `text-center`).
- `StatusToggle`: its wrapper drops `mx-auto`, so it is left-aligned.

- [ ] **Step 6: Implement `ColumnsMenu.tsx`**

```tsx
// MPR-1 (spec §4.3, D4) — optional columns (coordinates, ZIP) per table, per viewer.
import { Columns3 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button } from "@/components/ui/button";

const key = (tableId: string, col: string) => `nos:table-cols:${tableId}:${col}`;
export function readShown(tableId: string, col: string): boolean {
  try { return localStorage.getItem(key(tableId, col)) === "1"; } catch { return false; }
}
function writeShown(tableId: string, col: string, on: boolean) {
  try { localStorage.setItem(key(tableId, col), on ? "1" : "0"); } catch { /* private mode: in-memory only */ }
}
export function ColumnsMenu({ tableId, columns, shown, onChange }: {
  tableId: string; columns: { id: string; label: string }[]; shown: Set<string>; onChange: (next: Set<string>) => void;
}) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs"><Columns3 className="size-3.5" aria-hidden />Columns</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 space-y-1 p-3 text-sm">
        {columns.map(c => (
          <label key={c.id} className="flex items-center gap-2">
            <input type="checkbox" checked={shown.has(c.id)} onChange={e => {
              const next = new Set(shown); if (e.target.checked) next.add(c.id); else next.delete(c.id);
              writeShown(tableId, c.id, e.target.checked); onChange(next);
            }} />
            {c.label}
          </label>
        ))}
      </PopoverContent>
    </Popover>
  );
}
```

- [ ] **Step 7: Rewire `DataTable.tsx`**

1. **Alignment (replaces `:197` and `:226`):**
   ```tsx
   const align = (k: ColumnKind) => (NUMERIC_KINDS.has(k) ? "text-right tabular-nums" : "text-left");
   ```
   Use `cn("…", align(c.kind))` on `TableHead` and `TableCell`.
2. **Header unit:** inside the sort button and the plain header, render:
   ```tsx
   {c.header}{c.unit ? <span className="font-normal text-muted-foreground"> ({c.unit})</span> : null}
   ```
3. **Optional columns:**
   ```tsx
   const [shown, setShown] = useState(() => new Set(columns.filter(c => c.optional && tableId && readShown(tableId, c.id)).map(c => c.id)));
   ```
   `renderTable` filters `c => !c.hidden && (!c.optional || shown.has(c.id))`.
4. **Search (D3):**
   ```tsx
   const [q, setQ] = useState("");
   const hay = search ?? ((r: T) => columns.filter(c => !c.hidden).map(c => String(c.value(r) ?? "")).join(" "));
   const searched = q ? filteredRows.filter(r => hay(r).toLowerCase().includes(q.toLowerCase())) : filteredRows;
   ```
   Feed `searched` into sort and paging in place of `filteredRows`. Add `q` to `resetKey`. `noMatch` becomes `rows.length > 0 && searched.length === 0`. The count uses `searched.length` against `rows.length`, and always renders when `countNoun` is set.
5. **Toolbar (D7):**
   ```tsx
   <div className="mb-2 flex flex-wrap items-center gap-2" data-testid={testIds.toolbar}>
     {showSearch && <input type="search" aria-label={`Search ${searchNoun ?? countNoun ?? "rows"}`} placeholder={`Search ${searchNoun ?? countNoun ?? "rows"}`}
        value={q} onChange={e => setQ(e.target.value)} className="h-8 w-60 rounded-md border border-border bg-card px-2.5 text-sm" />}
     {showFilter && <FilterMenu … />}
     {countNoun && <span className="text-xs text-muted-foreground" data-testid={testIds.count}>{countText}</span>}
     <div className="ml-auto flex flex-wrap items-center gap-2">
       {optionalCols.length > 0 && tableId && <ColumnsMenu tableId={tableId} columns={optionalCols} shown={shown} onChange={setShown} />}
       {renderToolbarAction?.(searched)}{toolbar?.extra}{toolbar?.upload}{toolbar?.download}
       {saveSlot != null && <div className="contents" data-testid="data-table-save-slot">{saveSlot}</div>}
       {toolbar?.add}
     </div>
   </div>
   ```
   Here `showSearch = rows.length > FILTER_ROW_THRESHOLD`. `countText` is `"${searched.length} ${countNoun}"` when nothing is narrowed, else `"${searched.length} of ${rows.length} ${countNoun}"`, with numbers in `en-US` grouping.
6. **No match:** the no-match row renders `noMatchText` plus `<button type="button" className="underline" onClick={() => { setQ(""); clearAll(); }}>{q ? "Clear search" : "Clear filter"}</button>`.
7. **Fill height (D5):**
   - Root: `className="flex min-h-0 flex-1 flex-col"`.
   - Scroll body: `className="min-h-[240px] flex-1 overflow-auto"` (replacing `scrollClassName ?? DEFAULT_SCROLL`).
   - Delete `DEFAULT_SCROLL`.
   - Pass `total={searched.length}` to `TablePager`.
8. **Workspace:** at `Workspace.tsx:4867`, add `flex flex-col` to the `tab-content-region` class string.

Remove `scrollClassName=…` from the 6 tabs and `downloadAlign: "right"` from the 5 tabs listed under **Files**. Those are prop deletions only.

- [ ] **Step 8: Write the guard test** (`src/__tests__/tableStandard.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { TABLE_TABS } from "@/components/data-table/tableRegistry";
import { NUMERIC_KINDS } from "@/components/data-table/types";
import { HEADER_VALUES } from "@/components/data-table/vocabulary";

// D1 — tabs still on the deprecated `number`/`enum` kinds. MPR-2 empties this list.
const ALLOWED_LEGACY_KIND_TABS: string[] = [];
const ALIGN = /\btext-(left|right|center)\b/;

describe("table standard (spec §4.6)", () => {
  it("every registered table follows the column contract", () => {
    for (const t of TABLE_TABS) {
      expect(t.countNoun, `${t.tab}: countNoun`).toBeTruthy();
      for (const c of t.columns()) {
        const where = `${t.tab}.${c.id}`;
        if (c.kind === "number" || c.kind === "enum") expect(ALLOWED_LEGACY_KIND_TABS, where).toContain(t.tab);
        if (NUMERIC_KINDS.has(c.kind)) expect(c.unit !== undefined, `${where}: numeric column needs unit or unit: null`).toBe(true);
        expect(ALIGN.test(c.cellClassName ?? ""), `${where}: alignment is the shell's job`).toBe(false);
        if (typeof c.header === "string" && c.header !== "") expect(HEADER_VALUES.has(c.header), `${where}: header "${c.header}" not in vocabulary`).toBe(true);
      }
    }
  });
  it("is non-vacuous once MPR-2 registers the tabs", () => {
    // MPR-1 ships an empty registry; MPR-2 flips this to expect >= 22.
    expect(TABLE_TABS.length).toBeGreaterThanOrEqual(0);
  });
});
```

Create `tableRegistry.ts` exporting the `RegisteredTable` interface and `export const TABLE_TABS: RegisteredTable[] = [];`.

- [ ] **Step 9: Run the new tests, then the per-task gate**

Run: `pnpm --filter studio exec vitest run src/__tests__/formatCell.test.ts src/__tests__/DataTable.standard.test.tsx src/__tests__/tableStandard.test.ts src/__tests__/usePagedRows.test.tsx`
Expected: all PASS.

Then run the full per-task gate (Global Constraints). Existing RTL tests that assert `text-center`, "Prev", "Page 1 of" or a 50-row page will fail. Update each assertion to the new standard, never by weakening it, and list them in the report.

- [ ] **Step 10: Changelog and commit**

The changelog entry is `### MPR-1 — table standard in the shared shell`. It covers the kinds, `unit`, `optional`, search, Columns menu, fill height and `PAGE_SIZE` 100, with the test counts measured. Commit `[MPR-1] table standard in the shared DataTable shell` with the static path list.

---

### Task MPR-2: every table tab adopts the standard

**Role:** frontend-engineer. **Consumes:** everything MPR-1 produces.

**Files:** the 19 tab files and 3 Super files in the inventory; `components/data-table/tableRegistry.ts`; `components/data-table/types.ts` (delete the `number`/`enum` aliases, and make `countNoun` required); `src/__tests__/tableStandard.test.ts` (flip the second test to `toBeGreaterThanOrEqual(22)`).

**The rules applied to every column:**
- Map `kind: "number"` → `distance` | `quantity` | `money` | `rate` | `share` | `editNumber`, and `kind: "enum"` → `text` | `band` | `status` | `reference`, by what the column shows.
- Delete alignment and `font-mono` from `cellClassName`.
- Put the unit in `unit` and remove it from the header string (`unitSuffix(…)` calls become `unit: unitLabel`).
- Headers come from `HEADER.*`.
- Place columns use `kind: "place"` and render `<PlaceCell>` (or the restyled `EntityIdCell`).
- Latitude, Longitude and ZIP get `optional: true`.
- Every table gets a `tableId` (the tab id) and a `countNoun`.
- Distances "+ Add row" moves from the section footer into `toolbar.add` as "+ Add distance override" (Ch 3, Ch 4 and Ch 9 Distances, and Ch 5 Delivery). Delivery's add moves to `toolbar.add`.
- Each tab registers its column builder in `TABLE_TABS`.

**Per-tab changes** (columns from the extraction; ids unchanged):

| Tab | Changes |
|---|---|
| Customers | `id`+`city`+`state` → one `place` column `customer` (sort by name); `lat`/`lng`/`zip` `optional`; `demand` → `editNumber`, `unit` = demand unit; `status` → `status` with Active / Excluded |
| Warehouses (and Refineries) | `place` column; coordinates/`zip` optional; `capacity` → `editNumber` `unit` = demand unit; `status` → Candidate / Force open / Excluded (relabel only; stored values unchanged) |
| Plants, Mines, Stations | `place`; coordinates/`zip` optional; `capacity` and `demand` → `editNumber` with unit |
| Distances, Jade distances, Leg distances | `from`/`to` → `place`; `base` → `distance` (unit); `override` → `editNumber` (unit); Jade `cost` → `rate` `unit: "$ per ton"`; `min` → `text` |
| Lane costs | `from`/`to` → `place`; `cost` → `editNumber` with its money/distance unit |
| Delivery costs | `from`/`to` → `place` (was "W8 · Atlanta, GA" mono); `base` → `distance` `unit: "mi"`; `cost` → `editNumber` `unit: "$"` |
| Transport costs | `rate` → `editNumber` `unit` "$ per ton-mi"; `min` → `editNumber` `unit: "$ per ton"`, header `HEADER.minimum` |
| Assignments, Jade assignments | `customer`/`warehouse` → `place`, header `HEADER.warehouse` (was "Assigned Warehouse"); `distance` → `distance`; `flow` → `quantity` with unit; `band` → `band`; Jade `products` → `quantity` `unit: null` |
| Flows, Jade flows | `from`/`to`/`plant`/`warehouse`/`customer` → `place`; `product` → `text`; `distance` → `distance`; `flow` → `quantity` with unit; `band` → `band` |
| Open warehouses | `warehouse` → `place`; `flow` → `quantity` header `HEADER.demandServed`, unit = demand unit; `utilization` → `share`, header `HEADER.utilization` `unit: "%"` |
| Service stats (plant production) | `plant` → `place`; `product` → `text`; `actual`, `capacity` → `quantity` with unit; Utilization → `share` |
| Capability matrix (Ch 9) | already a grid; `plant` → `place`; product columns → `editNumber` `unit: "tons"` |
| Cost summary | the metric/value table is key–value: `value` → `money` or `distance` per row, through the formatter; header stays the scenario name (allow-listed as a non-vocabulary header, one named entry) |
| Super tables (`superTables.tsx`) | `HEADERS` replaced by `HEADER`; `lat`/`lng` → `optional`, header Latitude/Longitude; text inputs for city/state become plain text cells (read-only; edits go through the existing row dialog); `select` → `reference` listing `"City, ST"` names (product names for products) with the ID as the option hint; numbers → `editNumber` with units (Capacity `units`, Cost per unit `$`, Demand `units`, Distance `mi`) |
| Super capability and demand → grids (spec §4.4) | new view adapters in `superTables.tsx`: `capabilityGrid(inputs)` and `demandGrid(inputs)` pivot `plantProducts` / `demand` into one row per plant/customer and one `editNumber` column per product (+ `Total`, `quantity`). An edit writes the matching row (`{ plantId, productId, capacity, costPerUnit }` / `{ customerId, productId, demand }`), creating it when absent. The stored `inputs` shape, imports and exports are unchanged. |

- [ ] **Step 1: Write the failing grid test** (`src/__tests__/superGrids.test.ts`)

```ts
import { describe, expect, it } from "vitest";
import { demandGrid, setDemandCell } from "@/components/workspace/super/superTables";

const inputs = {
  products: [{ id: "product-1", name: "Product Family 1" }, { id: "product-2", name: "Product Family 2" }],
  customers: [{ id: "customer-1", city: "Los Angeles", state: "CA", lat: 34, lng: -118, status: "active" }],
  demand: [{ customerId: "customer-1", productId: "product-1", demand: 32007.5 }],
};
describe("Super demand grid (spec §4.4)", () => {
  it("pivots long rows into one row per customer, one column per product", () => {
    const g = demandGrid(inputs);
    expect(g.rows).toEqual([{ customerId: "customer-1", values: { "product-1": 32007.5, "product-2": 0 }, total: 32007.5 }]);
    expect(g.productIds).toEqual(["product-1", "product-2"]);
  });
  it("writes an edit back as a long row, creating it when absent, without touching the shape", () => {
    const next = setDemandCell(inputs.demand, "customer-1", "product-2", 100);
    expect(next).toEqual([
      { customerId: "customer-1", productId: "product-1", demand: 32007.5 },
      { customerId: "customer-1", productId: "product-2", demand: 100 },
    ]);
  });
});
```

Run it: FAIL, because the export is missing.

- [ ] **Step 2: Implement the grid adapters in `superTables.tsx`**

```ts
type DemandRow = { customerId: string; productId: string; demand: number };
export function demandGrid(inputs: { products: { id: string }[]; customers: { id: string }[]; demand: DemandRow[] }) {
  const productIds = inputs.products.map(p => p.id);
  const by = new Map(inputs.demand.map(d => [`${d.customerId}\u0000${d.productId}`, d.demand]));
  const rows = inputs.customers.map(c => {
    const values = Object.fromEntries(productIds.map(p => [p, by.get(`${c.id}\u0000${p}`) ?? 0]));
    return { customerId: c.id, values, total: Object.values(values).reduce((s, v) => s + v, 0) };
  });
  return { productIds, rows };
}
export function setDemandCell(demand: DemandRow[], customerId: string, productId: string, value: number): DemandRow[] {
  const i = demand.findIndex(d => d.customerId === customerId && d.productId === productId);
  if (i < 0) return [...demand, { customerId, productId, demand: value }];
  return demand.map((d, j) => (j === i ? { ...d, demand: value } : d));
}
```

Add `capabilityGrid` / `setCapabilityCell` with the same shape over `plantProducts` (`capacity` per product column, plus one `costPerUnit` column that writes the cost to every one of that plant's rows). Wire both into `SuperTableTab` for the `plantProducts` and `demand` tables. Run the test: PASS.

- [ ] **Step 3: Migrate the tabs** per the table above. Register each tab in `TABLE_TABS`, e.g.:
  ```ts
  { tab: "customers", columns: () => customerColumns(sampleCtx), countNoun: "customers" }
  ```
  `sampleCtx` is a minimal adapter context exported for the registry: export each tab's column builder as a pure function if it is inline today.

- [ ] **Step 4: Finish the guard.** Delete the aliases from `ColumnKind` and `NUMERIC_KINDS`, make `countNoun` required, set the second guard test to `expect(TABLE_TABS.length).toBeGreaterThanOrEqual(22)`, and run `tableStandard.test.ts`: PASS. Note that it fails on purpose if any tab is left unregistered, because `Workspace.TabCoverage.test.tsx` lists the table tabs: add one assertion there that every table tab id is in `TABLE_TABS.map(t => t.tab)`.

- [ ] **Step 5: Gate, sweep and commit.** Changed testids and strings to report: "Assigned Warehouse", "Total Flow", "Demand Served", "Lat", "Lng", "+ Add row", "Prev". Also report every per-tab header string. The changelog entry is `### MPR-2 — tables adopt the standard`. Commit `[MPR-2] every table tab adopts the table standard`.

---

### Task MPR-3: autosave (Phase 6, carried over)

**Role:** frontend-engineer.

**Source of truth:** `docs/superpowers/plans/2026-11-23-design-upgrade-phase-6.md`, tasks DU-6.1 to DU-6.3 and decisions OQ1–OQ8 and D1–D20. It is marked superseded by this task (O12) and stays the detailed reference.

- [ ] **Step 1: Re-ground.** Re-run every `rg -n` in Phase 6's "Writer and reader inventory" against the MPR-2 tip, and record the drifted line numbers in this task's report. MPR-1 and MPR-2 moved code in `DataTable` and the tabs; `Workspace.tsx` moved by about 20 lines in MPR-1.
- [ ] **Step 2: Execute DU-6.1** (the pure `lib/autosave.ts` queue + `autosave.test.ts`) exactly as written, as commit `[MPR-3a] autosave write queue`.
- [ ] **Step 3: Execute DU-6.2** (Workspace switch-over, Save/`DirtyNavPrompt` removal, Apply rename, `ToolbarSaveSlot` → `ToolbarActionSlot`) as commit `[MPR-3b] …`, with one change: the indicator (Phase 6 D13) renders **inside the scenario chip slot** in the header (`data-testid="autosave-status"`, same states). MPR-4b builds the chip around it; until then it sits where D13 puts it.
- [ ] **Step 4: Execute DU-6.3** (undo: header control + ⌘/Ctrl+Z) as commit `[MPR-3c] …`.
- [ ] **Step 5:** each sub-commit runs the per-task gate and writes its own changelog entry, `### MPR-3a/b/c`, noting "(Phase 6 DU-6.N)". Record Phase 6 OQ6's analytics meaning change, with the deploy date filled in at deploy time.

---

### Task MPR-4a: dialog-free solving (CX3)

**Role:** frontend-engineer. **Consumes:** MPR-3's `flushAutosave()` and `autosaveBlockedReason`.

**Contract:** Run optimizer solves directly with the saved Optimization Parameters; there is no `SolveDialog` (D9, O11). One commit, because removing the dialog and every reader of it is one contract.

**Full inventory** (`rg -l "solve-dialog-|SolveDialog|openSolveDialog|solveDialogOpen|reopenSolveDialog"` on `1bd126e7`, 301 hits). Every file below is owned by this task. Re-run the `rg` at task time and add any new hit.

**Source (7):**
- `pages/Workspace.tsx`
- `components/workspace/SolveDialog.tsx` (delete)
- `components/workspace/SolveProgressOverlay.tsx`
- `components/workspace/tabs/OptimizationParametersTab.tsx`
- `components/workspace/tabs/BandChipEditor.tsx`
- `hooks/useDistanceDraft.ts` (comment only)
- `lib/formatDistanceDisplay.ts` (comment only)

**Unit and RTL (15):**
- `SolveDialog.test.tsx` (delete; its P, gap and time-limit and blocked-reason cases move to `OptimizationParametersTab.test.tsx` and `Workspace.Header.test.tsx`, so no behaviour loses coverage)
- `OptimizationParametersTab.test.tsx`, `BandChipEditor.test.tsx`, `useDistanceDraft.test.ts`
- `noHardcodedDemandHint.test.ts`, `noHardcodedUnitFallback.test.ts` (source guards: repoint to the parameters tab, never loosen)
- `Workspace.Analytics.test.tsx`, `Workspace.Brazil.test.tsx`, `Workspace.DisplayedInputs.test.tsx`, `Workspace.Integration.test.tsx`, `Workspace.StaleOutputs.test.tsx`, `Workspace.Super.test.tsx`, `Workspace.test.tsx`, `Workspace.TransportCoal.test.tsx`, `Workspace.TwoEchelon.test.tsx`

**e2e (21):** `bundle2-fastfollow`, `chen-bands-units-qa`, `delivery-teaching`, `design-system`, `design-upgrade-p2`, `input-map-v2`, `input-tables-qa`, `jade-ch9-workspace-bundle`, `jade-transport-costs`, `jade-two-echelon`, `max-coverage-objective`, `max-coverage`, `posthog-analytics`, `quick-fixes`, `solve-overlay-contract`, `super-model`, `truthful-status`, `two-echelon`, `workspace-fixups-2`, `workspace-fixups`, `workspace-ux-r1-r9` (all `.spec.ts`).

- [ ] **Step 1: Failing test** in `Workspace.Header.test.tsx`: Run optimizer with no scenario has `title="Create a scenario first"`; with a scenario it starts the solve directly (`POST /solve` mock called, and no element with a testid starting `solve-dialog-` is ever rendered); the overlay's "Adjust & re-solve" opens `optimization-parameters`; "Keep working" closes the overlay and the chip shows "Solving… ".
- [ ] **Step 2: Implement D9:**
  - Delete `SolveDialog` and `solveDialogOpen`/`openSolveDialog`/`reopenSolveDialog`.
  - Rename the run entry point `runOptimizer()`. It awaits `flushAutosave()`, then calls the existing solve runner. Every former `openSolveDialog` caller calls `runOptimizer`, including `StaleOutputBanner`'s `onRunOptimizer`.
  - Run optimizer's `title` and `aria-describedby` show the first of: "Create a scenario first", `autosaveBlockedReason`, `solveBlockedReason`, `superReadinessBlockedReason`.
  - Delete `setSidebarCollapsed(true)` from the solve path (F19).
  - On the overlay, add "Keep working" (O11), and point "Adjust & re-solve" at `optimization-parameters`.
  - On `OptimizationParametersTab`, delete the in-tab Solve button and add the pointer line "Ready? Use Run optimizer at the top right, or press ⌘ ↵."
- [ ] **Step 3: Migrate every unit and RTL file** in the inventory. A test that opened the dialog to change P, gap or time now sets them on Optimization Parameters, then clicks Run optimizer. Guards are repointed, never deleted.
- [ ] **Step 4: Rewrite the 21 e2e specs.** Run them locally with the two-server recipe and `E2E_BASE_URL` set until they are green, then record the pass count.
- [ ] **Step 5:** run the gate. Changelog `### MPR-4a`, with the hit counts before (301) and after (0, except named historical comments). Commit `[MPR-4a] dialog-free solving; Keep working`.

---

### Task MPR-4b: header

**Role:** frontend-engineer. **Consumes:** MPR-3's `autosave-status` element and `autosaveBlockedReason`.

**Files:**
- Modify: `pages/Workspace.tsx` (header `:4740-4830`, solve `:3096-3170`, create dialog `:5069-5094`), `components/workspace/SolveProgressOverlay.tsx`
- Create: `components/workspace/SettingsPopover.tsx`, `components/workspace/ScenarioChip.tsx`
- Modify: `components/UnitToggle.tsx` and `components/ThemeToggle.tsx` (render inside the popover; AppShell's Landing mount unchanged)
- Test: extend `src/__tests__/Workspace.Header.test.tsx` (created in MPR-4a)

- [ ] **Step 1: Write failing header tests** (`Workspace.Header.test.tsx`), using the existing Workspace RTL harness (`renderWorkspace` from `Workspace.TabCoverage.test.tsx`'s helpers):

```tsx
it("moves unit and theme into a gear popover that the gear toggles", async () => {
  renderWorkspace({ modelId: "p-median-us" });
  expect(screen.queryByRole("group", { name: "Distance units" })).toBeNull();
  const gear = screen.getByRole("button", { name: "Display settings: units and theme" });
  await userEvent.click(gear);
  expect(screen.getByRole("group", { name: "Distance units" })).toBeTruthy();
  await userEvent.click(gear);
  expect(screen.queryByRole("group", { name: "Distance units" })).toBeNull();
});
it("shows Save this run only while viewing an older run", async () => {
  renderWorkspace({ modelId: "p-median-us", runs: 2, viewingRun: 2 });
  expect(screen.queryByTestId("button-save-as-scenario")).toBeNull();
  await userEvent.click(screen.getByTestId("button-result-back"));
  expect(screen.getByTestId("button-save-as-scenario")).toHaveTextContent("Save this run as a new scenario");
});
```

Run them and see them fail.

- [ ] **Step 2: Build `SettingsPopover.tsx`.** It is a gear `Button` (`aria-label="Display settings: units and theme"`, `aria-expanded`) wrapping `Popover` with `<UnitToggle />` and `<ThemeToggle />`, each in a `role="group"` with `aria-label` "Distance units" / "Theme". Footer text: "Applies to every model. Auto uses each model's own unit." Replace `Workspace.tsx:4790-4791` with `<SettingsPopover />`.
- [ ] **Step 3: Build `ScenarioChip.tsx`:**
  ```ts
  { name: string; p: number | null; autosaveSlot: ReactNode; solving: { seconds: number } | null }
  ```
  It renders the name (truncated with `title`), a `P n` badge when `p != null`, then `autosaveSlot`, or "Solving… n s" while `solving` is set. Mount it in the header after the title block. Move MPR-3's indicator into `autosaveSlot`.
- [ ] **Step 4: (moved to MPR-4a).** Nothing to do here; the dialog removal, Keep working and the Run reason are MPR-4a.
- [ ] **Step 5: Arrival and timing.**
  - On arrival: `toast({ title: \`Solved · ${qualityLabel} · ${openCount} ${facilityNoun} open\` })`, then open the result map.
  - A cache-hit result shows "Reused saved result (originally X s)", from the result's `runTimeSec` and its cache flag; the Output Map timing line reads the same source (F6).
- [ ] **Step 6: Header pieces.**
  - Subtitle `text-2xs` → `text-[13px]` (`:4759`).
  - Render `button-save-as-scenario` only when `!isLatestRun`, labelled "Save this run as a new scenario" (F36).
  - The stepper renders only when `runs.length >= 2`.
  - Shortcuts: one `window` keydown handler. `(metaKey||ctrlKey) && key === "Enter"` → run (ignored when the run is disabled); ⌘/Ctrl+Z is MPR-3's.
  - Focus ring: add one rule to `index.css`:
    ```css
    :where(button, a, input, select, textarea, [tabindex]):focus-visible { outline: 2px solid var(--focus-ring); outline-offset: 2px }
    ```
    Remove the per-component `focus-visible:ring-*` overrides in `SidebarTree`, `UnitToggle` and `ThemeToggle` that produce the browser blue or the near-black ring (F16).
- [ ] **Step 7: Create dialog** (`:5069-5094`, F27, F28): `<Label htmlFor="create-scenario-name">` with the input `id="create-scenario-name"`. The help text reads "Change P and other settings later under Optimization parameters." For models without P: "Change settings later under Optimization parameters."
- [ ] **Step 8: Number drafts and the P slider** (F23, F29). On `OptimizationParametersTab`, the gap and time-limit fields keep a string draft and validate on blur: "Enter a percentage from 0 to 100." / "Enter a whole number of seconds from 5 to 600." The P slider thumb gets `aria-label="Warehouses to open (P)"`. (The in-tab Solve button and the pointer line are MPR-4a.)
- [ ] **Step 9:** run the tests (PASS), then the gate. Rewrite and run green, in this task, every e2e spec using `button-unit-*`, `button-theme-*` or the subtitle (`rg` at task time). Changelog `### MPR-4b`. Commit `[MPR-4b] header settings popover, scenario chip, shortcuts, focus ring`.

---

### Task MPR-5: state and navigation

**Role:** frontend-engineer.

**Files:** `pages/Workspace.tsx` (`:1643`, `:4322`, `:4473`, `:4839`, `:4875-4882`), `components/workspace/{SidebarTree,StaleOutputBanner}.tsx`, `lib/chapters.ts`, `index.css`. Test: create `src/__tests__/Workspace.State.test.tsx`; update `SidebarTree` tests.

- [ ] **Step 1: Failing tests:**

```tsx
it("keeps stale results viewable under a banner (O3)", async () => {
  renderWorkspace({ modelId: "p-median-us", scenario: { stale: true, result: solvedFixture() } });
  const map = screen.getByTestId("sidebar-output-output-map");
  expect(map).not.toBeDisabled();
  await userEvent.click(map);
  expect(screen.getByRole("status")).toHaveTextContent("Your inputs changed after this result.");
  expect(screen.getByTestId("output-map")).toBeTruthy();
});
it("flags a name that disagrees with P (F8)", () => {
  renderWorkspace({ modelId: "p-median-us", scenario: { name: "Baseline P=3", inputs: { p: 4 } } });
  expect(screen.getByText(/name says P=3, but its settings say P 4/)).toBeTruthy();
});
it("moves through scenarios with arrow keys and opens the menu with Shift+F10 (F24)", async () => {
  renderWorkspace({ modelId: "p-median-us", scenarios: [{ id: 1, name: "A" }, { id: 2, name: "B" }], activeId: 1 });
  const a = screen.getByTestId("sidebar-scenario-1"), b = screen.getByTestId("sidebar-scenario-2");
  expect(a).toHaveAttribute("tabindex", "0"); expect(b).toHaveAttribute("tabindex", "-1");
  a.focus(); await userEvent.keyboard("{ArrowDown}");
  expect(b).toHaveFocus(); expect(b).toHaveAttribute("tabindex", "0");
  await userEvent.keyboard("{Shift>}{F10}{/Shift}");
  expect(screen.getByRole("menuitem", { name: "Rename" })).toBeTruthy();
});
```

- [ ] **Step 2: Stale results (D10).**
  - `hasAnyRun = currentScenario?.result != null`, passed to `SidebarTree` as `hasAnyRun`. Rename the prop and update `SidebarTree.tsx:384` to `disabled={!hasAnyRun}`.
  - Both `StaleOutputBanner` early returns become `<>{!hasFreshSolvedRun && <StaleOutputBanner …/>}{content}</>`.
  - `StaleOutputBanner` copy: "Your inputs changed after this result. You're looking at the last solve (P n). [Run optimizer]", with `role="status"`.
  - The Results heading shows an "inputs changed" tag when stale.
  - While viewing an older run (not the latest), every result view shows `role="status"` "You're viewing run n of m. This is an earlier result for this scenario." with a "Go to latest run" button that jumps the stepper to the last run (spec §3.2).
- [ ] **Step 3: Name check.** Add a pure helper:
  ```ts
  export function nameMismatchP(name: string, p: number | null): number | null {
    const m = /p\s*=?\s*(\d+)/i.exec(name);
    return m && p != null && Number(m[1]) !== p ? Number(m[1]) : null;
  }
  ```
  Put it in `lib/scenarioName.ts`, unit-tested with "Baseline P=3"/4 → 3, "p 4"/4 → null, "Map"/4 → null. When it is non-null, render the notice line under the header with a Rename action that opens the existing rename input.
- [ ] **Step 4: Sidebar.**
  - Scenario rows: full-width highlight, a `P n` tag, and `title` = the full name.
  - The active row's actions render always-visible as one "⋯" menu button opening Rename, Duplicate, and Delete with inline confirmation. Inactive rows keep the hover and focus reveal (`SidebarTree.tsx:536`).
  - Roving tabindex on the scenario list: ArrowUp/ArrowDown move, Enter selects, Shift+F10 or ContextMenu opens the menu.
  - Section label "Outputs" → "Results". View labels: "Output Map" → "Result map", "Service Stats" → "Service levels", plus "Customer assignments" and "Compare scenarios" (spec §3.8), changed in the sidebar entry labels only (entity ids and testids unchanged).
  - Selected text colour: `--primary-hover` in light theme (F40).
  - A "Skip to content" link first in the page targets `#tab-content-region` (give it `id` + `tabIndex={-1}`).
- [ ] **Step 5: Collapse (F19, F35).** Delete the auto-collapse on solve. The tablet default is collapsed at `max-width: 1180px` (retune `:3114`). Expanding at tablet widths overlays the content (absolute, shadow). On the rail, show scenario initials, with labels as tooltips.
- [ ] **Step 6: First run (F31).** Extend `Chapter` in `lib/chapters.ts` with optional `firstRun?: { headline: string; body: string; steps: [string, string][] }`. Fill it for all 8 chapters; counts are read from each model's dataset, which the executor measures and records. Replace `:4875-4882` with the shared layout: headline, body, numbered steps, the primary button, and an "Ask WatBot" chip calling `watbot.ask(<chapter starter 1>)`. The fallback copy is used when `firstRun` is absent. Super: "Start from the sample network" (`/samples/super-model-sample.json`, the existing import path) and "Import a file".
- [ ] **Step 7:** tests PASS, then the gate. Sweep "Outputs", `hasSolvedRun`, and the CTA copy. Changelog `### MPR-5`. Commit `[MPR-5] stale results stay viewable, name check, sidebar keyboard, first run`.

---

### Task MPR-6: results

**Role:** frontend-engineer.

**Files:**
- Create: `components/workspace/ResultCard.tsx`, `components/workspace/tabs/CompareTab.tsx`
- Modify: `OutputMapTab.tsx` (metric cards `:454-523`), `OutputMapNarrative.tsx` (remove the popover), `MapLegend.tsx:316`, `CostSummaryTab.tsx` (compare picker and row model move out), `pages/Workspace.tsx` (new `compare` output entity, `OUTPUT_ENTITY_TO_CAPABILITY`), `lib/resultNarrative.ts` (facts helper)
- Test: create `src/__tests__/ResultCard.test.tsx`, `src/__tests__/CompareTab.test.tsx`

**Interfaces (Produces):**
```ts
// lib/resultNarrative.ts
export interface ResultFacts { quality: "Proven optimal" | string; objectiveText: string; serviceText: string | null; timeText: string }
export function buildResultFacts(modelId: string, result: SolveResult, unit: "mi" | "km"): ResultFacts;
// ResultCard.tsx
export function ResultCard(props: { narrative: ResultNarrative | null; facts: ResultFacts; details: ReactNode; onAsk: (q: string) => void; askQuestion: string }): JSX.Element;
```

- [ ] **Step 1: Failing tests.**
  - `ResultCard` renders the lead sentence, "Proven optimal", the objective text, and a collapsed "Solver details" that holds the bounds.
  - `buildResultFacts("p-median-us", chapter3P4Fixture, "mi").objectiveText === "24.20 B demand-mi"` (fixture: `objective: 24199449769`).
  - `buildResultFacts("super-model", superP3Fixture, "mi").objectiveText === "$191.2 M"` (`objective: 191244369.6316`).
  - `CompareTab` pins the current scenario (checkbox checked and disabled), puts "Warehouses opened (P)" and "Open sites" first, marks added sites with `data-diff="added"` and dropped ones `data-diff="dropped"`, and shows "(-19.0%)" for 24,199,449,769 vs 29,873,735,731.
- [ ] **Step 2: `buildResultFacts`.**
  - Objective: money models use `$x.x M` when ≥ 1e6. Distance-objective models use `x.xx B demand-mi` when ≥ 1e9, else `x.x M demand-mi`. km multiplies by 1.609344 for distance objectives.
  - Service: the first band's share from `metrics.bandCoverage` when present ("43% of demand within 200 mi"), else null.
  - Time: from D9's timing source.
- [ ] **Step 3: `ResultCard`.**
  - A `section` card with the lead `<p>` in Source Serif at 18 px and the "Ask why these sites" chip.
  - The facts line: a check icon + "Proven optimal" as a term button with a tooltip.
  - `<details>` "Solver details" holds today's bounds, gap, solver and timing block, moved from `OutputMapTab.tsx:454-523`.
  - Mount it above the map in `OutputMapTab` and delete the old metric cards and `OutputMapNarrative`'s popover. Term definitions (a `TERMS` map): Proven optimal, Objective, demand-mi, bounds, gap (F26).
- [ ] **Step 4: Map.**
  - `fitBounds` on the drawn markers with `{ padding: [28, 28] }`, replacing the country-bounds fit (F33).
  - `MapLegend.tsx:316`: delete the 15% dim on tooltip open (F30). The hint text becomes `text-[13px]`, not italic (F39).
  - A collapse button on the legend.
- [ ] **Step 5: Summary and Compare.**
  - `CostSummaryTab` gets "Warehouses opened (P)" and "Open sites" as its first rows (F7), on models whose result lists open sites, and drops its compare picker.
  - Extract the compare row model (`CostSummaryTab.tsx:154-221`) into `CompareTab.tsx`, with a pinned current column (F12), added/dropped site chips, percentage deltas, and an "Ask WatBot to explain the difference" chip.
  - Add `compare` to the output sidebar list for every model with `costSummary` in its `outputGrids`, and to `renderTabContent`.
- [ ] **Step 6:** tests PASS, then the gate. Sweep `button-output-map-info`, `output-map-narrative`, the compare picker testids, and "Compare Scenario". Changelog `### MPR-6`. Commit `[MPR-6] result card, map fit, summary decision rows, Compare view`.

---

### Task MPR-7: WatBot layout and copy

**Role:** frontend-engineer.

**Files:** `components/workspace/watbot/{WatBotPanel,WatBotStarters}.tsx`, `pages/Workspace.tsx` (body grid, ask chips), tests in `src/__tests__/WatBotPanel*.test.tsx`.

- [ ] **Step 1: Failing tests.**
  - At 1440 px (`window.innerWidth` + `matchMedia` mock), the panel is a grid column (`data-layout="dock"`). At 1024 px it is `data-layout="sheet"` and the close button is in the panel header.
  - The placeholder is "Ask about this chapter…" with no messages, and "Ask a follow-up…" after one.
  - Starters for `activeTab="output-map"` list tab-tagged ones first.
- [ ] **Step 2: Layout (D13).** The body row becomes a grid `grid-cols-[auto_minmax(0,1fr)_auto]`. `WatBotPanel` gets `w-[380px]` in dock mode. At ≤ 1180 px it renders as `fixed inset-y-0 right-0 z-[75] w-[min(420px,100%)] shadow-xl`, and the close button sits in the header row (F1). Footer padding: `px-4` (F42).
- [ ] **Step 3: Copy.**
  - The placeholder uses `text-muted-foreground` (F41) and reads "Ask about this chapter…", or "Ask about this model…" for `super-model` (F37).
  - The context chip is one line, `truncate`, with `title` (F38).
  - `WatBotStarters`: sort tab-tagged starters first, at most two, then the chapter's (F11; the "For this tab" tag already exists).
- [ ] **Step 4: Inline ask chips.** The result card, Compare and the first-run screen render `<AskChip question=… />`, which calls the existing `watbot.ask(q, ctx)` through Phase 6's `afterFlush` (D18).
- [ ] **Step 5:** tests PASS, then the gate. Changelog `### MPR-7`. Commit `[MPR-7] WatBot docked and tablet sheet, view-aware starters, inline ask`.

---

### Task MPR-8a: Super Model result tabs in the studio (dormant)

**Role:** frontend-engineer.

**Contract (CX1):** the studio can render Flows, Customer assignments and Service levels for `super-model` results. The tabs stay **invisible in production** until MPR-8b's manifest advertises them, because the sidebar and content gates read `outputGrids` from `GET /api/models` (`Workspace.tsx:1563-1564`, `:4476`). The consumer ships before the producer (root Gotcha: "remove consumers before producers", here applied in the adding direction).

**Files:** `components/workspace/tabs/{FlowsTab,AssignmentsTab,ServiceStatsTab}.tsx` (a Super branch, or `components/workspace/super/SuperResultTabs.tsx` if a branch would exceed about 40 lines). Test: `src/__tests__/SuperResultTabs.test.tsx`, with a test manifest that includes the three grids. Also one RTL assertion that, **without** them in the manifest, the Super sidebar shows no Flows, Assignments or Service levels entry. That assertion is the dormancy check.

- [ ] **Step 1: Failing tests** (the fixture and the row counts below).
- [ ] **Step 2: Implement** on the standard table (kinds and filters as below). Service levels are computed client-side from `details.assignments`.
- [ ] **Step 3:** run the gate and the affected e2e (`super-model.spec.ts`). Changelog `### MPR-8a`. Commit `[MPR-8a] Super Model result tabs (dormant until manifest)`.

---

### Task MPR-8b: Super Model capability and exports (second push)

**Roles:** `solver-engineer` (manifest + precheck) and `backend-engineer` (export rows). One commit, because the manifest entry and the export route that gates on it are one contract.

**Ships separately:** on its own branch off the bundle, merged and pushed only **after** the first push (MPR-1 to MPR-8a, MPR-9) is verified live (CX1).

**Rollback order:** revert MPR-8b before any studio revert.

**Files:**
- Modify: `solvers/super-model/manifest.json` (`capabilities.outputGrids`: add `"assignments"`, `"flows"`, `"serviceStats"`)
- Modify: `artifacts/api-server/src/services/templates.ts` (export row builders such as `buildServiceStatsRows` at `:1833`, plus the assignments and flows builders), so `GET /scenarios/:id/export?entity=assignments|flows|serviceStats` returns rows for a `super-model` result instead of failing on its shape
- Test: api-server export tests for the three entities on a real `super-model` result fixture, plus the API registry test that pins `/api/models` capabilities

- [ ] **Step 1:** run `model-integration-precheck.md` for "new output grid on an existing model". Record each registration point's status in the task report; it is **mandatory**.
- [ ] **Step 2: Failing tests (for MPR-8a; MPR-8b adds the export tests),** using the committed real result shape (`supres3`-style fixture: `details.assignments[]` with `{ customerId, productId, warehouseId, flow, distanceMi }`, `edges[]` with `leg`, `fromId`, `toId`, optional `productId`, `flow`, `distance`):
  - Flows with the leg filter on "Plant → warehouse" shows 12 rows for the P 3 fixture. "Warehouse → customer" shows 100, with Product "All products".
  - Assignments shows 400 rows. The product filter "Family 1" shows 100.
  - Service levels: with the P 3 fixture, `within400` equals the share computed from assignments, asserted against a hand-computed value from the fixture.
- [ ] **Step 3: Implement** on the standard table: kinds `place`/`text`/`distance`/`band`/`quantity` with units; filters as `FilterMenu` select descriptors (leg, product). Service levels use the shared bar list plus the averages from `metrics.avgDistanceByLeg`.
- [ ] **Step 4: Gate**, plus `pnpm --filter api-server test`, `cd artifacts/api-server/src/solver && python3 -m pytest tests/ -x`, `python3 tests/e2e_accuracy.py`, and the registry API test. Run `super-model.spec.ts` locally with this commit's API so the tabs and Downloads appear. Changelog `### MPR-8b`, recording "second push; nos-api; rollback = revert this commit first". Commit `[MPR-8b] Super Model output grids and exports`.

---

### Task MPR-9: QA, sibling e2e specs and close-out

**Role:** qa-sdet (exempt from the simplicity skills). Reviewed by a separate `fable` reviewer agent.

- [ ] **Step 1: Real-browser walk** with both servers local (`artifacts/studio/e2e/CLAUDE.md` recipe), for all 8 models at 1440×900 and 1024×768, light and dark:
  1. first run;
  2. create;
  3. edit an input (watch "Saving…" → "Saved");
  4. run (overlay, Keep working, arrival toast);
  5. result card, map, every result tab and Compare;
  6. a stale edit (banner, results still viewable);
  7. WatBot dock and sheet (no messages sent).

  Store screenshots in the session scratchpad, not the repo. File each defect as a finding with model, viewport, theme and steps.
- [ ] **Step 2: Sibling specs** (root Gotcha). Rewrite every e2e spec the task reports listed:
  - `bundle6-ui-tweaks.spec.ts` and `wqf-c2-save-beside-filter.spec.ts` (Save flows, Phase 6 D17);
  - every `solve-dialog-*` user;
  - every spec reading "Prev", "Page 1 of", the old headers, `button-unit-*`/`button-theme-*`, or the compare picker.
- [ ] **Step 3: Close-out gates:**
  - `pnpm gate` (exit 3 = re-run serially);
  - `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate`;
  - `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py`;
  - `python3 artifacts/api-server/src/solver/tests/e2e_journey.py <API_BASE_URL> <section>` for every section.
- [ ] **Step 4: Impeccable re-critique** of `Workspace.tsx` on `/chapter-3` and `/super-model` (dual-agent). Expect P1 = 0 and a total above 25/40, and record the measured scores in the changelog.
- [ ] **Step 5: Changelog** `### MPR-9` with the gate numbers. Commit `[MPR-9] QA sweep, sibling e2e specs, close-out gates`.

---

### Process tasks (tracked; not optional)

- [ ] **P1. Bundle branch.** The lead creates `model-page-redesign` from the spec branch tip (which carries this plan) after the plan is approved, and creates each task worktree from the current bundle tip.
- [ ] **P2. Finishing.** After MPR-9: invoke `superpowers:finishing-a-development-branch`, then **stop and ask the owner** for merge approval (Branch discipline step 3).
- [ ] **P3. Merge, review and push**, each step separately approved:
  1. merge to local `main`;
  2. whole-branch review on the merged state;
  3. PRIV-1 scan, with the push conditional on a clean scan;
  4. push, but only when approved. A push deploys both services (render-ops).
- [ ] **P3b. Second push (CX1).** After P4 confirms the first push live, merge MPR-8b to `main` (its own approval), review it, and push it (its own approval). Then check `list_deploys`, and open the Super Model's Flows, Assignments and Service levels tabs and their Downloads in production.
- [ ] **P4. Deploy record.** Check `list_deploys` after the push. Verify both services, plus `/`, `/chapter-3` and `/api/healthz`, and record the result.
- [ ] **P5. Retro.** Run `/harness-retro MPR` and clean up the worktrees (after `git cherry` proof and owner approval).
