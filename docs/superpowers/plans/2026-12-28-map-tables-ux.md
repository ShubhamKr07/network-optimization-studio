# Map and Tables UX (MUX) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Execution in this repo** is agent-team dispatch per `AGENTS.md`, as in the MPR and MPF bundles.
> - **Worktrees:** the lead pre-creates one locked worktree per task, from the current bundle tip:
>   ```bash
>   git worktree add --lock /Users/shubhamkr/nos-mux-N -b mux-N-work <mux tip>
>   ```
>   The lead dispatches **without** `isolation` (root Gotcha: `isolation: "worktree"` is racy). The agent's first Bash command is `cd /Users/shubhamkr/nos-mux-N && git rev-parse --abbrev-ref HEAD`, which must print `mux-N-work`, else STOP. Keep the base guard `git merge-base --is-ancestor <tip> HEAD`. The lead cherry-picks each commit onto the bundle branch `map-tables-ux` and re-gates.
> - **Roles:** MUX-1 to MUX-8, MUX-10, MUX-13, MUX-15, MUX-16 and MUX-17 use `frontend-engineer` (Sonnet). MUX-9, MUX-11, MUX-12 and MUX-14 cross the contract boundary (OpenAPI/Orval or api-server) and use `backend-engineer` (Sonnet), who may edit the studio side of the same commit. MUX-18 and MUX-19 use `qa-sdet`, reviewed by a separate `fable` reviewer agent. Every other task is reviewed by the lead on Opus plus `ponytail:ponytail-review`. No task needs `solver-engineer`: `solve.py` is not edited (root rule 6). No task needs `devops-engineer`.
> - **Never delegate to GLM** (root hard rule #10).
> - Tasks run in the listed order; every commit is green on its own.
> - If an agent stalls on the 600 s watchdog, inspect its worktree read-only (`git status --short`, `git log -1`) and resume it with `SendMessage`. Never re-dispatch.

**Two pushes (owner, 2026-12-28).** **Push 1** = MUX-1 to MUX-10 and MUX-13 to MUX-17, closed by QA task MUX-18 on branch `map-tables-ux`: no schema change, no ORS. **Push 2** = MUX-11, MUX-12 and QA task MUX-19 on branch `map-tables-road` (created from `main` after Push 1 is merged): the road cache tables, endpoints, Road UI and the Super move, after the manual schema push and `ORS_API_KEY`. Each push runs its own finish, merge, review, scan, approval and deploy-record cycle (process tasks P1–P6 for Push 1, P7–P12 for Push 2).

**Goal:** deliver the nine owner requests of 2026-12-28 (spec: `docs/superpowers/specs/2026-12-28-map-tables-ux-design.md`): a smaller, collapsible Output Map summary with only the key metrics visible; a pill legend and a bottom distance-band bar; an "Add entities" menu with city/ZIP search and Pick on map; a per-scenario distance method (Textbook, Road, Haversine) with a shared server-side road-distance cache and read-only distance tables; Export/Import vocabulary; a WatBot launcher on the two maps and a minimal icon; graphical Plant, Warehouse and Customer glyphs; a Compare table without search and a gated Compare entry; and the deferred P3 polish of the MPF re-critique plus the F19 term-tooltip gap (MUX-13 to MUX-17).

**Architecture:** every change lives in the component or service that already owns the surface.
- **Result card and maps:** `ResultCard` takes a `metrics` slot; `MapLegend` loses its band section to a new `DistanceBandBar` rendered inside `NetworkMap`; one `markerGlyphs.ts` builds the three glyphs for markers and the legend; the add flow is one `AddEntitiesMenu` plus one `LocationSearchField` shared by both create dialogs.
- **Distance method:** `services/distanceMethod.ts` enumerates a model's pairs and resolves the method into an overlay; `services/solveInputResolver.ts` is the ONLY caller and produces one `ResolvedSolveInput` (`{ modelId, inputs, resolved: { method, pairs, digest } | null }`) at enqueue time. The job hash, the result-cache key, the stored `input_snapshot`, `buildPayload`, the cache-hit path and recovery all consume that exact object and none recomputes (Codex CX-1). A shared table, `road_distance_cache`, backs Road, and Road fetches are serialised by a Postgres advisory lock with a persisted cooldown row (CX-2). The studio reads values through two read endpoints and never recomputes.
- **Shell:** `SidebarTree` gains per-entry reasons; Workspace mounts a `WatBotLauncher` inside the maps through a slot prop.

**Tech stack:** React 18 + Vite, TanStack Query v5 (Orval client, read-only), Tailwind, Leaflet/react-leaflet, Radix (existing `ui/dropdown-menu`, `ui/command`, `ui/popover`), Express + Drizzle, vitest + RTL, Playwright. `solve.py` is not edited.

## Global Constraints

The MPR spec (`docs/superpowers/specs/2026-12-25-model-page-redesign-design.md`) §1, §4 and §6.2 still bind every task, and so do MPR O1–O15 (O5 desktop and tablet only; O10 standards bind every model sharing a layout or component; O14 sidebar open down to 1024 px) and MPF O16–O18, except where the owner decisions below supersede them.

### Owner decisions (2026-12-28, binding)

| ID | Decision | Tasks |
|---|---|---|
| D-1 | Summary sentence 13 px (the 12–13 px body-small floor), not 50 % of 18 px. | MUX-4 |
| D-2 | Add entity dialog offers BOTH city/ZIP search AND Pick on map. | MUX-7 |
| D-3 | Distance method for every model EXCEPT `delivery-teaching-us` (owner: excluded, with a note saying why): Textbook (default, so `e2e_accuracy.py` stays untouched), Road, Haversine. | MUX-9, 10, 11, 12 |
| D-4 | Road distances fetched ONCE per model base network via OpenRouteService, cached server-side in a new table shared by all users; added-entity pairs fetched on demand and cached. `ORS_API_KEY` on `nos-api` is an owner action. | MUX-11, 12 |
| D-5 | Remove the Override column and the add-override forms from distance tables; the table is read-only for the chosen method; overrides only through Import; saved overrides kept, applied and shown. Supersedes MPF O18 for the four distance tables only. | MUX-8 |
| D-6 | WatBot launcher opens the CURRENT docked panel (narrows the page; tablet sheet). Ask chips stay. Supersedes only the entry point of MPR O6. | MUX-3 |
| D-7 | TWO pushes: Push 1 (UI, P3s, F19, Textbook/Haversine, read-only tables; no schema, no ORS) and Push 2 (road cache, endpoints, Road UI, Super move; after the manual schema push and `ORS_API_KEY`). Each has its own approvals and deploy record. | P1–P12 |
| D-16 | Super moves onto the shared road cache; its per-scenario data is adopted lazily, never rewritten (spec §7.4b). | MUX-11, 12 |
| D-17 | Scenario names unique per student per model. | MUX-14 |
| D-18 | **Unroutable road pairs (OQ-2):** the solve is BLOCKED and the pairs are listed, and the student is prompted to enter the missing distances in a small inline form that lists ONLY those pairs, one input each. Saved values are stored as overrides for that scenario; the main Distances table stays read-only. **A narrow, deliberate exception to D-5 (no manual entry), chosen explicitly by the owner.** Push 2. | MUX-11, MUX-12 |
| D-19 | **Clear overrides (OQ-3):** the Import menu gets "Clear Overrides", with a confirmation that says how many will be cleared. | MUX-8 |
| D-20 | **Search scope (OQ-4):** city/ZIP search for US models only; Brazil and Australia show a short note that search is not available there and to use Pick on map. | MUX-7 |
| D-21 | **Not-proven-optimal warning (OQ-5):** a one-line warning stays visible outside Solver details (S-11 confirmed). | MUX-4 |
| D-22 | **Glyph roles (OQ-6):** warehouse glyph for mines and refineries, customer glyph for stations; the fixed gold mine keeps its star. | MUX-6 |
| D-23 | **Super distance table (OQ-7):** Super's distance Add form is removed; import only, like every other distance table. | MUX-8 |
| D-24 | **Band toggles (OQ-10):** switching a distance band off hides its lane lines AND fades the customers served in that band. | MUX-5 |
| D-25 | **Help text on sortable headings (OQ-11):** no new info button in a sortable header; term help text goes UNDER the table. MPF-9's existing header `term` buttons stay as they are (spec §15). | MUX-17 |

| D-8 | Compare search box removed; Compare entry gated until two scenarios of the model have a stored result. | MUX-2 |
| D-9 | **F24 reverses MPR O13's "(reused)" label.** Replace it with plain wording in the runtime cell and the Compare CSV `reused` row; also plain wording for "No incumbent" and "Branching and bounding". | MUX-13 |
| D-10 | **F30 (D-17 scope):** auto-suffix duplicate scenario names on create, duplicate and rename ("Base" becomes "Base (2)"), with a short note. | MUX-14 |
| D-11 | **F21:** Title Case on buttons ("Run Optimizer", "Add Entities", "Export PNG"); sentence case everywhere else. Table headers stay sentence case (spec §4.5, `vocabulary.ts:1`). | MUX-13 |
| D-12 | **F27 is dropped** (owner: "Ignore"). | none |
| D-13 | **N8:** keep MPR O14 (icon-only rail below 1024 px); add tooltips, accessible names and a scroll cue when Results fall below the fold. | MUX-16 |
| D-14 | **Out of scope (owner 2026-12-28):** aligning Compare to the approved prototype (`index.html:675-690`), and the five minor review notes of the MPF whole-branch review. | none |
| D-15 | **P3 and P2 scope added:** the deferred MPF re-critique P3s (N4 to N12, N14, F21 to F26, F28 to F33) and the F19 gap (Term tooltips on JADE per-product demand columns and Super tables). | MUX-13 to MUX-17 |

### Spec decisions the owner may veto (spec §3, S-1 to S-14); all open questions are answered (D-18 to D-25)
Each task below states which S- decision it implements. A task whose behaviour depends on an open question builds the "Recommended default" in spec §14 and says so in its changelog entry; an owner answer that differs is a follow-up commit on the bundle branch, never a silent change.

**Rules**
- No per-model alignment, copy, layout or pickers: extend the shared component so every model gets the change (O10).
- Desktop (1440) and tablet (768–1180 px) only (O5).
- Never hand-edit `lib/api-zod/src/generated/**` or `lib/api-client-react/src/generated/**`. MUX-9 and MUX-11 change `lib/api-spec/openapi.yaml`, regenerate with Orval (`lib/api-spec/orval.config.ts`) and commit spec plus regenerated output together.
- `solve.py` is not edited; business rules enter as data (root rule 6). `e2e_accuracy.py` runs unmodified in MUX-9, MUX-11 and MUX-18 (root rule 2).
- Every scenario-scoped endpoint filters by the authenticated `user_id`; a non-owned scenario is 404, never 403 (root rule 5).
- Do NOT add `distanceMethod` to any manifest `required[]` (root Gotcha). Absent means Textbook.
- Every user-visible write failure goes through `describeWriteError` (`lib/describeWriteError.ts`), never `err.message`; a road error goes through `describeRoadError` (`SuperRoadDistancesDialog.tsx:9`).
- Header vocabulary comes only from `components/data-table/vocabulary.ts`; headers are sentence case. Term definitions come only from `TERMS` (`ResultCard.tsx:11`).
- **Density floor (N11, N12) binds every NEW control of this bundle**, not only the polish tasks: no text under 12 px, and every pointer target at least 24×24 px (checkbox, toggle, term trigger, delete button). This covers the WatBot launcher, the Legend pill, the Add Entities button, the band-bar swatches, the Source column text and the summary toggle. MUX-15 adds a guard that enforces it over the whole `src` tree.
- **Button casing (D-11):** button labels are Title Case ("Run Optimizer", "Add Entities", "Export PNG", "Fetch Road Distances"); every other string is sentence case. New buttons in this bundle follow it from the first commit.
- Every new testid is kebab-case and unique; a testid a task renames or removes is swept (below).

**Repo guards** (keep green, never loosen a regex): `mutationErrorSurface.test.ts`, `historyReadOnlyGuards.test.ts`, `themeSurfaceGuard.test.ts`, `Workspace.TabCoverage.test.tsx`, `sortableEmptyHeaders.test.ts`, `tableStandard.test.ts`, `rawErrorMessageSurface.test.ts`, `modelIdSetEquality.test.ts`, `registration.test.ts`, the `INPUT_FIELD_LABELS` coverage test. New guards name their exceptions in an asserted allow-list (root Gotcha: a syntactic enumeration defines its own blind spot; walk the tree).

**Per-task obligations**
- **Skills:** invoke `andrej-karpathy-skills:karpathy-guidelines` and `ponytail:ponytail` before writing code, and `ponytail:ponytail-review` before committing (root hard rule #12; qa-sdet exempt). Neither licenses cutting validation, accessibility or error handling.
- **Overkill check:** each task opens with a one-line check (root rule 11); the answers are in the table below.
- **Failing first:** every behaviour change starts with a test that is run and seen to FAIL for the stated reason, then the minimal code, then PASS. The task report quotes the failing output line.
- **Sweep:** `rg` `artifacts/studio/src` and `artifacts/studio/e2e/` for every testid, string and prop the task removes, renames or re-types. Fix every `src/` hit in the same commit AND every e2e hit in the same task (the affected specs are rewritten and run green inside the task; MUX-18 is the final full sweep, not the first fix). No guard test is deleted or loosened to make a commit green.
- **Changelog:** append `### MUX-N — …` to `docs/CHANGELOG-implementation.md` (bottom, most recent last) in the same commit. Measured numbers only; an unmeasured value is the literal `unknown`. Never write the narrative into `CLAUDE.md` (hard rule #9).
- **Gate (per task), in this order:**
  1. Zero concurrent vitest, checked without a `&&` chain:
     ```bash
     cnt=$(ps aux | grep "[v]itest" | grep -v "zsh -c" | wc -l | tr -d ' '); [ "$cnt" = "0" ] || echo "vitest busy: $cnt"
     ```
  2. Machine quiet: `uptime` (a load average above ~10 measures the machine: wait); stop leftover dev servers you started (`lsof -nP -iTCP -sTCP:LISTEN | grep -E ':(5[0-9]{3}|6[0-9]{3}|7[0-9]{3})'`, never `pkill`).
  3. `pnpm run typecheck`
  4. `pnpm --filter studio test; echo "exit=$?"` — check the exit code and the `Unhandled Errors` count, not only the pass count. For MUX-9 and MUX-11 also `pnpm --filter api-server test; echo "exit=$?"` and `(cd artifacts/api-server/src/solver && python3 -m pytest tests/ -x)`.
  5. `pnpm --filter studio run typecheck:e2e`
  6. The task's affected e2e specs, **one Playwright run at a time**, always with `E2E_BASE_URL=http://localhost:<studio-port>` (without it the run tests a remote deployment), using the two-server recipe in `artifacts/studio/e2e/CLAUDE.md`, with `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"` inline.
  Check `docs/superpowers/flake-registry.md` before calling a failure a regression; re-run a failing file twice in isolation; record new sightings there.
- **Commit:**
  1. `[ "$(git rev-parse --abbrev-ref HEAD)" != "main" ] || { echo "ON MAIN — commit refused"; exit 1; }`
  2. Build a static path list `P`, then `git add -A -- ${=P}` and check `git diff --cached --name-only` equals `P`.
  3. `git commit --only ${=P} -m "[MUX-N] …"`. The message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. One task = one commit (hard rule #4).

## Overkill check (root rule #11) and task table

Is the bundle overkill? No for eleven of the thirteen items, each of which is a direct owner request with a named surface. The two heavy items are the distance method (MUX-9 to MUX-12) and the glyphs (MUX-6). For the distance method the simplest alternative is a client-only toggle that changes the studio's displayed numbers; it does not bridge the gap because the solver reads `distances.json` server-side, so a client-only toggle would show one number and solve another. The server-resolved overlay is the smallest design that makes the displayed and solved numbers the same by construction.

| Task | Overkill? | Simpler alternative and why it does not bridge the gap |
|---|---|---|
| MUX-1 Export/Import | No | A find-and-replace misses template strings, toasts and `aria-label`s; the AST guard is ~60 lines and is the only thing that keeps new strings honest. |
| MUX-2 Compare | No | `hideSearch` is one boolean; the sidebar reason reuses the pre-run Results pattern. A new tooltip system is rejected. |
| MUX-3 WatBot launcher | No | A slot prop (`mapCornerSlot`) beats lifting WatBot state into every map tab. |
| MUX-4 Result card | No | Moving nodes between two existing containers; no new state beyond one collapse flag. |
| MUX-5 Legend and band bar | No | The bar must live inside `NetworkMap` so the PNG export carries the lane key; fading customers (D-24) reuses the assignment-to-band data the lanes already use, so it adds no new data. |
| MUX-6 Glyphs | Borderline | Keeping triangles and circles is simpler, but the owner asked for glyphs. One builder per glyph, shared with the legend, is the least code that cannot drift. |
| MUX-7 Add entities | No | One shared `LocationSearchField` serves both dialogs instead of two search UIs; the non-US note is one line of text. |
| MUX-8 Read-only tables | No | Deleting the override UI first (consumers before producers) keeps the commit green and shrinks MUX-10. "Clear Overrides" is one menu item over the existing scenario update. |
| MUX-9 Method resolution | No | See above. Overlay through the existing override channel means zero `solve.py` branches. |
| MUX-10 Method UI | No | One toggle component reused by four tabs. |
| MUX-11 Road cache | No | A per-scenario cache would refetch 5,200 pairs per student; the shared table is what the owner asked for. Single-flight uses a Postgres advisory lock (no new service, auto-released if the process dies) and the cooldown one tiny table; a process-local flag fails with more than one `nos-api` process. |
| MUX-12 Road UI and Super move | No | Reuses `describeRoadError` and the Super dialog; removes Super's own endpoint instead of keeping two road paths. The unroutable-pairs form (D-18) writes through the existing scenario update, so it needs no new endpoint; a separate "enter distance" endpoint was rejected as a second write path to the same field. |
| MUX-13 Copy and vocabulary | No | Constants plus the MUX-1 AST walker extended with a button-casing check; per-file edits would drift. |
| MUX-14 Unique names | No | The server is the only writer-of-record for create, clone and rename; a client-only suffix fails for a second tab. |
| MUX-15 Layout, density, targets | Borderline | Eleven small fixes. Grouping them by file keeps each commit reviewable; a bundle-wide min-size guard is the only way N11/N12 stay fixed. |
| MUX-16 Shell and map polish | No | Reuses SidebarTree reasons (MUX-2) and the band palette. |
| MUX-17 Term help | No | Closes the F19 gap MPF-9 left with the least UI: definitions listed under the table from the existing `TERMS`, no new control and no `DataTable` change. |
| MUX-18, MUX-19 QA | No | The standing QA rule, once per push. |

## Writer and file inventory (verified on `52da1c1e`)

| Area | Files |
|---|---|
| Result card | `components/workspace/ResultCard.tsx` (narrative `:82`, facts `:90`, expand `:98`, `<details>` `:105`), `components/workspace/tabs/OutputMapTab.tsx` (`solverDetails` `:~352`, `<ResultCard>` `:449`, toggles `:~470-580`, copy/export cluster `:311`, `:585`), `lib/resultNarrative.ts` (`buildResultFacts` `:300`) |
| Legend and bands | `components/workspace/map/MapLegend.tsx` (`collapsed` `:186`, `renderBandSection` `:252`, `showRouteGroup` `:250,371`, toggle `:317-330`), `components/NetworkMap.tsx` (`<MapLegend>` `:1000`, `zoomControl={false}` `:751`, attribution `:770`) |
| Markers | `components/workspace/map/EntityMarkers.tsx` (`plantSquareSvg` `:61`, `warehouseTriangleSvg` `:116`, `customerBubbleSvg` `:139`, `memoIcon` `:149`, markers `:265,:287,:316`, `FIXED_CUSTOMER_RADIUS` `:74`), `components/NetworkMap.tsx` (icons `:104,:165,:180`, customer `CircleMarker` `:893`, warehouse `Marker` `:952`, plant `Marker` `:990`), `components/workspace/map/RovingMarkerFocus.tsx`, `components/workspace/map/types.ts` |
| Add flow | `components/workspace/tabs/InputMapTab.tsx` (chips `:680`, `:1150`, `:1622`, `:2180`; `pinMode` `:441,:948,:1422,:1964`; `<CreateEntityDialog>` `:824,:1259,:1759,:2303`; `<MapContainer>` `:701,:1168,:1639,:2199`), `components/workspace/map/dialogs/CreateEntityDialog.tsx` (map `:100`, table `:414`, `handleCityStateBlur` `:~452`), `components/workspace/super/{SuperInputMap,SuperEntityDialog}.tsx`, `lib/gazetteer.ts`, `lib/gazetteer-us.json` |
| Distances UI | `components/workspace/tabs/{Distances,JadeDistances,LegDistances,LaneCosts}Tab.tsx`, `components/workspace/super/{SuperDistancesTab,SuperTableTab,SuperRoadDistancesDialog}.tsx`, `components/data-table/vocabulary.ts` (`override` `:8`), `components/workspace/tabs/CompareTab.tsx` |
| Distance backend | `services/{autoDistance,orsClient,precheck,superRoad}.ts`, `solver/{pmedian,jobRunner,resultEnvelope}.ts`, `routes/{referenceDistances,superNetwork,scenarios,watbot}.ts`, `data/referenceDistances.ts`, `registry/modelRegistry.ts`, `validation/inputs/*.ts`, `validation/formatInputIssues.ts` (`INPUT_FIELD_LABELS`), `solvers/*/manifest.json`, `lib/dataset-schema/src/index.ts`, `lib/db/src/schema/` (new `road_distance_cache.ts`, `index.ts`), `lib/api-spec/openapi.yaml` (`getReferenceDistances` `:78`, `fetchScenarioRoadDistances` `:511`, `RoadDistancesErrorCode` `:2081`, capabilities `:2299`), `render.yaml:64-67` |
| Shell | `pages/Workspace.tsx` (header WatBot button `:4736`, `watbotButtonRef` `:3018`, `closeWatBot` `:3019`, `openWatBot` `:3020`, `OUTPUT_ENTRIES` `:1460`, `<SidebarTree>` `:4768`, first-run chip `:4862`), `components/workspace/SidebarTree.tsx` (`EntryRow` `:112`, `NO_RESULTS_REASON`, `disabled={!hasAnyRun}` `:439`), `components/workspace/watbot/WatBotPanel.tsx:7`, `src/assets/watbot-icon.svg` |

Re-run `rg -n` for every `file:line` above at task time. Pre-existing hits measured on `52da1c1e` (`rg -l`): unit tests naming `button-input-map-place` 7 files; `button-add-distance-row` 4 files; `button-watbot` 2 files; e2e `button-input-map-place` 3 specs, `button-watbot` 3 specs, `sidebar-output-compare` 7 specs, `legend-band` 7 specs, `leaflet-marker` 12+ specs.

---

### Task MUX-1: Export and Import vocabulary (request 5)

**Role:** frontend-engineer. **Overkill:** no (table above).

**Files:**
- Create: `artifacts/studio/src/__tests__/exportImportVocabulary.test.ts`
- Modify: every hit the guard reports. Known starting points (measured by `rg -il "download|upload"`, 43 non-test files): `components/data-table/DownloadMenu.tsx:36` (default `label = "Download"`), `components/data-table/useEntityFileMenus.tsx:58` (`label="Upload"`), `components/workspace/tabs/OutputMapTab.tsx:284,304,316,317` ("downloaded as PNG instead", "Download failed", `aria-label`/`title` "Download PNG"), `components/workspace/super/{SuperDataMenu.tsx:79,81,SuperReadinessPanel.tsx:11,29-33,SuperTableUploadDialog.tsx:53,SuperNetworkImportDialog.tsx:112}`, `components/workspace/tabs/{WarehousesTab:148,CustomersTab:223,MinesTab:106,StationsTab:106}.tsx` ("download/upload a template"), `components/workspace/tabs/{DistancesTab:634,JadeDistancesTab:727,LegDistancesTab:400,LaneCostsTab:383}.tsx` (empty states; MUX-8 rewrites them again).
- Modify: api-server user-visible strings the same guard finds under `artifacts/api-server/src` (import/export error text in `services/import.ts`, `routes/scenarios.ts`).
- Unchanged by rule: test ids (`button-download-*`), component and type names (`DownloadMenu`, `DownloadFormat`), the HTML `download` attribute, exported file names, `pages/legal/legalText.ts:35` (legal copy, allow-listed).

**Interfaces:** none. `DownloadMenu`'s `label` prop keeps its name; its default becomes `"Export"`.

- [ ] **Step 1 (failing test):** write `exportImportVocabulary.test.ts`. It uses the TypeScript compiler API (already a studio dev dependency) to parse every `.ts`/`.tsx` under `artifacts/studio/src` outside `__tests__`, `generated` and `*.test.*`, collects `StringLiteral`, `NoSubstitutionTemplateLiteral`, template spans, `JsxText` and the string value of JSX attributes except `data-testid`, `className`, `href`, `download` and `key`, and fails on `/\b(download|upload)(s|ed|ing)?\b/i`. The asserted allow-list holds exactly two entries: `copyMapToClipboard.ts` (`"downloaded"` return value, never shown) and `legalText.ts:35`. A second test asserts the allow-list entries still exist (an entry that no longer matches is deleted, not kept). Run it and quote the count of failing hits (record it; do not estimate).
- [ ] **Step 2:** run the same walker over `artifacts/api-server/src` for response `error`/`message`/`description` strings; list hits in the task report.
- [ ] **Step 3 (minimal change):** rename each hit: "Download" to "Export", "Upload" to "Import", "downloaded as PNG instead" to "exported as PNG instead", "Download failed" to "Export failed". Keep a screen-reader name unique: `OutputMapTab`'s two buttons become "Export PNG" and the existing copy button's name is unchanged.
- [ ] **Step 4:** fix unit tests that query the old text (`ServiceStatsTab`, `entityFileMenus`, `DeliveryCostsTab` x2, `WarehousesTab`, `CompareTab`, `DistancesTab`, `ExportContext`, `JadeFlowsTab`, `CustomersTab`, `StationsTab`, `CapabilityMatrixTab.dataTable`, `JadeDistancesTab` tests). Re-run `rg -il "download|upload" artifacts/studio/src/__tests__` and confirm each remaining hit is a test id or an identifier.
- [ ] **Step 5 (e2e sweep):** specs that match the visible text: `workspace-fixups`, `output-map-quick-fixes`, `quick-fixes`, `workspace-fixups-2`, `input-tables-qa`, `workspace-ux-r1-r9`, `jade-two-echelon`, `design-upgrade-p5`, `import`, `chen-bands-units-qa`, `max-coverage`, `wqf-c2-save-beside-filter`, `helpers/inputTable.ts`. Rewrite name/text locators to "Export"/"Import"; test-id locators need no change. Run them one at a time.
- [ ] **Step 5b (F22):** Super's Data menu (`SuperDataMenu.tsx:79,81`) and the per-table toolbars use the same two words and the same order, "Import" then "Export". Assert it in the vocabulary test (both surfaces render "Import" before "Export").
- [ ] **Step 6:** gate, changelog `### MUX-1`, commit `[MUX-1] Export and Import vocabulary replaces Download and Upload`.

---

### Task MUX-2: Compare Scenarios — no search box, gated entry (requests 8 and 9; D-8, S-8)

**Role:** frontend-engineer. **Overkill:** no.

**Files:**
- Create: `artifacts/studio/src/lib/compareGate.ts`, `artifacts/studio/src/__tests__/compareGate.test.ts`
- Modify: `components/data-table/{DataTable.tsx,types.ts}` (`hideSearch`), `components/workspace/tabs/CompareTab.tsx` (pass `hideSearch`; render the lock notice), `components/workspace/SidebarTree.tsx` (`outputReasons`), `pages/Workspace.tsx` (compute and pass the reason; `OUTPUT_ENTRIES` is unchanged)
- Test: modify `src/__tests__/{DataTable,CompareTab,SidebarTree}.test.tsx` (use the real file names found by `rg -l`)

**Interfaces (Produces):**
```ts
// lib/compareGate.ts
export const COMPARE_NEEDS_TWO = "Compare needs two scenarios of this model that have been solved.";
/** Number of the model's scenarios with a stored result (stale and no-plan ones count: CompareTab explains them). */
export function solvedCount(scenarios: ReadonlyArray<{ modelId: string; result: unknown | null }>, modelId: string): number;
/** null = unlocked. */
export function compareLockReason(solved: number): string | null;

// SidebarTree props (new, optional)
outputReasons?: Record<string, string>; // entry id -> why it cannot be used yet

// DataTable props (new, optional)
hideSearch?: boolean; // never render the search box, whatever the row count
```

- [ ] **Step 1 (failing tests):** (a) `compareGate.test.ts`: zero, one and two scenarios; a scenario of another model does not count; a stale scenario counts. (b) `DataTable`: with 11 rows and `hideSearch`, no `input[type=search]`; without it, the box still renders (guards the default). (c) `SidebarTree`: an output entry with a reason has `title` equal to the reason, `aria-describedby` pointing at an `sr-only` element holding it, NO `aria-disabled`, is reachable by the roving tab stop and arrow keys, and clicking it calls `onOpenOutput`. (d) `CompareTab` with fewer than two solved scenarios renders a `compare-locked-notice` with `COMPARE_NEEDS_TWO`. Run all four and see them fail for the stated reason.
- [ ] **Step 2 (minimal change):** implement. In Workspace, `outputReasons={{ compare: compareLockReason(solvedCount(scenarios ?? [], modelId)) ?? undefined }}` merged with the existing pre-run reason when `!hasAnyRun` (pre-run wins; the strings are joined with a space when both apply, so one `aria-describedby` target holds both).
- [ ] **Step 2b (N14, verify, not assume):** the gate makes the Super Compare empty state reachable only by clicking the muted entry, so N14 is moot for a keyboard user who never opens it, but a user who opens it still lands in the notice. Make `compare-locked-notice` focusable (`tabIndex={-1}`, focused on open, `role="status"`) and add a test that Tab from the notice reaches the main region's next control within three presses (the critique counted more than 60).
- [ ] **Step 3 (e2e sweep):** `rg -l "sidebar-output-compare|cost-summary-compare|Search metrics" artifacts/studio/e2e`: `design-upgrade-p2`, `workspace-ux-r1-r9`, `mpr-10b-critique-fixes`, `mpf-p2-fixes`, `two-echelon`, `bundle6-ui-tweaks`, `jade-transport-costs`. Specs that open Compare with one scenario now land on the notice: seed a second solved scenario with the existing seeding helper (seed results; leave real CBC timing to pytest). Add a new `e2e/mux-ux.spec.ts` (shared by MUX-2…MUX-12; each task appends its own `test.describe`) with: Compare entry present, muted and keyboard-reachable with one solved scenario; unlocked with two; no search box.
- [ ] **Step 4:** gate, changelog, commit `[MUX-2] Compare: no search box; entry gated until two solved scenarios`.

---

### Task MUX-3: WatBot launcher on the maps and a minimal icon (requests 6 and 7a; D-6)

**Role:** frontend-engineer. **Overkill:** no.

**Files:**
- Create: `components/workspace/watbot/WatBotLauncher.tsx`, `src/assets/watbot-glyph.svg` (single-colour outline on `currentColor`), `src/__tests__/WatBotLauncher.test.tsx`
- Modify: `pages/Workspace.tsx` (remove the header button `:4736-4741`; build the launcher node; pass it as `mapCornerSlot` to the Input Map, Output Map and Super map; `closeWatBot` focus rule), `components/workspace/tabs/InputMapTab.tsx` (render the slot in each of the four map wrappers at `absolute right-2 top-2 z-20`), `components/workspace/tabs/OutputMapTab.tsx` (render the slot; move the copy/export cluster `:585` to `right-12`), `components/workspace/super/SuperInputMap.tsx`, `components/workspace/watbot/WatBotPanel.tsx:7` (use the glyph)
- Test: modify `src/__tests__/{Workspace,Workspace.State,WatBotPanel}.test.tsx`

**Interfaces (Produces):**
```tsx
export interface WatBotLauncherProps {
  open: boolean;
  unavailable: boolean;          // status says WatBot cannot answer; disabled unless already open
  onToggle: () => void;          // Workspace's openWatBot
  buttonRef: React.RefObject<HTMLButtonElement>;
}
// Map tabs: new optional prop `mapCornerSlot?: ReactNode`
```

- [ ] **Step 1 (failing tests):** (a) the header has no `button-watbot` on any view; (b) the launcher renders on `input-map` and `output-map` of a fixture model and on no other view; (c) clicking it opens the panel (`WatBotPanel` present), a second click closes it, `aria-pressed` follows; (d) an Ask chip on Compare opens the panel and, on close, focus returns to the chip (or `main` when the chip has gone); on a map view closing returns focus to the launcher; (e) a source-walking guard: `WatBotLauncher` is mounted only through `mapCornerSlot` in `InputMapTab`, `OutputMapTab` and `SuperInputMap`; (f) the panel header icon is the new glyph (update the assertion at `WatBotPanel.test.tsx:81`). Run and see them fail.
- [ ] **Step 2 (minimal change):** implement. The launcher is an icon-only 32 px button, `aria-label="WatBot"`, `title`, the existing "unavailable" dot, `disabled` when `unavailable && !open`. The Output Map's PNG export captures `mapRef`, which excludes overlays outside it, so the launcher stays out of exports. `closeWatBot` becomes: focus `buttonRef.current` when it is mounted, else the element stored in a `lastTriggerRef` set by `askWatBot`, else `document.querySelector("main")`.
- [ ] **Step 3:** confirm at 1280 px and 1024 px that the docked panel and the tablet sheet still open from the launcher and that the sidebar collapses on tablet (`openWatBot`, `Workspace.tsx:3020-3022`, unchanged).
- [ ] **Step 4 (e2e sweep):** `watbot.spec.ts`, `mpr-10a-critique-fixes.spec.ts`, `mpf-p2-fixes.spec.ts` (all use `button-watbot`). Any step that opens WatBot from a non-map view now starts at the Input Map or uses an Ask chip. Add to `mux-ux.spec.ts`: launcher top-right of the map and inside its bounds at 1440 and 1024; absent on Distances and Compare; Ask chip still opens the docked panel.
- [ ] **Step 5:** gate, changelog, commit `[MUX-3] WatBot launcher on the Input and Output maps; minimal icon`.

---

### Task MUX-4: Output Map result card (request 1; D-1, S-11)

**Role:** frontend-engineer. **Overkill:** no.

**Files:**
- Modify: `components/workspace/ResultCard.tsx`, `components/workspace/tabs/OutputMapTab.tsx` (split `solverDetails` into `keyMetrics` and `details`)
- Test: modify `src/__tests__/{ResultCard,OutputMapTab,Workspace.TwoEchelon,Workspace.TabCoverage}.test.tsx`

**Interfaces (Produces):**
```tsx
interface ResultCardProps {
  narrative: ResultNarrative | null;
  facts: ResultFacts;
  /** Always visible under the summary: Objective and the average-distance lines. */
  metrics: ReactNode;
  /** Collapsed "Solver details": quality, service text, solve time, solver, bounds, gap, timing, overall average. */
  details: ReactNode;
  askQuestion: string;
  noPlan?: { cause: string; onChangeSettings?: () => void } | null;
}
```
The narrative is `text-[13px]` (D-1) with one chevron button (`data-testid="result-card-summary-toggle"`, `aria-expanded`, default expanded). It replaces `result-card-expand` and the two-line clamp.

- [ ] **Step 1 (failing tests):**
  (a) `ResultCard`: the narrative carries `text-[13px]` and not `text-[18px]`; the toggle collapses and expands it and sets `aria-expanded`; `result-card-objective` and `output-map-metrics` are NOT inside `[data-testid="solver-details"]`; `result-card-quality` (when "Proven optimal"), `result-card-service`, `result-card-time` ARE inside it; when `facts.quality !== "Proven optimal"` a one-line `result-card-quality-warning` stays outside Solver details (S-11, owner-confirmed D-21).
  (b) `OutputMapTab`, one test per shape from the spec §4 table, each built from a real result fixture in the existing test file (or a recorded `solve.py` output, never a hand-typed shape): two legs show the first and last leg lines labelled by `legLabel`, with `output-map-overall-avg` inside Solver details; one leg shows "Weighted avg distance" (coverage models "Avg distance to customers"); no incumbent shows the no-plan text and no distance line.
  Run and see them fail.
- [ ] **Step 2 (minimal change):** implement; the Ask chip and the no-plan block keep their positions. Delete the `LONG_LEAD` clamp code.
- [ ] **Step 3 (e2e sweep):** `result-card-quality` (`mpr-10c-critique-fixes`), `result-card-expand` (`mpr-10b-critique-fixes`; rewrite to the new toggle), `output-map-metric-overlay` (`output-map-quick-fixes`), `output-map-leg-avg`, `output-map-overall-avg` (`jade-ch9-workspace-bundle`), `output-map-bounds` (`output-map-quick-fixes`, `mpr-10b-critique-fixes`), `solver-details` (`output-map-quick-fixes`, `mpr-10b-critique-fixes`, `jade-ch9-workspace-bundle`), `button-ask` (`mpr-10b-critique-fixes`). Specs that read a value inside Solver details open `<details>` first.
- [ ] **Step 4:** verify in the browser on `/chapter-3`, `/super-model` and one two-leg model that Super's Output Map goes through `OutputMapTab` (if Super renders its own result surface, `SuperResultTabs.tsx:194` is the second site and gets the same change in this commit).
- [ ] **Step 5:** gate, changelog, commit `[MUX-4] Output Map summary: 13 px, collapsible, key metrics always visible`.

---

### Task MUX-5: Legend pill and bottom distance-band bar (request 2)

**Role:** frontend-engineer. **Overkill:** no.

**Files:**
- Create: `components/workspace/map/DistanceBandBar.tsx`, `src/__tests__/DistanceBandBar.test.tsx`
- Modify: `components/workspace/map/MapLegend.tsx` (collapsed pill; delete `renderBandSection`, `showRouteGroup` and the props that only fed them: `result`, `showRoutes`, `bands`, `inboundBands`, `distanceUnit` when unused), `components/NetworkMap.tsx` (mount the bar; `hiddenBands` filter), `components/workspace/tabs/OutputMapTab.tsx` (own the hidden-band state)
- Test: modify `src/__tests__/{MapLegend,NetworkMap,OutputMapTab}.test.tsx`

**Interfaces (Produces):**
```tsx
export interface DistanceBandBarProps {
  bands: number[];                 // canonical cut points
  inboundBands?: number[];         // second row for two-echelon models
  distanceUnit: CanonicalUnit | null;
  hidden: ReadonlySet<string>;     // keys "out:0", "in:2", "out:overflow"
  onToggle: (key: string) => void;
}
// NetworkMap new optional prop: hiddenBands?: ReadonlySet<string>
```

- [ ] **Step 1 (failing tests):** (a) a collapsed `MapLegend` renders `map-legend-toggle` with a filled `bg-primary` pill and the text "Legend", and an expanded one has no `legend-band-*` or `legend-output-dash-*` nodes; (b) `DistanceBandBar` renders one swatch button per band with the label from `bandRangeLabel` (the same string the Legend used), `aria-pressed` follows `hidden`, and a second labelled row when `inboundBands` is present; with `distanceUnit` null the labels show the placeholder, never "mi"; (c) `NetworkMap` with `hiddenBands={new Set(["out:1"])}` renders no lane polyline whose assignment falls in band 1 and still renders customers served by other bands at full strength while the customers assigned to band 1 are faded (reduced opacity, still focusable and named; D-24), restoring when the band is switched back on; (d) the bar sits inside the element `OutputMapTab` passes to the PNG exporter (a test that the export node contains `distance-band-bar`). Run and see them fail.
- [ ] **Step 2 (minimal change):** implement. Position: `absolute inset-x-2 bottom-7` so Leaflet's attribution stays visible; the legend moves up if the two would overlap (the legend stays bottom-right, the bar occupies the bottom edge, the legend's `bottom` offset is raised by the bar's height only on the output variant).
- [ ] **Step 3 (e2e sweep):** `legend-band` (`design-upgrade-p1..p5`, `design-system`, `nonjade-servicestats-live-coverage`, `jade-ch9-workspace-bundle`), `legend-output` (`workspace-fixups`, `jade-ch9-workspace-bundle`, `bundle6.1-legend-distances`), `map-legend` (`design-upgrade-p3`, `p4`, `p5`, `mpf-p2-fixes`, `bundle6-ui-tweaks`, `bundle6.1-legend-distances`). Band assertions move from `legend-band-*` to `distance-band-bar` children; legend assertions keep `map-legend-toggle`.
- [ ] **Step 3b (F29, F32):** toasts render above the band bar and legend (the toast viewport's bottom offset is raised by the bar height on map views, so a toast never covers the lane key); `NetworkMap` fits its initial bounds to the data's bounding box with 5 % padding (one `fitBounds`, replacing the loose fixed centre). Tests: a toast fixture does not intersect the bar's rect; the initial bounds contain every marker and the map is not wider than 1.5 times the data's extent (`lib/mapBounds.ts` is the authority).
- [ ] **Step 4:** gate, changelog, commit `[MUX-5] Legend as an accent pill; distance bands as a bottom bar; toast offset and tighter map fit`.

---

### Task MUX-6: Plant, Warehouse and Customer glyphs on every map and legend (request 7b; S-10)

**Role:** frontend-engineer. **Overkill:** borderline (table above).

**Files:**
- Create: `components/workspace/map/markerGlyphs.ts`, `src/__tests__/markerGlyphs.test.ts`
- Modify: `components/workspace/map/EntityMarkers.tsx` (the three builders now call `markerGlyphs`; `memoIcon` keys unchanged), `components/NetworkMap.tsx` (icons `:104,:165,:180`; the customer `CircleMarker` `:893-935` becomes a `Marker` with `title={markerName(...)}` and a memoised divIcon keyed by radius, fill colour and dimmed flag), `components/workspace/map/MapLegend.tsx` (swatches), `components/workspace/map/RovingMarkerFocus.tsx` (customer paths are no longer the reason for the path `tabindex` line; keep it for lanes), `components/workspace/map/statusPresentation.ts` if a marker-style name changes
- Test: modify `src/__tests__/{EntityMarkers,NetworkMap,MapLegend,RovingMarkerFocus}.test.tsx`

**Interfaces (Produces):**
```ts
// markerGlyphs.ts — each returns a raw SVG string (never a React element: L.divIcon `html` stringifies elements)
export type WarehouseStyle = "outline" | "filled" | "dashed";
export function factoryGlyph(selected?: boolean): string;
export function warehouseGlyph(style: WarehouseStyle, selected?: boolean): string;
export function customerGlyph(sizePx: number, fill?: string, selected?: boolean): string;
export const CUSTOMER_GLYPH_MIN_PX = 14; // S-10
```
Colours stay as CSS variables (`--map-plant`, `--map-warehouse`, `--map-warehouse-open`, `--map-inactive`, `--map-customer`, `--map-customer-stroke`); no new colours.

- [ ] **Step 1 (failing tests):** (a) each builder returns a string starting `<svg`, contains its token variable and no hard-coded hex; (b) `warehouseGlyph("outline")`, `("filled")` and `("dashed")` differ (fill, stroke-dasharray) and `selected` adds the selection ring; (c) `customerGlyph` clamps below `CUSTOMER_GLYPH_MIN_PX`; (d) non-vacuous drift test: the string inside a rendered legend swatch equals the string the marker builder returns for the same arguments; (e) Output Map customers render as `.leaflet-marker-icon[tabindex]` with a name and `RovingMarkerFocus` leaves exactly ONE with `tabindex="0"`; Escape returns focus to the map container; (f) `themeSurfaceGuard` stays green. Run and see them fail.
- [ ] **Step 2 (minimal change):** implement. Role mapping (spec §10): `kind` `wh` (warehouse, refinery, mine) uses `warehouseGlyph`, `cs` (customer, station) uses `customerGlyph`, `pl` uses `factoryGlyph`; the fixed gold mine keeps `createStarIcon` (D-22).
- [ ] **Step 3 (measure):** on `p-median-us` (200 customers) and `delivery-teaching-us` (313), at the Output Map, record the time from `MapContainer` mount to the last marker in the DOM before and after (a `performance.now()` probe in a throwaway Playwright script, not committed), three runs each, and the DOM node count of `.leaflet-marker-pane`. Put the six numbers in the changelog. If the after median is more than 25 % slower than the before median, STOP and report; do not widen scope.
- [ ] **Step 4 (e2e sweep):** `rg -l "leaflet-marker|leaflet-interactive|cs-marker|wh-marker|pl-marker|polygon|legend-status|legend-plant|legend-demand" artifacts/studio/e2e`: `input-map-v2`, `design-upgrade-p2`, `p3`, `p5`, `workspace-fixups`, `workspace-fixups-2`, `workspace-ux-r1-r9`, `bundle2-fastfollow`, `mpf-p2-fixes`, `jade-ch9-workspace-bundle`, `chen-bands-units-qa`, `super-model`, `bundle6-ui-tweaks`, `bundle6.1-legend-distances`. Selectors that match a triangle `polygon` or a customer `path.leaflet-interactive` move to the class names (`wh-marker`, `cs-marker`, `pl-marker`) which stay.
- [ ] **Step 5:** gate, changelog (with the six measurements), commit `[MUX-6] Plant, Warehouse and Customer glyphs on every map and legend`.

---

### Task MUX-7: Add entities menu, city/ZIP search and Pick on map (request 3; D-2, S-9)

**Role:** frontend-engineer. **Overkill:** no.

**Files:**
- Create: `components/workspace/map/AddEntitiesMenu.tsx`, `components/workspace/map/LocationSearchField.tsx`, `lib/zipIndex.ts`, `scripts/build-zip-index.mjs` (mirrors the existing `scripts/build-gazetteer.mjs` provenance; output `src/lib/zip-us.json` plus a checksum file like `gazetteer-us.checksum.txt`), tests `AddEntitiesMenu.test.tsx`, `LocationSearchField.test.tsx`, `zipIndex.test.ts`
- Modify: `components/workspace/tabs/InputMapTab.tsx` (replace the four chip blocks; `pinMode` becomes `pickTarget`; the map click handler `:585,:1059,:1536,:2084` sets coordinates on the open dialog), `components/workspace/map/dialogs/CreateEntityDialog.tsx` (table source: `LocationSearchField` + "Pick on map"), `components/workspace/super/{SuperInputMap,SuperEntityDialog}.tsx`
- Test: modify `src/__tests__/InputMapTab*.test.tsx` (the seven files naming `button-input-map-place`), `CreateEntityDialog` tests, `SuperInputMap.test.tsx`

**Interfaces (Produces):**
```ts
export interface AddEntityOption { kind: "wh" | "cs" | "pl"; label: string; testId: string }
export interface LocationHit { label: string; city: string; state: string; lat: number; lng: number }
/** Pure: city prefix (gazetteer) or exactly five digits (ZIP index when loaded). */
export function searchLocations(query: string, gazetteer: readonly GazCity[], zips: ZipIndex | null, limit?: number): LocationHit[];
// CreateEntityDialog table props (new): onPickOnMap?: () => void; pickedLatLng?: { lat: number; lng: number } | null; locationSearch?: boolean
```

- [ ] **Step 1 (measure, then budget):** build the ZIP file from the Census 2023 ZCTA gazetteer; record raw and gzip bytes. Budget: ≤ 400 KB gzip, else switch to a lookup on the existing `/api` (STOP and report; do not decide alone). Load lazily (`import()` on first focus), never in the main chunk; confirm with `pnpm --filter studio build` that no main chunk grew.
- [ ] **Step 2 (failing tests):** (a) `searchLocations("kansas c")` returns "Kansas City, MO" and "Kansas City, KS" as two hits with their own coordinates (names are not unique, root Gotcha; the hit carries state); `searchLocations("66101")` returns the ZIP's place; an unknown ZIP returns `[]`; (b) `AddEntitiesMenu` lists only the options it is given, opens with Enter/Space, arrows move, Escape closes and returns focus; (c) per model the menu offers exactly the spec §6.3 entries and delivery renders no menu at all; (d) choosing an entry opens the right dialog; picking a search result fills latitude and longitude; "Pick on map" hides the dialog, shows `armed-status-bar`-style text, and the next map click returns to the dialog with the coordinates; Escape cancels and returns to the dialog unchanged; (e) typed latitude/longitude still work with no pointer; (f) `p-median-brazil` and `two-echelon-gold-au` show no search field but the note "City and ZIP search is not available for this model. Use Pick on map, or type the latitude and longitude." (D-20); every US model shows the field and no note. Run and see them fail.
- [ ] **Step 3 (minimal change):** implement; the right-click "add here" menu and `AddEntityMenu` on Super's map stay.
- [ ] **Step 4 (e2e sweep):** `button-input-map-place` (`jade-two-echelon`, `max-coverage`, `delivery-teaching`), `Add on map` and `armed-status-bar` (`input-map-v2`, `design-upgrade-p3`, `design-upgrade-p5`), `create-entity-dialog` (`input-map-v2`, `workspace-fixups`, `workspace-fixups-2`, `jade-two-echelon`, `bundle2-fastfollow`, `max-coverage`, `jade-ch9-workspace-bundle`, `tab-coverage`). Add to `mux-ux.spec.ts`: add a warehouse by ZIP on `p-median-us`, add a customer by Pick on map on `transport-coal` (Station), delivery shows no menu.
- [ ] **Step 5:** gate, changelog (ZIP file bytes), commit `[MUX-7] Add entities menu with city/ZIP search and Pick on map`.

---

### Task MUX-8: Distance tables become read-only; override forms and column removed (request 4a; D-5, OQ-3, OQ-7)

**Role:** frontend-engineer. **Overkill:** no. Done before the method toggle (consumers before producers): every override still applies, so the commit is green alone.

**Files:**
- Modify: `components/workspace/tabs/{Distances,JadeDistances,LegDistances,LaneCosts}Tab.tsx` (delete `DistanceOverrideCell`, `JadeDistanceOverrideCell`, `commitOverride`, `clearOverride`, the add form and `addButton`; add a Source column; `+ Add …` text and empty-state copy), `components/data-table/vocabulary.ts` (remove `override`, add `source`), `components/workspace/ResultCard.tsx` `TERMS` (`Override` stays: it explains the Source value "Imported override"), `components/workspace/super/SuperTableTab.tsx` (no Add form for the `distanceOverrides` table only; the other six tables keep theirs), `components/workspace/super/SuperDistancesTab.tsx`
- Delete: nothing shared. `EntityPicker` and `useDistanceDraft` stay (used elsewhere; `rg` proves it before the task closes).
- Test: modify `src/__tests__/{DistancesTab,DistancesTab.dataTable,JadeDistancesTab,LegDistancesTab,LaneCostsTab,SuperTableTab,tableStandard}.test.tsx`, `Workspace.test.tsx`, `Workspace.Analytics.test.tsx`

**Interfaces (Produces):**
```ts
export type DistanceSource = "Textbook" | "Road" | "Haversine" | "Imported override" | "Estimated";
export interface DistanceRowView { fromId: string; toId: string; leg?: string; distance: number | null; source: DistanceSource }
// Columns, in order: From, To, [Leg], Distance, Source (HEADER.source). Cells are plain text; no inputs.
```

- [ ] **Step 1 (failing tests):** per tab: no `button-add-*-row`, no `input-new-*`, no `button-remove-*` in a distance table; a saved override row shows Source "Imported override" and its value; an `estimated: true` row shows "Estimated"; a base row shows "Textbook"; the table has no editable input (`getAllByRole("textbox")` is empty inside the grid); Import and Export menus still render. `tableStandard.test.ts` and `sortableEmptyHeaders.test.ts` stay green with the new header. Super: `distanceOverrides` has no Add control, the other tables still do. Run and see them fail.
- [ ] **Step 2 (minimal change):** implement; the empty-state sentence becomes "No imported distance overrides. Use Import to add some."; the "Distances" tab keeps the read-only note "This table is read only. Change the distance method above, or Import a file to override pairs." (the toggle arrives in MUX-10; the note's first clause is added there).
- [ ] **Step 2b (D-19, D-23):** add "Clear Overrides" to the Import menu of the four distance tabs and Super's Data menu (`components/data-table/useEntityFileMenus.tsx`, `SuperDataMenu.tsx`). Failing tests first: the item is disabled with the reason "No overrides to clear" when there are none; with 3 saved rows the confirm reads "Clear 3 distance overrides from this scenario?"; Cancel changes nothing; Confirm sends one scenario update with an empty list through `describeWriteError`-guarded autosave; read-only history disables it. Super's `distanceOverrides` has no Add form (D-23).
- [ ] **Step 3 (e2e sweep):** `button-add-distance-row`, `input-new-distance` (`chen-bands-units-qa`, `max-coverage`), `button-add-lanecost` (`input-tables-qa`), `button-remove-` (`workspace-fixups`, `workspace-fixups-2`, `workspace-ux-r1-r9`, `nonjade-servicestats-live-coverage`, `chen-bands-units-qa`, `design-upgrade-p4`, `jade-ch9-workspace-bundle`, `bundle6.1-legend-distances`: keep only hits that belong to a distance table), `Override` text (`input-map-v2`, `design-system`, `quick-fixes`, `workspace-fixups-2` and others from `rg -l "Override"`). Specs that created an override through the form now seed it in the scenario's inputs or use Import (`helpers/inputTable.ts`). Delivery's cost table specs are NOT touched.
- [ ] **Step 4:** gate, changelog, commit `[MUX-8] Distance tables read-only; override column and add forms removed`.

---

### Task MUX-9: Distance method — Textbook and Haversine, end to end (request 4b; D-3, S-1 to S-5, S-7)

**Role:** backend-engineer (cross-layer: one commit by the root Gotcha). **Overkill:** no.

**Files:**
- Create: `artifacts/api-server/src/services/distanceMethod.ts`, `artifacts/api-server/src/__tests__/{distanceMethod,distanceMethodPayload,distanceMethodIntegration}.test.ts`
- Modify: `validation/inputs/{pMedian,maxCoverage,twoEchelon,jadeInputs,transportLp}.ts` (optional `distanceMethod: z.enum(["textbook","haversine"]).optional()`), `solvers/{p-median-us,p-median-brazil,max-coverage-us,two-echelon-gold-au,two-echelon-jade-us,transport-coal}/manifest.json` (`inputsSchema.properties.distanceMethod`; `capabilities.distanceMethods: ["textbook","haversine"]`; `supportsReferenceDistances: true` for the five that lack it), `lib/dataset-schema/src/index.ts` (capability type), `registry/modelRegistry.ts`, `data/referenceDistances.ts` (a builder per model, from each `distances.json` or `costs.json`), `routes/referenceDistances.ts` (`?method=`), `routes/scenarios.ts` (new `GET /scenarios/{scenarioId}/distance-table`), `services/solveInputResolver.ts` (new; the only caller of the resolver), `solver/pmedian.ts` (`buildPayload` takes `ResolvedSolveInput` and merges `resolved.pairs` through the existing channel), `solver/jobRunner.ts` (`computeInputsHash` `:225`, `computeInputsHashV2` `:252`, `buildValidatedInputSnapshot` `:266`, the enqueue at `:~305`, the run and cache-hit path `:1733-1783`, recovery's snapshot reader, the job stamp), `routes/scenarios.ts` solve route, `services/precheck.ts`, `validation/formatInputIssues.ts` (`INPUT_FIELD_LABELS.distanceMethod`), `routes/watbot.ts` (`summarizeScenario`), `lib/api-spec/openapi.yaml` + Orval regen, `artifacts/studio/src/lib/distanceMethod.ts` (labels and `distanceMethodOf(inputs, details)`)
- Not touched: `solve.py` (root rule 6). `delivery-teaching-us` and `super-model` manifests (S-6, S-7).

**Interfaces (Produces):**
```ts
// services/distanceMethod.ts
export type DistanceMethod = "textbook" | "haversine" | "road";
export interface PairRef { fromId: string; toId: string; leg?: "plant_to_warehouse" | "warehouse_to_customer" | "mine_to_refinery" | "refinery_to_customer" }
export interface ResolvedPair extends PairRef { distance: number }
export function enumeratePairs(modelId: string, inputs: ModelInputs): PairRef[];
export function resolveOverlay(modelId: string, inputs: ModelInputs, roadLookup?: RoadLookup):
  { method: DistanceMethod; pairs: ResolvedPair[]; missing: PairRef[]; digest: string };
// services/solveInputResolver.ts (CX-1)
export interface ResolvedSolveInput { modelId: string; inputs: ModelInputs; resolved: { method: DistanceMethod; pairs: ResolvedPair[]; digest: string } | null }
export async function resolveSolveInput(row: ScenarioRow): Promise<ResolvedSolveInput>; // called once, at enqueue
// computeInputsHash(V1|V2), buildValidatedInputSnapshot, buildPayload, the cache lookup and recovery all take a ResolvedSolveInput. None imports distanceMethod.ts.
// OpenAPI additions
//   ModelInfo.capabilities.distanceMethods: string[]   (optional)
//   GET /models/{id}/reference-distances?method=textbook|haversine|road   (default textbook = today's body)
//   GET /scenarios/{scenarioId}/distance-table?method=...  -> { pairs: [{fromId,toId,leg?,distance|null,source}], missing: number }
```
`digest` is the sha256 of the canonical JSON of the sorted overlay. Saved rows without `estimated: true` are laid over the overlay and win; rows with `estimated: true` are dropped from the payload when the method is not textbook.

- [ ] **Step 1 (failing tests, in this order):**
  (a) **Textbook is byte-identical:** for each of the six models, `buildPayload` of a default scenario with no `distanceMethod` equals a snapshot taken BEFORE the change (commit the snapshot file in this step; it must pass on the unmodified code first, proving the probe can pass, then be re-run after). Plus an `e2e_accuracy.py` run after the change (unmodified).
  (b) **Enumerator completeness (non-vacuous):** for each model, the set of base pairs `enumeratePairs` returns equals the key set of that model's `distances.json` (transport-coal: `costs.json`), mapped through the same ordinal-to-id builder `data/referenceDistances.ts` uses. Mutate one expected key in a scratch run to see the test fail.
  (c) **Haversine:** every resolved pair equals `haversineMiles` of the two coordinates (`autoDistance.ts:78`, `R = 3959`, no circuity); an added entity contributes its pairs; a saved imported override wins; an `estimated: true` row is replaced by the Haversine value.
  (d) **Payload:** with `distanceMethod: "haversine"` the payload's `distanceOverrides` (or `laneCostOverrides` for transport-coal) carries the overlay; a unit test asserts the Python side needs no new key by running one real solve through `solve.py` for `p-median-brazil` (25×25, fast) and checking the objective equals the same solve fed the same numbers through explicit overrides.
  (e) **One resolved object, three production paths (CX-1), each a real-Postgres integration test using the production enqueue, not a hand-built snapshot:** (i) **enqueue:** the stored `input_snapshot` holds `resolved` and the job's hash includes its digest; (ii) **cache hit:** a second identical solve is served from `result_cache` with ZERO resolver calls inside `runJob` (spy on `resolveOverlay`), and changing the data underneath between enqueue and run (edit a coordinate source, or for Road delete nothing but add rows) changes neither the hash nor the payload; (iii) **recovery:** claim a queued job from its snapshot in a fresh runner and assert the payload equals the one a live run would build, again with the underlying data changed in between. Plus a source-walking guard: no module except `solveInputResolver.ts` imports `distanceMethod.ts`'s `resolveOverlay`, and `buildPayload`/`computeInputsHash*` do not accept a bare `inputs`. Two inputs identical except `distanceMethod` hash differently; the same inputs with a different digest hash differently; a pre-change snapshot with no `resolved` is read as `resolved: null` (textbook).
  (f) **Stamp:** a completed solve's stored result has `details.distanceMethod`; a cache-hit result carries the stamp of the run it reuses.
  (g) **Staleness:** PATCHing `distanceMethod` on a solved scenario makes `stale` true with no other change.
  (h) **Contract and security:** `distance-table` for another user's scenario is 404, not 403; a model whose `capabilities.distanceMethods` omits the method gets 422; the OpenAPI response validates against the generated Zod schema using a populated row (root Gotcha: an empty `rows: []` fixture cannot witness a row shape).
  (i) **Data compatibility:** a test enumerates every manifest `required[]` and asserts `distanceMethod` is in none; a scenario without the key validates and resolves as textbook.
  (j) **WatBot:** `summarizeScenario` includes "distances: Haversine" only when the method is not textbook.
  (k) **Labels:** the `INPUT_FIELD_LABELS` coverage test (it iterates `properties`) passes.
  (l) **Measure:** serialize the p-median-us haversine overlay and record its byte size. Above 1 MB STOP and report; do not add a second (re-resolving) path. (m) **Identity unchanged:** a test pins `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` equal to their pre-change values (the task edits none of the four hashed files).
  Run (a)–(k) and see each fail for its stated reason except (a), which must pass first.
- [ ] **Step 2 (minimal change):** implement in contract order within the one commit: schemas and manifests, resolver, payload and hash, endpoints, OpenAPI, Orval regen (`pnpm --filter @workspace/api-spec run codegen`), studio `lib/distanceMethod.ts`. No UI consumer ships here.
- [ ] **Step 3 (registration walk, `model-integration-precheck.md` Gate 1):** tick and quote points 1, 3, 6, 7, 13 and confirm 9 (import/export entities unchanged) and 15 (not affected); `modelIdSetEquality.test.ts` and `registration.test.ts` stay green.
- [ ] **Step 4:** gate including `pnpm --filter api-server test`, pytest, `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (unmodified) and `e2e_journey.py <API_BASE_URL> pmedian` plus `transport`.
- [ ] **Step 5:** changelog `### MUX-9` (payload snapshot hash, overlay bytes), commit `[MUX-9] distance method: Textbook and Haversine resolved server-side as data`.

---

### Task MUX-10: Distance method toggle and method-driven tables (request 4c; D-3, S-6, 7.6)

**Role:** frontend-engineer. **Overkill:** no.

**Files:**
- Create: `components/workspace/tabs/DistanceMethodToggle.tsx`, `src/__tests__/DistanceMethodToggle.test.tsx`
- Modify: `components/workspace/tabs/{Distances,JadeDistances,LegDistances,LaneCosts}Tab.tsx` (toggle in the toolbar; rows come from the two read endpoints), `components/workspace/super/SuperDistancesTab.tsx` (visual parity only: it keeps its own `MethodSegments` and options; no behaviour change), `components/workspace/tabs/CompareTab.tsx` ("Distance method" row, footer note, CSV/JSON rows via `compareCsv.ts`), `components/workspace/tabs/OutputMapTab.tsx` (Solver details line "Distances: …"), `pages/Workspace.tsx` (save the method as a normal input patch; stale banner already follows)
- Test: modify `src/__tests__/{Distances*,CompareTab,Workspace}.test.tsx`

**Interfaces (Produces):**
```tsx
export interface DistanceMethodToggleProps {
  value: "textbook" | "haversine" | "road";
  options: ReadonlyArray<"textbook" | "haversine" | "road">; // from capabilities.distanceMethods, never from modelId
  onChange: (m: DistanceMethod) => void;
  readOnly: boolean;             // history browsing
}
// A radiogroup with roving tabindex, the same keyboard model as Super's MethodSegments (SuperDistancesTab.tsx:34-91).
```

- [ ] **Step 1 (failing tests):** (a) the toggle shows exactly `capabilities.distanceMethods` (Textbook and Haversine after MUX-9; Road is added in MUX-11), Textbook is selected when `inputs.distanceMethod` is absent; arrows move and select; disabled with the read-only title in history; (b) choosing Haversine issues one scenario PATCH with `{ distanceMethod: "haversine" }` through the autosave path and the table's Source column reads "Haversine"; (c) a table row from `distance-table` with `missing > 0` renders a notice, not zeros; (d) the delivery model renders no toggle (capability absent); (e) Compare: with two scenarios using different methods the "Distance method" row shows both labels and `cost-summary-compare-methods-note` renders; with the same method the note does not render; the CSV/JSON carry the row, built from a populated production-builder fixture; (f) the Solver details line reads the result's stamp, not the current inputs (change the inputs after the solve and assert the label stays). Run and see them fail.
- [ ] **Step 2 (minimal change):** implement. The label map is one constant in `lib/distanceMethod.ts`: "Textbook", "Haversine (straight-line)", "Road".
- [ ] **Step 3 (e2e sweep):** `reference-distances` (`design-upgrade-p2`), `cost-summary-compare` (`workspace-ux-r1-r9`, `mpr-10b-critique-fixes`, `two-echelon`, `bundle6-ui-tweaks`, `jade-transport-costs`), Distances specs from MUX-8. Add to `mux-ux.spec.ts`: on `p-median-us` choose Haversine, see Source "Haversine" and the stale badge on a solved scenario, solve, see the Solver details line; switch back to Textbook and confirm the objective equals the textbook answer.
- [ ] **Step 4:** gate, changelog, commit `[MUX-10] distance method toggle, method-driven tables and Compare labelling`.

---

### Task MUX-11: Road distances — shared cache, fetch endpoint, schema (request 4d; D-4)

**Role:** backend-engineer (cross-layer). **Overkill:** no. **Push 2 only. Schema change (two new tables): the production schema push in P9 is MANDATORY before the deploy.**

**Files:**
- Create: `lib/db/src/schema/road_distance_cache.ts` and `road_fetch_attempt.ts` (+ exports in `schema/index.ts`), `artifacts/api-server/src/services/roadCache.ts`, tests `roadCache.test.ts`, `roadDistancesRoute.test.ts`, `roadDistancesIntegration.test.ts`
- Modify: `services/orsClient.ts` (partial results and unroutable pairs; REMOVE the process-local `runIfIdle` `:92-100`; keep `planBatches` and the error codes), `services/roadFetchGuard.ts` (new: advisory-lock single-flight and cooldown), `services/superRoad.ts` and `services/precheckSuper.ts` (Super's road pairs and readiness come from the cache; legacy adoption, spec §7.4b), `solver/pmedian.ts` (Super's `roadPairs` come from `resolved.pairs`), `services/distanceMethod.ts` (`roadLookup` reads the cache; `missing` lists uncached pairs), `routes/scenarios.ts` (new `POST /scenarios/{scenarioId}/road-distances`, per-user limit), `validation/inputs/*.ts` and the six manifests (`distanceMethod` enum gains `"road"`, `capabilities.distanceMethods` gains `"road"`), `services/precheck.ts` (road-missing error), `lib/api-spec/openapi.yaml` + Orval regen, `render.yaml` comment (no new variable; `ORS_API_KEY` is already declared `:64-67`)

**Interfaces (Produces):**
```ts
// schema: road_distance_cache(pair_key text PK, miles double precision NULL, fetched_at timestamptz NOT NULL DEFAULT now())
//         road_fetch_attempt(user_id text PK, started_at timestamptz NOT NULL)   -- cooldown row, upserted only when older than 30 s
// roadFetchGuard: withRoadFetchLock(fn) = dedicated pooled client, SELECT pg_try_advisory_lock(<fixed key>); false => throw busy(409); finally pg_advisory_unlock + release. A crashed holder's connection closes and the lock drops.
// pair_key = `${profile}|${lat5(from)},${lng5(from)}|${lat5(to)},${lng5(to)}`; profile = "driving-hgv"
export interface RoadLookup { get(a: Coord, b: Coord): { miles: number | null } | undefined }
export async function fetchMissingRoadPairs(o: { pairs: PairRef[]; coords: CoordLookup; apiKey: string; fetchImpl?: typeof fetch; deadlineMs?: number }):
  Promise<{ fetched: number; alreadyCached: number; unroutable: number; remaining: number }>;
// POST /scenarios/{scenarioId}/road-distances  (200 body: the four counts above; errors: the existing RoadDistancesErrorCode set)
```
Cache rows are inserted with `ON CONFLICT DO NOTHING`; the app never updates or deletes a row.

- [ ] **Step 1 (failing tests):**
  (a) `roadCache`: inserting the same pair twice keeps the first value (immutability); a null `miles` is stored and read back as unroutable; keys are equal for coordinates that differ below 5 decimals.
  (b) `fetchMissingRoadPairs` with an injected `fetch` (`setOrsFetchForTests`): fetches only uncached pairs; a response with one `null` stores that pair as unroutable and still stores the rest; a deadline hit mid-way keeps what was stored and reports `remaining > 0`; a second call fetches only the remainder.
  (c0) **DB-backed guards from two independent sessions (CX-2):** two separate `pg.Pool` instances (distinct backend sessions, standing in for two `nos-api` processes) call the fetch at once against a slow fake ORS: exactly one proceeds, the other gets 409 `road_distances_busy`; the lock is released after success, after a thrown ORS error, and after `pg_terminate_backend` of the holder (a crash); two simultaneous requests by one user in one instant yield exactly one cooldown winner and one 429-shaped refusal with its own message; a request after 31 s (clock injected into the SQL comparison) succeeds. A test that only toggles an in-process flag would pass on a single process and prove nothing; the two-pool case is the point.
  (c) Route: no `ORS_API_KEY` returns 503 `road_distances_unavailable`; another user's scenario is 404; a scenario of a model whose `distanceMethods` omits road is 422; a concurrent call is 409 `road_distances_busy` (see c0); a second call by the same user within 30 s is refused with its own message; more than 3,500 added-entity pairs is refused before any ORS call.
  (d) Solve: with `distanceMethod: "road"` and an incomplete cache, `POST /scenarios/:id/solve` returns the precheck 422 naming the missing count and makes NO ORS call; with a complete cache it solves and the result stamp is `road` with `roadFetchedAt`; the overlay digest changes the cache key (same inputs, different cache content, different hash).
  (e) The OpenAPI validates a populated response; the three-place closed-union rule is respected: NO new error code is added (counts carry partial results).
  (h2) **Unroutable pairs (D-18):** with a cached null pair, a Road solve returns the precheck 422 listing exactly the unroutable pairs (ids, and `leg` for JADE/gold); `GET /scenarios/{id}/distance-table?method=road` returns `unroutable: [{fromId,toId,leg?}]` (OpenAPI addition, Orval regen in this commit); entering a value for each pair (a normal scenario update) unblocks the solve; a zero, negative or non-numeric value is refused 422 by the existing override schema (positive numbers); another user's scenario is 404.
  (g) **Super move (D-16):** a Super scenario with a legacy `roadDistances` blob and `distanceMethod: "road"` solves with `roadPairs` equal to the legacy valid pairs after adoption, the cache then holds them with the legacy `fetchedAt`, the blob is byte-identical afterwards, pairs whose coordinates moved are not adopted, `missingRequiredRoadPairs`/readiness reports the same count as before for the same scenario, and a Super scenario with no blob and an empty cache reports its missing pairs; replace-import no longer clears anything. The Super-only `/network/road-distances` operation still exists in this commit (removed in MUX-12).
  (f) Real-Postgres integration: two scenarios of two users on `p-median-us` and `max-coverage-us` share cache rows (one fetch serves both); run on `nos_dev` with a unique `pair_key` prefix per test and cleanup scoped to that prefix (root Gotcha: a test must never be able to run a destructive statement over rows it does not own).
  Run and see them fail.
- [ ] **Step 2 (verify against the real service, owner key required):** `orsClient.ts:14-15` marks the `/v2/matrix/driving-hgv` path, the `Authorization` header and the 3,500-pair hosted limit UNVERIFIED. With the owner's `ORS_API_KEY` set locally for one run (never printed, never committed), fetch one 5×5 matrix and one near-limit matrix and record the status codes. If the key is not available, mark the task "verified against a fake only", say so in the changelog and report, and make MUX-18's live check a blocking item.
- [ ] **Step 3 (minimal change):** implement.
- [ ] **Step 4:** `pnpm --filter @workspace/db push` against `nos_dev` only; verify both tables with `\d`. Production is NOT touched here.
- [ ] **Step 5:** gate (api-server, pytest, `e2e_accuracy.py` unmodified), changelog `### MUX-11` (include "schema push required before deploy"), commit `[MUX-11] road distance cache, DB-backed fetch guard, Road method and Super on the shared cache (schema change)`.

---

### Task MUX-12: Road distances in the studio and Super's endpoint removal (request 4e; D-4, D-16)

**Role:** backend-engineer (the commit also removes an OpenAPI operation and regenerates the client, so it crosses the contract boundary; it may edit the studio side). **Push 2.** **Overkill:** no.

**Files:**
- Create: `components/workspace/tabs/RoadDistancesPanel.tsx`, `src/__tests__/RoadDistancesPanel.test.tsx`
- Modify: `components/workspace/tabs/DistanceMethodToggle.tsx` (Road appears when `capabilities.distanceMethods` lists it), the four distance tabs (panel under the toggle), `components/workspace/super/SuperRoadDistancesDialog.tsx` (switch to the generic `useFetchRoadDistances`; keep `describeRoadError` exported unchanged), then REMOVE the Super-only `POST /scenarios/{id}/network/road-distances` operation: `routes/superNetwork.ts` handler, `openapi.yaml:511` operation, Orval regen, and its tests (consumer moved first, producer removed last, same commit)

**Interfaces (Produces):**
```tsx
export interface RoadDistancesPanelProps { scenarioId: number; missing: number; onFetched: () => void; readOnly: boolean }
// States: idle (shows the missing count and "Fetch road distances"), confirming (privacy sentence), fetching, partial ("Fetched N, M remaining. Fetch again to continue."), unavailable, quota, busy, failed.
```

- [ ] **Step 1 (failing tests):** each state above renders its own sentence from `describeRoadError`, never a raw code; the confirm dialog contains the privacy sentence; Cancel is disabled while pending (as `SuperRoadDistancesDialog` does); a partial response shows the remainder and re-enables the button; a missing key shows "Road distances are not set up on this server yet" and leaves Textbook and Haversine usable; a Road solve blocked by precheck shows the server's missing-count sentence beside Run; read-only history disables the fetch. Run and see them fail.
- [ ] **Step 1a (D-18, the narrow exception to D-5):** `RoadDistancesPanel` gains an `UnroutablePairsForm` shown only when the distance table reports `unroutable.length > 0`. Failing tests first: it lists ONLY those pairs (no other rows), each with its own input labelled "Distance from <from> to <to> (<unit>)"; the unit label and conversion come from the model's distance unit through `UnitApi` (never hand-rolled; a km display value is converted to canonical miles); empty, zero and negative values show an error under the field and Save stays disabled; Save writes the override rows in ONE scenario update and the pairs disappear from the form; the table then shows Source "Entered override" (`DistanceSource` gains this value, used only for these rows); the form is disabled in history view; the Distances table itself still has no inputs (`getAllByRole("textbox")` empty inside the grid). Add the case to `mux-ux.spec.ts` on `p-median-brazil` with a seeded null pair.
- [ ] **Step 1b:** a source-walking test fails if any studio file still imports `useFetchScenarioRoadDistances`, and the api-server route table has no `/network/road-distances`.
- [ ] **Step 2 (minimal change):** implement; refetch `distance-table` and the reference matrix on `onFetched`.
- [ ] **Step 3 (e2e sweep and additions):** seed a road cache through a test-only server seam (the `setOrsFetchForTests` pattern), then in `mux-ux.spec.ts` choose Road on `p-median-brazil` (625 pairs), fetch, see Source "Road", solve, and see the Compare label differ from a Textbook scenario. A no-key run asserts the unavailable sentence.
- [ ] **Step 4:** gate, changelog, commit `[MUX-12] Road distances in the studio: fetch, partial and error states`.

---

### Task MUX-13: Copy and vocabulary polish (F21, F23, F24, F26, F33; D-9, D-11)

**Role:** frontend-engineer. **Overkill:** no. Same files family as MUX-1; runs after it.

**Files:**
- Modify: `lib/solveRunTime.ts` (`reusedResultLabel`, `compareRuntimeText`), `components/workspace/tabs/CompareTab.tsx` (the `reused` csvOnly row `:424` and the comment at `:49,:414`), `lib/resultNarrative.ts`/`lib/resultOutcome.ts`/`lib/quality.ts` (the strings "No incumbent" and "Branching and bounding": find them with `rg`), `lib/formatLocation.ts` (one "City, ST" format), `components/workspace/tabs/OptimizationParametersTab.tsx` (platform-aware shortcut glyph), the Super workspace subtitle and Reset costs control (`components/workspace/super/*`, `pages/Workspace.tsx`), every button label found by the new casing check
- Test: modify `__tests__/{CompareTab,solveRunTime,formatLocation,OptimizationParametersTab,ResultCard}.test.tsx`; extend `exportImportVocabulary.test.ts` into `vocabularyGuard.test.ts`

**Plain wording (pick, record in the changelog):** runtime cell "7.1 s, same inputs as an earlier run, result reused"; Solver details line "Same inputs as an earlier run: result reused (originally 7.1 s)"; "No incumbent" becomes "No plan found"; "Branching and bounding" becomes "Searching for the best plan"; the Compare CSV `reused` row keeps the column key `reused` and its value becomes `yes`/`no`.
**Contract check (done in this plan, repeat at task time):** `reused` is a boolean on the result in `openapi.yaml:2640,2749`; the label strings are client-only (`rg "(reused)"` finds them only in `CompareTab.tsx`, `solveRunTime.ts` and `CompareTab.test.tsx`); no export contract, enum or fixture carries the label text. If `rg` at task time finds one, handle it by the contract rules (spec, Orval, regen in the same commit) and say so.

- [ ] **Step 1 (failing tests):** (a) `compareRuntimeText` and `reusedResultLabel` return the new sentences and never contain "(reused)"; (b) the CSV `reused` row value is `yes` for a reused result and `no` otherwise, built from a populated production-builder row; (c) a vocabulary guard walks JSX for `<Button>`, `<button>`, `role="button"` and menu-item labels and fails when a label is not Title Case (articles and short prepositions "a", "an", "the", "of", "to", "on", "in" stay lower case), with an asserted allow-list for toggles that are not commands (for example "Show less" only if the owner says so; otherwise they change); (d) `formatLocation` renders "Dallas, TX" everywhere the summary narrative or a table builds a place (assert over `resultNarrative` output for a fixture with a hyphenated city); (e) the Parameters shortcut hint renders "⌘" on Apple platforms and "Ctrl" elsewhere through one `isApplePlatform()` helper (test both `navigator.platform` values); (f) the Super subtitle fits on one line at 1024 px (computed text length cap) and Reset costs sits in the Transportation Costs toolbar, not stranded under the tab (F33). Run and see them fail.
- [ ] **Step 2 (minimal change):** implement; rename every button the guard reports. Table headers are untouched (D-11).
- [ ] **Step 3 (e2e sweep):** specs matching old strings: `rg -l "reused\\)|No incumbent|Branching and bounding|Run Optimizer|Add distance|Try again|Keep working|Change settings|Show full summary" artifacts/studio/e2e`; name locators move to Title Case, test-id locators need no change.
- [ ] **Step 4:** gate, changelog (the chosen wordings), commit `[MUX-13] plain-language wording, Title Case buttons, one place format`.

---

### Task MUX-14: Unique scenario names (F30; D-10, OQ-12)

**Role:** backend-engineer (api-server owns the write; the studio only shows the note). **Overkill:** no.

**Why server, not client:** create (`POST /scenarios`, `routes/scenarios.ts:207`), duplicate (`POST /scenarios/:id/clone`, `:2020`) and rename (`PATCH /scenarios/:scenarioId`, `:256`) are three write sites, and a second browser tab cannot see the first tab's names. The suffix is therefore computed in the same transaction as the write.

**Files:**
- Create: `artifacts/api-server/src/services/uniqueScenarioName.ts`, `__tests__/uniqueScenarioName.test.ts`, `__tests__/scenarioNamesIntegration.test.ts`
- Modify: `routes/scenarios.ts` (three sites), `artifacts/studio/src/pages/Workspace.tsx` (compare the saved name with the typed name and show the note), `lib/scenarioName.ts` (`suffixNote`)
- No OpenAPI change: the response already carries `name`; the studio detects the difference.

**Interfaces (Produces):**
```ts
/** "Base" -> "Base (2)" -> "Base (3)". Compared case-insensitively, trimmed; the scenario being renamed is excluded from the comparison. */
export function nextFreeName(requested: string, taken: readonly string[]): string;
export async function reserveName(tx: Tx, userId: string, modelId: string, requested: string, excludeId?: number): Promise<string>;
// reserveName takes pg_advisory_xact_lock(hashtext(userId || ':' || modelId)) first, so two simultaneous writes by one user serialise.
```
Scope (OQ-12): unique per user AND per model (scenarios are listed per model); a same-named scenario of another model is not a duplicate. Existing duplicate names are left alone (no backfill).

- [ ] **Step 1 (failing tests):** (a) `nextFreeName` cases: free name unchanged; "Base" with "Base" taken gives "Base (2)"; with "Base" and "Base (2)" taken gives "Base (3)"; "Base (2)" requested with "Base (2)" taken gives "Base (3)"; case and surrounding spaces ignored; a name that already ends in "(n)" increments n. (b) Route tests: create twice returns "Base" then "Base (2)"; clone of "Base" returns "Base (2)" (not "Base copy" clash); rename to another scenario's name returns the suffixed name; renaming a scenario to its own current name changes nothing; another user's same name never collides (ownership, root rule 5). (c) Real-Postgres integration: fire 5 concurrent creates of "Base" for one user and assert the five names are distinct (the advisory lock is the thing under test; a fixture-only unit test would pass without it); scope cleanup to the test's own user id. (d) Studio: when the saved name differs from the typed name a `name-adjusted-note` toast reads `"Base" was already used, so this scenario is named "Base (2)".` and the name chip shows the saved name. Run and see them fail.
- [ ] **Step 2 (minimal change):** implement at the three write sites inside their existing transactions.
- [ ] **Step 3 (e2e sweep):** `rg -l "Base|scenario-name|button-scenario-menu|clone" artifacts/studio/e2e` for specs that assert a clone's or rename's exact name (`workspace-fixups-2`, `autosave-*`, `sidebar-rail`); update expectations; add one case to `mux-ux.spec.ts`.
- [ ] **Step 4:** gate including api-server tests; changelog; commit `[MUX-14] auto-suffix duplicate scenario names on create, duplicate and rename`.

---

### Task MUX-15: Layout, density and target-size polish (N4, N5, N6, N7, N9, N10, N11, N12, F25, F31)

**Role:** frontend-engineer. **Overkill:** borderline (table above); split into the three commits below ONLY if the review asks (one task, one commit by default).

**Files and finding map**
- N4: `components/workspace/RunStatusStrip.tsx` reserves its height (no 25 px shift) and shows the reason at most twice (header title and strip; the sr-only copy stays).
- N5 and N6: `components/workspace/tabs/OptimizationParametersTab.tsx` (P slider label reads "of N candidates", fixed quick-pick chips, a "Use maximum" snap action; Max time invalid state gets a red border and the message directly under the field).
- N7: `pages/Workspace.tsx` header P chip shows the viewed run's P in history view; `OlderRunBanner` and the strip show one message.
- N9: `components/workspace/tabs/CompareTab.tsx` left-aligned metric labels, a wider first column, an aligned checkbox row.
- N10: Super first-run "Import a file" opens the import dialog directly instead of creating an empty scenario (`components/workspace/super/SuperSampleStart.tsx`, `pages/Workspace.tsx:~4862`); the delete confirm in `SidebarTree.tsx` uses 12 px text and 24 px targets.
- F25: `components/workspace/tabs/ServiceStatsTab.tsx` bars use `getBandColor(i)` from `lib/bandPalette.ts`, the same colours as the distance-band bar (MUX-5).
- F31: `components/workspace/map/statusPresentation.ts` and the status segment control raise the selected tint contrast to at least 3:1 against the track.
- N11 and N12 (guard, whole tree): `__tests__/densityFloor.test.ts` walks every `.tsx` under `src` outside tests and fails on a font size below 12 px (`text-[10px]`, `text-[11px]`, `text-2xs` when it resolves below 12 px; `rg` shows `text-2xs` in 25 files and `text-[11px]` in 20) and on a fixed control size below 24 px on `Checkbox`, term triggers (`Term`), sort buttons and `DeleteRowButton` (`entityCells`). Existing offenders are fixed in this task; a handful that are decoration-only (an 8 px dot, a chevron icon) go in an asserted allow-list with a reason each. The new bundle controls (launcher, Legend pill, Add Entities, band swatches, summary toggle) must pass without an allow-list entry.

- [ ] **Step 1 (failing tests):** one per finding: N4 (rendering the strip with and without a reason keeps the same measured `min-height`; the reason text appears at most twice in the accessible tree); N5 (label "of 26 candidates" for a 26-candidate model, chips fixed across slider moves, snap sets the value to the max); N6 (invalid Max time sets `aria-invalid` and a red border class, message is the field's `aria-describedby` and sits inside the field's container); N7 (history view shows the run's P); N9 (label cells `text-left`, column width at least 240 px); N10 (clicking "Import a file" opens the import dialog and creates no scenario until Apply); F25 (every Service levels bar colour equals `getBandColor(i)`); F31 (contrast ratio of selected tint over track at least 3:1, computed from the tokens in both themes); the density guard fails on the current tree and lists its offenders (record the count). Run and see them fail.
- [ ] **Step 2 (minimal change):** implement; fix offenders the guard lists, preferring the shared component (`Checkbox`, `Term`, `DeleteRowButton`, the `DataTable` sort button) so every table inherits the fix (O10).
- [ ] **Step 3 (e2e sweep):** `rg -l "run-optimizer-reason|solve-progress|input-p-|slider|max-time|checkbox|term-|button-remove-|sidebar-delete|first-run" artifacts/studio/e2e`; rewrite hits that depend on a changed size, label or flow (notably the Super first-run specs that clicked "Import a file" and expected a scenario).
- [ ] **Step 4:** gate, changelog (the guard's offender count before and after), commit `[MUX-15] layout, 12 px text and 24 px target floor, band colours on Service levels`.

---

### Task MUX-16: Shell polish — rail tooltips, scroll cue, next-step cue (N8, F28; D-13)

**Role:** frontend-engineer. **Overkill:** no.

**Files:** `components/workspace/SidebarTree.tsx` (rail mode), `pages/Workspace.tsx` (next-step strip after create), tests `SidebarTree.test.tsx`, `Workspace.test.tsx`.

- [ ] **Step 1 (failing tests):** (a) in rail mode (below 1024 px, O14 kept: still icon-only) every entry and every scenario row has an accessible name and a tooltip showing its label on hover and focus (today the pill appears via `placePill`, SidebarTree `EntryRow`; add the same for scenario rows, which the critique found as bare "S2..S9"); (b) when the rail list overflows its container, a bottom fade plus a "More below" chevron appears and disappears when scrolled to the end, and the Results group's first entry is reachable by keyboard without a mouse; (c) after "Create scenario" a dismissible `next-step-strip` reads "Next: set P on Optimization Parameters, then Run Optimizer." with a Dismiss button, is not shown again for that scenario once dismissed, and its dismissal is a per-viewer convenience (try/catch around storage; renders correctly without it). Run and see them fail.
- [ ] **Step 2 (minimal change):** implement; the rail stays icon-only.
- [ ] **Step 3 (e2e sweep):** `sidebar-rail.spec.ts`, `sidebar-output-*` users at 768 px, first-run specs; add rail cases to `mux-ux.spec.ts`.
- [ ] **Step 4:** gate, changelog, commit `[MUX-16] rail tooltips and scroll cue; next-step cue after create`.

---

### Task MUX-17: Term help under JADE per-product demand and Super tables (F19 gap; D-25)

**Role:** frontend-engineer. **Overkill:** no (table above).

**Fact checked on the code:** `ColumnDef.term` already exists (`components/data-table/types.ts:29`) and `DataTable` already renders an info button beside a heading for it (`DataTable.tsx:276`; nine columns use it today). The owner's rule (D-25) is that no NEW header button is added in this bundle, so this task does not use `term` for the new tables; the nine existing buttons stay as MPF-9 left them. Where the two differ is recorded in spec §15 for the owner.

**Files:** `components/workspace/TableTermsNote.tsx` (new; renders a `<dl>` of definitions from `TERMS` under a table), `components/workspace/ResultCard.tsx` `TERMS` (new entries: "Demand by product", "Plant capability", "Lane cost", "Circuity factor", "Haversine", "Road distance"), `components/workspace/tabs/{JadeAssignmentsTab,CustomersTab}.tsx` (per-product demand columns), `components/workspace/super/superTables.tsx` and `SuperTableTab.tsx` (every Super table), via the existing `DataTable` `footer` prop (already used by Compare); tests `TableTermsNote.test.tsx`, `tableStandard.test.ts`.

**Interfaces (Produces):**
```tsx
export function TableTermsNote(props: { terms: readonly string[]; id: string }): JSX.Element;
// <section aria-label="About these columns" id={id}> a <dl> of term / definition from TERMS; a missing key throws in dev and test.
```

- [ ] **Step 1 (failing tests):** (a) `TableTermsNote` renders each term and its `TERMS` definition and nothing else; (b) a non-vacuous coverage test iterates the column definitions of the JADE per-product table and every Super table in `superTables.tsx` and fails when a column's header word has no entry in the `terms` list passed to that table's note (walk the definitions, not a file list); (c) no `ColumnDef.term` is added in the bundle diff for these tables (a test asserts their column definitions carry no `term`); (d) `tableStandard.test.ts` and `sortableEmptyHeaders.test.ts` stay green. Run and see them fail.
- [ ] **Step 2 (minimal change):** implement; definitions are one sentence each in plain language (D-9 wording rule).
- [ ] **Step 3 (e2e sweep):** `rg -l "cost-summary-compare-bands-note|data-table-footer|sort" artifacts/studio/e2e`; the added note must not shift specs that count `footer` children.
- [ ] **Step 4:** gate, changelog, commit `[MUX-17] term help under JADE per-product demand and Super tables`.

---

### Task MUX-18: Real-browser QA and close-out gates for Push 1 (no road, no schema)

**Role:** qa-sdet (exempt from the simplicity skills). Reviewed by a separate `fable` reviewer agent.

- [ ] **Step 1: Prepare a quiet machine.** `uptime`; no leftover servers; vitest count 0 (the command in Per-task obligations); one set of local servers (api + studio) with `DATABASE_URL="postgresql://shubhamkr@localhost:5432/nos_dev"` and the dummy PostHog/Sentry values per `artifacts/studio/e2e/CLAUDE.md`. Never run two Playwright runs at once.
- [ ] **Step 2: Real-browser walk** on the bundle tip, **all 8 models** (delivery included, to confirm its exclusion; `p-median-us` `/chapter-3`, `max-coverage-us`, `transport-coal`, `p-median-brazil`, `delivery-teaching-us`, `two-echelon-gold-au`, `two-echelon-jade-us`, `super-model`) at 1440×900, 1024×768 and 768×1024, **light and dark** (no phone):
  1. **Request 1:** Output Map summary is 13 px and collapses; Objective and the average-distance lines are visible and the rest is in Solver details; the per-model table in spec §4 holds (two-leg models show the first and last legs, single-leg models one line, delivery and transport-coal one line, no-plan shows none).
  2. **Request 2:** Legend is a filled accent pill when collapsed; the band bar spans the bottom above the attribution, every band toggles its lanes, the inbound row shows on two-echelon models, the PNG export carries the bar.
  3. **Request 3:** the Add entities menu lists exactly the spec §6.3 entries per model; the dialog's search by city and by ZIP fills coordinates (US models), Pick on map returns to the dialog, keyboard-only works through the typed fields; delivery has no menu; Super's map has the button.
  4. **Request 4:** the toggle is on every model with a distance matrix and absent on delivery; Textbook is selected on a fresh scenario and the objective equals the textbook answer; Haversine changes the numbers, marks the result stale, and is labelled in Compare; tables are read-only with a Source column; saved overrides show "Imported override"; an import still applies; Road is NOT offered yet (Push 1); delivery shows no toggle and its Delivery Costs tab shows the one-line note that the fixed matrix is used (S-7).
  5. **Request 5:** no visible "Download" or "Upload" on any screen, toast or error (trigger Export failed by blocking the download).
  6. **Requests 6 and 7a:** the launcher is top-right inside both maps and nowhere else; it opens the docked panel (sheet on tablet); Ask chips still work; the icon reads in both themes.
  7. **Request 7b:** Plant, Warehouse and Customer glyphs match between markers and legend on every model's Input Map, Super's map and the Output Map; three warehouse statuses distinguishable; customers legible at the minimum size; focus: one Tab stop per map, arrows rove, Escape leaves, `Shift+F10` opens the action menu (D-1 of MPF unchanged); screen-reader names present.
  9. **Deferred P3s and the F19 gap (MUX-13 to MUX-17):** walk N4–N12, N14, F19, F21–F26, F28–F33 against the table in spec §15, each closed or reported; no "Download"/"Upload"/"(reused)"/"No incumbent" visible; Title Case on buttons and sentence case on headers; duplicate names suffixed on create, duplicate and rename; text at least 12 px and targets at least 24 px including the launcher, Legend pill and Add Entities; the 768 rail has names, tooltips and a scroll cue; term help under the JADE per-product and Super tables (no new header buttons); the nine MPF-9 header buttons unchanged; "Clear Overrides" counts correctly; non-US models show the search note.
  8. **Requests 8 and 9:** no search box on Compare; the entry is muted with its reason at one solved scenario, reachable by Tab and by arrow keys, opens the notice, and unlocks at two.
  Screenshots go to the session scratchpad, not the repo. File each defect with model, viewport, theme and steps.
- [ ] **Step 3 (Push 1 only):** confirm no road code path is reachable: `capabilities.distanceMethods` on every model lists only `textbook` and `haversine`; there is no `road_distance_cache` reference outside `lib/db`'s unmerged branch; the Super road flow still works exactly as before (its per-scenario fetch, `SuperRoadDistancesDialog`), because Super moves in Push 2.
- [ ] **Step 4: Sibling e2e sweep (root Gotcha).** `rg` every testid and string the bundle changed (`button-watbot`, `button-input-map-place`, `Add on map`, `legend-band`, `legend-output`, `map-legend`, `result-card-expand`, `result-card-quality`, `output-map-metric-overlay`, `output-map-leg-avg`, `output-map-overall-avg`, `solver-details`, `button-add-distance-row`, `input-new-distance`, `button-add-lanecost`, `button-remove-`, `sidebar-output-compare`, `cost-summary-compare`, `Download`, `Upload`, `(reused)`, `No incumbent`, `Branching and bounding`, `cs-marker`, `wh-marker`, `pl-marker`, `leaflet-interactive`) across `artifacts/studio/e2e/` and confirm each hit passes; rewrite any that still fails (the per-task obligations should have left none).
- [ ] **Step 5: Close-out gates**, in order, one at a time:
  1. `pnpm gate` (exit 3 means re-run serially with zero concurrent vitest; exit 1 is real). Read the vitest exit code and unhandled-error count.
  2. `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate` once, alone. Record passed/flaky/failed and host load; a first-attempt failure that passes on retry is a flake-registry entry, not a pass.
  3. `python3 artifacts/api-server/src/solver/tests/e2e_accuracy.py` (unmodified; hard rule #2) and `python3 artifacts/api-server/src/solver/tests/e2e_journey.py <API_BASE_URL> <section>` for every section (`auth|dataset|pmedian|transport|delivery|brazil`).
- [ ] **Step 6: Impeccable re-critique** of the Output Map and Input Map (`/chapter-3`, `/super-model`, one two-echelon model) and of the Distances tab (`/chapter-3` Distances, a JADE Distances tab), dual-agent, on `impeccable`'s critique flow. Expect P1 = 0 and P2 = 0 and a total above the MPF result (record the measured scores; the MPF baseline is in the changelog). **Any unresolved P1 or P2 is a HARD BLOCKER** for finishing (P2), merge and push (P3): it is fixed in a `[MUX-18b]` commit on the bundle branch and the critique re-run, or the owner waives that specific finding explicitly, and each waiver is recorded in the changelog (`### MUX-18`, finding id, owner's words, date) in a commit on the bundle branch BEFORE the merge. There is no "listed as open" path and the lead must not infer a waiver.
- [ ] **Step 7:** changelog `### MUX-18` (gate numbers, host load, flake sightings, critique scores). Commit `[MUX-18] QA sweep and close-out gates`.

---

### Task MUX-19: Real-browser QA and close-out gates for Push 2 (road, schema, Super move)

**Role:** qa-sdet. Reviewed by a separate `fable` reviewer agent. Runs on `map-tables-road`, after Push 1 is deployed.

- [ ] **Step 1: Quiet machine and servers**, exactly as MUX-18 Step 1, plus a local `nos_dev` with the two new tables applied (`pnpm --filter @workspace/db push` against `nos_dev` only).
- [ ] **Step 2: Real-browser walk** on the Push 2 tip: the seven non-delivery models plus `super-model`, at 1440, 1024 and 768, light and dark. (1) Road appears in the toggle for the six distance models and in Super's own toggle; selecting it with no key shows "Road distances are not set up on this server yet" while Textbook and Haversine keep working. (2) With a local key (Step 3): fetch, partial state ("Fetched N, M remaining"), solve, Source "Road", stale badge on a solved scenario, Compare labels differing from a Textbook scenario. (3) **Super move:** open a Super scenario seeded with a legacy `roadDistances` blob, confirm its road readiness and solve work with no new fetch, confirm the blob is unchanged in the row, then add a plant and see only the new pairs reported missing. (4) A second browser session fetching while the first is running gets the busy message. (5) **Unroutable pairs (D-18):** on `p-median-brazil` with a seeded no-route pair, the solve is blocked with the pair listed, the inline form lists only that pair, entering a positive distance saves it as an override and unblocks the solve, a zero or negative value is refused, and the Distances table stays read-only.
- [ ] **Step 3: Live road check (blocking when MUX-11 Step 2 was fake-only).** With the owner's key on a LOCAL api only, fetch `p-median-brazil`'s base network and record status, pair count, unroutable count, elapsed seconds; report OQ-2 evidence. Never print the key; never run it against production.
- [ ] **Step 4: Sibling e2e sweep** for the testids MUX-11/12 changed (`super-road-*`, `super-distance-method-*`, the new road panel) across `artifacts/studio/e2e/`.
- [ ] **Step 5: Close-out gates**, one at a time: `pnpm gate`; `E2E_BASE_URL=http://localhost:<studio-port> pnpm e2e:gate`; `e2e_accuracy.py` (unmodified) and every `e2e_journey.py` section.
- [ ] **Step 6: Impeccable re-critique** of the Distances tab with Road and of Super's Distances tab; P1 = 0 and P2 = 0 or an owner waiver recorded before the merge.
- [ ] **Step 7:** changelog `### MUX-19`, commit `[MUX-19] QA sweep and close-out gates for the road push`.

---

### Process tasks (tracked; not optional). Seed these as `TaskCreate` entries at execution start. Two cycles; each push has its own approvals (owner, 2026-12-28).

**Cycle A: Push 1** (MUX-1 to MUX-10, MUX-13 to MUX-17, MUX-18). No schema change, no ORS, no env var.
- [ ] **P1. Bundle branch.** The lead creates `map-tables-ux` from `mux-plan` after the plan is approved, asserts `git rev-parse --abbrev-ref HEAD`, and creates each task worktree from the current bundle tip (`git worktree add --lock … -b mux-N-work`). Set the upstream at the first stable checkpoint.
- [ ] **P2. Finishing.** After MUX-18, and only if the re-critique shows zero unresolved P1/P2 or each remaining one has an owner waiver in the changelog: invoke `superpowers:finishing-a-development-branch` (recommendation only), then **stop and ask for merge approval**. Merge approval is not push approval, and push approval is not deploy approval.
- [ ] **P3. Merge, review, scan**, each step separately approved: (1) `git fetch`, confirm local `main` is not stale (`git merge-base --is-ancestor <deployed-sha> main`), merge to local `main` (run `git checkout main` alone and read its output); (1b) re-read the MUX-18 re-critique and changelog: any P1/P2 without a fix or waiver stops here; (2) whole-branch review on the merged state by a `fable` reviewer, and if it returns findings `git switch map-tables-ux` before fixing (Step 5a); (3) PRIV-1 scan `git log origin/main..HEAD -p | grep -i -E '<pattern>'`, push conditional on it being empty.
- [ ] **P4. Push 1 preparation.** (1) `pnpm deploy:preflight -- <deployed-sha>..HEAD` (re-read the live service; do not trust a SHA in a doc). Expected: schema change NO, migrations NO, new env var NO. If `lib/db/src/schema/**` appears in the diff, STOP. (2) **Empty-queue check:** MUX-9 changes the shape of the stored job snapshot (`resolved`), so deploy with no job queued or running (`SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;` must return no rows). `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` do NOT change (a MUX-9 test pins them; neither push edits the four files they hash). (3) Re-fetch `origin/main`, then ask for push approval saying exactly: a push deploys both services; the `nos-api` restart resets in-memory state such as WatBot's monthly-cap flag; list the undeployed code in `<live-sha>..HEAD`.
- [ ] **P5. Push 1 deploy record.** After the push, `list_deploys` for both services; verify `/`, `/chapter-3`, `/super-model`, `/api/healthz`, that the studio bundle contains `distance-band-bar` and `compare-locked-notice`, and `GET /api/models/p-median-us/reference-distances?method=haversine` returns pairs. Append `### MUX deploy record (push 1)` on a branch; push it only with its own approval. No production login by the agent.
- [ ] **P6. Push 1 retro and cleanup.** `/harness-retro MUX-1` (a branch is not finished until it has run). Remove task worktrees and `mux-N-work` branches only after read-only proof (`git cherry main <branch>`, clean status, exact-path validation, no live agent) and **explicit owner approval**; `git worktree remove <exact-path>`, never `rm -rf`, never `git branch -D` without a second approval.

**Cycle B: Push 2** (MUX-11, MUX-12, MUX-19). Starts only after Push 1 is deployed.

> **DEFERRED (owner decision, 2026-12-28):** Push 2 (MUX-11, MUX-12, MUX-19 and the D-18 unroutable-pair form) is not built and moves to a later bundle; this section stays as the design for it.
- [ ] **P7. Road branch.** The lead creates `map-tables-road` from the local `main` that contains Push 1, asserts the branch name, and creates task worktrees from its tip.
- [ ] **P8. Finishing, merge, review, scan.** Same shape as P2 and P3 on `map-tables-road`, after MUX-19.
- [ ] **P9. Push 2 preparation, in this order** (a push deploys, so everything touching production happens BEFORE it, each with its own explicit approval):
  1. `pnpm deploy:preflight -- <deployed-sha>..HEAD`. Expected: schema change YES (`road_distance_cache.ts`, `road_fetch_attempt.ts`; two new tables, no existing table touched), migrations NO, new env var NO (`ORS_API_KEY` is already declared at `render.yaml:64-67`).
  2. **Read-only production checks (the plan does not run them; the owner or an approved session does):** the two queries in spec §7.4b (how many Super scenarios carry road data and how many pairs adoption can copy; the empty-queue check).
  3. **Owner action:** set `ORS_API_KEY` on `nos-api` (a live env-var change; it restarts the service; its own yes). Until then Road shows the unavailable message.
  4. **Schema push** per `docs/ops/schema-push-before-deploy.md`: allowlist the IP, `DATABASE_URL="<production connection string>?sslmode=require" pnpm --filter @workspace/db push`, then verify both tables by `information_schema.columns`, never by the push output. Production DB work needs the `render-ops` skill and explicit consent; never `DROP`/`REASSIGN` the role pair.
  5. **Empty-queue check again** (the Super road path changes how a queued Super job's snapshot is read), then re-fetch `origin/main`, then ask for push approval with the same wording as P4(3).
- [ ] **P10. Push 2 deploy record.** `list_deploys`; verify `/api/healthz`, the Road option on one model, and that Super's `/network/road-distances` route is gone (404). Append `### MUX deploy record (push 2)`; push only with its own approval.
- [ ] **P11. Super data check after deploy (read-only).** Re-run the first §7.4b query and compare with P9(2); no row of any user is modified by this bundle (adoption writes only cache rows).
- [ ] **P12. Push 2 retro and cleanup.** `/harness-retro MUX-2` and the same cleanup rules as P6.

## Codex review (folded)

| ID | Finding | Resolution |
|---|---|---|
| CX-1 (high) | Define one `ResolvedSolveInput` produced once; the hash, cache key, `input_snapshot`, `buildPayload`, cache hit and recovery must all consume it, with a production-path test per path and no path recomputing the overlay (`jobRunner.ts:225-257, :266-271, :1733-1783`). | Spec S-4 and the MUX-9 interface block define `ResolvedSolveInput` and `resolveSolveInput` (called once at enqueue). MUX-9 test (e) covers enqueue, cache hit (zero resolver calls) and recovery against real Postgres with the underlying data changed in between, plus a source-walking guard that only `solveInputResolver.ts` imports the resolver. The earlier "digest and re-resolve" fallback is deleted; the overlay is always stored in full and MUX-9 STOPs above 1 MB. |
| CX-2 (high) | Road single-flight and the per-user rate limit must be database-backed, not the process-local `runIfIdle` boolean (`orsClient.ts:92-100`); test two independent processes. | Spec §7.4 and MUX-11: `pg_try_advisory_lock` on a dedicated pooled connection (released on success, error and crash because the connection dies) plus one tiny table `road_fetch_attempt` with an atomic conditional upsert for the 30-second cooldown; `runIfIdle` is removed. MUX-11 test (c0) uses two separate `pg.Pool` sessions and `pg_terminate_backend`. Overkill check: the lock needs no new service or table; the cooldown needs one 2-column table; a persisted rate limit cannot be cheaper. |
| CX-3 (medium) | The scope contradicts itself (one bundle, "all models", road split). | Resolved by the owner's answers: delivery excluded (D-3, S-7), two pushes (D-7), Super on the shared cache (D-16). Acceptance matrix, QA (MUX-18, MUX-19) and process tasks are reconciled to them. |

## Open questions

None. Every question in spec §14 is answered (D-3, D-7, D-17, D-18 to D-25). The plan below builds exactly those answers.

## Self-review

**Request coverage.** F19 gap → MUX-17; F21, F23, F24, F26, F33 → MUX-13; F22 → MUX-1 Step 5b; F25, F31, N4–N7, N9–N12 → MUX-15; F28, N8 → MUX-16; F29, F32 → MUX-5 Step 3b; F30 → MUX-14; N14 → MUX-2 Step 2b; F27 dropped (D-12); Compare-to-prototype and the five minor notes not in scope (D-14). 1 → MUX-4; 2 → MUX-5; 3 → MUX-7; 4 → MUX-8 (override removal), MUX-9 (method and overlay), MUX-10 (toggle and Compare), MUX-11 and MUX-12 (Road); 5 → MUX-1; 6 → MUX-3; 7a → MUX-3; 7b → MUX-6; 8 and 9 → MUX-2. QA, gates, critique, merge, review, PRIV-1, preflight, schema push, push approval, deploy record, retro and cleanup → MUX-18 and P1–P6 (Push 1), MUX-19 and P7–P12 (Push 2).

**Cross-cutting items the owner named.** Compare across methods → MUX-10; staleness → MUX-9 test (g); distance bands → spec §7.3 and MUX-5; the 18 registration points → MUX-9 Step 3; OpenAPI and Orval in the same commit → MUX-9, MUX-11 and MUX-12; ownership 404 → MUX-9 (h) and MUX-11 (c); WatBot context → MUX-9 (j); `required[]` compatibility → MUX-9 (i).

**Slicing.** The road contract is two commits ordered consumers-before-producers: MUX-11 produces (tables, endpoint, enum value, capability, Super on the cache) and MUX-12 consumes and then removes Super's old endpoint; the UI cannot offer Road until the capability lists it. Override removal (MUX-8) precedes the method (MUX-9) so no commit leaves a table both editable and method-driven. The two pushes are fixed by the owner (D-7): Push 1 needs no schema push and no `ORS_API_KEY`; Push 2 is MUX-11, MUX-12 and MUX-19.

**Placeholder scan.** No TBD. Where a measurement decides a branch (ZIP file size in MUX-7, overlay bytes in MUX-9, the marker render-time ratio in MUX-6) the plan states the threshold and what to do on each side.

**Risks.** (1) MUX-6 is the one task where real-browser behaviour can differ from jsdom (Leaflet focus and 300+ divIcons); do not accept it on jsdom alone. (2) MUX-9 and MUX-14 (a new advisory-lock path) change server behaviour; neither push edits the four files the two contract identities hash (a MUX-9 test pins them), but MUX-9 changes the job-snapshot shape and MUX-11 changes Super's road path, so each push needs an empty `queued`/`running` set (P4 and P9). (3) The ORS path, header and 3,500-pair limit are UNVERIFIED in the repo until MUX-11 Step 2 or MUX-18 Step 3 runs with a real key. (4) MUX-2, MUX-5, MUX-6 and MUX-8 each change a testid family used by many e2e specs; their sweeps are in-task. (5) The e2e gate is load-sensitive; MUX-18 Step 1 is a precondition.
