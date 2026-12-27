# Map and tables UX bundle (MUX) — design

**Date:** 2026-12-28. **Bundle id:** MUX. **Status:** spec for owner review; the plan is `docs/superpowers/plans/2026-12-28-map-tables-ux.md`.
**Base:** `main` at `52da1c1e`. File:line references below were read on that commit; re-run `rg -n` at task time because lines drift.

## 1. Goal and scope

Nine owner requests (plus the deferred P3s and the F19 gap, §15), all desktop and tablet only (O5: 1440 and 768–1180 px, no phone):

1. Output Map summary: smaller, collapsible summary sentence; only Objective and the average distances stay visible; everything else moves into "Solver details".
2. Legend: a filled accent pill when collapsed; the distance bands leave the Legend and become an always-visible bar along the bottom of the map with their own toggles.
3. "Add on map" chips become one "Add entities" button and menu; the create dialog gets city/ZIP search and a "Pick on map" button.
4. Distances: a per-scenario distance method (Textbook, Road, Haversine) for every model with a distance matrix; road distances come from OpenRouteService, cached once in a shared server table; the Override column and the add-override forms go; overrides come only from Import.
5. Every user-visible "Download" becomes "Export" and every "Upload" becomes "Import".
6. WatBot launcher only on Input Map and Output Map, as a minimal floating button at the map's top-right corner; it opens the existing docked panel.
7. A more minimal WatBot icon; map markers and legend icons for Plant, Warehouse and Customer become matching graphical glyphs (factory, warehouse, customer).
8. Compare Scenarios loses its "Search metrics" box.
9. The Compare Scenarios sidebar entry stays visible but greyed, with a reason, until two scenarios of the same model have a stored result.

Out of scope: any solver (`solve.py`) logic change, new models, the P3 backlog, phone layouts, WatBot server prompts and corpus.

## 2. Owner decisions (2026-12-28, binding)

| ID | Decision | Tasks |
|---|---|---|
| D-1 | **Summary size:** the summary sentence uses a 13 px body-small size (the 12–13 px floor), not literally 50 % of 18 px. | MUX-4 |
| D-2 | **Add entity:** the dialog offers BOTH city/ZIP search (fills coordinates) AND a "Pick on map" button. | MUX-7 |
| D-3 | **Distance method:** every model except `delivery-teaching-us` (OQ-1, owner: excluded, with a note saying why) gets the toggle with options Textbook (the book matrix, the DEFAULT, so `e2e_accuracy.py` stays untouched), Road distances and Haversine. | MUX-9, 10, 11, 12 |
| D-4 | **Road distances:** fetched ONCE per model base network through OpenRouteService and cached server-side in a new table shared by all users; pairs from scenario-added entities are fetched on demand and cached. `ORS_API_KEY` on `nos-api` is an owner action. | MUX-11, 12 |
| D-5 | **Overrides:** the Override column and the add-override forms are REMOVED from distance tables. The table is read-only for the chosen method. Overrides arrive only through Import (a file), except the inline form for unroutable road pairs (D-18). Saved overrides are kept, still applied, and shown as overrides. | MUX-8 |
| D-6 | **WatBot launcher:** opening it shows the CURRENT docked panel (narrows the page; a sheet on tablet), not an in-map card. The Ask chips (result sentence, Compare table, first-run screen) stay and still open the docked panel. This supersedes only the ENTRY POINT of MPR decision O6; the panel itself, the tablet sheet and the starters are unchanged. | MUX-3 |
| D-7 | **TWO pushes** (OQ-9, owner). Push 1: UI, P3s, F19, Textbook/Haversine, read-only tables; no schema change, no ORS. Push 2: road cache table, endpoints, Road UI and the Super move, after the manual schema push and `ORS_API_KEY`. Each push has its own merge, review, approvals and deploy record. | P1–P12 |
| D-16 | **Super moves onto the shared road cache** (the per-scenario cache is rejected); existing per-scenario data is kept readable (§7.4b). | MUX-11, MUX-12 |
| D-17 | **Names unique per student per model** (OQ-12). | MUX-14 |
| D-18 | **Unroutable road pairs (OQ-2):** the solve is BLOCKED and the pairs are listed, and the student is prompted to enter the missing distances in a small inline form that lists ONLY those pairs, one input each. Saved values are stored as overrides for that scenario; the main Distances table stays read-only. **A narrow, deliberate exception to D-5 (no manual entry), chosen explicitly by the owner.** Push 2. | MUX-11, MUX-12 |
| D-19 | **Clear overrides (OQ-3):** the Import menu gets "Clear Overrides", with a confirmation that says how many will be cleared. | MUX-8 |
| D-20 | **Search scope (OQ-4):** city/ZIP search for US models only; Brazil and Australia show a short note that search is not available there and to use Pick on map. | MUX-7 |
| D-21 | **Not-proven-optimal warning (OQ-5):** a one-line warning stays visible outside Solver details (S-11 confirmed). | MUX-4 |
| D-22 | **Glyph roles (OQ-6):** warehouse glyph for mines and refineries, customer glyph for stations; the fixed gold mine keeps its star. | MUX-6 |
| D-23 | **Super distance table (OQ-7):** Super's distance Add form is removed; import only, like every other distance table. | MUX-8 |
| D-24 | **Band toggles (OQ-10):** switching a distance band off hides its lane lines AND fades the customers served in that band. | MUX-5 |
| D-25 | **Help text on sortable headings (OQ-11):** no new info button in a sortable header; term help text goes UNDER the table. MPF-9's existing header `term` buttons stay as they are (see §15, Decision notes). | MUX-17 |
| D-8 | The Compare search box is removed and the sidebar entry is gated (requests 8 and 9). | MUX-2 |
| D-9 | F24 reverses MPR O13: plain wording replaces "(reused)" in the runtime cell and the Compare CSV `reused` row; also "No incumbent" and "Branching and bounding". | MUX-13 |
| D-10 | F30: auto-suffix duplicate scenario names on create, duplicate and rename, with a note; unique per student per model (D-17). | MUX-14 |
| D-11 | F21: Title Case on buttons, sentence case elsewhere; table headers stay sentence case. | MUX-13 |
| D-12 | F27 dropped. | none |
| D-13 | N8: keep O14 (icon rail below 1024 px); add tooltips, names and a scroll cue. | MUX-16 |
| D-14 | Out of scope: Compare-to-prototype alignment; the five minor review notes. | none |
| D-15 | Deferred MPF re-critique P3s and the F19 gap are in scope (§15). | MUX-13 to MUX-17 |

D-5 supersedes MPF decision O18 (typed-id-free add-override forms) for the four distance tables only. O18 stays in force for `DeliveryCostsTab` and Super's add-row dialog.

## 3. Decisions made in this spec (from the code; the owner may veto)

| ID | Decision and ground |
|---|---|
| S-1 | **Storage:** one optional input key, `distanceMethod`, on each distance-based model's inputs. Absent means Textbook. It is NOT added to any manifest `required[]` (root Gotcha: a `required[]` addition is a data-compatibility decision; all 376 production rows lack the key). Super already has `distanceMethod` (`haversine`/`circuity`/`road`, required, default `haversine`, `validation/inputs/superInputs.ts:46,95`) and keeps it unchanged. |
| S-2 | **Haversine means plain great-circle miles** (`R = 3959`, `services/autoDistance.ts:78`), with no circuity factor, for all seven non-Super models. Textbook keeps today's behaviour exactly, including the estimated straight-line stand-ins for added entities (`normalizeAddedEntityDistances`, `autoDistance.ts:563`). |
| S-3 | **Delivery to the solver is data, not a branch (root rule 6).** The server resolves the method into a full pair overlay and sends it through the override channel each payload already has (`distanceOverrides` for p-median, max-coverage, gold and JADE; `laneCostOverrides` for transport-coal). `solve.py` is not edited. Saved user overrides (rows without `estimated: true`) are laid on top of the overlay, so they still win. |
| S-4 | **One `ResolvedSolveInput` (Codex CX-1).** The enqueue authority resolves the method ONCE into `{ modelId, inputs, resolved: { method, pairs, digest } \| null }`. Every consumer takes that exact object and none recomputes: the job hash and the result-cache key (`computeInputsHash`, `computeInputsHashV2`, `solver/jobRunner.ts:225,252`, which hashed `canonicalJson(input.inputs)` only), the stored `input_snapshot` (`buildValidatedInputSnapshot`, `:266`), `buildPayload`, the cache-hit path (`:1733-1783`) and recovery (which rebuilds the object from the snapshot). The overlay is always stored in full in the snapshot (no digest-only mode, because re-resolving at run time would be a second computation). Cache rows are immutable, so the digest identifies the numbers used. A guard test fails if any module other than `solveInputResolver.ts` imports the resolver. |
| S-5 | **Provenance stamp:** after a solve the server writes `details.distanceMethod` (and, for road, `details.roadFetchedAt`) into the result. `details` is `z.record(z.string(), z.unknown())` (`solver/resultEnvelope.ts:135`), so no schema widening is needed. Compare and Solver details read the stamp, never the scenario's current inputs. |
| S-6 | **Super keeps its own options** (Haversine default, Circuity, Road; no Textbook, because `solvers/super-model/dataset` has no `distances.json`) and its Road now reads and writes the SHARED cache (owner, 2026-12-28; it rejected keeping the per-scenario `inputs.roadDistances` cache). Existing per-scenario data is adopted lazily, never rewritten: see §7.4b. |
| S-7 | **Delivery is excluded from the distance method (owner, OQ-1).** Its objective runs on billable miles (`costs.json`), a company figure, not a distance; its `distances.json` is read-only and "the sole source of every distance metric" (`solve.py:181-189`); it has no override channel and no Distances tab (`Workspace.tsx:1344-1355`). The Delivery Costs tab shows one line saying so: "Delivery distances use the fixed delivery-company matrix, so the distance method does not apply here." |
| S-8 | **Compare unlock rule:** the entry unlocks when two scenarios of the active model have a stored `result` (not `null`), whether or not they are stale. Stale and no-plan scenarios are explained inside the Compare view by `compareEligibility` (`CompareTab.tsx:112`); locking the entry on them would hide that explanation. |
| S-9 | **Add-entity types come from the model:** Plant, Warehouse and Customer appear only where the model has that role (table in §6.3). Delivery keeps no add (`fixedGeography`, `InputMapTab.tsx:673-690`). |
| S-10 | **Customer glyph size:** the customer glyph keeps the demand scale but never renders under 14 px, because a 12 px glyph (today's `FIXED_CUSTOMER_RADIUS = 6`, `EntityMarkers.tsx:74`) is not legible. |
| S-11 | **(Owner confirmed, D-21.) Non-optimal result stays visible.** When quality is not "Proven optimal", a one-line quality warning stays outside "Solver details". Hiding "stopped early" inside a collapsed section would let a student read an unproven plan as final. Owner to confirm (OQ-5). |

## 4. Output Map summary (request 1)

**Today.** `ResultCard.tsx` renders the narrative at `text-[18px]` clamped to two lines with a "Show full summary" control (`:82`), a facts row (quality, objective, service text, time, expand control, Ask chip, `:90-103`) and a closed `<details data-testid="solver-details">` (`:105`). The per-leg average distances and the overall average are INSIDE that `<details>` today (`OutputMapTab.tsx:370-420`, `solverDetails`).

**Design.**
- The narrative becomes 13 px, with one chevron control that collapses and expands the sentence (default expanded). It replaces the two-line clamp and "Show full summary" (one control, not two).
- Always visible, directly under the summary line: Objective, then the average distance lines.
- Everything else (quality, service text, solve time, solver, bounds, gap, queued/active time) moves into "Solver details", which already exists. The Ask chip stays where it is.
- Which distance lines show is decided by the result, never by `modelId` (the existing rule in `OutputMapTab.tsx:380-388`):

| Result shape | Always-visible lines | Models |
|---|---|---|
| `metrics.avgDistanceByLeg` has two or more legs | Objective; the first leg's average (labelled by `legLabel`, e.g. "Plant → Warehouse"); the last leg's average ("Warehouse → Customer") | `two-echelon-jade-us` (plant → warehouse → customer), `two-echelon-gold-au` (mine → refinery → customer; the labels come from the leg strings), `super-model` |
| One leg, no plant | Objective; "Weighted avg distance" | `p-median-us`, `p-median-brazil`, `transport-coal`, `delivery-teaching-us` |
| One leg, coverage objective | Objective; "Avg distance to customers" (the label `CostSummaryTab` already uses, `CostSummaryTab.tsx:349,385`, `showCoverageRows`) | `max-coverage-us` |
| No incumbent (infeasible, unbounded, error) | The existing "no plan" text and cause; no distance lines | all |

The "Overall avg distance" line (`output-map-overall-avg`) moves into Solver details for two-leg models.

## 5. Legend and distance bands (request 2)

- **Collapsed legend** is a filled pill in the app's primary token (`--primary`, `index.css:209` light, `:367` dark) labelled "Legend". `MapLegend.tsx:317-330` is today a bordered card with an uppercase title; the collapsed state becomes a pill with `text-primary-foreground`. Contrast is checked in both themes in MUX-18.
- **Distance bands leave the Legend.** `renderBandSection` (`MapLegend.tsx:252`) and the `showRouteGroup` block (`:250`, `:371`) are deleted from the Legend and rebuilt as `DistanceBandBar`, rendered INSIDE `NetworkMap` (so the PNG export, which captures `mapRef`, still carries the key to the lane colours).
- **The bar** spans the map width, sits above Leaflet's attribution line (the OpenStreetMap attribution must stay visible, `NetworkMap.tsx:770`), and is always visible when the result has lanes. Each band swatch is a toggle button (`aria-pressed`) that shows or hides the lanes in that band AND fades or restores the customers served in that band (D-24; "served in the band" is read from the result's assignments, the same data the bands classify); two-echelon models get a second row for the inbound bands (the `inboundBands` section today). The existing lane-colour control (Band/Leg/Plain, `OutputMapTab.tsx:545-556`) and the Lanes checkbox stay in the top-left toggles panel.
- The band labels still come from `bandRangeLabel`/`bandTextFor` (one units authority, DU-2.2); bands remain a reporting lens, so hiding a band never changes a result (root Gotcha).

## 6. Add entities (request 3)

### 6.1 Today
Four map variants each render a "Add on map:" label and two or three `ToggleChip`s that arm `pinMode` and then wait for a map click (`InputMapTab.tsx:680-690` p-median/brazil/max-coverage, `:1150-1156` transport-coal, `:1622-1628` gold, `:2180-2190` JADE). Super's map has no chips; it opens `AddEntityMenu` on a map click (`SuperInputMap.tsx:62-79,134`). The dialog already knows how to resolve a city: `TableCreateEntityDialog` calls `lookupCity` on city/state blur (`CreateEntityDialog.tsx:457`), but offers no search list and no ZIP lookup. The offline gazetteer holds 1,000 US places and no ZIP codes (`lib/gazetteer-us.json`, 97,084 bytes, verified).

### 6.2 Design
- One `AddEntitiesMenu` button ("Add entities") with a menu of the model's types. It replaces the chips in all four variants and adds one to Super's map toolbar. The right-click "add here" menu stays.
- Choosing a type opens the existing create dialog for that type (`CreateEntityDialog` table source for the seven models; `SuperEntityDialog` for Super). Both dialogs gain ONE shared `LocationSearchField` (a combobox: type a city or a five-digit ZIP, pick a result, latitude and longitude fill) and a "Pick on map" button.
- **Pick on map:** the dialog hides, the map shows the existing armed status bar ("Click a map location, Esc to cancel", `armed-status-bar`), the next click returns to the dialog with the coordinates set. A keyboard-only student uses the search field or the typed latitude/longitude fields, which stay.
- **ZIP data:** a ZIP centroid file generated from the US Census 2023 ZCTA gazetteer (public domain, the same source family as the city file), loaded lazily the first time the search field takes focus. Size is not yet measured; MUX-7 Step 1 measures it and sets the budget (≤ 400 KB gzip, else server lookup).
- **Non-US models** (`p-median-brazil`, `two-echelon-gold-au`) get no city/ZIP search, because the gazetteer is US-only. The dialog shows a short note in place of the search field: "City and ZIP search is not available for this model. Use Pick on map, or type the latitude and longitude." They keep "Pick on map" and typed coordinates (D-20).

### 6.3 Types per model

| Model | Menu entries | Source of truth |
|---|---|---|
| `p-median-us`, `p-median-brazil`, `max-coverage-us` | Warehouse, Customer | `InputMapTab.tsx:680-690` |
| `transport-coal` | Mine, Station | `:1150-1156` |
| `two-echelon-gold-au` | Refinery, Customer | `:1622-1628` |
| `two-echelon-jade-us` | Plant, Warehouse, Customer | `:2180-2190` |
| `super-model` | Plant, Warehouse, Customer | `SuperInputMap.tsx:134` (`showPlantOption`) |
| `delivery-teaching-us` | none (fixed geography) | `InputMapTab.tsx:673-690` |

## 7. Distance method (request 4)

### 7.1 Why this is the large item
Two facts from the code shape it. First, only `p-median-us` serves a reference matrix to the studio today (`capabilities.supportsReferenceDistances`, `routes/referenceDistances.ts`), so the other models' Distances tabs show override rows only; a read-only table "for the chosen method" needs a base matrix for every model. Second, the solver never reads the studio's numbers: it loads `distances.json` at import time (`solve.py:77-188`) and merges `distanceOverrides` per call (`solve.py:359-364`). The method therefore has to be resolved on the server and sent as data (S-3).

### 7.2 Per-model matrix

| Model | Distances surface | Method options | Overlay channel | Pairs (`distances.json`) |
|---|---|---|---|---|
| `p-median-us` | `DistancesTab` | Textbook, Road, Haversine | `distanceOverrides.distance` | 5,200 |
| `max-coverage-us` | `DistancesTab` | same | `distanceOverrides.distance` | 5,200 |
| `p-median-brazil` | `DistancesTab` | same | `distanceOverrides.distance` | 625 |
| `two-echelon-gold-au` | `LegDistancesTab` | same | `distanceOverrides.distance` | 22 |
| `two-echelon-jade-us` | `JadeDistancesTab` | same | `distanceOverrides` with `leg` | 2,600 |
| `transport-coal` | `LaneCostsTab` (a lane cost is a distance in miles) | same | `laneCostOverrides.cost` | 60 |
| `super-model` | `SuperDistancesTab` | Haversine (default), Circuity, Road (Road on the shared cache, S-6) | `roadPairs` in the payload, built from the resolved overlay | n/a |
| `delivery-teaching-us` | none (S-7, owner) | none | none | 10,329 |

All counts were measured from `solvers/*/dataset/distances.json` (transport-coal from `costs.json`).

### 7.3 Server design
- **Resolver (`services/distanceMethod.ts`):** `enumeratePairs(modelId, inputs)` lists every pair the model needs (base entities plus added entities, with the JADE/gold leg), and `resolveOverlay(modelId, inputs, cache)` returns `{ method, pairs, missing }`. The enumeration reuses the role datasets `autoDistance.ts` already builds (`RoleDataset`, `JADE_DEFAULT`, `TWO_ECHELON_DEFAULT`, `TRANSPORT_DEFAULT`). A non-vacuous test asserts that, for every model, the enumerated BASE pair set equals the key set of that model's `distances.json` (the textbook matrix), which proves the enumerator cannot silently drop a pair.
- **Textbook:** no overlay; the payload is byte-identical to today's. A golden test pins that for every model (so `e2e_accuracy.py` cannot move).
- **Haversine:** the overlay is computed from coordinates with `haversineMiles`. No network, no table.
- **Road:** the overlay is read from the shared cache; missing pairs make precheck fail with a readable count ("Road distances are missing for N pairs. Fetch road distances first."). A road solve never calls ORS inside the solve request.
- **Precheck** (`services/precheck.ts`, registration point 13) learns the road-missing error. The existing "completeness" check already treats a pair with neither a base nor an override value as an error, so Haversine and Road pairs count as present once resolved.
- **Staleness:** `distanceMethod` lives in `inputs`, so changing it moves `inputsUpdatedAt` past `solvedAt`; `isStale` is timestamp-based (`routes/scenarios.ts:121-123`), so the result goes stale with no new code. Fetching more road distances does not change `inputs`, so it never stales a result (the stamp in S-5 records what the result used).
- **WatBot context:** `summarizeScenario` (`routes/watbot.ts:415-437`) adds "distances: Road" or "distances: Haversine" to the head when the method is not Textbook, so the tutor never explains an objective without knowing its distance basis. No prompt or corpus change.
- **Distance bands:** unchanged in kind. Assignment distances come from the solver's edges, which already carry the method's numbers; bands classify them as before.

### 7.4 Road cache
New table `road_distance_cache` (`lib/db/src/schema/road_distance_cache.ts`): `pair_key text primary key` (profile, then from and to latitude/longitude each rounded to 5 decimals, about one metre), `miles double precision` (null records "ORS found no route"), `fetched_at timestamptz not null default now()`. Rows are never updated or deleted by the app. A second tiny table, `road_fetch_attempt` (`user_id` primary key, `started_at`), holds the per-student fetch cooldown. Both tables ship in Push 2. It holds coordinates only, no user id, so the same coordinates shared by `p-median-us` and `max-coverage-us` are fetched once.

- **Fetch endpoint:** `POST /scenarios/{scenarioId}/road-distances` (scenario-scoped; non-owned is 404, never 403, root rule 5). It fetches every missing pair of the model's base network plus the scenario's added-entity pairs, in ORS-sized batches. It generalises `services/orsClient.ts` (`planBatches`, `fetchRoadPairs`, `runIfIdle`): a null pair is recorded as unroutable instead of aborting the batch. Single-flight and the rate limit are DATABASE-backed (Codex CX-2), not the process-local `runIfIdle` boolean (`orsClient.ts:92-100`), which is removed: (a) a session-level `pg_try_advisory_lock` on a dedicated pooled connection serialises ORS fetches across every `nos-api` process, and a holder that crashes drops its connection and so its lock; a second caller gets 409 `road_distances_busy`; (b) a tiny table `road_fetch_attempt(user_id primary key, started_at)` is upserted `WHERE started_at < now() - interval '30 seconds'`, so the one-per-30-seconds cooldown is atomic across processes; (c) a cap of 3,500 added-entity pairs per request. Fetches request only uncached pairs, so repeats cost no ORS quota.
- **Errors reuse the closed code set** (`RoadDistancesErrorCode`, `openapi.yaml:2081`): unavailable (503, no `ORS_API_KEY`), quota (429), failed (502), unroutable (422), busy (409). The studio shows each message (`describeRoadError`, `SuperRoadDistancesDialog.tsx:9-13`), never the raw code.
- **Partial fetch:** the response lists `{ fetched, alreadyCached, unroutable, remaining }`. A deadline hit mid-way keeps the pairs already written (they are valid and immutable) and reports `remaining`; the student clicks again to continue.
- **Reading values for the table:** the base matrix per method through `GET /models/{id}/reference-distances?method=` (model-scoped, ownerless, ETag as today) for every distance-based model, and the added-entity pairs through the scenario's own `GET /scenarios/{scenarioId}/distance-table?method=`. The first generalises the p-median-us-only route (`routes/referenceDistances.ts`); `capabilities.supportsReferenceDistances` becomes true for the six distance models.
- **Privacy:** road fetches send coordinates to a third party. The base network is public dataset data; the pairs of a student-added entity are the student's own points. The confirmation dialog states this in one sentence, as `super-road-privacy` does.
- **Deploy:** `render.yaml:64-67` already declares `ORS_API_KEY` (`sync: false`). The owner sets it on `nos-api`; until then the UI shows "Road distances are not set up on this server yet" and Textbook and Haversine work. The new table is a CREATE with no change to an existing table, so the PWR outage class (a select enumerating a missing column) cannot occur; the schema push is still mandatory first (`docs/ops/schema-push-before-deploy.md`).

### 7.4b Super moves onto the shared cache (owner decision)
Today Super stores `inputs.roadDistances = { fetchedAt, profile, coords, pairs }` per scenario (`validation/inputs/superInputs.ts:33-39`), and `validRoadPairs` keeps only pairs whose coordinates still match (`services/superRoad.ts`). After the move:
- Super's resolver enumerates plant to eligible warehouse and warehouse to active customer pairs (the rule in `missingRequiredRoadPairs`), looks each up in the shared cache by coordinates, and sends the result as the `roadPairs` it already sends the solver. Precheck's road-readiness uses the same lookup, so the readiness panel and the solve agree.
- **Existing data is kept readable, not migrated.** When a Super road overlay is resolved, any legacy `roadDistances.pairs` whose coordinates still match are copied into the cache (`ON CONFLICT DO NOTHING`, keeping the legacy `fetchedAt`), once per scenario read. The legacy blob is never deleted or rewritten, so there is no production data migration and nothing to roll back. The schema keeps `roadDistances` as an optional legacy field; new fetches stop writing it; a replace-import no longer needs to clear it (a moved point simply misses the coordinate-keyed cache).
- **Super's endpoint:** the studio dialog switches to the generic `POST /scenarios/{id}/road-distances`; the Super-only `/network/road-distances` operation is then removed in the same commit (consumers before producers), with Orval regenerated.
- **Effect on stored results:** a Super result computed from the old blob stays valid and is not marked stale (inputs did not change); its cache key differs from a new solve's, so the next identical solve simply recomputes.
- **Deploy runbook (read-only checks to run before Push 2; this plan does not run them).**
  ```sql
  SELECT count(*) AS super_scenarios,
         count(*) FILTER (WHERE inputs ? 'roadDistances') AS with_road_data,
         count(*) FILTER (WHERE inputs->>'distanceMethod' = 'road') AS using_road,
         coalesce(sum(jsonb_array_length(inputs->'roadDistances'->'pairs')), 0) AS stored_pairs
  FROM scenarios WHERE model_id = 'super-model';
  SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;
  ```
  The first says how many students are affected and how many pairs adoption can copy; the second must return no rows before the push (queue check).


### 7.4c Unroutable pairs: block, list, and a narrow entry form (D-18)
- When Road is selected and some required pairs are cached as "no route", a solve is BLOCKED by precheck with a readable sentence ("No road route exists for N pairs. Enter a distance for each below, or choose another method.") and the response lists the pairs.
- The Road panel shows an inline form that lists ONLY those pairs: From, To (city names with the id as the quiet second line), and one distance input each, in the student's display unit (converted to the model's canonical unit with the one units authority, never hand-rolled). Each value must be a positive number; the form refuses empty, zero and negative values with a message under the field.
- Saving writes one override row per pair into the scenario's own `distanceOverrides` (or `laneCostOverrides` for transport-coal) through the normal scenario update, so ownership filtering is the existing one (a non-owned scenario is 404). The main Distances table stays read-only and shows these rows with Source "Entered override" (a new value of `DistanceSource`, used only for rows created by this form). "Clear Overrides" removes them too, which re-blocks the solve for those pairs.
- This is the ONE place a student types a distance. It is a narrow exception to D-5 that the owner chose explicitly; it does not reintroduce the Override column or the Add forms. Push 2.

### 7.5 Tables (request 4, override removal)
Distance tables become read-only. The columns are From, To, Distance and Source. Source reads "Textbook", "Road", "Haversine", "Imported override" or "Estimated" (a stand-in under Textbook). The Override column header (`HEADER.override`, `components/data-table/vocabulary.ts:8`), `DistanceOverrideCell` and its Jade analogue, the `+ Add distance override` buttons and inline forms (`DistancesTab.tsx:590-600`, `JadeDistancesTab.tsx:677-687`, `LegDistancesTab.tsx:338-348`, `LaneCostsTab.tsx:341-351`) and their `input-new-*` fields go. Saved overrides still apply and show "Imported override". Import and Export stay, and the Import menu gains "Clear Overrides" (D-19): it asks "Clear N distance overrides from this scenario?" (N counted from the scenario's saved rows) and, on confirm, writes an empty override list through the normal scenario update. Super's Add form is removed too (D-23).

Under a non-Textbook method, saved rows flagged `estimated: true` (Textbook-era stand-ins) are ignored for solving and display the method's value; imported rows (no `estimated`) win over every method.

### 7.6 Compare across methods
- A "Distance method" row is added to the Compare table, read from each result's stamp (S-5).
- A footer note, in the style of `cost-summary-compare-bands-note`, appears when the selected scenarios use different methods: "Selected scenarios use different distance methods, so their objectives are not directly comparable."
- The Compare CSV/JSON exports carry the row.

### 7.7 Registration points touched
No new model, so most of the 18 points do not apply. The ones that do: (1) each manifest gains `capabilities.distanceMethods` and, for the six distance models, `supportsReferenceDistances`; (3) each model's Zod input schema gains optional `distanceMethod`; (6) `buildPayload` merges the overlay; (7) `openapi.yaml` gains the capability field, the two endpoints, the `method` query parameter and the stamp description, with Orval regenerated in the same commit; (13) precheck gains the road-missing error; (9) import/export entities are unchanged, and a test pins that. `INPUT_FIELD_LABELS` gets the `distanceMethod` label (its coverage test iterates `properties`, not `required[]`, per the api-server gotcha).

## 8. Export and Import vocabulary (request 5)
A guard walks the TypeScript syntax tree of `artifacts/studio/src` (string literals, template text, JSX text and user-visible JSX attributes, excluding `data-testid`, class names, identifiers and import paths) and fails on `download`/`upload` in any form. The allow-list is asserted and short: code values that are not shown (`copyMapToClipboard`'s `"downloaded"` return value) and the Terms of Use text (`pages/legal/legalText.ts:35`, "Do not upload anything unlawful", which is legal copy, not UI). Test ids, component names (`DownloadMenu`), the HTML `download` attribute and file names are unchanged. The api-server's user-visible error strings and the Help/term text are included in the sweep.

## 9. WatBot launcher and icon (requests 6 and 7a)
- The header button (`Workspace.tsx:4736-4741`, `data-testid="button-watbot"`) is removed. A new `WatBotLauncher` is mounted inside the map wrapper of the Input Map (four variants plus Super) and the Output Map at `absolute right-2 top-2 z-20`. On the Output Map the copy/export cluster (`OutputMapTab.tsx:585`) shifts left to make room. It keeps `aria-pressed`, the disabled-when-unavailable behaviour and the "unavailable" dot of today's button.
- Opening it calls the existing `openWatBot` (`Workspace.tsx:3020`): same docked panel, same tablet sheet that collapses the sidebar to its rail. The Ask chips call `askWatBot` and are untouched.
- **Focus return:** `closeWatBot` returns focus to the launcher when it is mounted, and otherwise to the element that opened the panel (a chip) or the main region. Today it always focuses the header button, which no longer exists.
- **Icon:** `src/assets/watbot-icon.svg` is a 512 px green-gradient robot. The launcher and the panel header (`WatBotPanel.tsx:7`) use a single-colour outline glyph on `currentColor`, 16–18 px, so it works in both themes.

## 10. Marker and legend glyphs (request 7b)

| Entity | Today | After |
|---|---|---|
| Plant | factory silhouette divIcon (`plantSquareSvg`, `EntityMarkers.tsx:61`), token `--map-plant` | the same factory glyph, drawn on the shared glyph grid |
| Warehouse | triangle (`warehouseTriangleSvg`, `:116`) with status as outline (Candidate), filled (Open) and dashed (Inactive) | a warehouse glyph (building with roof and door); the three statuses stay as outline, filled and dashed variants of the one glyph |
| Customer | demand-sized circle (`customerBubbleSvg`, `:139`); on the Output Map a `CircleMarker` path (`NetworkMap.tsx:893-935`) | a customer glyph (house) sized by the same quintile scale (S-10) |

Current colours are kept (`--map-warehouse`, `--map-warehouse-open`, `--map-customer`, `--map-plant`, `--map-inactive`). `MapLegend`'s swatches are built from the same builders, so the legend cannot drift from the map.

- **One builder per glyph, used by both the marker and the legend.** Marker `title` and Tooltip names (`markerName`) are unchanged.
- **Performance:** the Input Map already renders 226–398 customer `Marker` divIcons (`EntityMarkers.tsx:316`) behind `memoIcon` (`:149`), so glyph divIcons add no new class of cost there. The Output Map customers become `Marker`s too; `memoIcon` keys include radius and band colour so each distinct glyph is built once. MUX-6 measures marker-layer render time before and after on `p-median-us` (200 customers) and `delivery-teaching-us` (313) and records both numbers.
- **Keyboard:** Output Map customers were `CircleMarker` paths forced out of the tab order (`RovingMarkerFocus.tsx` sets their `tabindex=-1`). As `Marker`s with `title`s they become part of the single roving tab stop. `nextMarkerIndex` runs once per arrow key over at most ~400 icons, which is cheap; MUX-6 verifies Tab still lands on one stop and Escape still returns to the map.
- **Dark mode:** glyph strokes use the same CSS variables, which flip in `index.css:398-401`; QA checks all three glyphs in both themes.
- **Other roles:** a mine, refinery or station reuses the warehouse or customer glyph by role (`kind` `wh`/`cs`). The fixed mine on the Output Map keeps its star (OQ-6).

## 11. Compare Scenarios (requests 8 and 9)
- `DataTable` gains `hideSearch?: boolean`; `CompareTab` passes it. Today the box shows because the table has more than `FILTER_ROW_THRESHOLD = 10` rows (`deriveFilterDescriptors.ts:12`, `DataTable.tsx:233`).
- `SidebarTree` gains `outputReasons?: Record<string, string>`. An entry with a reason renders in the existing pre-run style (muted, focusable, `title`, `aria-describedby` with an `sr-only` reason, no `aria-disabled`, per MPF-10 D-4a11y). Clicking it opens the Compare view, which shows the reason as a notice. Workspace passes the Compare reason from S-8; the Compare entry combines it with the pre-run reason when both apply.

## 12. Compare and the approved prototype
The built Compare tab differs from `.lavish/model-page-prototype/index.html:675-690`. **Not in scope (owner 2026-12-28)**; MUX does not change it, and neither do the five minor notes of the MPF whole-branch review.

## 15. Deferred P3s and the F19 gap (owner added 2026-12-28)

Source: the MPF re-critique (30/40: P1 1, P2 8, P3 22), summarised in my own words. F27 is dropped (D-12).

| Finding | In plain words | Task |
|---|---|---|
| N4 | The run-reason strip shifts the layout by about 25 px and repeats its text three times | MUX-15 |
| N5 | The P slider's label and quick-pick chips confuse when P is above the maximum | MUX-15 |
| N6 | An invalid Max time has no red border and its message sits far below | MUX-15 |
| N7 | History view shows the current P in the header and two near-identical messages | MUX-15 |
| N8 | The 768 px rail is icon-only with bare "S2…S9" rows and Results below the fold | MUX-16 (O14 kept) |
| N9 | Compare labels are centred and wrapped, the checkbox row is ragged | MUX-15 |
| N10 | Super first-run "Import a file" creates an empty scenario; the delete confirm is 11 px | MUX-15 |
| N14 | Super Compare with one scenario traps focus | MUX-2 (the gate removes the path; the notice is made focusable for anyone who opens it) |
| F21 | Casing and verb variants across the vocabulary | MUX-13 (D-11) |
| F22 | Toolbars say Upload/Download while the Data menu says otherwise | MUX-1 Step 5b |
| F23 | "Dallas - TX" versus "Dallas, TX" | MUX-13 |
| F24 | Jargon: "No incumbent", "Branching and bounding", "Reused saved result" | MUX-13 (D-9) |
| F25 | Service levels bars use olive, not the band colours | MUX-15 (reuses the band palette) |
| F26 | A Mac-only keyboard glyph | MUX-13 |
| F28 | No next-step cue after creating a scenario | MUX-16 |
| F29 | A toast covers the legend | MUX-5 Step 3b |
| F30 | Duplicate scenario names | MUX-14 (D-10) |
| F31 | The selected status segment is faint | MUX-15 |
| F32 | The initial map fit is loose | MUX-5 Step 3b |
| F33 | Super's Reset costs is stranded and its subtitle truncates | MUX-13 |
| N11 | 11 px text on 200+ elements | MUX-15 (12 px floor, whole-tree guard) |
| N12 | 14–20 px targets (checkboxes, term triggers, sort, delete) | MUX-15 (24 px floor, whole-tree guard) |
| F19 gap | No term help on JADE per-product demand columns or Super tables | MUX-17 (help text under the table, D-25) |

N11 and N12 also bind the new controls of this bundle (launcher, Legend pill, Add Entities, band swatches, summary toggle).

**Decision notes.**
- **S-12 (F30, server):** the suffix is computed in the same transaction as the write, under a per-user-and-model advisory lock, at all three write sites (create, clone, rename); the response's `name` carries the result and the studio shows the note by comparing it with what was typed. No OpenAPI change.
- **Correction and D-25 (F19):** the repository ALREADY has `ColumnDef.term` (`components/data-table/types.ts:29`), and `DataTable` already renders an info `Term` button beside the heading for it (`DataTable.tsx:276`), used by nine columns today (MPF-9). My earlier text said MUX-17 would add that option; it does not. By the owner's rule (D-25) no NEW header button is added in this bundle. The nine existing buttons are KEPT unchanged: removing them is outside the request and would regress MPF-9; this is the one place the rule and existing behaviour differ, recorded for the owner (§ report). New term help for the JADE per-product and Super tables goes in a note under each table.
- **S-13 (F24):** `reused` stays a boolean on the result contract (`openapi.yaml:2640,2749`). The old label strings exist only in the studio (`lib/solveRunTime.ts`, `CompareTab.tsx`, one test), so the reversal is a client change; the CSV `reused` row keeps its column key and carries `yes`/`no`.
- **S-14 (F21 versus the table standard):** the standard (§4.5, `vocabulary.ts:1`) is about table headers, which stay sentence case. Buttons become Title Case. No existing rule is overridden; the only text that changes is button labels that today are sentence case ("Try again", "Keep working", "Change settings", "Show full summary", "Ask WatBot").

## 13. Risks
1. **Road coverage:** ORS may find no route between some centroids (Brazil's northern states, Australian islands). One unroutable pair blocks the solve (OQ-2).
2. **ORS limits (Push 2 only):** the hosted matrix limit of 3,500 pairs and the `/v2/matrix/driving-hgv` path are marked UNVERIFIED in `orsClient.ts:14-15`. MUX-11 verifies both against the real key before the task is accepted; until the owner supplies the key, MUX-11 and MUX-12 are verified against a faked `fetch` only and the task report says so.
3. **Job snapshot size:** the overlay is stored in full in the snapshot (S-4), up to 5,200 pairs for `p-median-us`. MUX-9 measures the serialized size; above 1 MB STOP and report rather than add a second resolution path.
4. **Identity and the queue:** `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` hash only `solve.py`, `cbc_termination.py`, `resultEnvelope.ts` and `solverProcessMessage.ts` (`jobRunner.ts:82-108`). Neither push edits those four files, and a test pins both identities unchanged. The snapshot SHAPE does change (MUX-9 adds `resolved`; MUX-11 changes Super road), so a job queued by the old code and recovered by the new code is handled as `resolved: null` (textbook) and Super's legacy blob; each push still requires an empty `queued`/`running` set at deploy time.
5. **A 400-glyph map** can look busy at 1024 px. QA reviews density and the minimum glyph size.

## 14. Open questions

None. OQ-1 to OQ-12 are all answered by the owner (D-3, D-7, D-17 and D-18 to D-25). The table header below is kept so the numbering of later sections does not move.

| ID | Question | Recommended default if unanswered |
|---|---|---|
