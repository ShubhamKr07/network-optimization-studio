# Road route shapes on the Result Map (+ ROAD roll-ups) — design

**Date:** 2026-12-31. **Bundle id:** RRT. **Status:** spec for Codex review, then owner Lavish review; the plan is `docs/superpowers/plans/2026-12-31-road-routes.md`.
**Base:** `main` at `7556c2a6` (ROAD, ROAD-F1 and the ROAD deploy record are live). File pointers below were read on that commit; re-run `rg -n` at task time because lines drift.
**Builds on:** `docs/superpowers/specs/2026-12-30-road-distances-design.md` (R-1..R-14: the shared `road_distance_cache`, `pairKey`, `routingPt`, the fetch guard and log). Where this spec reuses a ROAD piece it says so; it never changes a ROAD behaviour except the additive items in §11.

## 1. Goal and scope

When a solved result's distance method is **Road**, the Result Map draws every lane along the actual road route (Google-Maps-like) instead of a straight line, for the six textbook models and Super. Shapes come from OpenRouteService (ORS) **Directions**, are fetched once per directed lane in the background after a Road solve completes, and are cached in one shared immutable table, so a lane is paid for once for the whole class. Colours, dashes and fading do not change; only the path does. A lane with no shape yet (or none possible) stays straight, with one quiet map note. Solves and distances never depend on shapes.

In scope: T-1..T-9 (§2). Out of scope: T-10 (consolidating `SuperRoadDistancesDialog` into `RoadDistancesPanel`), turn-by-turn instructions, shapes for Textbook or Haversine results, any `solve.py` edit, any change to how Road distances are fetched or required, a self-hosted engine.

## 2. Owner decisions (2026-12-31, binding)

| ID | Decision |
|---|---|
| T-1 | When the solved result's distance method is Road, the Result Map draws each lane along the actual road route, for all six textbook models AND Super. |
| T-2 | ALL drawn lanes get shapes; each lane's shape is fetched once and cached for everyone (shared, immutable, keyed like the distance cache including R-14 routing points). |
| T-3 | Current lane colours and styles stay (band colours, leg dashes, open/closed fading); only the path changes. |
| T-4 | Fallback: straight line plus a quiet map note "Some lanes shown straight: road shapes unavailable". Solves and distances are unaffected. |
| T-5 | Fetch in the BACKGROUND after a Road solve completes: the server queues the solution's uncached lanes; the pending list is DB-persisted so restarts resume; a single worker via an advisory lock; throttled to about 35 requests/minute under the verified Directions limit of 40/minute; Directions V2 quota is 2,000/day (verified from the owner's ORS dashboard). |
| T-6 | No daily cap on Directions. On ORS 429/403 the worker pauses and backs off; lanes stay straight meanwhile. |
| T-7 | The admin Road quota tab shows Directions requests next to Matrix (nullable `kind` column on `road_fetch_log`, additive). |
| T-8 | Roll-up: fix the super-model e2e failures "D: CSV set…" and "E: XLSX workbook…" (they fail on `main` too, on `map-action-edit` / `.cs-marker`); root cause first. |
| T-9 | Roll-up: Super's unroutable pair list survives a reload (server-side list, so the D-18 form reappears without pressing Run). |
| T-10 | Deferred, NOT in scope: `SuperRoadDistancesDialog` to `RoadDistancesPanel` consolidation. |

Earlier decisions that still bind (IDs from the ROAD spec): R-1 (hosted ORS only, `driving-hgv`), R-3 (`ORS_BASE_URL`, default `https://api.heigit.org/openrouteservice`), R-13 (coordinates go to ORS with no extra consent step; the Directions request sends exactly two coordinates and no names), R-14 (routing points: `routingPt` in `services/roadPairKey.ts`), S-5 (the server stamps `details.distanceMethod`), CX-2 (cross-process guards are DB-backed, nothing process-local).

## 3. Overkill check (root rule 11)

**Is this overkill? No.** It is the least that bridges the ask ("draw the road, not a straight line, for everyone, without a student waiting or a quota blowing up") to the current state (straight `Polyline`s in `NetworkMap.tsx`). Simpler alternatives and why each fails:

| Simpler alternative | Why it does not bridge the gap |
|---|---|
| Fetch the route in the browser straight from ORS | Exposes the key; every student pays the same lane again; no shared cache (T-2). |
| Fetch routes inside the solve request or job | A solve must never call a third party (ROAD spec §6.2); 200 to 550 sequential calls at 35/minute is 6 to 16 minutes. |
| Fetch lazily when the map opens, no queue | Each map view of a cold network blocks on, or races, hundreds of calls; restarts lose the work; two instances double-spend (T-5 asks for persisted pending + one worker). |
| An in-memory queue | Lost on restart and the Render rolling swap; wrong with two processes (CX-2). One 2-column-plus-coordinates table and one advisory lock is the smallest durable answer. |
| Store full-resolution geometry | A 3,000 km route is tens of thousands of points; 8,500 lanes would be hundreds of MB and the map would draw millions of vertices. A simplified, encoded polyline is the smallest thing that still reads as "the road". |
| Draw the Matrix result's own path | Matrix returns numbers, no geometry. |
| Use ORS geometry in the solve to get distances too | Out of scope; distances are already verified and cached (ROAD). |

The recommended approach has no alternative that is simpler, easier to execute and carries less technical debt while still meeting T-2 and T-5. The viewer-triggered enqueue in §7 (the GET also queues missing lanes) is the one extra beyond T-5; it is a few lines on the same function and is what makes history entries and pre-bundle Road results work, so it stays.

## 4. Decisions made in this spec (from the code; the owner may veto)

| ID | Decision and ground |
|---|---|
| RT-1 | **Key = the Matrix `pair_key`.** `pairKey(routingPt(from), routingPt(to))` (`roadPairKey.ts`), the same string the distance cache uses. One enumeration helper (`enumerateRoadPairs`) maps an edge `(leg, fromId, toId)` to its pair, so routing points apply automatically (R-14). Directional: `A|B` and `B|A` are separate shapes. |
| RT-2 | **Lanes of a solution = `result.edges`** (the same array `NetworkMap` draws; `EdgeSchema` in `solver/resultEnvelope.ts` has `fromId`, `toId`, optional `leg`). All edges, not only flow above a threshold, because the map draws all of them. Two-echelon legs and Super's plant to warehouse and warehouse to customer lanes are edges like any other. JADE per-product inbound edges collapse to one lane per `(leg, from, to)`, exactly as `routeEdges` in `NetworkMap.tsx` coalesces them. |
| RT-3 | **Skip lanes that need no request.** A lane is enqueued only if (a) its shape is not cached, (b) it is not already pending, and (c) the Matrix cache does not record that pair as unroutable (`road_distance_cache.miles IS NULL`: a pair ORS cannot route as a matrix has no Directions route either; it stays straight with no request spent). |
| RT-4 | **Store a simplified, encoded polyline, produced by our code.** Request the `/geojson` form (coordinates are `[lng, lat]`), simplify with Douglas-Peucker (tolerance `ROUTE_TOLERANCE_DEG = 0.002`, about 220 m, doubled until at most `ROUTE_MAX_POINTS = 600` points remain), encode as a Google-style polyline at precision 5, store the string. The studio decodes it with a 15-line decoder. Both directions are pinned by the same golden vector in both packages (§14). Reason: we control the format and size instead of trusting the response's default geometry encoding (which also changes with elevation), and a route is a drawing, not geometry of record. |
| RT-5 | **The client always prepends the true "from" point and appends the true "to" point** to a decoded shape. A routing point or a snapped point can sit far from the marker (the transport-coal WY mine's routing point is about 89 km from its marker), and this closes the gap with a short straight stub. No stub when the shape is absent (the whole lane is the old straight line). |
| RT-6 | **Shapes are drawn from the CURRENT inputs.** The server computes keys from the scenario's current `inputs` for the displayed result's edges. If an entity was moved after the solve, its key differs and the lane stays straight (the map also draws that lane to the entity's current marker). No snapshot coordinates are used. A stale result already carries the stale badge. |
| RT-7 | **Kill switch:** env `ROAD_ROUTES_DISABLED=1` stops the worker and the enqueues, and makes the endpoint report `enabled: false`. Removing `ORS_API_KEY` has the same effect (no key, no worker). Existing cached shapes keep rendering in both cases. |
| RT-8 | **Failure ladder (no silent state):** a lane that fails 5 times (`ROUTE_MAX_ATTEMPTS`, timeouts, 5xx, bad shape) is **parked**: its pending row stays with `attempts = 5`, the worker skips it, it counts as `straight` for the student, and nothing re-enqueues it (the enqueue `ON CONFLICT DO NOTHING` leaves the parked row alone). The owner can reset parked rows by SQL (`UPDATE road_route_pending SET attempts = 0 WHERE attempts >= 5`, owner-approved). A *permanent* ORS refusal for one pair (§5, "no route") stores an immutable `polyline = NULL` cache row instead and is never retried. |

## 5. ORS Directions contract

Hosted base `https://api.heigit.org/openrouteservice` (`orsMatrixUrl`'s base logic is reused; a sibling `orsDirectionsUrl()` returns `<base>/v2/directions/driving-hgv/geojson`, https only in production, per call).

| Fact | Status |
|---|---|
| Hosted base URL and the `Authorization: <key>` header, the `driving-hgv` profile on the Matrix endpoint | **VERIFIED live 2026-12-31** (ROAD-V). |
| Directions V2 quota 2,000 requests/day and 40/minute, no batch (one route per request) | **VERIFIED** from the owner's ORS dashboard 2026-12-31. |
| Endpoint shape: `POST <base>/v2/directions/{profile}/geojson`, body `{ "coordinates": [[lng, lat], [lng, lat]], "instructions": false }`, answer a GeoJSON `FeatureCollection` whose `features[0].geometry.coordinates` is the `[lng, lat]` list; the profile and the body field names match ORS's published Directions V2 API | **Documented, NOT live-verified.** The ORS docs site was not reachable from this session (the overview page lacks the V2 parameter reference), so the fields come from the published API and the ORS source (context7: error-code table 2000..2099, `radiuses` parameter). The first live call is step V8 of RRT-V. The client is defensive (typed schema, §8). |
| Error codes: 2009 "Route could not be found between locations", 2010 "Point was not found", 2004 "Parameter value exceeds the maximum allowed limit" (for example a hosted per-route distance maximum) | Documented by the ORS source (context7). Mapping in §8: 2009, 2010 and 2004 are permanent for that pair (store `NULL`); the hosted per-route distance maximum for `driving-hgv` is **UNVERIFIED** (RRT-V measures how many of the warm-up lanes hit 2004). |
| Per-request coordinate limit | Irrelevant: every request has exactly 2 coordinates. |
| Snapping | The Directions request omits `radiuses`, so it snaps with the same default as the verified Matrix request. R-14's routing points are the coordinates sent, so a lane the Matrix could route is routable here. |
| Response size | Unknown until measured; RRT-V records the average stored polyline length against the budget in §13. |

## 6. Data model (`lib/db/src/schema/`, two new tables, one new nullable column; all additive)

```ts
// road_route_cache.ts (immutable; the app never updates or deletes a row)
roadRouteCacheTable = pgTable("road_route_cache", {
  pairKey: varchar("pair_key").primaryKey(),
  polyline: text("polyline"),                               // null = ORS has no route for this pair (permanent)
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
// road_route_pending.ts (the persisted queue; a row is deleted when its shape is cached)
roadRoutePendingTable = pgTable("road_route_pending", {
  pairKey: varchar("pair_key").primaryKey(),
  fromLat: doublePrecision("from_lat").notNull(), fromLng: doublePrecision("from_lng").notNull(),
  toLat: doublePrecision("to_lat").notNull(),     toLng: doublePrecision("to_lng").notNull(),   // the ROUTING coordinates (already remapped)
  enqueuedAt: timestamp("enqueued_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
}, (t) => [index("IDX_road_route_pending_enqueued_at").on(t.enqueuedAt)]);
// road_fetch_log.ts gains:  kind: varchar("kind").$type<"matrix" | "directions">()   // NULL = matrix (every existing row)
```

No user id, scenario id, name or demand is stored on either new table (R-13: a pending row holds two coordinate pairs and a key, like the matrix cache). Both time columns are `timestamptz` (`lib/db/CLAUDE.md`). The pending table is bounded by the quota itself (a few hundred rows per solve, drained at about 2,000/day); the cache by the number of distinct lanes ever drawn.

## 7. Enqueue

One function, `enqueueRoadRoutes({ modelId, inputs, edges }, ex?)` in `services/roadRouteQueue.ts` (it takes an `Executor`, like `lookupRoad`, so no caller can park a second pool connection inside a transaction, ROAD-R1 H1):

1. Build `index` = Map from `"<leg ?? ''>|<from.id>|<to.id>"` to `RoadPair` over `enumerateRoadPairs(modelId, inputs)` (routing points applied), once.
2. For each distinct `(leg, fromId, toId)` in `edges`, look up the pair (no match: skip; an edge of an entity that no longer exists stays straight) and compute `pairKey`.
3. One `lookupRoad(keys)` (Matrix cache) and one `SELECT pair_key FROM road_route_cache WHERE pair_key = ANY(...)`; drop keys already cached as a shape, and drop keys the Matrix cache records as unroutable (`miles IS NULL`, RT-3). A key with NO Matrix row is kept (a lane drawn from a saved override or an adopted legacy Super pair can have no Matrix row; the request decides).
4. `INSERT ... ON CONFLICT DO NOTHING` into `road_route_pending`, at most `ROUTE_MAX_ENQUEUE = 1500` rows per call (a Super network at its caps draws about 550 lanes, so the cap is a bound, not a limit anyone meets). Returns `{ queued, cached, skipped }`.

Two callers: (a) **solve completion**, in `jobRunner.ts` where the stamp is written (`details.distanceMethod`), after `markSucceeded` returns `kind: "published"` on both the fresh-solve branch and the cache-hit branch, only when the stamped method is `road`, inside a `try/catch` that logs and swallows (a queue failure never fails or delays a solve; it is `await`ed after the publish commit, never inside it); (b) **the endpoint** (§9), which heals a displayed result whose lanes were never queued (a history entry, a result solved before this bundle, a lost enqueue). Both are no-ops when `ROAD_ROUTES_DISABLED=1` or no `ORS_API_KEY`.

## 8. Worker

`services/roadRouteWorker.ts`, started from `index.ts` after the server listens and stopped in the SIGTERM drain, next to the dispatcher (`startDispatcherScheduler` / `stopDispatcherScheduler` in `solver/jobRunner.ts`; the worker has its own `start`/`stop`).

- **Single worker.** The loop first acquires `pg_try_advisory_lock(ROUTE_LOCK_KEY = 7_204_002)` on a dedicated pooled connection and holds it for the life of the leader (a crashed process drops the connection and so the lock). A process that does not get the lock retries every `ROUTE_LEADER_RETRY_MS = 30_000`. This is the same Postgres guarantee the Matrix guard uses (`roadFetchGuard.ts`), a different key, so the two never contend.
- **Throttle.** One request per `ROUTE_INTERVAL_MS = 1750` (about 34 per minute, under the verified 40; the daily 2,000 is about 58 minutes of continuous work). Strictly serial, no concurrency.
- **Tick.** Select the oldest pending row with `attempts < ROUTE_MAX_ATTEMPTS` whose key has no cache row (a row whose shape appeared meanwhile is deleted without a request). Send the request (`ROUTE_REQUEST_TIMEOUT_MS = 20_000`). Outcomes:

| ORS answer | Action |
|---|---|
| 200, a valid GeoJSON line of at least 2 points | simplify and encode (RT-4); `INSERT ... ON CONFLICT DO NOTHING` into the cache; delete the pending row; log `ok`. |
| 404, or 400 with ORS error code 2009, 2010 or 2004 | permanent for this pair: insert a cache row with `polyline = NULL`; delete the pending row; log `ok` (counted as `unroutable`). |
| 429 | pause the loop `ROUTE_RATE_PAUSE_MS = 60_000` (or the `Retry-After` seconds if larger); the row is untouched; log `quota`. |
| 403 (daily quota or a rejected key) | pause `ROUTE_QUOTA_PAUSE_MS` = 15 min, doubling per consecutive 403 up to 60 min; row untouched; log `quota`. A restart resets the backoff in memory, which costs at most one extra request. |
| timeout, abort, 5xx, other 4xx, a body that fails the Zod schema | `attempts + 1` on the row; at 5 the row is parked (RT-8); log `failed`. |

- **Logging (T-7).** One `road_fetch_log` row per ORS request actually sent, `kind = 'directions'`, `user_id` NULL, `requests = 1`, `pairs = 1` for a stored shape else 0, `unroutable = 1` for a stored NULL else 0, `outcome` in the existing set. Written through the existing `logRoadFetch` (extended with an optional `kind`, default `matrix`), which already swallows its own failure and never binds the error.
- **Secrets.** The key never reaches a log line, an error message or a test snapshot (same rule as `orsClient.ts`); no coordinates are logged.
- **Restart safety.** All state is in `road_route_pending`; a restart resumes from the table. A tick that dies mid-request leaves the row pending (nothing was deleted), so the lane is simply asked again.
- **Table missing (a skipped schema push).** Every tick's DB error is caught, logged without parameters, and the loop sleeps `ROUTE_INTERVAL_MS * 10`; nothing else in the API depends on the worker, and the enqueue sites swallow the same error.

## 9. Endpoint

`GET /scenarios/{scenarioId}/road-routes`, `operationId: getRoadRoutes`, tag `scenarios`; query `jobId` (optional integer, a solve-history entry of this scenario) and `known` (optional integer: the number of cached shapes the client already holds).

```yaml
RoadRoutes:
  type: object
  required: [applicable, enabled, pending, straight, cached]
  properties:
    applicable: { type: boolean, description: "the displayed result is a Road result with lanes; false means draw straight lines and show no note" }
    enabled:    { type: boolean, description: "false when the kill switch or a missing key stops the worker" }
    cached:     { type: integer, minimum: 0, description: "lanes of the displayed result that have a shape" }
    pending:    { type: integer, minimum: 0, description: "lanes still queued and not parked" }
    straight:   { type: integer, minimum: 0, description: "lanes that will stay straight: no route, parked, or unknown to the current inputs" }
    routes:     { type: array, nullable: true, items: { $ref: RoadRouteShape }, description: "omitted (null) when cached equals the request's `known`" }
RoadRouteShape: { type: object, required: [fromId, toId, polyline], properties: { fromId: string, toId: string, leg: { type: string, enum: [the four PairLeg values] }, polyline: string } }
```

Behaviour: load the owned scenario else **404** (root rule 5; never 403; a `jobId` that is not this scenario's and this user's is also 404), `respondLocked`, take the displayed result (the scenario's `result`, or that job's stored `result`), return `applicable: false` unless its `details.distanceMethod` is `road` and it has edges; compute keys from the CURRENT `inputs` (RT-6); read the cache; call `enqueueRoadRoutes` for lanes neither cached nor pending (heal, §7); answer the counts and, unless `known === cached`, the shapes. Polling asks for `known` so an unchanged map costs a few hundred bytes. No ORS call happens on this route.

## 10. Studio

- **Hook.** `useRoadRoutes(scenarioId, jobId, enabled)` wraps the generated `useGetRoadRoutes`; `enabled` is true only when the displayed result is stamped Road (`distanceMethodOf(null, result.details) === "road"`, the helper `OutputMapTab` already uses at its distance-method line). `refetchInterval` is 5 s while `pending > 0 && enabled`, backing off to 15 s after 2 minutes and 30 s after 10 minutes, and stops after 20 minutes of unchanged `cached` (a paused worker must not poll forever). It keeps the last full `routes` in a ref and merges when `routes` is null. Any error (including a 404 from an API that predates this bundle) means "no shapes, draw straight, show no note": a shape is decoration and must never raise a toast.
- **Decode.** `lib/roadPolyline.ts` `decodePolyline(s): [number, number][]` (precision 5) plus a memoised `Map<"leg|from|to", [number, number][]>`.
- **Drawing (T-3).** `NetworkMap` gets one optional prop `roadShapes?: ReadonlyMap<string, [number, number][]>`. In the existing `routeEdges.map` (`NetworkMap.tsx`, the `<Polyline positions={[[to], [from]]} …>` block), `positions` becomes `[from, ...shape, to]` (RT-5) when `roadShapes` has `"<leg ?? ''>|<fromId>|<toId>"`, else the current two points. `pathOptions` (colour, weight, opacity, `dashArray`), the Tooltip, the band hiding, the focus/dim logic and the pane are untouched, so band colours, leg dashes and open/closed fading are identical (T-3). `OutputMapTab` passes the prop; Super uses the same `OutputMapTab`/`NetworkMap` (via `superOutputDataset`), so one change covers all seven models.
- **Note (T-4).** One caption line under the map's existing distance-method line (`data-testid="road-shapes-note"`, text 12 px or larger): while `pending > 0`: "Loading road shapes… N left" (`data-export-exclude`, transient); when polling has ended or `pending` is 0 and `straight > 0` (or the endpoint errored on a Road result with `enabled` false): "Some lanes shown straight: road shapes unavailable" (kept in the PNG: it is true of the picture). Nothing is shown when all lanes have shapes, when the result is not Road, or when `applicable` is false.
- **PNG and copy.** The export path is unchanged (`copyMapToClipboard`); Leaflet's SVG polylines are part of the captured map, so exports carry whatever shapes are drawn at that moment. RRT QA checks one PNG with shapes and one with the note.
- **History view.** `OutputMapTab` receives the displayed entry's job id (`resultJobId?: number`, from the same Workspace state that drives the history stepper) and passes it as `jobId`; the endpoint draws that entry's lanes with the current inputs (RT-6) and heals missing ones. Browsing history is read-only for inputs but the heal writes only queue rows (cache-only data, no user row).
- **Compare** draws no lanes (`NetworkMap` is used only by `OutputMapTab`; checked), so it is unaffected.
- **Density and copy rules:** the caption is sentence case, 12 px or larger; no new controls.

## 11. Admin (T-7)

`road_fetch_log.kind` (NULL = matrix). The existing admin queries (`services/adminRoadUsage.ts`) gain `AND l.kind IS DISTINCT FROM 'directions'` so the Matrix tiles, the 500/day line and the 250 review line mean exactly what they meant. The Directions numbers are additive: `AdminRoadUsage` gains `directionsDailyLimit` (2000, the owner-dashboard figure, a named constant next to `ORS_DAILY_REQUEST_LIMIT`) and per day `directionsRequests`, `directionsQuota` (429/403 count), and in `totals` `directionsRequests`, `peakDayDirectionsRequests`. The "Road quota" tab shows a second tile pair ("Directions today of 2,000", "Directions peak day") and a second series on the per-day chart; `AttentionStrip` fires when a day reaches 1,000 Directions requests (50%, the same ratio as the Matrix review line) or any Directions `quota` outcome exists in range. `topStudents` stays Matrix-only (Directions rows have no user). The Zod response schema is regenerated; the studio tolerates absent new fields (an old API) by treating them as 0.

## 12. Roll-ups

**T-9 (Super's unroutable list survives a reload).** Today the list lives in React state (`superUnroutable`, `pages/Workspace.tsx`) and is lost on reload. The Super branch of `GET /scenarios/{id}/precheck` already resolves Road (`resolveSolveInput`); `PrecheckResult` gains an optional `roadUnroutable: RoadPairRef[]` (present, possibly empty, only when the resolution is Road; copied from `resolved.unroutable`). The Super Distances tab and readiness panel seed their `unroutable` prop from `usePrecheckScenario` (already used at `Workspace.tsx:1655`) merged with the in-memory list from a fetch (the fetch result is fresher right after a fetch, the precheck wins after a reload). The D-18 form therefore reappears on load with no Run press. The six models are unchanged (they already read `distance-table.unroutable`). One commit: the TS type, the OpenAPI field, Orval output, the studio change.

**T-8 (super-model e2e D and E).** Both tests fail on `main` too, on the step `map-action-edit` (D) and `.cs-marker` right-click (E) (`artifacts/studio/e2e/super-model.spec.ts:274-335`; flake-registry ROAD-6 sighting; reproduced on base `18054c07` with retries 0). **Root cause first** (`superpowers:systematic-debugging`): reproduce on a clean DB, capture trace and the DOM at the failing step, decide whether the map context menu, the pin selector, a marker-cluster change or a test race is at fault, then fix the cause (in the spec if the selector or timing is wrong, in `SuperInputMap.tsx`/`mapControls.tsx` if the product regressed). No `test.skip`, no `@flaky` tag, no retry bump without the owner's say-so. If the cause is a product defect with a larger fix than one task, STOP and report.

## 13. Deploy, rolling safety, quota, privacy, rollback

- **Schema push before deploy** (`docs/ops/schema-push-before-deploy.md`; the range touches `lib/db/src/schema/`): two new tables and one new nullable column on `road_fetch_log`. The column matters: drizzle's insert names every schema column, so a deployed build writing `kind` against an unpushed database would fail EVERY `road_fetch_log` insert (swallowed, but the quota metric would go blind), and the PWR outage class (a `select()` enumerating a missing column) applies to any code that selects `road_fetch_log` through drizzle. Mandatory before the PR merge, through the runbook's additive alternative (dump DDL from a push-built local DB, dry-run on a scratch DB, apply with `render psql`, verify by `information_schema` counts: 2 new tables, 1 new column, the new index).
- **Rolling deploy (the old instance drains up to 120 s, `render.yaml:19`).** The old build has no worker, no route and no queue code, and never reads the new tables; the new build starts its worker after listening. During the overlap only the new instance can win the advisory lock, and a second new instance (a later deploy) loses it until the first exits. A new Studio against the old API gets a 404 from `road-routes`, draws straight lines and shows nothing (§10). An old Studio against the new API never calls the endpoint. No handshake capability is needed. Solve snapshots are unchanged (`road` is already a known method), so there is no snapshot drain hazard like ROAD's.
- **Quota accounting.** Directions is a separate quota from Matrix (verified dashboard: 2,000/day and 40/minute versus 500/day and 40/minute), so Matrix fetches are unaffected. Estimated demand: a default solve draws one lane per customer (p-median-us 200, max-coverage-us 200, Brazil 25, gold and transport tens, JADE about 100 plus inbound, Super up to about 550): 6 to 16 minutes of worker time per cold network; the whole base matrix would be 13,707 lanes, about 7 days of quota, which is why nothing pre-fetches it. A class solving many different `p` values on a cold US network can use the 2,000/day; the worker then pauses (T-6) and resumes the next day with lanes straight meanwhile. The admin tab (§11) shows it.
- **Storage budget.** Target average stored polyline at most 6 KB, so at most about 50 MB for 8,500 lanes. RRT-V measures `avg(length(polyline))` and reports it; a result above 6 KB triggers raising `ROUTE_TOLERANCE_DEG` (one constant; existing rows are immutable and keep their size) rather than any code change.
- **Privacy.** R-13 already accepts sending coordinates to ORS. A Directions request carries two coordinates and the key; no scenario, user, name or demand. Pending and cache rows hold no user data.
- **Rollback.** (1) Kill switch: set `ROAD_ROUTES_DISABLED=1` on `nos-api` (a restart; the owner's action; the worker stops, enqueues stop, the endpoint says `enabled: false`; cached shapes still draw; solves are untouched). (2) Poisoned shapes: the cache is immutable by design; removal is owner-approved SQL naming EXACT keys (`DELETE FROM road_route_cache WHERE pair_key = ANY($1)`, `$1` computed from the verification keys list minus keys present before), never a window or a table-wide delete; affected lanes re-enqueue on the next solve or view. (3) Code rollback: revert the PR merge; the tables and the column are additive and stay; the revert build ignores them; the old Studio draws straight lines.
- **Post-deploy verification by exact pair keys (RRT-V).** Same discipline as ROAD-V: a read-only offline script `src/scripts/roadRouteKeys.ts <modelId> --result <result.json>` (RRT-1) prints the exact `pair_key` set of the lanes of a given solved result, using the same `enumerateRoadPairs`, `routingPt` and `pairKey` as the app; every BEFORE/AFTER query is `WHERE pair_key = ANY(<that set>)`, never a count, `LIKE` or time window (the cache is shared).

## 14. Test strategy

No test calls hosted ORS. `orsClient`'s existing seam `setOrsFetchForTests` is the injected `fetch` for Directions too. api-server vitest, real Postgres (`nos_dev`, per-file lock key via a `setRoadRouteLockKeyForTests`, exact-key cleanup, never `LIKE` or a table-wide delete):

- Pure: `polyline.test.ts` (encode/decode golden vector `(38.5,-120.2),(40.7,-120.95),(43.252,-126.453)` ⇄ ``_p~iF~ps|U_ulLnnqC_mqNvxq`@`` (the Google reference string; it contains one backtick); Douglas-Peucker keeps endpoints and obeys the point cap; round trip within tolerance); the studio carries the same vector for its decoder.
- Client: `orsDirections.test.ts` (URL from `ORS_BASE_URL`; body shape `[lng, lat]`, `instructions: false`; 200 valid, 404 and 2009/2010/2004 mapped to permanent, 429, 403, 500, timeout, malformed body; the key is never in a thrown message).
- Queue (real Postgres, the REAL writer): `roadRouteQueue.test.ts` enqueues from a real result's edges for each of the seven models (key set equals the expected set computed independently from `enumerateRoadPairs`; routing points applied for C37 and the WY mine; matrix-null lanes skipped; cached lanes skipped; idempotent; the 1,500 cap) and a `jobRunner` integration test proving a Road solve enqueues and a Textbook solve does not, and that an enqueue failure does not fail the solve (the hand-authored-fixture hazard in root CLAUDE.md: at least one test uses the production writer end to end).
- Worker: `roadRouteWorker.test.ts` with an injected clock and sleep: serial order, throttle spacing, 429 pause then resume, 403 backoff doubling and cap, five failures park a row and the endpoint counts it `straight`, a restart (a fresh worker over the same rows) resumes, two workers contend and exactly one runs (two pools, the ROAD guard-test pattern), a row cached meanwhile is deleted with no request, a missing table does not crash the loop.
- Route: `roadRoutesRoute.test.ts` (404 for another user's scenario and another scenario's `jobId`; 403-never; `applicable: false` for a Textbook result; counts; `known` short-circuit; heal enqueues; no ORS call; locked model).
- Admin: `adminRoadUsage` tests keep every Matrix assertion green with Directions rows present and assert the additive fields.
- Studio vitest/RTL: decoder golden; `NetworkMap` draws shape positions when given and straight otherwise with identical `pathOptions` (band colour, dash, dim); the note's three states; polling stops; an erroring endpoint draws straight with no toast (`mutationErrorSurface`/`rawErrorMessageSurface` guards stay green); Super reload shows the D-18 form from the precheck list.
- e2e: shapes against a stand-in ORS for Directions (RRT-6); `super-model.spec.ts` D and E green (T-8).
- Every behaviour change starts with a test seen failing for the stated reason.

## 15. Risks

1. The Directions request shape is not live-verified (§5): defensive client, first live step V8, kill switch.
2. Map performance with hundreds of long polylines (about 200 to 550 lanes at up to 600 points): the point cap and tolerance are constants; RRT-6 measures first paint and pan at 1440 and 1024 px on the largest case and records numbers; the response is to raise the tolerance, not to add canvas rendering.
3. Quota exhaustion on a cold class day (§13): lanes stay straight; visible in the admin tab.
4. A Directions route and the Matrix distance for the same pair can differ slightly (different request types on the same graph). The lane is a drawing; the distance in the tooltip stays the Matrix/solve number.
5. A student on a slow day sees "Loading road shapes" for up to 16 minutes on a cold Super network; the note says so, the map is fully usable.
6. The heal-on-GET writes queue rows from a read; it is idempotent and cache-only (stated in §10).

## 16. Owner questions (cannot be decided from the code)

1. **Pre-warming (decide at deploy, RRT-P8).** Should the owner's throwaway account solve each model's default Road scenario right after deploy, so the common default lanes (about 565 requests, 28% of one day's 2,000) are cached before students arrive? Default if unanswered: yes, once, at the owner's go.
2. **Cold-class expectation.** Confirm that a class which solves many different `p` values on a cold p-median-us network may exhaust the 2,000/day and see straight lanes (with the note) until the next day. T-6 says no cap and pause; the question is only whether that product behaviour is acceptable or whether to add a per-solve lane limit later. Default: accept; revisit trigger: any Directions `quota` outcome in the admin tab.
3. **Storage.** Confirm roughly 50 MB of polylines on the production database is acceptable (RRT-V reports the measured size first).

## Appendix A. Code pointers (read on `7556c2a6`; re-run `rg -n` at task time)

| Pointer | Where |
|---|---|
| ORS client, default base, serial fetch, error mapping | `artifacts/api-server/src/services/orsClient.ts` (`orsMatrixUrl`, `fetchRoadMatrix`, `setOrsFetchForTests`) |
| Matrix cache read/store, immutable inserts | `services/roadCache.ts` (`lookupRoad`, `storeRoad`, `Executor`) |
| `pairKey`, `routingPt` | `services/roadPairKey.ts` |
| Advisory lock pattern, log writer | `services/roadFetchGuard.ts`, `services/roadFetchLog.ts` |
| Pair enumeration with coordinates | `services/distanceMethod.ts` (`enumerateRoadPairs`, `legsFor`) |
| Solve completion and the stamp | `solver/jobRunner.ts` (`markSucceeded`, the `details.distanceMethod` stamp, cache-hit branch) |
| Boot and SIGTERM drain | `artifacts/api-server/src/index.ts` |
| Scenario routes | `routes/scenarios.ts` (`distance-table`, `road-distances`, `solve-jobs/:jobId`, `precheck`) |
| Admin usage | `services/adminRoadUsage.ts`, `routes/admin.ts`, `components/admin` Road quota tab |
| Lane drawing | `artifacts/studio/src/components/NetworkMap.tsx` (`routeEdges`, the `Polyline` block, `routePane`) |
| Map tab, distance-method line, export | `components/workspace/tabs/OutputMapTab.tsx`, `lib/copyMapToClipboard.ts` |
| Super unroutable state | `pages/Workspace.tsx` (`superUnroutable`, `usePrecheckScenario`) |
| Failing e2e | `artifacts/studio/e2e/super-model.spec.ts:274-335` |
