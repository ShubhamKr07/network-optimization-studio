# Road route shapes on the Result Map (+ ROAD roll-ups) — design

**Date:** 2026-12-31. **Bundle id:** RRT. **Status:** spec for Codex review, then owner Lavish review; the plan is `docs/superpowers/plans/2026-12-31-road-routes.md`.
**Base:** `main` at `7556c2a6` (ROAD, ROAD-F1 and the ROAD deploy record are live). File pointers below were read on that commit; re-run `rg -n` at task time because lines drift.
**Builds on:** `docs/superpowers/specs/2026-12-30-road-distances-design.md` (R-1..R-14: the shared `road_distance_cache`, `pairKey`, `routingPt`, the fetch guard and log). Where this spec reuses a ROAD piece it says so; it never changes a ROAD behaviour except the additive items in §11.

## 1. Goal and scope

When a solved result's distance method is **Road**, the Result Map draws every lane along the actual road route (Google-Maps-like) instead of a straight line, for the six textbook models and Super. Shapes come from OpenRouteService (ORS) **Directions**, are fetched once per directed lane in the background after a Road solve completes, and are cached in one shared immutable table, so a lane is paid for once for the whole class. Colours, dashes and fading do not change; only the path does. A lane with no shape yet (or none possible) stays straight, with one quiet map note. Solves and distances never depend on shapes.

In scope: T-1..T-9 and T-11..T-13 (§2). Out of scope: T-10 (consolidating `SuperRoadDistancesDialog` into `RoadDistancesPanel`), turn-by-turn instructions, shapes for Textbook or Haversine results, any `solve.py` edit, any change to how Road distances are fetched or required, a self-hosted engine.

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
| T-11 | (Owner, 2026-12-31, RRT-6 QA defect 1.) The road-shapes note is a small always-visible chip on the map, in the top-left floating stack under the Objective box, not a line inside the collapsed Solver Details. |
| T-12 | (Owner, 2026-12-31, defect 3.) NO note while road shapes are switched off (`ROAD_ROUTES_ENABLED` unset or no key): lanes are simply straight. The straight-lanes note shows only when the feature is on and some lanes cannot be shaped (no route, auth halt, storage budget full, or lanes still pending when the polling window ends). The endpoint says which through `disabledReason`. |
| T-13 | (Owner, 2026-12-31.) The Impeccable re-critique of the chip is waived. |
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
| RT-7 | **Opt-in switch, default OFF (Codex CX-T4).** Env `ROAD_ROUTES_ENABLED` has three values: absent or anything else = **off** (no worker, no enqueue, no ORS Directions call; the endpoint still answers from the cache with `enabled: false`; lanes draw straight); `verify` = enqueue is on and the worker sends exactly ONE Directions request in the life of the database (RT-12), then idles; `1` = fully on. Because the Directions request shape is not live-verified (§5) and the owner keeps the ORS key off the dev machine, the bundle ships OFF. Enabling is an env change on `nos-api`, which is a deploy and needs its own owner approval (root CLAUDE.md, Branch discipline step 7). Removing `ORS_API_KEY`, or setting the variable back to off, stops the worker; cached shapes keep rendering in every state. |
| RT-8 | **Failure ladder (no silent state):** a lane that fails 5 times (`ROUTE_MAX_ATTEMPTS`, timeouts, 5xx, bad shape) is **parked**: its pending row stays with `attempts = 5`, the worker skips it, it counts as `straight` for the student, and nothing re-enqueues it (the enqueue `ON CONFLICT DO NOTHING` leaves the parked row alone). The owner can reset parked rows by SQL (`UPDATE road_route_pending SET attempts = 0 WHERE attempts >= 5`, owner-approved). A *permanent* ORS refusal for one pair (§5, "no route") stores an immutable `polyline = NULL` cache row instead and is never retried. |
| RT-9 | **ONE lane-normalization function (Codex CX-T1, verified).** `enumerateRoadPairs("super-model")` emits plant to warehouse and warehouse to customer pairs with NO `leg`, but Super result edges carry `leg` (`plant_to_warehouse`, `warehouse_to_customer`; `solve.py` and `SuperResultTabs.tsx` use both), so a `"<leg>|from|to"` index built from the enumerator would miss every Super edge. `laneIndex(modelId, inputs)` in `services/roadRouteQueue.ts` is the only builder of the lane key `"<leg>|<fromId>|<toId>"`: for the six models it is `enumerateRoadPairs` as is (their legs already match the edges, or both are absent and the key starts with `|`); for Super it builds the pairs itself from `inputs.plants`, the non-inactive `warehouses` and non-excluded `customers` (the same rule as `roadMatrix`) and assigns the leg from the endpoint ROLE (plant to warehouse, warehouse to customer). `enumerateRoadPairs` and the `PairRef` contract are NOT changed (Super overrides and `roadPairs` carry no leg). The queue, the endpoint, the script and the studio key all call `laneKey(edge)` (`"<leg ?? ''>|from|to"`) and `laneIndex`, and a test resolves EVERY edge of a real Super solve. |
| RT-10 | **Durable worker state (Codex CX-T6).** One row in `road_route_state` (§6) holds the circuit breaker and the one-lane verification record, so a restart or a deploy honours them. T-6 stands: there is NO daily cap; the breaker only paces retries. |
| RT-11 | **Soft storage budget (Codex CX-T5).** Production was measured on 2026-12-31 at 35 MB on a 15 GB disk, so the earlier 50 MB estimate for about 8,500 lanes is small against the disk; the risk is unbounded growth, not the first fill. Enqueue stops (counts as skipped, endpoint reports it through `enabled`-style `budgetFull`) when `pg_total_relation_size('road_route_cache')` exceeds `ROUTE_CACHE_BUDGET_BYTES = 1 GiB` (one constant; the size is read at most once per 60 s per process). Already-cached shapes keep drawing. There is NO eviction or TTL (rows are immutable by design); retention and any archive policy are recorded as owner-revisitable (§16 Q3). The admin tab shows row count, bytes and the budget (§11). |
| RT-12 | **One-lane live verification before enabling (Codex CX-T4).** In `verify` mode the worker takes the oldest pending lane, sends ONE request, and records in `road_route_state` the lane's `pair_key` (`verify_pair_key`), the outcome class (`verify_outcome`: `shape`, `no_route`, `rate_limited`, `quota`, `auth`, `failed`) and `verify_requests = 1`; it then idles. The agent checks that exact key read-only (URL/body/response/error mapping), the result is recorded in a follow-up commit, and only a passing result lets the owner set `ROAD_ROUTES_ENABLED=1`. A failing result keeps the bundle off and the fix goes on a new branch. |
| RT-13 | **Auth halt is a 6 h pause followed by one probe (RRT-R1 review, lead decision; deviation from a shorter retry).** `ROUTE_AUTH_PAUSE_MS` stays 6 h: after a 401 (or a 403 that names no quota) the worker sends nothing until the pause ends, then the next tick is the probe; success clears `halt_reason`, another rejection starts another 6 h. The owner can clear the halt sooner by SQL (§8). |
| RT-14 | **A failed lane rotates, and a failure streak pauses (RRT-R1, review M2).** A `failed` outcome sets the row's `enqueued_at` to the send time (back of the queue) as well as `attempts + 1`, so a short ORS blip cannot park the oldest lanes before newer ones are tried. `ROUTE_FAIL_STREAK = 3` consecutive `failed` outcomes also pause the worker `ROUTE_FAIL_PAUSE_MS = 60_000` (durable in `next_attempt_at`; the streak counter itself is in memory, a restart resets it). Any other outcome resets the streak. |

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
| Gating | The first live call happens in `verify` mode on one exact lane, before the worker may run freely (RT-12). A contract fixture test (`orsDirectionsContract.test.ts`) pins the documented response shape and the 2004/2009/2010 error bodies; its fixtures are hand-authored from the ORS docs and are REPLACED by a sanitized real response after verification (the hand-authored-fixture hazard in root CLAUDE.md applies until then). |

## 6. Data model (`lib/db/src/schema/`, three new tables, one new nullable column; all additive)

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
// road_route_state.ts (ONE row, id = 1; the durable circuit breaker and the one-lane verification record, RT-10 / RT-12)
roadRouteStateTable = pgTable("road_route_state", {
  id: integer("id").primaryKey(),                                         // always 1
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),    // the worker sends nothing before this instant
  haltReason: varchar("halt_reason"),                                     // null | 'auth' (invalid or rejected key: long pause, logged once)
  consecutiveQuota: integer("consecutive_quota").notNull().default(0),    // drives the 15/30/60 min ladder; reset by any stored shape
  verifyRequests: integer("verify_requests").notNull().default(0),        // verify mode sends while this is 0
  verifyPairKey: varchar("verify_pair_key"),                              // the exact lane the one verification request used
  verifyOutcome: varchar("verify_outcome"),                               // shape | no_route | rate_limited | quota | auth | failed
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
// road_fetch_log.ts gains:  kind: varchar("kind").$type<"matrix" | "directions">()   // NULL = matrix (every existing row)
```

No user id, scenario id, name or demand is stored on any of the new tables (R-13: a pending row holds two coordinate pairs and a key, like the matrix cache). Both time columns are `timestamptz` (`lib/db/CLAUDE.md`). The pending table is bounded by the quota itself (a few hundred rows per solve, drained at about 2,000/day); the cache by the number of distinct lanes ever drawn, with the soft budget of RT-11. The state row holds no coordinates except the one `verify_pair_key`, which is a lane of the built-in or student network like any cache key.

## 7. Enqueue

One function, `enqueueRoadRoutes({ modelId, inputs, edges }, ex?)` in `services/roadRouteQueue.ts` (it takes an `Executor`, like `lookupRoad`, so no caller can park a second pool connection inside a transaction, ROAD-R1 H1):

1. Build `index` = `laneIndex(modelId, inputs)` (RT-9): a Map from `laneKey` (`"<leg ?? ''>|<from.id>|<to.id>"`) to `RoadPair` with routing points applied; for the six models it is `enumerateRoadPairs`, for Super it is built from the plants, non-inactive warehouses and non-excluded customers with the leg assigned from the endpoint roles. Built once per call.
2. For each distinct `laneKey(edge)` in `edges`, look up the pair (no match: skip; an edge of an entity that no longer exists stays straight) and compute `pairKey`.
3. One `lookupRoad(keys)` (Matrix cache) and one `SELECT pair_key FROM road_route_cache WHERE pair_key = ANY(...)`; drop keys already cached as a shape, and drop keys the Matrix cache records as unroutable (`miles IS NULL`, RT-3). A key with NO Matrix row is kept (a lane drawn from a saved override or an adopted legacy Super pair can have no Matrix row; the request decides).
4. If the soft storage budget is exceeded (RT-11) queue nothing and report `budgetFull`. Otherwise `INSERT ... ON CONFLICT DO NOTHING` into `road_route_pending`, at most `ROUTE_MAX_ENQUEUE = 1500` rows per call (a Super network at its caps draws about 550 lanes, so the cap is a bound, not a limit anyone meets). Returns `{ queued, cached, skipped }`.

Two callers: (a) **solve completion**, in `jobRunner.ts` where the stamp is written (`details.distanceMethod`), after `markSucceeded` returns `kind: "published"` on both the fresh-solve branch and the cache-hit branch, only when the stamped method is `road`, inside a `try/catch` that logs and swallows (a queue failure never fails or delays a solve; it is `await`ed after the publish commit, never inside it); (b) **the endpoint** (§9), which heals a displayed result whose lanes were never queued (a history entry, a result solved before this bundle, a lost enqueue). Both are no-ops unless `ROAD_ROUTES_ENABLED` is `verify` or `1` and `ORS_API_KEY` is set (RT-7).

## 8. Worker

`services/roadRouteWorker.ts`, started from `index.ts` after the server listens and stopped in the SIGTERM drain, next to the dispatcher (`startDispatcherScheduler` / `stopDispatcherScheduler` in `solver/jobRunner.ts`; the worker has its own `start`/`stop`).

- **Single worker.** The loop first acquires `pg_try_advisory_lock(ROUTE_LOCK_KEY = 7_204_002)` on a dedicated pooled connection and holds it for the life of the leader (a crashed process drops the connection and so the lock). A process that does not get the lock retries every `ROUTE_LEADER_RETRY_MS = 30_000`. The leader runs `select 1` on its lock connection every iteration, so a dead connection (lock gone) ends the leadership and it re-acquires. This is the same Postgres guarantee the Matrix guard uses (`roadFetchGuard.ts`), a different key, so the two never contend.
- **Mode gate.** `off` starts nothing. `verify` sends one request in total (while `verify_requests = 0`), records `verify_pair_key` and `verify_outcome` in the state row, increments `verify_requests`, and idles. `1` runs freely. A change of mode needs an env change, i.e. a deploy approval.
- **Durable breaker.** Before every request the worker reads `road_route_state.next_attempt_at` and `halt_reason`; a request is sent only when `now >= next_attempt_at` and `halt_reason` is null. Every pause below is written to that row, so a restart or a deploy honours it (Codex CX-T6). T-6 stands: no daily cap, the breaker only paces retries.
- **Throttle.** One request per `ROUTE_INTERVAL_MS = 1750` (about 34 per minute, under the verified 40; the daily 2,000 is about 58 minutes of continuous work). Strictly serial, no concurrency.
- **Tick.** Select the oldest pending row with `attempts < ROUTE_MAX_ATTEMPTS` whose key has no cache row (a row whose shape appeared meanwhile is deleted without a request). Send the request (`ROUTE_REQUEST_TIMEOUT_MS = 20_000`). Outcomes:

| ORS answer | Action |
|---|---|
| 200, a valid GeoJSON line of at least 2 points | simplify and encode (RT-4); `INSERT ... ON CONFLICT DO NOTHING` into the cache; delete the pending row; log `ok`. |
| 404, or 400 with ORS error code 2009, 2010 or 2004 | permanent for this pair: insert a cache row with `polyline = NULL`; delete the pending row; log `ok` (counted as `unroutable`). |
| 429 | durable pause `ROUTE_RATE_PAUSE_MS = 60_000` (or the `Retry-After` seconds if larger); row untouched; log `quota`. |
| 403 whose body names a quota or rate limit (case-insensitive `quota` or `limit`) | quota exhausted: durable pause of `ROUTE_QUOTA_PAUSE_MS` = 15 min doubling per consecutive occurrence (`consecutive_quota`) up to 60 min, which also approximates "until the next quota window" because the ORS reset hour is UNVERIFIED; row untouched; log `quota`. A stored shape resets `consecutive_quota` to 0. |
| 401, or 403 that does not name a quota or limit | invalid or rejected key (Codex CX-T6): write `halt_reason = 'auth'` and `next_attempt_at = now + ROUTE_AUTH_PAUSE_MS` (6 h), log `failed` once and an error line without the key; the worker sends nothing until the pause ends. The owner clears it sooner by `UPDATE road_route_state SET halt_reason = NULL, next_attempt_at = NULL` (owner-approved SQL) after fixing the key. |
| timeout, abort, 5xx, other 4xx, a body that fails the Zod schema | `attempts + 1` and `enqueued_at = now` on the row (back of the queue; at 5 attempts the row is parked, RT-8); log `failed`; the 3rd consecutive `failed` pauses 60 s (RT-14). |

- **Logging (T-7).** One `road_fetch_log` row per ORS request actually sent, `kind = 'directions'`, `user_id` NULL, `requests = 1`, `pairs = 1` for a stored shape else 0, `unroutable = 1` for a stored NULL else 0, `outcome` in the existing set. Written through `logRoadFetch`, whose input becomes a discriminated type (Codex CX-T2, verified: today it requires `userId: string`): `{ kind?: "matrix"; userId: string; … } | { kind: "directions"; userId: null; … }`; the Matrix call sites are unchanged and the Directions insert writes `user_id` NULL and `kind` 'directions'. It already swallows its own failure and never binds the error; because a swallowed failure would blind the quota metric, the worker also emits one error log line (no parameters) per failed log insert.
- **Secrets.** The key never reaches a log line, an error message or a test snapshot (same rule as `orsClient.ts`); no coordinates are logged.
- **Restart safety.** All state is in `road_route_pending` and `road_route_state`; a restart resumes from the tables and honours the breaker. A tick that dies mid-request leaves the row pending (nothing was deleted), so the lane is simply asked again.
- **Table missing (a skipped schema push).** Every tick's DB error is caught, logged without parameters, and the loop sleeps `ROUTE_INTERVAL_MS * 10`; nothing else in the API depends on the worker, and the enqueue sites swallow the same error.

## 9. Endpoint

`GET /scenarios/{scenarioId}/road-routes`, `operationId: getRoadRoutes`, tag `scenarios`; query `jobId` (optional integer, a solve-history entry of this scenario) and the validator pair `fingerprint` (optional string) and `cached` (optional integer): what the client last received for THIS displayed result (Codex CX-T3; a bare count is not a validator).

```yaml
RoadRoutes:
  type: object
  required: [applicable, enabled, fingerprint, pending, straight, cached]
  properties:
    applicable: { type: boolean, description: "the displayed result is a Road result with lanes; false means draw straight lines and show no note" }
    disabledReason: { type: string, nullable: true, enum: [off, auth, budget], description: "why `enabled` is false (null when enabled); `off` = switched off, the studio shows no note (T-12)" }
    enabled:    { type: boolean, description: "false when ROAD_ROUTES_ENABLED is not verify/1, the key is missing, the breaker is halted for auth, or the storage budget is full" }
    fingerprint: { type: string, description: "first 16 hex of sha256 over the sorted, newline-joined pair keys of every lane of the displayed result that resolves under the current inputs: the identity of the lane SET" }
    cached:     { type: integer, minimum: 0, description: "lanes of the displayed result that have a shape" }
    pending:    { type: integer, minimum: 0, description: "lanes still queued and not parked" }
    straight:   { type: integer, minimum: 0, description: "lanes that will stay straight: no route, parked, or unknown to the current inputs" }
    routes:     { type: array, nullable: true, items: { $ref: RoadRouteShape }, description: "null ONLY when the request's `fingerprint` AND `cached` both equal the current ones; otherwise the complete set of shapes for this lane set (the client REPLACES its map, never merges)" }
RoadRouteShape: { type: object, required: [fromId, toId, polyline], properties: { fromId: string, toId: string, leg: { type: string, enum: [the four PairLeg values] }, polyline: string } }
```

Behaviour: load the owned scenario else **404** (root rule 5; never 403; a `jobId` that is not this scenario's and this user's is also 404), `respondLocked`, take the displayed result (the scenario's `result`, or that job's stored `result`), return `applicable: false` unless its `details.distanceMethod` is `road` and it has edges; compute keys from the CURRENT `inputs` (RT-6); read the cache; call `enqueueRoadRoutes` for lanes neither cached nor pending (heal, §7); answer the counts, the `fingerprint` and, unless the client's `fingerprint` and `cached` both match, the shapes. For a fixed lane set the cached set only grows (rows are immutable, nothing is evicted), so an equal fingerprint with an equal count means an identical shape set; a different result, history entry, input change or lane membership changes the fingerprint even when the counts are equal. An unchanged map costs a few hundred bytes per poll. No ORS call happens on this route.

## 10. Studio

- **Hook.** `useRoadRoutes(scenarioId, jobId, enabled)` wraps the generated `useGetRoadRoutes`; `enabled` is true only when the displayed result is stamped Road (`distanceMethodOf(null, result.details) === "road"`, the helper `OutputMapTab` already uses at its distance-method line). `refetchInterval` is 5 s while `pending > 0 && enabled`, backing off to 15 s after 2 minutes and 30 s after 10 minutes, and stops after 20 minutes of unchanged `cached` (a paused worker must not poll forever). The query key is `[scenarioId, jobId]`; the hook keeps the last full `routes` together with the `fingerprint` it came with, sends both back, REPLACES its shape map whenever a non-null `routes` arrives, keeps it only when `routes` is null, and DROPS it (draws straight) as soon as the scenario, `jobId` or `enabled` changes, before the new answer arrives, so a prior result's route can never be drawn on another result's lane. Any error (including a 404 from an API that predates this bundle) means "no shapes, draw straight, show no note": a shape is decoration and must never raise a toast.
- **Decode.** `lib/roadPolyline.ts` `decodePolyline(s): [number, number][]` (precision 5) plus a memoised `Map<laneKey, [number, number][]>` keyed by the RT-9 `laneKey` string.
- **Drawing (T-3).** `NetworkMap` gets one optional prop `roadShapes?: ReadonlyMap<string, [number, number][]>`. In the existing `routeEdges.map` (`NetworkMap.tsx`, the `<Polyline positions={[[to], [from]]} …>` block), `positions` becomes `[from, ...shape, to]` (RT-5) when `roadShapes` has `"<leg ?? ''>|<fromId>|<toId>"`, else the current two points. `pathOptions` (colour, weight, opacity, `dashArray`), the Tooltip, the band hiding, the focus/dim logic and the pane are untouched, so band colours, leg dashes and open/closed fading are identical (T-3). `OutputMapTab` passes the prop; Super uses the same `OutputMapTab`/`NetworkMap` (via `superOutputDataset`), so one change covers all seven models.
- **Note (T-4, T-11, T-12).** One chip (`data-testid="road-shapes-note"`, text 12 px or larger) in the map's top-left floating stack under the Objective box, visible whether or not Solver Details is open: while `pending > 0`: "Loading road shapes… N left" (`data-export-exclude`, transient); when polling has ended or `pending` is 0 and `straight > 0`: "Some lanes shown straight: road shapes unavailable" (kept in the PNG: it is true of the picture). When the 20-minute polling window ends with lanes still pending, the hook counts them as straight, so the second text shows. Nothing is shown when all lanes have shapes, when the result is not Road, when `applicable` is false, when `disabledReason` is `off`, or when the endpoint errors (a shape is decoration; no toast). `auth` and `budget` count as feature-on, so they show the note. A result with no drawable plan (`no_solution`, infeasible, error, unbounded) is `applicable: false` and is never enqueued, by the same rule the map uses to decide whether it draws lanes at all.
- **PNG and copy.** The export path is unchanged (`copyMapToClipboard`); Leaflet's SVG polylines are part of the captured map, so exports carry whatever shapes are drawn at that moment. RRT QA checks one PNG with shapes and one with the note.
- **History view.** `OutputMapTab` receives the displayed entry's job id (`resultJobId?: number`, from the same Workspace state that drives the history stepper) and passes it as `jobId`; the endpoint draws that entry's lanes with the current inputs (RT-6) and heals missing ones. Browsing history is read-only for inputs but the heal writes only queue rows (cache-only data, no user row).
- **Compare** draws no lanes (`NetworkMap` is used only by `OutputMapTab`; checked), so it is unaffected.
- **Density and copy rules:** the caption is sentence case, 12 px or larger; no new controls.

## 11. Admin (T-7)

`road_fetch_log.kind` (NULL = matrix). The existing admin queries (`services/adminRoadUsage.ts`) gain `AND l.kind IS DISTINCT FROM 'directions'` so the Matrix tiles, the 500/day line and the 250 review line mean exactly what they meant. The Directions numbers are additive: `AdminRoadUsage` gains `directionsDailyLimit` (2000, the owner-dashboard figure, a named constant next to `ORS_DAILY_REQUEST_LIMIT`) and per day `directionsRequests`, `directionsQuota` (429/403 count), and in `totals` `directionsRequests`, `peakDayDirectionsRequests`. The "Road quota" tab shows a second tile pair ("Directions today of 2,000", "Directions peak day") and a second series on the per-day chart; `AttentionStrip` fires when a day reaches 1,000 Directions requests (50%, the same ratio as the Matrix review line) or any Directions `quota` outcome exists in range. It also gains `routeCache: { rows, bytes, budgetBytes }` (from `count(*)` and `pg_total_relation_size('road_route_cache')`, RT-11) shown as a tile ("Road shapes stored: N, X MB of 1 GB") with an `AttentionStrip` entry at 80% of the budget, and the worker's breaker state (`halted`, `nextAttemptAt`) as a one-line status so an `auth` halt is visible. `topStudents` stays Matrix-only (Directions rows have no user). A real-Postgres test writes a NULL-user Directions row through the production `logRoadFetch` and runs the admin queries over both kinds (Codex CX-T2). The Zod response schema is regenerated; the studio tolerates absent new fields (an old API) by treating them as 0.

## 12. Roll-ups

**T-9 (Super's unroutable list survives a reload).** Today the list lives in React state (`superUnroutable`, `pages/Workspace.tsx`) and is lost on reload. The Super branch of `GET /scenarios/{id}/precheck` already resolves Road (`resolveSolveInput`); `PrecheckResult` gains an optional `roadUnroutable: RoadPairRef[]` (present, possibly empty, only when the resolution is Road; copied from `resolved.unroutable`). The Super Distances tab and readiness panel seed their `unroutable` prop from `usePrecheckScenario` (already used at `Workspace.tsx:1655`) merged with the in-memory list from a fetch (the fetch result is fresher right after a fetch, the precheck wins after a reload). The D-18 form therefore reappears on load with no Run press. The six models are unchanged (they already read `distance-table.unroutable`). One commit: the TS type, the OpenAPI field, Orval output, the studio change.

**T-8 (super-model e2e D and E).** Both tests fail on `main` too, on the step `map-action-edit` (D) and `.cs-marker` right-click (E) (`artifacts/studio/e2e/super-model.spec.ts:274-335`; flake-registry ROAD-6 sighting; reproduced on base `18054c07` with retries 0). **Root cause first** (`superpowers:systematic-debugging`): reproduce on a clean DB, capture trace and the DOM at the failing step, decide whether the map context menu, the pin selector, a marker-cluster change or a test race is at fault, then fix the cause (in the spec if the selector or timing is wrong, in `SuperInputMap.tsx`/`mapControls.tsx` if the product regressed). No `test.skip`, no `@flaky` tag, no retry bump without the owner's say-so. If the cause is a product defect with a larger fix than one task, STOP and report.

## 13. Deploy, rolling safety, quota, privacy, rollback

- **Schema push before deploy** (`docs/ops/schema-push-before-deploy.md`; the range touches `lib/db/src/schema/`): three new tables (`road_route_cache`, `road_route_pending`, `road_route_state`) and one new nullable column on `road_fetch_log`. The column matters: drizzle's insert names every schema column, so a deployed build writing `kind` against an unpushed database would fail EVERY `road_fetch_log` insert (swallowed, but the quota metric would go blind), and the PWR outage class (a `select()` enumerating a missing column) applies to any code that selects `road_fetch_log` through drizzle. Mandatory before the PR merge, through the runbook's additive alternative (dump DDL from a push-built local DB, dry-run on a scratch DB, apply with `render psql`, verify by `information_schema` counts: 3 new tables, 1 new column, the new index; the `road_route_state` row `id = 1` is inserted lazily by the worker with `ON CONFLICT DO NOTHING`, so the push needs no seed).
- **Rolling deploy (the old instance drains up to 120 s, `render.yaml:19`).** The old build has no worker, no route and no queue code, and never reads the new tables; the new build starts its worker after listening. During the overlap only the new instance can win the advisory lock, and a second new instance (a later deploy) loses it until the first exits. A new Studio against the old API gets a 404 from `road-routes`, draws straight lines and shows nothing (§10). An old Studio against the new API never calls the endpoint. No handshake capability is needed. Solve snapshots are unchanged (`road` is already a known method), so there is no snapshot drain hazard like ROAD's.
- **Quota accounting.** Directions is a separate quota from Matrix (verified dashboard: 2,000/day and 40/minute versus 500/day and 40/minute), so Matrix fetches are unaffected. Estimated demand: a default solve draws one lane per customer (p-median-us 200, max-coverage-us 200, Brazil 25, gold and transport tens, JADE about 100 plus inbound, Super up to about 550): 6 to 16 minutes of worker time per cold network; the whole base matrix would be 13,707 lanes, about 7 days of quota, which is why nothing pre-fetches it. A class solving many different `p` values on a cold US network can use the 2,000/day; the worker then pauses (T-6) and resumes the next day with lanes straight meanwhile. The admin tab (§11) shows it.
- **Storage budget (RT-11).** Production measured 35 MB on a 15 GB disk (2026-12-31). Target average stored polyline at most 6 KB, so about 50 MB for 8,500 lanes (small against the disk); the enforced guard is the 1 GiB soft budget, which stops enqueueing and is shown in the admin tab. RRT-V measures `avg(length(polyline))`; a result above 6 KB triggers raising `ROUTE_TOLERANCE_DEG` (existing rows are immutable and keep their size). Worst case to validate in RRT-6: one Super network at its caps (about 550 lanes) and one custom-entity network, measured, not assumed. No eviction; retention is owner-revisitable (§16 Q3).
- **Enablement.** The bundle deploys with `ROAD_ROUTES_ENABLED` unset (off). After deploy: set `verify` (owner approval, an env deploy), solve one default Road scenario, the worker sends one request (RT-12), the agent checks that exact key read-only, the result is recorded in a follow-up commit; only then the owner approves setting `1` (a second env deploy).
- **Privacy.** R-13 already accepts sending coordinates to ORS. A Directions request carries two coordinates and the key; no scenario, user, name or demand. Pending and cache rows hold no user data.
- **Rollback.** (1) Kill switch: unset `ROAD_ROUTES_ENABLED` (or set it to anything but `verify`/`1`) on `nos-api` (a restart; the owner's action; the worker stops, enqueues stop, the endpoint says `enabled: false`; cached shapes still draw; solves are untouched). (2) Poisoned shapes: the cache is immutable by design; removal is owner-approved SQL naming EXACT keys (`DELETE FROM road_route_cache WHERE pair_key = ANY($1)`, `$1` computed from the verification keys list minus keys present before), never a window or a table-wide delete; affected lanes re-enqueue on the next solve or view. (3) Code rollback: revert the PR merge; the tables and the column are additive and stay; the revert build ignores them; the old Studio draws straight lines.
- **Post-deploy verification by exact pair keys (RRT-V).** Same discipline as ROAD-V: a read-only offline script `src/scripts/roadRouteKeys.ts <modelId> --result <result.json>` (RRT-1) prints the exact `pair_key` set of the lanes of a given solved result, using the same `enumerateRoadPairs`, `routingPt` and `pairKey` as the app; every BEFORE/AFTER query is `WHERE pair_key = ANY(<that set>)`, never a count, `LIKE` or time window (the cache is shared).

## 14. Test strategy

No test calls hosted ORS. `orsClient`'s existing seam `setOrsFetchForTests` is the injected `fetch` for Directions too. api-server vitest, real Postgres (`nos_dev`, per-file lock key via a `setRoadRouteLockKeyForTests`, exact-key cleanup, never `LIKE` or a table-wide delete):

- Pure: `polyline.test.ts` (encode/decode golden vector `(38.5,-120.2),(40.7,-120.95),(43.252,-126.453)` ⇄ ``_p~iF~ps|U_ulLnnqC_mqNvxq`@`` (the Google reference string; it contains one backtick); Douglas-Peucker keeps endpoints and obeys the point cap; round trip within tolerance); the studio carries the same vector for its decoder.
- Contract fixture: `orsDirectionsContract.test.ts` validates the documented GeoJSON response and the 2004/2009/2010 error bodies through the same schema the client uses (hand-authored until RRT-V replaces them with a sanitized real response; the file's header says so).
- Client: `orsDirections.test.ts` (URL from `ORS_BASE_URL`; body shape `[lng, lat]`, `instructions: false`; 200 valid, 404 and 2009/2010/2004 mapped to permanent, 429, 403, 500, timeout, malformed body; the key is never in a thrown message).
- Queue (real Postgres, the REAL writer): `roadRouteQueue.test.ts` enqueues from a real result's edges for each of the seven models (key set equals the expected set computed independently from `enumerateRoadPairs`; for Super, EVERY edge of a real Super solve's result resolves through `laneIndex`, so none is silently skipped (CX-T1); the soft budget stops enqueueing; routing points applied for C37 and the WY mine; matrix-null lanes skipped; cached lanes skipped; idempotent; the 1,500 cap) and a `jobRunner` integration test proving a Road solve enqueues and a Textbook solve does not, and that an enqueue failure does not fail the solve (the hand-authored-fixture hazard in root CLAUDE.md: at least one test uses the production writer end to end).
- Worker: `roadRouteWorker.test.ts` with an injected clock and sleep: serial order, throttle spacing, 429 pause then resume, 403 quota backoff doubling and cap with the pause persisted in `road_route_state` and honoured by a fresh worker after a simulated restart, a 403 without a quota word and a 401 halting with `halt_reason = 'auth'` for 6 h, `off` mode sending nothing, `verify` mode sending exactly one request and recording `verify_pair_key`/`verify_outcome`, five failures park a row and the endpoint counts it `straight`, a restart (a fresh worker over the same rows) resumes, two workers contend and exactly one runs (two pools, the ROAD guard-test pattern), a row cached meanwhile is deleted with no request, a missing table does not crash the loop.
- Route: `roadRoutesRoute.test.ts` (404 for another user's scenario and another scenario's `jobId`; 403-never; `applicable: false` for a Textbook result; counts; fingerprint equal for the same lane set and DIFFERENT for another history entry and for a changed lane set with an equal cached count, and shapes are returned (not null) whenever the fingerprint differs; heal enqueues; no ORS call; locked model).
- Admin: `adminRoadUsage` tests keep every Matrix assertion green with Directions rows present and assert the additive fields.
- Studio vitest/RTL: decoder golden; `NetworkMap` draws shape positions when given and straight otherwise with identical `pathOptions` (band colour, dash, dim); the note's three states; polling stops; switching the history entry or the lane set with an equal shape count drops and replaces the map (never a stale polyline on another result's lane); an erroring endpoint draws straight with no toast (`mutationErrorSurface`/`rawErrorMessageSurface` guards stay green); Super reload shows the D-18 form from the precheck list.
- e2e: shapes against a stand-in ORS for Directions (RRT-6); `super-model.spec.ts` D and E green (T-8).
- Every behaviour change starts with a test seen failing for the stated reason.

## 15. Risks

1. The Directions request shape is not live-verified (§5): the bundle ships OFF, a one-lane `verify` step precedes enabling (RT-12), defensive client, contract fixture, kill switch.
2. Map performance with hundreds of long polylines (about 200 to 550 lanes at up to 600 points): the point cap and tolerance are constants; RRT-6 measures first paint and pan at 1440 and 1024 px on the largest case and records numbers; the response is to raise the tolerance, not to add canvas rendering.
3. Quota exhaustion on a cold class day (§13): lanes stay straight; visible in the admin tab.
4. A Directions route and the Matrix distance for the same pair can differ slightly (different request types on the same graph). The lane is a drawing; the distance in the tooltip stays the Matrix/solve number.
5. A student on a slow day sees "Loading road shapes" for up to 16 minutes on a cold Super network; the note says so, the map is fully usable.
6. The heal-on-GET writes queue rows from a read; it is idempotent and cache-only (stated in §10).

## 16. Owner answers (Lavish review, 2026-12-31: approved for execution; all four defaults chosen)

1. **Pre-warming (decide after verification, RRT-V V6).** Should the owner's throwaway account solve each model's default Road scenario once the worker is enabled, so the common default lanes (about 565 requests, 28% of one day's 2,000) are cached before students arrive? **Answered: yes, once, at the owner's go.**
2. **Cold-class expectation.** Confirm that a class which solves many different `p` values on a cold p-median-us network may exhaust the 2,000/day and see straight lanes (with the note) until the next day. T-6 says no cap and pause; the question is only whether that behaviour is acceptable or whether to add a per-solve lane limit later. **Answered: accept**; revisit trigger: any Directions `quota` outcome in the admin tab. (Owner note: the shared cache means quota is spent only on never-seen lanes, so after the pre-warm the risk is mostly the first days.)
3. **Storage and retention.** Production is 35 MB on a 15 GB disk (measured 2026-12-31), so the 50 MB estimate is acceptable; the soft budget is 1 GiB (RT-11). Open for the owner: whether routes older than a class term should ever be archived or purged **Answered: never purge; revisit above 500 MB.**
4. **Enablement approvals.** Two env deploys follow the PR merge, each its own approval: `ROAD_ROUTES_ENABLED=verify`, then (after the one-lane check passes) `ROAD_ROUTES_ENABLED=1`. **Answered: confirmed.**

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

## Appendix C. Codex CX-T1..T6 dispositions (review 2026-12-31; each claim checked against the code first)

| ID | Claim | Verdict | Where folded |
|---|---|---|---|
| CX-T1 (high) | Super lanes never enqueue: `enumerateRoadPairs("super-model")` emits no `leg`, Super result edges carry one | **Correct** (`distanceMethod.ts` `roadMatrix` Super branch builds `{ from, to }` only; `solve.py` and `SuperResultTabs.tsx` use `plant_to_warehouse` and `warehouse_to_customer`). Remedy as proposed (one normalizer), without changing `enumerateRoadPairs` because Super overrides and `roadPairs` carry no leg | RT-9, §7 step 1-2, §10 key, §14 queue test (every edge of a real Super solve resolves), plan RRT-1 Step 4 |
| CX-T2 (high) | `logRoadFetch` cannot write a NULL-user Directions row | **Correct** (`roadFetchLog.ts` requires `userId: string`) | §8 logging (discriminated input), §11 and §14 NULL-user real-Postgres test, plan RRT-1 Step 5 and RRT-3 |
| CX-T3 (high) | `known === cached` leaves stale shapes across history/lane-set changes | **Correct** (the original contract keyed only on a count and merged) | §9 `fingerprint` plus `cached`, §10 replace-not-merge and drop-on-identity-change, §14 tests, plan RRT-2 |
| CX-T4 (high) | First live ORS call only after deploy; failure looks like unroutability | **Correct on the risk; remedy adapted** to the owner's constraint that the key stays off the dev machine: ship OFF, one-lane `verify` mode, enable only after it passes; contract fixture test retained | RT-7, RT-12, §5 gating row, §13 Enablement, §16 Q4, plan RRT-1 Step 5-6 and RRT-V |
| CX-T5 (high) | No bounded-growth policy | **Correct that nothing bounded it; "evict" rejected** (immutability is the design). Production is 35 MB on 15 GB, so a soft enqueue budget plus monitoring is the proportionate control; retention left owner-revisitable | RT-11, §11, §13 Storage budget, §16 Q3, plan RRT-1 Step 4 and RRT-3 |
| CX-T6 (medium) | Backoff in memory; no durable counter; 403 ambiguity | **Correct on durability and the 403 split; "enforce a local daily ceiling" rejected** because T-6 (owner) is no daily cap | RT-10, §6 `road_route_state`, §8 breaker and the two 403 rows, §14 tests, plan RRT-1 Step 5 |
