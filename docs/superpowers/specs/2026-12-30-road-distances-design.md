# Road distances (MUX Push 2, refreshed) — design

**Date:** 2026-12-30. **Bundle id:** ROAD. **Status:** spec for Codex review, then owner Lavish review; the plan is `docs/superpowers/plans/2026-12-30-road-distances.md`.
**Base:** `main` at `18054c07` (MUX Push 1, MMO and MQF are live). File:line pointers below were read on that commit; re-run `rg -n` at task time because lines drift. Appendix A lists every pointer from the 2026-12-28 spec and plan that moved.
**Supersedes:** the Push 2 design in `docs/superpowers/specs/2026-12-28-map-tables-ux-design.md` (D-4, D-16, D-18, §7.4, §7.4b, §7.4c) and `docs/superpowers/plans/2026-12-28-map-tables-ux.md` (MUX-11, MUX-12, MUX-19, P7–P12). Those texts stay as history; where this spec differs, this spec wins and the difference is listed in Appendix B.

## 1. Goal and scope

A student chooses **Road** as the distance method on any of the six distance models, fetches truck road distances once from OpenRouteService (ORS), and solves on them. Road distances are cached on the server in one table shared by every student, so a base network is fetched once for the whole class. Super's Road moves onto the same table. A pair ORS cannot route blocks the solve and is entered by hand in a small inline form (D-18).

In scope (R-2): the shared cache and fetch endpoint (old MUX-11), the Road option, panel and unroutable form in the studio plus Super's move and the removal of its own endpoint (old MUX-12), and the QA and process work (old MUX-19, P7–P12), plus the post-deploy production verification that R-4 makes necessary.

Out of scope: the 11 open P3s (they stay in `docs/superpowers/plans/2026-12-28-phase-later-p3-road.md`), any `solve.py` edit, a self-hosted engine, offline precompute, other ORS profiles, and `delivery-teaching-us` (S-7, excluded from every distance method).

## 2. Owner decisions

### 2.1 This round (2026-12-30, binding)

| ID | Decision |
|---|---|
| R-1 | **Option C.** Hosted OpenRouteService API only: no self-hosted engine, no offline precompute. Profile `driving-hgv` everywhere. |
| R-2 | **Scope:** road distances only (MUX-11, MUX-12, MUX-19, D-18, Super onto the shared cache). The 11 P3s stay in the backlog stub. |
| R-3 | **Configurable base URL.** Env `ORS_BASE_URL`, default `https://api.openrouteservice.org` (today hard-coded at `services/orsClient.ts:14`). Documented in `render.yaml` as a comment; no value change. |
| R-4 | **No local live probe.** The ORS path, the auth header and the 3,500-pair limit stay UNVERIFIED until a post-deploy production check. Therefore: (a) the client stays defensive (typed errors 503/429/502/422/409), (b) the plan has an explicit post-deploy verification task with an owner-run throwaway scenario, read-only result checks and a rollback path, (c) the batch limit is one constant (`ORS_MAX_PAIRS`). |
| R-5 | **Process:** full Codex adversarial review of the plan, then owner Lavish review, then agent-team execution (pre-created locked worktrees, no `isolation`), real-browser QA (qa-sdet, fable reviewer), merge stop, whole-branch review, PR plus CI, PR-merge stop. Code reaches `main` only through a pull request (root CLAUDE.md, Branch discipline step 6). |
| R-6 | The owner has set `ORS_API_KEY` on `nos-api`; it takes effect on the next deploy. |

### 2.2 Earlier decisions that still bind (from the 2026-12-28 spec; IDs unchanged)

| ID | What binds here |
|---|---|
| D-3 | Every model except `delivery-teaching-us` gets the toggle (Textbook default, Haversine, and now Road). |
| D-4 | Road is fetched once per base network, cached server-side in a table shared by all users; added-entity pairs are fetched on demand and cached. (Its "owner sets the key" clause is R-6.) |
| D-5 | Distance tables stay read-only; overrides arrive only through Import, except D-18. |
| D-7 | This is the second of two pushes; it has its own merge, review, approvals and deploy record. |
| D-16 | Super moves onto the shared cache; existing per-scenario data is adopted lazily and never rewritten. |
| D-18 | Unroutable pairs: the solve is blocked, the pairs are listed, and a small inline form lists ONLY those pairs, one input each; saved values are stored as overrides for that scenario. A deliberate exception to D-5. |
| D-19 | "Clear Overrides" (already shipped) also removes the D-18 entries, which re-blocks the solve for those pairs. |
| D-23 | Super's table stays import-only; D-18's form is the one exception and covers Super too (it writes Super's own `distanceOverrides`). |
| S-1 | `distanceMethod` is an optional input key, in no manifest `required[]`. |
| S-3 | The method reaches the solver as data through the override channel; `solve.py` is not edited (root rule 6). |
| S-4 | One `ResolvedSolveInput`, resolved once at enqueue (Codex CX-1); only `solveInputResolver.ts` calls `resolveOverlay`. |
| S-5 | The server stamps `details.distanceMethod` (and, for Road, `details.roadFetchedAt`); Compare and Solver details read the stamp. Super results stay unstamped (MUX-R1 L1). |
| S-6 | Super keeps its own options (Haversine, Circuity, Road). |
| S-7 | `delivery-teaching-us` has no distance method. |
| CX-1, CX-2 | Single resolution; DB-backed single-flight and per-user cooldown, no process-local flag. |

## 3. Overkill check (root rule 11)

**Is this overkill? No.** It is the least that bridges the owner's ask (a shared, fetch-once Road method that solves on the numbers it shows) to the current state (Textbook and Haversine only; Super's per-scenario cache). Simpler alternatives and why each fails to bridge the gap:

| Simpler alternative | Why it does not bridge the gap |
|---|---|
| Keep Super's per-scenario `roadDistances` blob and add the same blob to the six models | Refetches up to 5,200 pairs per student, and the owner explicitly rejected a per-scenario cache (D-16). |
| A process-local busy flag and an in-memory cooldown | Wrong with more than one `nos-api` process or after a restart; CX-2. One advisory lock and one two-column table are the smallest cross-process guard, and need no new service. |
| Fetch the whole matrix on first Road selection, inside the solve request | A solve request must never call a third party (a 120 s deadline inside a locked enqueue transaction); the explicit Fetch button is what makes the cost visible to the student. |
| Skip the unroutable form and only block | The owner chose the form (D-18); without it a student on a model with one island pair can never solve on Road. |
| A new error code for the cooldown and the size cap | A closed-union change is three places (TS union, OpenAPI enum, regenerated client). The existing five codes carry every case (§6.3), so none is added. |
| A plausibility filter on ORS values before caching | Cannot catch the plausible failure (a unit mix-up is a constant 1.609 factor inside any sane bound). The defence is the explicit `units: "mi"`, a typed response check, and the post-deploy ratio check (§12). |

The recommended approach has no alternative that is simpler, easier to execute and carries less technical debt while still meeting D-16 and D-18.

## 4. Decisions made in this spec (from the code; the owner may veto)

| ID | Decision and ground |
|---|---|
| RS-1 | **Required pairs for the six models are the full enumerated matrix** (all warehouses by all customers per leg, status-independent), the same enumeration `distanceMethod.ts` already builds (`legsFor`). The per-model "active" rules live in six separate prechecks (`buildActivePMedianIds` and others); copying them into the road check would fork the definition. Cost: an unroutable pair involving a closed warehouse or excluded customer still asks for a value or another method. Super keeps its existing status-aware rule (plant to non-inactive warehouse; non-inactive warehouse to non-excluded customer), because that is what its readiness panel already means. **Owner question Q-1.** |
| RS-2 | **Why Road needs its own precheck.** The existing completeness checks treat every base-by-base pair as covered by the textbook matrix (`precheck.ts`, "base<->base pairs are guaranteed covered"). A Road pair that is missing from the cache would therefore pass completeness and be solved on the textbook number: a silent mixed basis. Under Road the precheck instead reads the resolver's `missing` and `unroutable` lists. |
| RS-3 | **No new precheck or error code.** Road errors use the existing `completeness` precheck code and the existing five `RoadDistancesErrorCode` values (§6.3). |
| RS-4 | **A fetch that needs nothing succeeds without a key.** If every required pair is cached or overridden the endpoint answers 200 with zero counts before checking `ORS_API_KEY`, the lock or the cooldown. A scenario that is fully covered still solves when the key is later removed. |
| RS-5 | **Work cap per request** replaces CX-2(c)'s "3,500 added-entity pairs": a request fetches at most `ROAD_MAX_PAIRS_PER_FETCH = 6000` missing pairs and reports `remaining`. Reason: Super's own network can need 26,000 pairs (`SUPER_CAPS`: 20 × 50 + 50 × 500), all of them "added", so a 3,500 cap would make large Super networks unfetchable, while the base `p-median-us` network (5,200) must fit one request ("fetched once"). The abuse bound is the cap, the 120 s deadline, the lock and the cooldown. |
| RS-6 | **Source label "Entered override" is derived, not stored.** Under Road, a saved non-estimated override on a pair the cache records as unroutable is shown with source `entered`. No new key on any override row (that would touch five Zod schemas, five manifests, import/export and the unit migration). Under any other method the same row reads "Imported override". |
| RS-7 | **`road_fetch_attempt.user_id` references `users(id)` ON DELETE CASCADE** (the `watbot` precedent), so `deleteAccountData` needs no change. |
| RS-8 | **Capability, not model id.** A new optional manifest capability `supportsRoadDistances` (default false; true on the six and on `super-model`) gates the fetch endpoint, the resolver's Road branch and the studio Road panel. `distanceMethods` gains `"road"` on the six only; Super keeps its own method input. |
| RS-9 | **`reference-distances?method=road` is not added.** The 2026-12-28 spec generalised that endpoint, but MUX-10 shipped the method-driven tables through `GET /scenarios/{id}/distance-table`, which already carries base and added pairs. A Road matrix on a ModelInfo-scoped endpoint would need a cache-derived ETag for no consumer. It stays a 422 (today's `distanceMethodIntegration.test.ts:259`). |

## 5. Cache design

### 5.1 Tables (`lib/db/src/schema/`, both new, additive; nothing existing changes)

```ts
// road_distance_cache.ts
roadDistanceCacheTable = pgTable("road_distance_cache", {
  pairKey: varchar("pair_key").primaryKey(),
  miles: doublePrecision("miles"),                         // null = ORS found no route (unroutable)
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
// road_fetch_attempt.ts
roadFetchAttemptTable = pgTable("road_fetch_attempt", {
  userId: varchar("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
});
```

Both columns of time are `timestamptz` (`lib/db/CLAUDE.md`). The cache holds coordinates only and no user id, so `p-median-us` and `max-coverage-us` share rows for shared coordinates. Rows are inserted with `ON CONFLICT DO NOTHING`; the app never updates or deletes a row (immutability is what makes the overlay digest a true identity of the numbers used).

### 5.2 `pair_key`

`driving-hgv|<lat5(from)>,<lng5(from)>|<lat5(to)>,<lng5(to)>`, where `lat5(x) = x.toFixed(5)` with `-0.00000` normalised to `0.00000` (about one metre). Directional: `A|B` and `B|A` are different rows, matching an ORS matrix (sources to destinations). Two entities at the same rounded point share rows. One builder, `pairKey(a, b)` in `services/roadCache.ts`, is the only producer; legacy adoption (§10) and the fetcher both call it.

### 5.3 Reading

`lookupRoad(keys: string[])` reads `SELECT pair_key, miles, fetched_at FROM road_distance_cache WHERE pair_key = ANY($1)` in chunks of 5,000 keys and returns `Map<key, { miles: number | null; fetchedAt: Date }>`. The resolver passes it to `resolveOverlay` as the `RoadLookup`.

## 6. Fetch endpoint

### 6.1 Contract

`POST /scenarios/{scenarioId}/road-distances`, `operationId: fetchRoadDistances`, tag `scenarios`, no request body; it always answers JSON.

```yaml
RoadFetchResult:           # 200
  type: object
  required: [fetched, alreadyCached, unroutable, remaining]
  properties:
    fetched:       { type: integer, minimum: 0, description: Pairs newly stored with a distance by this call }
    alreadyCached: { type: integer, minimum: 0, description: Required pairs that were already cached (with a distance or as unroutable) when the call started }
    unroutable:    { type: integer, minimum: 0, description: Pairs this call stored as "no route" }
    remaining:     { type: integer, minimum: 0, description: Required pairs still not cached after the call (cap or deadline); call again to continue }
```

Errors reuse `RoadDistancesError` and the closed `RoadDistancesErrorCode` set (`openapi.yaml:2121`); no code is added.

| Status | Code | When |
|---|---|---|
| 401 | n/a | not signed in |
| 404 | n/a | not found or not owned (root rule 5, never 403) |
| 403 | n/a | model locked (`respondLocked`, as every scenario route) |
| 422 | n/a (plain `{ error }`, like `distance-table`) | the model's `capabilities.supportsRoadDistances` is false (`delivery-teaching-us`) |
| 503 | `road_distances_unavailable` | no `ORS_API_KEY`, and pairs need fetching |
| 429 | `road_distances_quota` | ORS 429/403, OR the per-user cooldown ("wait N seconds"; a `Retry-After` header carries N) |
| 502 | `road_distances_failed` | timeout, deadline before anything stored, HTTP error, or an unexpected response shape |
| 409 | `road_distances_busy` | another fetch holds the server-wide lock |
| 422 | `road_distances_unroutable` | **not returned by this endpoint any more** (a null pair is stored, not an error); the code stays in the closed set for Super's old endpoint until it is removed |

### 6.2 Algorithm

1. Load the owned scenario, else 404; `respondLocked`; capability check, else 422.
2. Validate the stored inputs; enumerate required pairs with coordinates (`enumerateRoadPairs`, §7.1); subtract pairs covered by saved non-estimated overrides; look up the cache. `required = enumerated − overridden`; `missing = required − cached`.
3. If `missing` is empty answer `{ fetched: 0, alreadyCached: required.length, unroutable: 0, remaining: 0 }` (RS-4).
4. No `ORS_API_KEY` => 503 `road_distances_unavailable`.
5. `withRoadFetchLock` (§6.4): `pg_try_advisory_lock` on a dedicated pooled connection; not acquired => 409 `road_distances_busy`.
6. Inside the lock, claim the cooldown (§6.5); refused => release the lock and answer 429 with the remaining seconds.
7. Take the first `ROAD_MAX_PAIRS_PER_FETCH` missing pairs (stable order), plan batches (§6.6), call ORS serially with the 120 s deadline (`ORS_DEADLINE_MS`). After each batch, insert its pairs (`ON CONFLICT DO NOTHING`) in one statement. A deadline or a failure after at least one stored batch ends the call with `200` and the counts so far (`remaining > 0`); a failure with nothing stored answers the typed error.
8. Release the lock in `finally`; answer the counts.

No ORS call happens inside any solve request or inside the enqueue transaction (a solve only reads the cache).

### 6.3 No new code

The cooldown and the work cap reuse `road_distances_quota` (429) with their own sentences; the studio shows `message`, never the code (`describeRoadError`, `SuperRoadDistancesDialog.tsx:9`).

### 6.4 Single-flight (CX-2)

```ts
// services/roadFetchGuard.ts
export const ROAD_FETCH_LOCK_KEY = 7_204_001;            // fixed bigint key; tests pass their own
export async function withRoadFetchLock<T>(fn: () => Promise<T>, key = ROAD_FETCH_LOCK_KEY): Promise<T> {
  const client = await pool.connect();                     // dedicated connection: session-level lock
  try {
    const { rows } = await client.query("select pg_try_advisory_lock($1) as ok", [key]);
    if (!rows[0].ok) throw new RoadDistancesError("road_distances_busy", BUSY);
    try { return await fn(); } finally { await client.query("select pg_advisory_unlock($1)", [key]); }
  } finally { client.release(); }
}
```

A holder that crashes drops its connection and so its lock. `runIfIdle` and its module-level `busy` flag (`orsClient.ts:90-98`) are deleted. Render's Postgres is a direct connection (no transaction pooler), which session-level advisory locks require; the plan's ROAD-1 test proves it with two independent pools and `pg_terminate_backend`.

### 6.5 Per-user cooldown

```sql
insert into road_fetch_attempt (user_id, started_at) values ($1, now())
on conflict (user_id) do update set started_at = now()
  where road_fetch_attempt.started_at < now() - interval '30 seconds'
returning started_at;
```

No row returned means the cooldown holds; the remaining seconds come from a second `select 30 - extract(epoch from now() - started_at)`. Atomic across processes, DB clock only. The constant is `ROAD_FETCH_COOLDOWN_SEC = 30`.

### 6.6 Batching and the ORS client (`services/orsClient.ts`)

- `ORS_MAX_PAIRS = 3500` stays the single batch-size constant (R-4c). A batch is `sources x destinations <= ORS_MAX_PAIRS`.
- **Planner.** `planMissingBatches(missing)` groups missing pairs by leg, then groups sources that share an identical missing destination set, then chunks each group's destinations so `|sources| x chunk <= ORS_MAX_PAIRS`. A new warehouse yields one batch of 1 x customers; the other warehouses yield one batch of N x 1 for a new customer. (The existing `planBatches(plants, warehouses, customers)` is Super-shaped and is replaced.)
- **URL.** `orsMatrixUrl() = (process.env.ORS_BASE_URL ?? "https://api.openrouteservice.org").replace(/\/+$/, "") + "/v2/matrix/driving-hgv"`, read per call. The value must parse as an `https:` URL (an `http:` URL is accepted only when `NODE_ENV !== "production"`, for a local stand-in); anything else is `road_distances_unavailable`. `ORS_MATRIX_URL` is removed.
- **Response handling.** Request `metrics: ["distance"], units: "mi"`. The body is checked with a small Zod schema: `distances` is an array of `sources.length` rows, each `destinations.length` entries of `number | null`. A `null` entry is stored as unroutable (no longer thrown); a non-finite or negative number, a wrong shape, HTTP 4xx/5xx other than 403/429, a timeout and an abort map to `road_distances_failed` exactly as today. The key never reaches a log, an error message or a test snapshot.
- The `UNVERIFIED` comment (`orsClient.ts:12-13`) stays until §12 passes, then is replaced with the verification date.

## 7. Resolution (the six models)

### 7.1 Enumeration with coordinates

`services/distanceMethod.ts` already enumerates legs of `Pt { id, lat, lng }` (`legsFor`). `enumerateRoadPairs(modelId, inputs)` returns `{ from: Pt; to: Pt; leg? }[]` from the same legs (one enumerator, so Haversine and Road cannot disagree on the pair set). Per model (counts measured in the 2026-12-28 spec §7.2):

| Model | Legs (from → to) | Base pairs |
|---|---|---|
| `p-median-us` | warehouses → customers | 5,200 |
| `max-coverage-us` | warehouses → customers | 5,200 |
| `p-median-brazil` | warehouses → regions | 625 |
| `two-echelon-gold-au` | mines → refineries; refineries → customers | 22 |
| `two-echelon-jade-us` | plants → warehouses; warehouses → customers | 2,600 |
| `transport-coal` | mines (`TRANSPORT_COAL_WAREHOUSES`) → stations | 60 |
| `super-model` | plants → non-inactive warehouses; non-inactive warehouses → non-excluded customers (RS-1) | n/a, up to 26,000 |

A test asserts for each of the six that the enumerated BASE set equals the key set of the model's `distances.json` (`costs.json` for transport-coal), as MUX-9 test (b) already does; Road reuses that test's enumeration.

### 7.2 Resolver output

`ResolvedOverlay` (`solver/pmedian.ts:27`) gains an optional road section; `DistanceMethod` gains `"road"`:

```ts
export type DistanceMethod = "textbook" | "haversine" | "road";
export interface ResolvedOverlay {
  method: DistanceMethod; pairs: ResolvedPair[]; digest: string;
  roadFetchedAt?: string;                 // road only: max(fetched_at) over the pairs in `pairs`, ISO
  missing?: PairRef[];                    // road only: required pairs not cached and not overridden
  unroutable?: PairRef[];                 // road only: required pairs cached as null and not overridden
}
```

`resolveOverlay(modelId, inputs, roadLookup?)` for Road: `pairs` = cached non-null pairs that are enumerated and not covered by a saved non-estimated override (saved rows win, as `withOverlay` already does); `missing` and `unroutable` as above, both net of saved overrides; `digest` over `pairs` only (existing `digestOf`, sorted). `solveInputResolver.resolveSolveInput` gains the lookup: it builds the keys, calls `lookupRoad`, and passes the map in. It stays the only caller of `resolveOverlay` (guard test unchanged). Its gate becomes: Textbook, or a method the manifest does not offer, resolves to `null` (today's rule); for `super-model`, `inputs.distanceMethod === "road"` and `supportsRoadDistances` resolve through §10.

### 7.3 Payload and precheck (MUX-9 overlay invariants hold)

- `buildPayload` is unchanged for the six: `withOverlay` lays `resolved.pairs` over `distanceOverrides` (`laneCostOverrides` for transport-coal); saved non-estimated rows win; `estimated: true` rows are dropped. Textbook payloads stay byte-identical (the MUX-9 golden test is the guard).
- `runNetworkEditsPrecheckForModel(modelId, inputs, resolved)` (`precheck.ts:1558`) gains a Road block run after the model's own precheck: if `resolved?.method === "road"`, append
  - `completeness`: "Road distances are missing for N pairs. Fetch road distances first." when `missing.length > 0`;
  - `completeness`: "No road route exists for N pairs (A to B, ...). Enter a distance for each below, or choose another method." when `unroutable.length > 0` (first five pairs named, then "and M more").
  Both counts come from the one resolution `enqueueScenarioSolve` already did (`jobRunner.ts:459-460`), so the precheck and the payload cannot disagree (MUX-R1 H1 stays true).
- The read-only `GET /scenarios/:id/precheck` resolves on its own (`routes/scenarios.ts:617`) and reports the same messages.

### 7.4 Snapshot, hash and cache key

`buildValidatedInputSnapshot` already stores `resolved` in full. `ResolvedOverlaySchema` (`jobRunner.ts:286`) gains `"road"` in its method enum and the optional `roadFetchedAt`, `missing`, `unroutable` (they are empty at enqueue, because a non-empty list blocks the solve). `overlayKey` appends `"|" + digest` as today, so a Road solve never shares a cache key with a Haversine or Textbook solve, and two Road solves differ exactly when their numbers differ. The overlay stays far below the 1 MB STOP measured in MUX-9 (the largest, `p-median-us`, is 5,200 pairs, about 311 KB). **Rolling deploy:** a snapshot with `method: "road"` read by the old build fails its Zod parse and the job is terminal-failed by recovery; therefore the deploy requires an empty `queued`/`running` set (§11).

### 7.5 Stamp, stale and snapshots

- **Stamp (S-5).** `jobRunner.ts:1913-1915` writes `details.distanceMethod = input.resolved?.method ?? "textbook"`; for `"road"` it also writes `details.roadFetchedAt = input.resolved.roadFetchedAt`. A cache hit republishes the stamp of the run it reuses. The studio's `distanceMethodOf(inputs, details)` reads it (`DISTANCE_METHOD_LABELS` and `asKey` gain `road`).
- **Staleness.** `distanceMethod` is in `inputs`, so choosing Road moves `inputsUpdatedAt` past `solvedAt`; `isStale` is timestamp-based (`routes/scenarios.ts:124-126`), so a solved scenario goes stale with no new code. **Fetching never changes `inputs`**, so it never stales a result; and because cache rows are immutable, a stored Road result can never be contradicted by a later fetch. Adding an entity changes `inputs` (stale) and makes its pairs missing (blocked until fetched).
- **Interplay with the overlay digest.** Two identical-input Road scenarios belonging to two students resolve the same digest and share one `result_cache` row; a student who has overridden an unroutable pair has different `inputs` and so a different hash.

### 7.6 Distance table (`GET /scenarios/{id}/distance-table`)

`method` enum gains `road`; `DistanceTableRow.source` enum gains `road` and `entered`; `DistanceTable` gains an optional `unroutable: { fromId, toId, leg? }[]` (present, possibly empty, for Road; omitted otherwise). For Road each enumerated pair is: saved non-estimated override => `override` (or `entered` when the cache records the pair as unroutable, RS-6); cached non-null => `road`; otherwise `distance: null` counted in `missing`. `buildDistanceTable` takes the same lookup map.

## 8. Studio

### 8.1 Road option

`DistanceMethodKey` becomes `"textbook" | "haversine" | "road"`; `DISTANCE_METHOD_LABELS.road = "Road (truck routes)"`. `DistanceMethodToggle` already renders whatever `capabilities.distanceMethods` lists (never `modelId`), so the Road segment appears on exactly the six models after the manifest flip. `SOURCE_LABELS` gains `road: "Road"` and `entered: "Entered override"`; `DistanceSource` (`entityCells.tsx:203`) already has "Road" and gains "Entered override". Solver details line (`output-map-distance-method`) shows "Road (truck routes), fetched <date>" from the stamp. Compare's "Distance method" row and its footer note need no logic change beyond the label.

### 8.2 Road panel

`RoadDistancesPanel` (new, `components/workspace/tabs/`) renders under the toggle on the four distance tabs when the method is Road. Props: `{ scenarioId, missing, unroutable, onFetched, readOnly }`. States, each its own sentence from `describeRoadError`, never a raw code:

| State | Content |
|---|---|
| idle, `missing > 0` | "N pairs need road distances." and the button **Fetch Road Distances** |
| confirming | the privacy sentence (below), **Send and Fetch**, **Cancel** (disabled while pending) |
| fetching | "Fetching road distances..." (Cancel disabled; the request cannot be aborted server-side) |
| partial | "Fetched N, M remaining. Fetch again to continue." (the button re-enabled; a cooldown refusal shows its own wait sentence) |
| unavailable | "Road distances are not set up on this server yet." (Textbook and Haversine stay usable) |
| quota / busy / failed | the server's `message` |
| complete | nothing (the table shows Source "Road") |
| history view | the fetch button disabled with `READ_ONLY_TITLE` |

Privacy sentence (one, in the dialog, `data-testid="road-privacy"`): "This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv) road distances. Names and demand are not sent." Only the uncached pairs' coordinates are sent; the base network is public dataset data and a student-added entity is the student's own point.

### 8.3 Unroutable form (D-18)

`UnroutablePairsForm`, inside the panel, shown only when `unroutable.length > 0`. It lists ONLY those pairs: From and To (city name, id as the quiet second line), and one input each labelled "Distance from <from> to <to> (<unit>)" in the student's display unit, converted with `UnitApi.fromDisplay` (never hand-rolled; model canonical unit is miles). Each value must be a positive number; empty, zero and negative values show a message under the field and keep **Save** disabled. Save writes ONE ordinary scenario update (`updateInputsField` autosave path) that appends one `distanceOverrides` row per pair (`laneCostOverrides` with `cost` for transport-coal; Super's `distanceOverrides` with `miles`), so ownership is the existing one and no endpoint is added. The Distances table has no input (`getAllByRole("textbox")` is empty inside the grid). "Clear Overrides" removes these rows and re-blocks the solve.

## 9. Per-model Road surface

| Model | Surface | Overlay channel | Notes |
|---|---|---|---|
| `p-median-us`, `max-coverage-us`, `p-median-brazil` | `DistancesTab` | `distanceOverrides.distance` | Brazil is the smallest base network that exercises many pairs (625) |
| `two-echelon-gold-au` | `LegDistancesTab` | `distanceOverrides` with `leg` | 22 pairs: the smallest verification target (§12) |
| `two-echelon-jade-us` | `JadeDistancesTab` | `distanceOverrides` with `leg` | 2,600 pairs, two legs |
| `transport-coal` | `LaneCostsTab` | `laneCostOverrides.cost` | a lane cost is a distance in miles |
| `super-model` | `SuperDistancesTab` | `roadPairs` in the payload, built from `resolved.pairs` | own method segment unchanged; Fetch uses the generic endpoint (§10) |
| `delivery-teaching-us` | none | none | S-7 |

## 10. Super onto the shared cache (D-16)

- **Resolution.** `resolveSolveInput` for `super-model` with `inputs.distanceMethod === "road"` enumerates its required pairs (RS-1 rule, minus pairs in Super's own `distanceOverrides`), looks them up, and returns `resolved { method: "road", pairs, digest, roadFetchedAt, missing, unroutable }`. `buildPayload` (`pmedian.ts:246-247`) sends `roadPairs: resolved.pairs.map(p => ({ fromId, toId, miles: p.distance }))`; Python's `merge_inputs.py:1095-1105` is unchanged (overrides win, then `roadPairs`, then Haversine). **If `resolved` is null with method Road** (a snapshot queued by the old build), `buildPayload` falls back to `validRoadPairs(inputs)`, which is what the old build sent, so such a recovery is byte-identical to before.
- **Precheck.** `precheckSuperInputs(v, resolved)` replaces `missingRequiredRoadPairs` (`precheckSuper.ts:23-25`) by the resolver's `missing`/`unroutable`, with the same messages as §7.3. Because `precheckSuperInputs` is the readiness panel's source, the panel and the solve agree.
- **Legacy adoption, lazily, never rewriting.** When Super's lookup finds required pairs missing, any of them present in the legacy `inputs.roadDistances.pairs` whose coordinates still match (`validRoadPairs`, `superRoad.ts:7`) are inserted into the cache with the legacy `fetchedAt` (`ON CONFLICT DO NOTHING`) and treated as found. The blob is never modified or deleted; new fetches stop writing it; `roadDistancesSchema` stays optional (`superInputs.ts:33-39,59`); a replace-import no longer needs `roadDistances: "clear"` (`routes/superNetwork.ts:54`), because a moved point simply misses the coordinate-keyed cache. Adoption writes only cache rows, so no user row changes. It runs inside any resolve (including the read-only precheck GET); it is idempotent and carries no per-user data.
- **Endpoint.** The studio's `SuperRoadDistancesDialog` switches to `useFetchRoadDistances` (the generic hook); the Super-only `POST /scenarios/{id}/network/road-distances` (`routes/superNetwork.ts:79`, `openapi.yaml:551-620`, `fetchScenarioRoadDistances`) is then deleted in the same commit with Orval regenerated (consumers before producers). `RoadDistancesErrorCode` keeps all five values (the closed set is a public contract and `road_distances_unroutable` stays documented as unused by the generic endpoint).
- **Existing results.** A Super result computed from the old blob stays valid and is not marked stale (inputs unchanged); its next identical solve has a different cache key (it now carries an overlay digest) and recomputes.
- **Runbook (read-only checks before the PR merge, run by the owner or an approved session; the plan does not run them):**
  ```sql
  SELECT count(*) AS super_scenarios,
         count(*) FILTER (WHERE inputs ? 'roadDistances') AS with_road_data,
         count(*) FILTER (WHERE inputs->>'distanceMethod' = 'road') AS using_road,
         coalesce(sum(jsonb_array_length(inputs->'roadDistances'->'pairs')), 0) AS stored_pairs
  FROM scenarios WHERE model_id = 'super-model';
  SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;
  ```
  The first says how many students are affected; the second must return no rows. The first query's probes were checked against the code: `roadDistances` is the real key (`superInputs.ts:59`) and `distanceMethod` the real Super field (`:46`).

## 11. Deploy prerequisites

1. **Schema push before the deploy** (`docs/ops/schema-push-before-deploy.md`; the range touches `lib/db/src/schema/`). Two NEW tables and one FK to `users`; no existing table changes, so the PWR outage class (a `select()` enumerating a missing column) cannot occur, but the push is still mandatory first. Use the runbook's additive alternative (dump DDL from a local `nos_dev` that `drizzle-kit push` built, strip psql meta-commands and `SET transaction_timeout`, dry-run on a scratch database, apply with `render psql`, compare object/column/index/FK counts). It happens BEFORE the PR merge, because the merge deploys `nos-api` (the webhook has fired on every push since 2026-12-24).
2. **Empty solve queue** at the moment of the merge (`SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;` returns no rows), because the snapshot shape gains a method value the old build cannot parse (§7.4). `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` hash `solve.py`, `cbc_termination.py`, `resultEnvelope.ts` and `solverProcessMessage.ts` (`jobRunner.ts:84-110`); this bundle edits none of them, and the MUX-9 pin test stays green.
3. **`ORS_API_KEY`** is set on `nos-api` (R-6) and applies when the deploy restarts the service. `ORS_BASE_URL` stays unset (default). `render.yaml` gets a comment only; `deploy:preflight` should report no new env var.
4. **Approvals** are separate and in order: push the branch and open the PR (no approval needed for a branch), CI green, then the merge-to-main approval (the merge is the deploy); the post-deploy verification (§12) needs its own owner action.

## 12. Post-deploy production verification (R-4)

The agent never logs in to production and never writes to the production database. The owner runs the UI steps on a throwaway scenario; the agent does read-only checks with the owner's consent (render-ops).

| Step | Who | What | Pass |
|---|---|---|---|
| V1 | agent | `GET /api/healthz` 200; `GET /api/models` lists `distanceMethods` with `road` and `supportsRoadDistances` on the six, and `supportsRoadDistances` on `super-model`; `/network/road-distances` answers 404. | all true |
| V2 | owner | Create a throwaway `two-echelon-gold-au` scenario (22 pairs); choose Road; **Fetch Road Distances**. This is the smallest request and verifies the path, the auth header, the response shape and `units: "mi"`. | panel reports "Fetched N" with no error; Source column reads "Road" |
| V3 | agent (read-only SQL) | `SELECT count(*), count(*) FILTER (WHERE miles IS NULL), min(fetched_at), max(fetched_at) FROM road_distance_cache;` plus the unit ratio query below. | count = 22 less any unroutable; ratio check passes |
| V4 | owner | Throwaway `p-median-brazil` (625 pairs, one batch); fetch; solve on Road; compare to Haversine on a duplicate. | Road objective is above the Haversine one by a factor between 1.1 and 1.7 |
| V5 | owner | Throwaway `p-median-us`: its first batch is 26 x 134 = 3,484 routes, the largest this bundle sends. This is the only step that tests the 3,500 limit. | fetch completes (two requests) |
| V6 | agent | Render logs for `nos-api` around the fetch times: no ORS key or response body (expected: none logged). | clean |

**Unit and plausibility ratio (V3, read-only):** road miles over great-circle miles per cached pair should sit between about 1.0 and 1.6 for most US pairs:
```sql
WITH p AS (
  SELECT miles, split_part(pair_key,'|',2) a, split_part(pair_key,'|',3) b FROM road_distance_cache WHERE miles > 0
), c AS (
  SELECT miles,
    split_part(a,',',1)::float AS la1, split_part(a,',',2)::float AS lo1,
    split_part(b,',',1)::float AS la2, split_part(b,',',2)::float AS lo2 FROM p)
SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY miles / nullif(3959*2*asin(sqrt(
  power(sin(radians(la2-la1)/2),2)+cos(radians(la1))*cos(radians(la2))*power(sin(radians(lo2-lo1)/2),2))),0)) AS median_ratio
FROM c;
```
A median near 1.6 more than expected (or near 0.62) means a km/mi mix-up.

**Decision table.**

| Observation | Action |
|---|---|
| V2 returns 502 "failed (HTTP 404)" or "(HTTP 401/403)" | path or header wrong; kill switch (below), fix `orsClient.ts` on a new branch |
| V2 returns 429 quota at once | the key is on a plan with no matrix quota; kill switch; owner checks the ORS account |
| V5 returns 502 HTTP 400/413 | the hosted limit is below 3,484; lower `ORS_MAX_PAIRS` (one constant), new branch, new PR; V2 to V4 results are unaffected |
| V3 ratio wrong | kill switch, then delete the rows the verification wrote (below) |

**Rollback path.**
1. **Kill switch (seconds to minutes):** the owner removes `ORS_API_KEY` from `nos-api` (a live env change that restarts the service). Fetch answers 503; Textbook and Haversine are untouched; already-cached Road solves still work (RS-4).
2. **Bad cached values:** the cache is immutable by design, so a poisoned row set is removed by owner-approved SQL scoped to the verification window, never a table-wide delete: `DELETE FROM road_distance_cache WHERE fetched_at >= '<V2 start>' AND fetched_at <= '<V5 end>';`. Results already solved on those numbers stay as stored; affected students re-solve.
3. **Code rollback:** revert the PR merge on GitHub (a revert PR, which deploys). The two tables are additive and are left in place (an empty table costs nothing and the old build ignores it). Super scenarios fetched after the deploy have no legacy blob, so after a revert their Road readiness shows missing pairs until refetched; scenarios fetched before keep the blob untouched.

## 13. Registration points

No new model, so most of the 18 points do not apply. The ones that do: (1) manifests gain `capabilities.distanceMethods: [..., "road"]` (six) and `supportsRoadDistances` (seven); (3) each model's Zod `distanceMethod` enum gains `"road"` (the six); (6) `buildPayload` for Super; (7) `openapi.yaml`: one operation, one schema, three enum extensions, one optional field, one capability, one deleted operation, Orval regenerated in the same commit; (13) precheck (§7.3). `lib/dataset-schema/src/index.ts:309` (`distanceMethods` enum) and `:285` (`supportsReferenceDistances` pattern) gain the new values; `INPUT_FIELD_LABELS` needs no new key. `modelIdSetEquality.test.ts` and `registration.test.ts` stay green.

## 14. Risks

1. **R-4 unknowns** (path, header, 3,500 limit, units) are verified only after deploy (§12). Mitigations: typed errors, one batch constant, a kill switch, the smallest request first, and no ORS call anywhere on the solve path.
2. **Shared quota exhaustion.** One student can burn the hosted daily quota for everyone (one request per batch, 30 s cooldown). The levers are the work cap, the cooldown and the kill switch; a per-user daily cap is not built (YAGNI). V2 to V5 record the first real quota numbers.
3. **Unroutable pairs** in Brazil's north or Australian islands force D-18 entries (Q-1 widens this to closed facilities for the six models).
4. **Cache poisoning.** The table is immutable and shared; a wrong value lives until an owner-approved delete (§12).
5. **Snapshot shape change** needs an empty queue at the merge (§11).
6. **Adoption writes inside a read-only GET** (idempotent cache-only rows, no per-user data).
7. **Large Super networks** need several fetch clicks (RS-5), each separated by the 30 s cooldown.
8. **e2e coupling:** Super's `super-road-*` ids live in `e2e/super-model.spec.ts:363-388`; the plan rewrites that spec in the Super task (sibling-spec rule).

## 15. Owner questions

None blocks writing the plan; Q-1 changes one rule if vetoed.

| ID | Question | Default built |
|---|---|---|
| Q-1 | For the six models, should Road require pairs for closed (inactive/excluded) facilities too (RS-1)? | Yes: full matrix, status-independent (simple, one enumerator). The alternative is a status-aware subset per model, which duplicates six prechecks' active rules. |

## Appendix A. Corrected pointers (every pointer in the 2026-12-28 Push 2 text, checked on `18054c07`)

| Old pointer (2026-12-28) | Now | Note |
|---|---|---|
| `orsClient.ts:14-15` URL, `ORS_MAX_PAIRS` | `:14-15` (comment `:12-13`) | unchanged |
| `orsClient.ts:92-100` `runIfIdle` | `:90-98` (`busy` `:90`, fn `:92-98`) | to be deleted |
| `openapi.yaml:2081` `RoadDistancesErrorCode` | `:2121` | |
| `openapi.yaml:511` `fetchScenarioRoadDistances` | path `:551`, operationId `:553` | to be deleted |
| `openapi.yaml:78` `getReferenceDistances` | path `:78`, operationId `:80` | |
| `openapi.yaml:2299` capabilities | `:2319` (`distanceMethods` `:2347`, enum `[textbook, haversine]`) | |
| `openapi.yaml` distance-table | `:418` path, schemas `DistanceTableRow` `:2412`, `DistanceTable` `:2430` | new since MUX-9 |
| `jobRunner.ts:225,252` hashes | `computeInputsHash` `:235`, `computeInputsHashV2` `:262` | `overlayKey` `:231` |
| `jobRunner.ts:266` snapshot | `buildValidatedInputSnapshot` `:276`; `ResolvedOverlaySchema` `:286`; `reconstructInputFromSnapshot` `:306` | |
| `jobRunner.ts:~305` enqueue | `enqueueSolveJob` `:364`; `enqueueScenarioSolve` `:412`; resolve + precheck `:459-460` | |
| `jobRunner.ts:1733-1783` cache hit | `runJob` `:1738`; cache lookup `:1760-1766`; stamp `:1909-1915` | |
| `jobRunner.ts:82-108` identities | `RECOVERY_CONTRACT_IDENTITY` `:84`, `SOLVER_CONTRACT_IDENTITY` `:105` | |
| `resultEnvelope.ts:135` | `:135` (also `:329,:409`) | unchanged |
| `routes/scenarios.ts:121-123` `isStale` | `:124-126` | |
| `routes/scenarios.ts` precheck GET / distance-table | `:596-621` / `:624-639` | new since MUX-9/R1 |
| `routes/watbot.ts:415-437` | `summarizeScenario` from `:415` | unchanged |
| `superInputs.ts:46,95` | `:46,:95` | unchanged |
| `superInputs.ts:33-39` blob schema | `:33-39` (field `:59`) | unchanged |
| `superRoad.ts` | `validRoadPairs` `:7`, `missingRequiredRoadPairs` `:19` | |
| `precheck.ts` registration point | `runNetworkEditsPrecheckForModel` `:1558`; `withResolvedOverlay` `:1540`; Super branch `:1585` | new `resolved` param since MUX-R1 |
| `precheckSuper.ts` road check | `:23-25` | |
| `solver/pmedian.ts` Super `roadPairs` | `:246-247`; `ResolvedOverlay` `:27`; `withOverlay` `:33` | |
| `routes/superNetwork.ts` road handler | `:79-` (replace-import clears at `:54`) | |
| `SuperRoadDistancesDialog.tsx:9-13` | `:9-13` | unchanged |
| `render.yaml:64-67` | comment `:64-66`, key `:67`, `sync` `:68` | |
| `CompareTab.tsx:112` `compareEligibility` | `:114` | |
| `DistanceMethodToggle.tsx` (MUX-10 plan: `components/workspace/tabs/`) | same path; options from `capabilities.distanceMethods` | |
| `SuperDistancesTab.tsx:34-91` `MethodSegments` | `:28-90` | |
| `Workspace.tsx` Super road | import `:95`, `onFetchRoad` `:4045`, `:4903`, dialog `:5002`; `distanceMethodProps` `:2211` | |
| `autoDistance.ts:78`, `:563` | unchanged | |
| `lib/db/src/schema/` | no `road_*` file yet; `index.ts` exports six files | |
| MUX-11 "Super-only operation still exists in this commit" | now ROAD-3 removes it | slice change |

## Appendix B. Differences from the 2026-12-28 Push 2 design

1. Ratified R-3 (`ORS_BASE_URL`) and R-4 (post-deploy verification replaces "verified against a fake only plus MUX-19 Step 3").
2. Slicing: the single MUX-11 splits into ROAD-1 (cache and fetch, no consumer) and ROAD-2 (Road resolution for the six, capability not yet advertised), so each commit is green and reviewable; Super's move is ROAD-3; the studio and the capability flip are ROAD-4.
3. RS-5 replaces the 3,500 added-pair cap with a 6,000-pair work cap per request.
4. RS-9: no `reference-distances?method=road`.
5. RS-7: `road_fetch_attempt` carries the `users` FK with cascade.
6. The cooldown and size refusals are 429 `road_distances_quota`, not a new code.
7. `road_distances_unroutable` is no longer thrown by the fetcher (a null pair is stored).
