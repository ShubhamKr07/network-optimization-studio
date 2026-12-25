# Model page redesign and table standard — design

Date: 2026-12-25 · Status: **approved by the owner 2026-12-25** (Lavish review; Q1 and Q2 decided) · Branch: `model-page-redesign-spec` (off `main` `9dd6607e`)

**Approved inputs:**
- The model page critique: Impeccable dual-agent review of `Workspace.tsx` on `/chapter-3`, 25/40, findings **F1–F42**. Local only: `.lavish/model-page-critique/` and `artifacts/studio/.impeccable/critique/2026-12-24T16-24-28Z__src-pages-workspace-tsx.md`.
- The table audit across all eight models, drift kinds **T1–T11**. Local only: `.lavish/table-standard/`.
- The interactive prototype the owner approved on 2026-12-25 ("Good to go"). It is built on the Super Model sample network with real solver results for P 2–5, and committed with this spec at `docs/superpowers/specs/assets/2026-12-25-model-page-prototype/` (synthetic sample data only).
- The Phase 6 autosave plan, `docs/superpowers/plans/2026-11-23-design-upgrade-phase-6.md`, which the owner folded into this work on 2026-12-25 (decision O9).

Line numbers below were read on `9dd6607e`; they drift, so the plan re-verifies each with `rg -n` at task time.

## 1. Goal and scope

**Goal.** Make every model's page one consistent, honest workspace:
- the answer comes first;
- the state of the inputs is always visible;
- every table follows one standard;
- the standard binds every existing and future model.

**The standard is binding (owner, 2026-12-25):** "These design standards must be applicable to all existing and future models where ever they share a layout or any UI component." So every rule in §3 and §4 lives in a shared component, never in a model's own tab. A new model gets the rules by using the shared pieces, and a guard test (§4.6) fails if a table bypasses them.

**In scope:**
- The model page shell (`pages/Workspace.tsx` and the components it composes) for all eight models: `p-median-us`, `max-coverage-us`, `transport-coal`, `p-median-brazil`, `delivery-teaching-us`, `two-echelon-jade-us`, `two-echelon-gold-au`, `super-model`.
- The shared table shell (`components/data-table/*`) and every table tab that renders through it (22 tabs).
- Autosave, carried over from Phase 6.
- Three Super Model result tabs: Flows, Customer assignments, Service levels.

**Out of scope:**
- Phone layouts. The studio targets desktop and tablet only (owner, 2026-12-24). The supported widths are 1440 and 768–1180 px; phone-only findings are retargeted to tablet.
- Solver logic.
- The admin console and the Instructor Panel.
- New solve features, such as a server-side solve cancel (§3.5 explains the choice).
- Landing and sign-in pages.

## 2. Owner decisions

| # | Decision | Date |
|---|---|---|
| O1 | **Result first.** The plain-language answer leads the result; solver bounds move behind "Solver details". (Priority 1 of the critique questions.) | 2026-12-24 |
| O2 | **Unit and theme settings** move from the header into one settings popover (gear) in the header. | 2026-12-24 |
| O3 | **Stale results stay visible.** When inputs change after a solve, results remain viewable under a clear "inputs changed" banner with Run optimizer, instead of being disabled. | 2026-12-24 |
| O4 | **All 42 critique findings are in scope.** Phone-specific ones (F1, F35, F42) apply at tablet width. | 2026-12-24 |
| O5 | **No phone target.** Desktop and tablet only. | 2026-12-24 |
| O6 | **WatBot placement:** a docked right panel that narrows the page instead of covering it (a sheet over the page on tablet), plus "Ask WatBot" shortcuts beside the result sentence, the Compare table and the first-run screen. Recommended in the prototype; the owner approved the prototype. | 2026-12-25 |
| O7 | **Tables:** coordinates and ZIP hidden behind a Columns menu; tables fill the height and page only past 100 rows, search first; IDs as a quiet second line under the place name; multi-product inputs (capability, demand) as grids with one column per product. | 2026-12-25 |
| O8 | **Prototype on the Super Model** is the reference build. The Chapter 3 version is superseded. | 2026-12-25 |
| O9 | **Autosave folds into this work**: Phase 6's design, decisions OQ1–OQ8 and D1–D20 carry over unchanged, except where §3.2 says otherwise. The prototype's manual "Save / Discard" bar is therefore **not** built. | 2026-12-25 |
| O10 | **The standards bind all existing and future models** wherever they share a layout or component. | 2026-12-25 |
| O11 | **Solve cancel (was Q1): "Keep working".** The overlay can be dismissed and the solve finishes in the background; no backend cancel. | 2026-12-25 |
| O12 | **Phase 6 plan (was Q2):** `2026-11-23-design-upgrade-phase-6.md` is marked superseded by MPR-3 and kept as the detailed reference. | 2026-12-25 |
| O13 | **Reused results read as reused.** The Compare table's runtime cell reads "7.1 s (reused)" for a result served from the cache (its time is the original solve's). The Compare CSV keeps runtime numeric and carries the flag in its own `reused` true/false entry. | 2026-12-25 |
| O14 | **The labeled sidebar stays open by default down to 1024 px; the icon rail is the default (and expands as an overlay) only below 1024 px**, e.g. 768 portrait. The sidebar and rail have targets of at least 44 px, a real-size "New scenario" button, and ONE expand control (the duplicate "Expand sidebar" buttons are merged). This supersedes MPR-5's rail default at 1180 px and below. WatBot's sheet threshold (MPR-7, 1180 px and below) is a separate breakpoint and is unchanged. | 2026-12-26 |
| O15 | **All 2 P1 and 15 P2 findings of the MPR-9 re-critique are fixed in this bundle before merge** (MPR-10a and MPR-10b). | 2026-12-26 |

## 3. The model page shell (every model)

### 3.1 Header

The header is the existing dark band with the olive rule. Left to right:
1. Back to labs.
2. Chapter label and title.
3. The one-line subtitle, 13 px (F39; it is 11 px today at `Workspace.tsx:4759`).
4. A **scenario chip**: the name, a "P n" badge on models that support P, and the autosave state (§3.2). This fixes F8, F19 and F5, and is the only place the active scenario name is always visible.
5. The run stepper "Run n of m", shown only when the scenario has two or more runs.
6. "Save this run as a new scenario", shown **only while viewing an older run** (F36).
7. WatBot.
8. Settings gear (O2): a popover holding Distance units (Auto / Miles / Kilometres) and Theme (Light / Dark / System). The gear toggles it, and Escape or an outside click closes it.
9. **Run optimizer**, the primary button.

Today the header holds 9–12 controls (F2), so this removes the unit and theme segmented controls from it.

Rules:
- **One verb:** "Run optimizer" everywhere (F13). The in-tab "Solve" button on Optimization Parameters is removed and replaced by a one-line pointer to Run optimizer and its shortcut.
- **Run optimizer disabled** carries its reason in `title` and an `aria-describedby` hint, for example "Create a scenario first" (F10). The existing `solveBlockedReason` and `superReadinessBlockedReason` feed it, and so does autosave's blocked reason (Phase 6 D10).
- **Shortcuts:** ⌘/Ctrl+Enter runs the optimizer (F25). ⌘/Ctrl+Z is undo, from Phase 6 D14, and is ignored inside text fields. There is no ⌘S: autosave makes it meaningless.
- **Focus:** one focus-visible ring on every interactive element, the olive `--focus-ring` with a 2 px offset, checked on the dark band and on dark cards (F16).

### 3.2 Input state: autosave, stale and the name check

Autosave is built exactly as Phase 6 specifies: one serialized, debounced per-scenario queue; one diff-effect enqueue point; flush before every reader and leaver; 20-step undo; `pagehide` keepalive; failure retained, with Retry, blocking Solve. That covers OQ1–OQ8 and D1–D20 of `2026-11-23-design-upgrade-phase-6.md`, re-grounded at plan time because its line numbers have drifted. Its indicator becomes part of the scenario chip (§3.1): nothing before the first edit, then "Saving…", "Saved", or the error sentence with Retry (Phase 6 D13 and OQ5). Its header Undo control (Phase 6 D14) sits beside the chip.

This replaces the prototype's manual-save bar, which demonstrated the states:
- **F5** (unsaved edits invisible on result tabs) becomes the "Saving…" window, at most about 1 s.
- **F9** (no save confirmation) becomes "Saved".
- **F22** (no discard) becomes Undo.

**Stale results (O3, F4):**
- Result entries in the sidebar stay clickable after inputs change. The Results heading carries an "inputs changed" tag.
- Every result view shows one banner above its content: "Your inputs changed after this result. You're looking at the last solve (P n). [Run optimizer]".
- The existing `StaleOutputBanner` is reused or extended to be that banner.
- `SidebarTree.tsx:384` today disables outputs with `disabled={!hasSolvedRun}`, which `Workspace.tsx:1643` derives as `result != null && !stale`. It becomes "has any run".
- The root rule ("`result` is left untouched when stale … always check `.stale`") stays true: the banner is how `.stale` is surfaced.

**Viewing an older run:** a banner reads "You're viewing run n of m … [Go to latest run]". Edits stay read-only there, as today.

**Name and P disagree (F8):** when a scenario name contains `P=n` (case-insensitive, optional `=`) and n differs from the scenario's P, a quiet notice under the header reads "This scenario's name says P=3, but its settings say P 4. [Rename]".

### 3.3 Sidebar

- **Sections** are Scenarios, Inputs, and Results. Results is renamed from "Outputs" to match the copy elsewhere.
- **Scenario rows** have a full-width highlight (F34), a "P n" tag (F8), the full name in `title`, and an always-visible "⋯" menu on the active row (F17). The menu holds Rename, Duplicate, and Delete with inline confirmation. Inactive rows reveal "⋯" on hover or focus.
- **Keyboard:** the scenario list uses a roving tabindex: arrow keys move, Enter opens, and Shift+F10 or the context-menu key opens the menu (F24). A "Skip to content" link is the first focusable element on the page.
- **Collapse:** the sidebar no longer collapses when a solve starts, and keeps whatever state it had (F19). At tablet widths (≤ 1180 px) it defaults to the icon rail, and expanding it overlays the content (F35). The rail shows each scenario as its initial, and labels appear as tooltips on focus or hover.
- **Selected-item contrast:** the selected text moves to `--primary-hover` (#48611E) on the selection tint, so it passes 4.5:1 in light theme (F40; it is 4.25–4.3:1 today). Dark theme already passes.

### 3.4 First run (every model)

The current one-sentence prompt (`Workspace.tsx:4875-4882`) is replaced by:
- a headline;
- one paragraph naming the dataset (counts read from the manifest or dataset);
- three numbered steps: create or import, set the model's key parameter, run;
- the primary button;
- an "Ask WatBot" chip (F31).

Each model supplies its headline and step text through its `chapters.ts` entry (new optional fields). A model without them falls back to generic copy, so a future model still gets the layout.

The create dialog's label gets `htmlFor` (F28), and its help text reads "Change P and other settings later under Optimization parameters" (F27). The Super Model's first run offers "Start from the sample network" and "Import a file", as the prototype does.

### 3.5 Solving

- **No dialog.** Run optimizer autosave-flushes, then solves with the saved Optimization Parameters. P, gap and time limit already live on that tab, as does Chapter 4's objective, so nothing is lost. `SolveDialog`'s blocked hint moves to the Run button's reason (§3.1). The failure card's "Adjust & re-solve" (`SolveProgressOverlay.tsx:196-235`) opens the Optimization Parameters tab instead of reopening the dialog.
- **Overlay:** the progress overlay keeps its phase names, elapsed clock, live region and focus return.
- **Arrival:** when a solve lands, a toast reads "Solved · proven optimal · n warehouses open" (or the model's equivalent), and the view opens on the result map.
- **Cached result (F6):** "Reused saved result (originally 7.1 s)" replaces "0.0 s", and the result map and Solution summary read one timing source.
- **F21, the overlay can't be dismissed:** there is no cancel endpoint today (`openapi.yaml` has none), so a true cancel needs a backend change. **Spec default: "Keep working".** It dismisses the overlay while the job finishes in the background, and the scenario chip shows "Solving… n s" until the result lands. The overlay's button says "Keep working", not "Cancel", so it never claims to stop the solver. The owner chose this over a backend cancel (O11).
- **Inputs:** number inputs keep a string draft and validate on blur, so clearing a field no longer snaps it to 0 or 120 (F23). The P slider gets `aria-label="Warehouses to open (P)"` (F29).

### 3.6 Results

**Result card, above the result map, on every model with a map (O1, F3, F18, F26).** It has three parts:
- A plain-language **lead sentence** from the existing narrative: `OutputMapNarrative.tsx` for p-median models. The Super Model and two-echelon models get the same treatment from their result metrics, as the prototype shows.
- One **facts line**: Proven optimal, the objective in readable form (`24.20 B demand-mi`, `$191.2 M`), the main service figure, and the solve time.
- An "Ask why these sites" chip.

The bounds, gap and solver move into a collapsed "Solver details". Terms (proven optimal, objective, demand-mi, bounds, gap) carry one-line definitions on hover or focus. Each model contributes only its sentence template; the card itself is shared.

**Map:**
- **Fit:** the map fits tightly to the data's markers (F33).
- **Legend:** it no longer dims to 15% under any tooltip (F30). It dims only on real overlap, or not at all.
- **Hint size:** the hint text is 13 px (F39).
- **Collapsing:** the legend can be collapsed.

**Solution summary** leads with the decision rows: "Warehouses opened (P)" and "Open sites", then cost and service rows (F7). On models without P, the first row is that model's decision.

**Compare scenarios is its own result view** in the sidebar (F7, F12), instead of a checkbox row inside Solution summary:
- The current scenario is pinned: checked, disabled, and labelled "current".
- The decision rows come first. Sites a compared scenario adds are highlighted, and sites it drops are struck through.
- Objective deltas show as a percentage.
- An "Ask WatBot to explain the difference" chip sits under the table.

Every result table follows §4.

### 3.7 WatBot (O6)

- **Desktop:** a docked right column, 380 px, narrows `main` instead of overlaying it.
- **Tablet (≤ 1180 px):** a sheet over the page, full height, `min(420px, 100%)` wide, with the close button always in view (F1, retargeted from phone).
- **Starters** are ordered by the current view; the tutor already receives `view`. Up to two starters tagged "For this view" come first (F11).
- **Context chip:** on one line with truncation, the full text in `title` (F38).
- **Placeholder:** "Ask about this chapter…" (or "…model…" for the Super Model) before the first message. It uses the muted-foreground token, so it passes 4.5:1 (F37, F41).
- **Footer:** a 16 px side gutter (F42).
- **Inline "Ask WatBot" chips** open the panel with the question filled in.
- **Unchanged:** WatBot's server, grounding and costs. A question asked with scenario context still waits for the autosave flush (Phase 6 D18).

### 3.8 Copy and vocabulary fixes

- "Excluded" everywhere for a left-out customer or facility (F14).
- "Customer assignments", "Service levels" and "Result map" as view names.
- "Distance overrides" is the Distances tab's add action, in the toolbar (F15, T7).

## 4. The table standard (every table, every model)

All 22 table tabs already render through `components/data-table/DataTable.tsx`, so the standard is enforced **in that shell and its column contract**, not by building a new table component.

**Overkill check:** a new component would duplicate a working shell, so it is rejected. Per-tab fixes without changing the shell are rejected too: that is exactly how the 11 drift kinds happened, and a guard could not stop them coming back. Tightening the one shared contract is the smallest change that closes the gap and keeps it closed.

### 4.1 Anatomy

**Toolbar**, in one order everywhere (T7):
- **Left:** search, the filter menu or filter chips, and the row count ("16 plant–products" or "4 of 16 plant–products"; always on, because `countNoun` becomes required).
- **Right:** Columns (only when the table has optional columns), bulk actions (e.g. Delivery Costs' Base multiplier), Upload, Download, and the one primary "+ Add …".
- **Not here:** no Save button (autosave). Super Model Import and Export stay in the actions slot (Phase 6 OQ7, `ToolbarActionSlot`).

**Table:**
- **Header:** sticky.
- **Height:** the table **fills the remaining height** of the view. The `DEFAULT_SCROLL = "max-h-[55vh] overflow-auto"` default (`DataTable.tsx:73`) and every per-tab `scrollClassName` override are removed (T8).
- **Paging:** only past **100** rows (`PAGE_SIZE` 50 → 100, `usePagedRows.ts:20`). The footer reads "Showing 1–100 of 2,600. Search to narrow it down." with Previous and Next.

**States**, all written (T10):
- empty: why, and what to do next;
- no match: with a Clear search or Clear filter action;
- loading: the existing skeleton.

### 4.2 Column types

`ColumnDef.kind` (`types.ts`) grows from `text | number | enum` into these types. Alignment and formatting become the shell's job; a tab can no longer set them.

| Type | Align | Format | Notes |
|---|---|---|---|
| `place` | left | "City, ST" with the ID as a quiet second line, 12 px mono, muted | Sorts and searches by name and ID (O7, T5) |
| `name` | left | plain text | Products, legs |
| `distance` | right | whole numbers, one decimal under 10; follows the unit setting | Unit in header |
| `quantity` | right | whole numbers with separators | tons or units, in header |
| `money` | right | whole dollars with separators | "$" in header for columns |
| `rate` | right | 2 decimals | e.g. "$ per unit-mile" in header |
| `share` | right | whole percent | |
| `band` | left | line swatch (colour and dash) + label like "200–400 mi" | Shared with the map legend |
| `status` | left | one segmented control, fixed words | Customers: Active / Excluded. Facilities: Candidate / Force open / Excluded |
| `editNumber` | right | input sized to the column's widest value + 3 ch, right-aligned, tabular figures; changed-value tint; per-row Undo | Replaces full-width inputs (T6) |
| `reference` | left | dropdown listing names, ID as hint | Replaces raw-ID dropdowns (Super today) |
| `actions` | right | last column, labelled icon buttons | Delete, Undo |

**Numbers:**
- Every number type right-aligns in tabular figures, in the UI face, not monospace (T1, T2). This replaces the `text-center` at `DataTable.tsx:197` and `:226`.
- A `unit` field on `ColumnDef` renders "(mi)" after the header label and follows the unit setting (T3). Cells show bare numbers.

### 4.3 Columns menu (O7)

- `ColumnDef.optional: true` marks a column the menu can show. Latitude, Longitude and ZIP are optional on every entity table and hidden by default.
- The menu's state is per table, per viewer, kept in `localStorage` as a convenience (wrapped in try/catch).

### 4.4 Multi-product inputs as grids (O7)

Plant capability and Demand render as grids: one row per plant or customer, and one column per product, generated from the model's product list. The columns are an `editNumber` per product plus a Total column.

| Model | Today | Becomes |
|---|---|---|
| Ch 9 JADE | Capability is already a grid (`CapabilityMatrixTab`). Demand per product sits on Customers as four columns. | Demand stays on Customers as product columns (already a grid). |
| Super Model | Capability is a long plant–product list (`superTables.tsx` `plantProducts`). Demand is a long customer–product list (400 rows in the sample). | Both become grids: 4 rows and 100 rows in the sample. |

**The stored shape does not change:** `plantProducts` and `demand` remain row lists in `inputs`, imports and exports. The grid is a view over them. An edit writes the matching row and creates it when absent. A capacity of 0 is a valid "doesn't make this product". **No API, schema or import-format change.**

### 4.5 Vocabulary (T4)

Headers use sentence case and come from one shared map, extending `HEADERS` in `superTables.tsx` into a shared module:

| Use | Replaces |
|---|---|
| Warehouse | Assigned Warehouse |
| Demand served (units) | Total Flow, Demand Served (Open warehouses) |
| Flow (tons) or Flow (units) | Flow |
| Distance (mi) | Distance, Miles, Base (mi) when it is the distance |
| Latitude, Longitude | Lat, Lng |
| Utilization (%) | Utilization, Utilization % |
| Distance band | Distance Band |
| Capacity (units), Cost per unit ($) | Capacity, Cost per unit |

### 4.6 Guard test

`src/__tests__/tableStandard.test.ts` imports every tab's column builder and checks every column:
- a number type has a `unit` or an explicit unitless flag;
- no column sets alignment classes;
- each header comes from the shared vocabulary;
- `countNoun` is present.

It walks the registered tables from one exported list (`TABLE_TABS`), not a grep, so a new tab that skips the list fails the existing `Workspace.TabCoverage.test.tsx` coverage check. Exceptions are named in an asserted allow-list (the repo's `ALLOWED_*` pattern), never by loosening the rule.

## 5. Super Model additions

The Super Model result already carries:
- per-product customer assignments (`details.assignments`, 400 rows for the sample);
- plant → warehouse flows by product, and warehouse → customer flows per customer (`edges`, 112 rows);
- costs by leg (`metrics`).

The studio shows none of the assignments or flows today (T11). Three new result tabs, built on the §4 standard:
- **Flows:** a leg filter (Plant → warehouse / Warehouse → customer), From, To, Product ("All products" on the outbound leg, where flows are per customer), Distance (mi), Distance band, Flow (units).
- **Customer assignments:** a product filter, Customer, Product, Warehouse, Distance (mi), Distance band, Flow (units).
- **Service levels:** share of demand within 200, 400, 800 and 1,600 mi of its warehouse, computed client-side from `details.assignments`; average distance by leg from `metrics.avgDistanceByLeg`; the farthest customer.

**Registration:**
- These tabs are gated by `capabilities.outputGrids` in `solvers/super-model/manifest.json` (read at `Workspace.tsx:4476`), so adding them changes a file under `solvers/`. That means a **nos-api** redeploy (root CLAUDE.md, render-ops skill).
- The export route gates on the same field (`api-server/src/routes/scenarios.ts:684-689`), so the server's export row builders must handle the Super Model result shape too (plan task MPR-8b).
- `model-integration-precheck.md` is **mandatory** for this task: an output grid is one of its registration points.
- Super uses its own result field names, so the existing `FlowsTab` and `AssignmentsTab` adapters gain a Super branch, or a Super adapter, behind the same shared table.

## 6. Delivery

### 6.1 Tasks (one contract per task; root "slice by contract" rule)

| Task | Contract | Main files |
|---|---|---|
| MPR-1 | The table standard in the shell: column types, `unit`, format presets, right alignment, fill height, `PAGE_SIZE` 100, toolbar order, required count, Columns menu, written states, the guard test | `components/data-table/*`, `__tests__/tableStandard.test.ts` |
| MPR-2 | Every table tab adopts the standard and vocabulary; Super capability and demand grids; Distances "+ Add" in the toolbar | `components/workspace/tabs/*`, `components/workspace/super/*` |
| MPR-3 | Autosave, Phase 6 DU-6.1 to DU-6.3 as written, re-grounded | `lib/autosave.ts`, `Workspace.tsx`, header indicator and undo |
| MPR-4 | Header and solving: settings popover, scenario chip, one verb, no solve dialog, Keep working, arrival toast, timing source, shortcuts, focus ring | `Workspace.tsx`, `SolveDialog.tsx` (removed), `SolveProgressOverlay.tsx`, `UnitToggle`/`ThemeToggle` |
| MPR-5 | State and navigation: stale results stay viewable with the banner, name/P notice, sidebar rows and keyboard, collapse rules, first run | `Workspace.tsx`, `SidebarTree.tsx`, `chapters.ts` |
| MPR-6 | Results: result card, map fit and legend, summary decision rows, Compare view | `OutputMapTab.tsx`, `OutputMapNarrative.tsx`, `MapLegend.tsx`, `CostSummaryTab.tsx`, new Compare view |
| MPR-7 | WatBot docked and sheet layout, view-aware starters, inline Ask chips, chip and placeholder fixes | `components/workspace/watbot/*`, `Workspace.tsx` |
| MPR-8 | Super Model Flows, Assignments and Service levels; manifest `outputGrids` | `solvers/super-model/manifest.json`, result tabs |
| MPR-9 | QA: real-browser check of every model at 1440 and 1024 px in light and dark; e2e sibling-spec sweep; close-out gates | `artifacts/studio/e2e/*` |

Order: MPR-1 → MPR-2 → MPR-3 → MPR-4 to MPR-7 → MPR-8 → MPR-9. MPR-3 goes before MPR-4 because the scenario chip shows autosave state.

### 6.2 Gates and process

- **Per task:** zero concurrent vitest, then `pnpm run typecheck`, `pnpm --filter studio test`, `pnpm --filter studio run typecheck:e2e`.
- **Close-out:**
  - `pnpm gate`;
  - `E2E_BASE_URL=http://localhost:<port> pnpm e2e:gate`;
  - `e2e_accuracy.py` and every `e2e_journey.py` section (MPR-8 touches `solvers/`).
- **Sibling specs (root Gotcha):** every UI-changing task lists the testids and strings it changes. MPR-9 rewrites the affected sibling e2e specs before merge. Known hits: `bundle6-ui-tweaks.spec.ts` (Save flows) and `wqf-c2-save-beside-filter.spec.ts` (Phase 6 D17), plus every spec that clicks `solve-dialog-*` (MPR-4).
- **Phase 6 guards** carry over: `mutationErrorSurface`, `historyReadOnlyGuards`, `themeSurfaceGuard`, and the deletion of `inputMapSaveWiring.test.ts`.
- **Code-writing roles** run karpathy and ponytail first, and ponytail-review before committing (root hard rule #12). No GLM (hard rule #10).
- **Deploy:**
  - nos-studio for everything.
  - nos-api for the Super Model manifest change and its export rows. **Amended 2026-12-25 after the Codex plan review (CX1):** these ship in a **second push**, after the studio, which already carries the dormant tabs, is live. The studio shows result tabs only when `GET /api/models` advertises them, so studio-first is safe and API-first is not. Rollback: revert the manifest change first.
  - No schema change.
  - A push to `main` deploys both services (render-ops skill).

## 7. Open questions

None. Q1 and Q2 were decided as O11 and O12.

## 8. Findings coverage

**Critique findings:**

| Findings | Where |
|---|---|
| F2, F8, F10, F13, F16, F19, F25, F36 | §3.1 |
| F4, F5, F8, F9, F22 | §3.2 |
| F17, F24, F34, F35, F40 | §3.3 |
| F27, F28, F31 | §3.4 |
| F6, F21, F23, F29 | §3.5 |
| F3, F7, F12, F18, F26, F30, F33 | §3.6 |
| F1, F11, F37, F38, F41, F42 | §3.7 |
| F14, F15 | §3.8 |
| F20, F32, F39 | §4.1, §4.2 and §3.1 |

**Table drift kinds:** T1–T10 are covered in §4. T11 is covered in §5.

**Retargeted to tablet (O5):** F1, F35 and F42.
