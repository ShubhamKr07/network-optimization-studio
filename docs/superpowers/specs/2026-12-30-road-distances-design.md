# Road distances (MUX Push 2, refreshed) — design

**Date:** 2026-12-30. **Bundle id:** ROAD. **Status:** spec for Codex review, then owner Lavish review; the plan is `docs/superpowers/plans/2026-12-30-road-distances.md`.
**Base:** `main` at `18054c07` (MUX Push 1, MMO and MQF are live). File:line pointers below were read on that commit; re-run `rg -n` at task time because lines drift. Appendix A lists every pointer from the 2026-12-28 spec and plan that moved.
**Supersedes:** the Push 2 design in `docs/superpowers/specs/2026-12-28-map-tables-ux-design.md` (D-4, D-16, D-18, §7.4, §7.4b, §7.4c) and `docs/superpowers/plans/2026-12-28-map-tables-ux.md` (MUX-11, MUX-12, MUX-19, P7–P12). Those texts stay as history; where this spec differs, this spec wins and the difference is listed in Appendix B.

## 1. Goal and scope

A student chooses **Road** as the distance method on any of the six distance models, fetches truck road distances once from OpenRouteService (ORS), and solves on them. Road distances are cached on the server in one table shared by every student, so a base network is fetched once for the whole class. Super's Road moves onto the same table. A pair ORS cannot route blocks the solve and is entered by hand in a small inline form (D-18).

In scope (R-2): the shared cache and fetch endpoint (old MUX-11), the Road option, panel and unroutable form in the studio plus Super's move and the removal of its own endpoint (old MUX-12), and the QA and process work (old MUX-19, P7–P12), plus the post-deploy production verification that R-4 makes necessary.

Also in scope (owner, Lavish review): Run Optimizer on Road fetches the missing required pairs first (R-11) and an admin road-quota metric (R-12).

Out of scope: the 11 open P3s (they stay in `docs/superpowers/plans/2026-12-28-phase-later-p3-road.md`), any `solve.py` edit, a self-hosted engine, offline precompute, other ORS profiles, and `delivery-teaching-us` (S-7, excluded from every distance method).

## 2. Owner decisions

### 2.1 This round (2026-12-30, binding)

| ID | Decision |
|---|---|
| R-1 | **Option C.** Hosted OpenRouteService API only: no self-hosted engine, no offline precompute. Profile `driving-hgv` everywhere. |
| R-2 | **Scope:** road distances only (MUX-11, MUX-12, MUX-19, D-18, Super onto the shared cache). The 11 P3s stay in the backlog stub. |
| R-3 | **Configurable base URL.** Env `ORS_BASE_URL`, default `https://api.heigit.org/openrouteservice` (the former `api.openrouteservice.org` was removed 2026-11-24 and answers 410). Documented in `render.yaml` as a comment; no value change. |
| R-4 | **No local live probe; verified post-deploy.** The ORS path (`/v2/matrix/driving-hgv` under the base above), the `Authorization` header carrying the key, and a 3,484-route request were VERIFIED live on 2026-12-31. Therefore: (a) the client stays defensive (typed errors 503/429/502/422/409), (b) the plan has an explicit post-deploy verification task with an owner-run throwaway scenario, read-only result checks and a rollback path, (c) the batch limit is one constant (`ORS_MAX_PAIRS`). |
| R-5 | **Process:** full Codex adversarial review of the plan, then owner Lavish review, then agent-team execution (pre-created locked worktrees, no `isolation`), real-browser QA (qa-sdet, fable reviewer), merge stop, whole-branch review, PR plus CI, PR-merge stop. Code reaches `main` only through a pull request (root CLAUDE.md, Branch discipline step 6). |
| R-6 | The owner has set `ORS_API_KEY` on `nos-api`; it takes effect on the next deploy. |
| R-7 | **Production warm-up.** Right after the deploy, as part of ROAD-V, the lead and owner fetch road distances once for each of the six models' BASE networks (13,707 base pairs: 5,200 + 5,200 + 625 + 22 + 2,600 + 60; `p-median-us` and `max-coverage-us` may share coordinates). This doubles as the live check of the path, the auth header and the per-request pair limit. Results are inspected read-only by EXACT `pair_key` sets (§12). Any base pair with no route is reported to the owner BEFORE students are told Road exists. If the warm-up finds unroutable base pairs, the fix is a shared base-pair override (not per-scenario): contingent task ROAD-C, built only if the warm-up finds one. |
| R-8 | **Quota.** Read by the owner from the hosted ORS dashboard on 2026-12-30 (VERIFIED, source "owner dashboard, 2026-12-30"): **Matrix V2 = 500 requests/day and 40 requests/minute** (the repo's earlier figures are confirmed). Directions V2 (2000/40) and Snap V2 (2000/100) are shown for context and are not used. **Max pairs per request is not on the dashboard; a 3,484-route request was accepted on 2026-12-31, so the 3,500 constant stands.** The 40/minute limit cannot be reached by one fetch (serial batches, at most 9 requests for a full Super network, 30 s cooldown between fetches). Whether to add a per-user daily cap was Q-2, answered no (R-10). Size estimate: a Super network at its caps (20 plants, 50 warehouses, 500 customers) is 1 batch (20 x 50) plus ceil(500 / floor(3500 / 50)) = 8 batches = 9 requests per full fetch, so about 55 full Super fetches per day at 500/day. |
| R-9 | **Q-1 answered (2026-12-30): B, the active network only.** Road requires pairs only for the active network each model's solver actually uses, honouring the per-model statuses and exclusions of RS-1. The full-matrix default and the "A first" recommendation are removed. Each model's EXISTING active-set helper is reused (one shared function per model, no copies); transport-coal gets one new helper that both the road requirement and its test call (RS-1). The R-7 warm-up still fetches the FULL base networks, so later status changes rarely need another fetch (§6.2). |
| R-10 | **Q-2 answered (2026-12-30): (b), no per-user daily cap for now.** The abuse bound is the 6,000-pair work cap, the 30 s cooldown, the server-wide lock and the kill switch. Revisit trigger (§14): a quota 429 (`road_distances_quota` from ORS) seen in production, or more than 50% of the daily Matrix quota (250 of 500 requests) used in one day. |
| R-11 | **Owner (Lavish review, 2026-12-30), verbatim:** "If a route cannot be found for a pair, signal it to the student right when he is trying to fetch the distance in the distances tab. In case the student has added new entities or directly hits solve, auto-compute the distances if the distances tab has the type set to 'Road' and then block the solve to then ask the student to fill out the missing distances between any entities." Designed in §8.4: the fetch result lists unroutable required pairs at once, and Run Optimizer on Road fetches the missing required pairs first (client-orchestrated; no solve or job ever calls ORS). |
| R-12 | **Owner:** "Add a metric to track this [quota exhaustion risk] in the admin console." An append-only `road_fetch_log` written by the fetch route (in ROAD-1's single schema push) and a road-quota panel on the existing owner-only admin dashboard (§17, ROAD-5). |
| R-13 | **Owner, review finding M2 (2026-12-31): "Accept as built".** Run Optimizer on Road fetches missing pairs (sending coordinates to OpenRouteService) without a separate privacy step; the privacy sentence stays only in the Fetch Road Distances panel and the Super dialog. No code change. |
| R-14 | **Routing points (owner, 2026-12-31).** The R-7 warm-up stored 41 built-in pairs as "no route" because two coordinates sit off-road beyond ORS's snap radius: p-median-us / max-coverage-us customer C37 "Columbia, SC" (34.04, -80.89; 26 pairs each model, shared keys) and the transport-coal WY mine "Rock Springs, WY" (41.56, -110.27; 15 pairs). A ROUTING COORDINATE is used ONLY for the road lookup (pair_key and the ORS request): C37 -> (34.0007, -81.0348), WY -> (41.5875, -109.2029). Markers, Haversine, Circuity, Textbook and `dataset/version.json` are unchanged. One table and one helper, `routingPt` in `services/roadPairKey.ts`, keyed by the original coordinate as `pairKey` rounds it (5 dp), applied in `enumerateRoadPairs` and `requiredRoadPairs`, the two producers every fetch, resolve, precheck, distance-table and expected-key path reads. The remapped pairs get new keys (26 + 15 = 41 to fetch); the old immutable null rows are simply no longer referenced and are never edited or deleted. |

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
| RS-1 | **Required pairs are the active network, per model (R-9).** `enumerateRoadPairs` (§7.1) still lists the full matrix (it defines what a fetch MAY pull and what the warm-up pulls); the REQUIRED set, the one precheck, the overlay and the unroutable form use, is that matrix restricted to the pairs whose BOTH ends the solver can use, computed by one function per model that calls the model's existing active-set helper (`services/activeNetwork.ts`, §7.1). `forced_open` counts as usable everywhere. A pair involving a closed warehouse or an excluded customer is neither required nor reported, so an unroutable pair there cannot block a solve (Codex CX-R3 resolved). Super keeps its own status-aware rule (RS-1 for Super is §10). |
| RS-2 | **Why Road needs its own precheck.** The existing completeness checks treat every base-by-base pair as covered by the textbook matrix (`precheck.ts`, "base<->base pairs are guaranteed covered"). A Road pair that is missing from the cache would therefore pass completeness and be solved on the textbook number: a silent mixed basis. Under Road the precheck instead reads the resolver's `missing` and `unroutable` lists. |
| RS-3 | **No new precheck or error code.** Road errors use the existing `completeness` precheck code and the existing five `RoadDistancesErrorCode` values (§6.3). |
| RS-4 | **A fetch that needs nothing succeeds without a key.** If every required pair is cached or overridden the endpoint answers 200 with zero counts before checking `ORS_API_KEY`, the lock or the cooldown. A scenario that is fully covered still solves when the key is later removed. |
| RS-5 | **Work cap per request** replaces CX-2(c)'s "3,500 added-entity pairs": a request fetches at most `ROAD_MAX_PAIRS_PER_FETCH = 6000` missing pairs and reports `remaining`. Reason: Super's own network can need 26,000 pairs (`SUPER_CAPS`: 20 × 50 + 50 × 500), all of them "added", so a 3,500 cap would make large Super networks unfetchable, while the base `p-median-us` network (5,200) must fit one request ("fetched once"). The abuse bound is the cap, the 120 s deadline, the lock and the cooldown. |
| RS-6 | **Source label "Entered override" is derived, not stored.** Under Road, a saved non-estimated override on a pair the cache records as unroutable is shown with source `entered`. No new key on any override row (that would touch five Zod schemas, five manifests, import/export and the unit migration). Under any other method the same row reads "Imported override". |
| RS-7 | **`road_fetch_attempt.user_id` references `users(id)` ON DELETE CASCADE** (the `watbot` precedent), so `deleteAccountData` needs no change. **`road_fetch_log.user_id` is nullable with ON DELETE SET NULL** (a deliberate difference from the cascade the owner's note suggested): the log is the evidence of hosted-quota use, so deleting a student's account must not erase the requests they spent; SET NULL keeps the day totals and drops the link to the person. |
| RS-8 | **Capability, not model id; and it is the API/Studio handshake (Codex CX-R5).** A new optional manifest capability `supportsRoadDistances` (default false; true on the six and on `super-model`) gates the fetch endpoint, the resolver's Road branch, `?method=road` on the distance table, and the studio Road option and panel. **`capabilities.distanceMethods` is NOT changed** (it stays `["textbook","haversine"]` on the six, and the OpenAPI/dataset-schema enum for it is not widened). The Studio computes its toggle options as `distanceMethods` plus `"road"` only when `supportsRoadDistances` is true, and it reads both from `GET /api/models` (`useListModels`, `Workspace.tsx:1593`), the live API. Consequences, both skews safe: a NEW Studio against an OLD API sees no `supportsRoadDistances` and shows no Road; an OLD Studio against a NEW API never sees Road in `distanceMethods` and shows none (an old Studio would otherwise render an unknown option with no label and no panel). So the two services can deploy in either order, or one without the other, with no user-visible mismatch and no gate to remember. Super keeps its own segment list. |
| RS-9 | **`reference-distances?method=road` is not added.** The 2026-12-28 spec generalised that endpoint, but MUX-10 shipped the method-driven tables through `GET /scenarios/{id}/distance-table`, which already carries base and added pairs. A Road matrix on a ModelInfo-scoped endpoint would need a cache-derived ETag for no consumer. It stays a 422 (today's `distanceMethodIntegration.test.ts:259`). |
| RS-10 | **D-18 write shapes follow each model's LIVE override contract (Codex CX-R1, verified).** `two-echelon-gold-au` has ONE flat array `{ fromId, toId, distance }` and no `leg` field: `twoEchelon.ts:57-69` says the leg is inferred from the disjoint mine/refinery/customer id spaces, and `merge_inputs.py` rejects anything else. `two-echelon-jade-us` rows carry an explicit `leg` (`jadeInputs.ts:35-38,142`). The matrix models take `{ fromId, toId, distance }`; transport-coal takes `laneCostOverrides` `{ fromId, toId, cost }`; Super takes `{ fromId, toId, miles }`. Only JADE writes `leg`. (The resolver's `ResolvedPair` still carries `leg` internally for both two-echelon models; that is the overlay, not the stored override.) An end-to-end test per shape proves a real write clears the block (ROAD-2 test h, ROAD-3 test d). |
| RS-11 | **Expected-key sets, not global counts, for every production check (Codex CX-R4).** A read-only script `artifacts/api-server/src/scripts/roadExpectedKeys.ts` prints the exact expected `pair_key` set (and the planned ORS request count) for a model's base network or for a scenario, from the same `enumerateRoadPairs` and `pairKey` the app uses. Verification and rollback queries are `WHERE pair_key = ANY(<that set>)` and nothing else (§12). |

## 5. Cache design

### 5.1 Tables (`lib/db/src/schema/`, three new, additive; nothing existing changes)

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

```ts
// road_fetch_log.ts  (R-12; append-only, written by the fetch route, read by the admin panel only)
roadFetchLogTable = pgTable("road_fetch_log", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),   // nullable
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  requests: integer("requests").notNull(),        // ORS HTTP requests actually sent by this call (0 for our own refusals)
  pairs: integer("pairs").notNull(),              // pairs newly stored with a distance
  unroutable: integer("unroutable").notNull(),    // pairs newly stored as "no route"
  outcome: varchar("outcome").notNull(),          // ok | partial | quota | failed | cooldown | busy (a Zod enum in code)
});
// index: (started_at)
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
  required: [fetched, alreadyCached, unroutable, remaining, unroutablePairs]
  properties:
    fetched:       { type: integer, minimum: 0, description: Pairs newly stored with a distance by this call (blocking and non-blocking) }
    alreadyCached: { type: integer, minimum: 0, description: Required pairs that were already cached (with a distance or as unroutable) when the call started }
    unroutable:    { type: integer, minimum: 0, description: Pairs this call stored as "no route" }
    remaining:     { type: integer, minimum: 0, description: Required (blocking) pairs still not cached after the call (cap or deadline); call again to continue }
    unroutablePairs: { type: array, items: { $ref: RoadPairRef }, description: EVERY required pair that is cached as "no route" and not covered by a saved override (not only this call's), so the studio can open the entry form at once (R-11) }
RoadPairRef: { type: object, required: [fromId, toId], properties: { fromId: string, toId: string, leg: string (optional, JADE only; the two-echelon legs) } }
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
2. Validate the stored inputs; compute `required` = the active-network pairs (§7.1) minus pairs covered by saved non-estimated overrides; look up the cache; `missing = required − cached` (the BLOCKING set).
3. If `missing` is empty answer `{ fetched: 0, alreadyCached: required.length, unroutable: 0, remaining: 0, unroutablePairs }` (RS-4); `unroutablePairs` may be non-empty here, which is exactly what Run needs to decide (§8.4). A fetch is triggered only by a blocking need.
4. No `ORS_API_KEY` => 503 `road_distances_unavailable`.
5. `withRoadFetchLock` (§6.4): `pg_try_advisory_lock` on a dedicated pooled connection; not acquired => 409 `road_distances_busy`.
6. Inside the lock, claim the cooldown (§6.5); refused => release the lock and answer 429 with the remaining seconds.
7. **Fetch scope:** because a blocking need exists, the call fetches `missing` FIRST and then the rest of the model's enumerated matrix that is not yet cached (non-blocking pairs of closed or excluded facilities), in that order, up to `ROAD_MAX_PAIRS_PER_FETCH` pairs total (stable order). Pulling the rest while a request is being made is deliberate: after the first fetch of a base network the whole matrix is cached, so a later status change (reopening a warehouse) rarely needs another fetch, and the R-7 warm-up of a default scenario fetches the full base network. (Super is the exception: its enumeration is already its required set, §10.) Take those pairs, plan batches (§6.6), call ORS serially with the 120 s deadline (`ORS_DEADLINE_MS`). After each batch, insert its pairs (`ON CONFLICT DO NOTHING`) in one statement. A deadline or a failure after at least one stored batch ends the call with `200` and the counts so far (`remaining > 0`); a failure with nothing stored answers the typed error.
8. Release the lock in `finally`; append ONE `road_fetch_log` row for every call that reached step 5 or later (outcome `ok`, `partial` for cap/deadline, `quota` for an ORS 429/403, `failed`, `cooldown`, `busy`; `requests` counts the ORS HTTP requests actually sent). A log-insert failure is logged and swallowed; it never changes the response. Answer the counts and `unroutablePairs`.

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

**Cooldown rule with fetch-on-Run (R-11, simplest correct rule).** The cooldown is per user and is claimed only by a call that is about to reach ORS (step 6); a call that needs nothing never claims it. It applies equally to a user-initiated Fetch and to the fetch Run performs; Run does not wait or retry on a refusal, it reports "Road distances were fetched a moment ago. Wait N seconds and run again." The common flows are unaffected: Fetch then Run inside 30 s finds everything cached, so the second call needs nothing and does not claim the cooldown. The server-wide lock still yields 409 `road_distances_busy` ("another fetch is running, try again in a minute").

### 6.6 Batching and the ORS client (`services/orsClient.ts`)

- `ORS_MAX_PAIRS = 3500` stays the single batch-size constant (R-4c). A batch is `sources x destinations <= ORS_MAX_PAIRS`.
- **Planner.** `planMissingBatches(missing)` groups missing pairs by leg, then groups sources that share an identical missing destination set, then chunks each group's destinations so `|sources| x chunk <= ORS_MAX_PAIRS`. A new warehouse yields one batch of 1 x customers; the other warehouses yield one batch of N x 1 for a new customer. (The existing `planBatches(plants, warehouses, customers)` is Super-shaped and is replaced.)
- **URL.** `orsMatrixUrl() = (process.env.ORS_BASE_URL ?? "https://api.heigit.org/openrouteservice").replace(/\/+$/, "") + "/v2/matrix/driving-hgv"`, read per call. The value must parse as an `https:` URL (an `http:` URL is accepted only when `NODE_ENV !== "production"`, for a local stand-in); anything else is `road_distances_unavailable`. `ORS_MATRIX_URL` is removed.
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

**Active network (R-9, RS-1).** `services/activeNetwork.ts` exports `requiredRoadPairs(modelId, inputs)`: it takes `legsFor(modelId, inputs)` (exported from `distanceMethod.ts`) and keeps a leg's `from` and `to` entities only if their ids are in the model's active set. One function per model, each calling the helper that the model's precheck already uses, so the road requirement cannot drift from the precheck it mirrors:

| Model | Active-set source (existing) | Not required (closed or unused) |
|---|---|---|
| `p-median-us` | `buildActivePMedianIds(inputs, DEFAULT_DATASET)` (`precheck.ts:425`; `DEFAULT_DATASET` is exported for this) | base or added warehouse `inactive`; base customer `excluded`; added customer `excluded` (only where the manifest has `supportsAddedCustomerExclusion`) |
| `p-median-brazil` | `buildActivePMedianIds(inputs, BRAZIL_DATASET)` | same statuses; no added-customer exclusion (manifest) |
| `max-coverage-us` | `buildActivePMedianIds(inputs, MAX_COVERAGE_DATASET)` (its precheck delegates to the p-median one) | same as `p-median-us` |
| `two-echelon-gold-au` | `buildActiveTwoEchelonIds(inputs)` (`precheck.ts:641`): the fixed mine is always active | refinery `inactive`; customer `excluded` |
| `two-echelon-jade-us` | `buildActiveJadeIds(inputs)` (`precheck.ts:1131`): plants are always active | warehouse `inactive`; customer `excluded` (added customer per capability) |
| `transport-coal` | **new** `buildActiveTransportIds(inputs, TRANSPORT_DATASET)` in `precheck.ts`, next to the others | mine with `warehouseOverrides` status `inactive`; station with `customerOverrides` status `excluded` (the rule `buildPayload` sends the solver: `warehouseStatuses` and `excludedCustomerIds`, `pmedian.ts:29-37`) |

`precheckTransportInputs` deliberately applies no status filtering to its completeness check (`precheck.ts:966-969`) and is NOT changed (that would alter the Textbook path). The new helper follows the SOLVER's rule instead, and a test pins it to the solver payload: for generated override sets, `buildActiveTransportIds` equals the entity sets that `buildPayload` leaves active (so the helper cannot drift from `solve.py`'s use). `forced_open` is usable for every model. The unroutable form, `missing`, the precheck messages and `distance-table`'s counts all use `required`; `enumerateRoadPairs` is used only for fetch scope and the warm-up.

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

`resolveOverlay(modelId, inputs, roadLookup?)` for Road: `pairs` = cached non-null pairs that are REQUIRED (active network) and not covered by a saved non-estimated override (saved rows win, as `withOverlay` already does); `missing` and `unroutable` list REQUIRED pairs only, both net of saved overrides (a closed-facility pair is in neither); `digest` over `pairs` only (existing `digestOf`, sorted). `solveInputResolver.resolveSolveInput` gains the lookup: it builds the keys, calls `lookupRoad`, and passes the map in. It stays the only caller of `resolveOverlay` (guard test unchanged). Its gate becomes: `textbook`, an absent method, or `haversine` on a model whose `distanceMethods` lists it, resolve as today; `road` resolves only when `supportsRoadDistances` is true (otherwise `null`, today's rule for an unoffered method); for `super-model`, `inputs.distanceMethod === "road"` and `supportsRoadDistances` resolve through §10.

### 7.3 Payload and precheck (MUX-9 overlay invariants hold)

- `buildPayload` is unchanged for the six: `withOverlay` lays `resolved.pairs` over `distanceOverrides` (`laneCostOverrides` for transport-coal); saved non-estimated rows win; `estimated: true` rows are dropped. Textbook payloads stay byte-identical (the MUX-9 golden test is the guard).
- `runNetworkEditsPrecheckForModel(modelId, inputs, resolved)` (`precheck.ts:1558`) gains a Road block run after the model's own precheck: if `resolved?.method === "road"`, append
  - `completeness`: "Road distances are missing for N pairs. Fetch road distances first." when `missing.length > 0`;
  - `completeness`: "No road route exists for N pairs (A to B, ...). Enter a distance for each below, or choose another method." when `unroutable.length > 0` (first five pairs named, then "and M more").
  Each of these two errors carries `road: true` (a new optional boolean on `PrecheckError`, added to the TS type and to `openapi.yaml` with Orval regenerated in ROAD-2), so the studio can tell "the fetch on Run will resolve this" from every other precheck error without matching message text (Super's QFX-3 rule blocks Run on any precheck error and must skip these).
  Both counts come from the one resolution `enqueueScenarioSolve` already did (`jobRunner.ts:459-460`), so the precheck and the payload cannot disagree (MUX-R1 H1 stays true).
- The read-only `GET /scenarios/:id/precheck` resolves on its own (`routes/scenarios.ts:617`) and reports the same messages.

### 7.4 Snapshot, hash and cache key

`buildValidatedInputSnapshot` already stores `resolved` in full. `ResolvedOverlaySchema` (`jobRunner.ts:286`) gains `"road"` in its method enum and the optional `roadFetchedAt`, `missing`, `unroutable` (they are empty at enqueue, because a non-empty list blocks the solve). `overlayKey` appends `"|" + digest` as today, so a Road solve never shares a cache key with a Haversine or Textbook solve, and two Road solves differ exactly when their numbers differ. **Hash and digest interplay with the active network (R-9, checked).** The set of required pairs is a pure function of the scenario `inputs` (statuses, added entities, saved overrides) and static datasets, and `computeInputsHash`/`V2` already hash `canonicalJson(input.inputs)`; so any change to what determines the required set already changes the hash, and the digest only needs to name the NUMBERS used. The overlay carries exactly the required, cached, non-overridden pairs, so for equal inputs the digest is stable however much of the rest of the cache grows later (a warm-up that adds closed-facility rows never changes a stored digest or invalidates a cached result). Pairs outside `required` are not in the overlay: for a closed facility the solver never reads them (a base pair falls back to the textbook value it never uses; an added closed entity has no value, as today). Tests (ROAD-2 (c), (d)): a status change that newly requires pairs changes both the hash and the precheck outcome; a closed-facility pair's cached value changing (simulated by a different seeded fixture) changes neither the digest nor the objective.
The overlay stays far below the 1 MB STOP measured in MUX-9 (the largest, `p-median-us`, is 5,200 pairs, about 311 KB). **Rolling deploy (Codex CX-R2, verified).** The old build parses `resolved.method` against `["textbook","haversine"]` (`jobRunner.ts:286-296`) and `reconstructInputFromSnapshot` returns null on a parse failure, so a job whose snapshot says `road`, claimed by an OLD worker, is terminal-failed (`SOLVE_FAILED`, `jobRunner.ts:1648-1658`). This is a fail-safe failure: nothing is cached, nothing is published, the scenario's stored result is untouched, and the student simply runs again. The direction that matters is new-writes, old-reads; the reverse is already handled (a pre-change snapshot reads as Textbook). The protocol (§11) is not a point-in-time queue check but four layers, and the residual window is stated honestly:
1. **Nothing can enqueue a Road job until a student chooses Road, fetches, and runs.** Choosing Road needs the NEW Studio and the NEW API's `supportsRoadDistances` (RS-8); the fetch needs the key and costs at least one ORS call; only then can Run enqueue a Road job. Until the owner tells students Road exists (after the R-7 warm-up) no student has a reason to.
2. **Render swaps `nos-api` with a zero-downtime overlap:** the new instance serves once healthy (`healthCheckPath: /api/healthz`), and the old instance receives SIGTERM and drains for up to `maxShutdownDelaySeconds: 120` (`render.yaml:16-19`), during which its dispatcher scan can still claim queued rows. The old instance is therefore alive for at most about two minutes after the new one is healthy (this is Render's documented behaviour; ROAD-V step V0 confirms it per deploy by `list_deploys` showing the previous deploy deactivated, and the plan does not depend on the exact number).
3. **Gate on the drain, not on the queue:** the first Road action of the whole rollout (the R-7 warm-up fetch, then the first Road solve) happens only AFTER V0 confirms the previous deploy is deactivated. The warm-up itself enqueues no solve job.
4. **Empty queue at the merge** (§11 item 2) remains, to keep the pre-existing Textbook/Haversine queue from straddling the swap.
**Residual window:** a student who finds Road, completes a fetch and presses Run within the old instance's last drain seconds, between the new instance going healthy and the old process exiting. Failure mode: that one job fails with the generic retryable error. Accepted; no code guard is added because it could only protect the NEXT rollout, not this one (the old build is already deployed and cannot be changed). If a future bundle adds a new snapshot method, it should use the same capability-gated sequencing.

### 7.5 Stamp, stale and snapshots

- **Stamp (S-5).** `jobRunner.ts:1913-1915` writes `details.distanceMethod = input.resolved?.method ?? "textbook"`; for `"road"` it also writes `details.roadFetchedAt = input.resolved.roadFetchedAt`. A cache hit republishes the stamp of the run it reuses. The studio's `distanceMethodOf(inputs, details)` reads it (`DISTANCE_METHOD_LABELS` and `asKey` gain `road`).
- **Staleness.** `distanceMethod` is in `inputs`, so choosing Road moves `inputsUpdatedAt` past `solvedAt`; `isStale` is timestamp-based (`routes/scenarios.ts:124-126`), so a solved scenario goes stale with no new code. **Fetching never changes `inputs`**, so it never stales a result; and because cache rows are immutable, a stored Road result can never be contradicted by a later fetch. Adding an entity changes `inputs` (stale) and makes its pairs missing (blocked until fetched).
- **Interplay with the overlay digest.** Two identical-input Road scenarios belonging to two students resolve the same digest and share one `result_cache` row; a student who has overridden an unroutable pair has different `inputs` and so a different hash.

### 7.6 Distance table (`GET /scenarios/{id}/distance-table`)

`method` enum gains `road`; `DistanceTableRow.source` enum gains `road` and `entered`; `DistanceTable` gains an optional `unroutable: { fromId, toId, leg? }[]` (present, possibly empty, for Road; omitted otherwise). For Road each enumerated pair is: saved non-estimated override => `override` (or `entered` when the cache records the pair as unroutable, RS-6); cached non-null => `road`; otherwise `distance: null`; `missing` counts only REQUIRED pairs with no number, and `unroutable` lists only REQUIRED unroutable pairs (rows of closed facilities are shown with their value or null but never block). `buildDistanceTable` takes the same lookup map.

## 8. Studio

### 8.1 Road option

`DistanceMethodKey` becomes `"textbook" | "haversine" | "road"`; `DISTANCE_METHOD_LABELS.road = "Road (truck routes)"`. `DistanceMethodToggle` renders the `options` it is given; `useDistanceMethodUi` builds them as `capabilities.distanceMethods` plus `"road"` when `capabilities.supportsRoadDistances` is true and `distanceMethods` is non-empty (never `modelId`, RS-8), so the Road segment appears on exactly the six models and only when the live API advertises it. A unit test fails if Road is derived from `distanceMethods` alone or from a model id. `SOURCE_LABELS` gains `road: "Road"` and `entered: "Entered override"`; `DistanceSource` (`entityCells.tsx:203`) already has "Road" and gains "Entered override". Solver details line (`output-map-distance-method`) shows "Road (truck routes), fetched <date>" from the stamp. Compare's "Distance method" row and its footer note need no logic change beyond the label.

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
| unroutable (after any fetch, and on every load) | "No road route exists for N pairs. Enter a distance for each below, or choose another method." and the `UnroutablePairsForm` open immediately (§8.3), populated from the fetch result's `unroutablePairs` and, on reload, from `distance-table` |
| complete | nothing (the table shows Source "Road") |
| history view | the fetch button disabled with `READ_ONLY_TITLE` |

Privacy sentence (one, in the dialog, `data-testid="road-privacy"`): "This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv) road distances. Names and demand are not sent." Only the uncached pairs' coordinates are sent; the base network is public dataset data and a student-added entity is the student's own point.

### 8.3 Unroutable form (D-18)

`UnroutablePairsForm`, inside the panel, shown only when `unroutable.length > 0`. It lists ONLY those pairs: From and To (city name, id as the quiet second line), and one input each labelled "Distance from <from> to <to> (<unit>)" in the student's display unit, converted with `UnitApi.fromDisplay` (never hand-rolled; model canonical unit is miles). Each value must be a positive number; empty, zero and negative values show a message under the field and keep **Save** disabled. Save writes ONE ordinary scenario update (`updateInputsField` autosave path) that appends one override row per pair in the model's LIVE shape (RS-10): `{ fromId, toId, distance }` for the matrix models and for gold (flat, no `leg`); `{ fromId, toId, leg, distance }` for JADE only; `laneCostOverrides` `{ fromId, toId, cost }` for transport-coal; Super's `distanceOverrides` `{ fromId, toId, miles }`. Ownership is the existing one and no endpoint is added. The Distances table has no input (`getAllByRole("textbox")` is empty inside the grid). "Clear Overrides" removes these rows and re-blocks the solve.

### 8.4 Fetch on Run Optimizer (R-11)

**Where it lives: the client, not the solve route (decision).** `POST /scenarios/{id}/solve` keeps its contract (202 with a job id, a quick enqueue under the scenario row lock) and stays ORS-free; it still blocks with the Road precheck as the backstop for any direct API caller. Orchestrating in the studio, with the same fetch endpoint, keeps one fetch path with one set of guards (lock, cooldown, log), lets the UI show progress and the unroutable form, avoids a solve request that can run up to 120 s, and cannot put a third-party call into job execution. The rejected alternative (the solve route fetching before enqueue) would make one endpoint both a fast enqueue and a two-minute fetch, mix two error vocabularies, and still need the client to render the unroutable list.

Flow, in `runOptimizer` after the autosave flush and only when the saved `distanceMethod` is `road` (and not browsing history): (1) call `POST /scenarios/{id}/road-distances` (cheap when nothing is missing: the server answers zero counts without ORS, a key or the cooldown); (2) if it returns `unroutablePairs` non-empty, STOP: release the in-flight lock, return the phase to idle, open the Distances tab (Super: its Distances tab) with the `UnroutablePairsForm` and the message of §8.2; no job is enqueued; (3) if it returns `remaining > 0` (cap or deadline), STOP with "Fetched N, M remaining. Run again to continue."; (4) on a typed error show its sentence and STOP: unavailable ("Road distances are not set up on this server yet"), quota, cooldown wait, busy, failed (none enqueues a job); (5) otherwise enqueue the solve exactly as today. Saving overrides in the form and pressing Run again follows the same path and now proceeds. The Run button is not disabled by the missing-road precheck (the 6 models never disable on precheck; Super's QFX-3 rule skips errors marked `road: true`, §7.3).

**Quota (R-8).** Run only ever fetches missing REQUIRED pairs (and, once a blocking need exists, the rest of the matrix up to the work cap, §6.2), so a student who changes nothing costs zero ORS requests; a student who adds one entity costs one batch.

**Privacy (R-13).** Fetch-on-Run sends coordinates to OpenRouteService with no extra consent step; the privacy sentence lives only in the Fetch Road Distances panel and the Super dialog (owner decision, accepted as built).

## 9. Per-model Road surface

| Model | Surface | Overlay channel | Notes |
|---|---|---|---|
| `p-median-us`, `max-coverage-us`, `p-median-brazil` | `DistancesTab` | `distanceOverrides.distance` | Brazil is the smallest base network that exercises many pairs (625) |
| `two-echelon-gold-au` | `LegDistancesTab` | flat `distanceOverrides` `{fromId,toId,distance}`, no `leg` (RS-10) | 22 pairs; the smallest verification target (§12) |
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

1. **Schema push before the deploy** (`docs/ops/schema-push-before-deploy.md`; the range touches `lib/db/src/schema/`). Three NEW tables and two FKs to `users` (cascade on the cooldown row, set-null on the log); no existing table changes, so the PWR outage class (a `select()` enumerating a missing column) cannot occur, but the push is still mandatory first. Use the runbook's additive alternative (dump DDL from a local `nos_dev` that `drizzle-kit push` built, strip psql meta-commands and `SET transaction_timeout`, dry-run on a scratch database, apply with `render psql`, compare object/column/index/FK counts). It happens BEFORE the PR merge, because the merge deploys `nos-api` (the webhook has fired on every push since 2026-12-24).
2. **Empty solve queue** at the moment of the merge (`SELECT status, count(*) FROM solve_jobs WHERE status IN ('queued','running') GROUP BY status;` returns no rows) so no pre-change job straddles the swap, PLUS the drain protocol of §7.4: Road is not exercised until the previous `nos-api` deploy is confirmed deactivated (V0), because an old worker cannot parse a `road` snapshot. The queue check alone is not the protocol. `SOLVER_CONTRACT_IDENTITY` and `RECOVERY_CONTRACT_IDENTITY` hash `solve.py`, `cbc_termination.py`, `resultEnvelope.ts` and `solverProcessMessage.ts` (`jobRunner.ts:84-110`); this bundle edits none of them, and the MUX-9 pin test stays green.
3. **`ORS_API_KEY`** is set on `nos-api` (R-6) and applies when the deploy restarts the service. `ORS_BASE_URL` stays unset (default). `render.yaml` gets a comment only; `deploy:preflight` should report no new env var.
3b. **API/Studio skew needs no gate** (RS-8): the Studio shows Road only when the live API advertises `supportsRoadDistances`, so either service may deploy first or alone. ROAD-4 includes the test. **Order (ROAD-R1 L4):** the safe order is `nos-api` first, then `nos-studio`; a studio ahead of the API shows no Road (RS-8), and an API ahead of the studio shows nothing new, so neither order is student-visible; API first is simply the one where Road appears only once its endpoint exists. A PR merge deploys both via the webhook, so check `list_deploys` for both and which went live first, accept the transient window (it is skew-safe by RS-8), and do not announce Road until both are live.
4. **Approvals** are separate and in order: push the branch and open the PR (no approval needed for a branch), CI green, then the merge-to-main approval (the merge is the deploy); the post-deploy verification (§12) needs its own owner action.

## 12. Post-deploy production verification and warm-up (R-4, R-7)

The agent never logs in to production and never writes to the production database. The owner (or the lead with the owner present) runs the UI steps on scenarios the owner creates; the agent does read-only checks with the owner's consent (render-ops). **Every check and every rollback names an exact set of `pair_key`s computed BEFORE the fetch by `roadExpectedKeys.ts` (RS-11); no step uses a global count, a `LIKE`, or a timestamp window**, because the cache is shared and may already hold other students' rows.

For each fetch Fn below: (1) run `pnpm --filter api-server exec tsx ./src/scripts/roadExpectedKeys.ts <modelId> > keys-Fn.json` (prints `{ model, count, keys[], plannedRequests }`; offline, no DB, no key) and keep the file in the scratchpad, not the repo; (2) read-only SQL BEFORE: how many of those keys already exist (`SELECT count(*) FROM road_distance_cache WHERE pair_key = ANY($1)`), so a pre-existing row is never mistaken for this fetch's; (3) run the fetch; (4) read-only SQL AFTER on the same set. Keys present BEFORE are excluded from any rollback set.

| Step | Who | What | Pass |
|---|---|---|---|
| V0 | agent | `list_deploys` for `nos-api`: the new deploy is `live` and the previous one is deactivated (the old instance is gone, §7.4). Nothing Road-related is run before this. | true |
| V1 | agent | `GET /api/healthz` 200; `GET /api/models` shows `supportsRoadDistances: true` on the six models and `super-model` and an UNCHANGED `distanceMethods` of `["textbook","haversine"]`; the old Super endpoint answers 404. | all true |
| V2 | owner | Warm-up F1 (each warm-up fetches the model's FULL base network, R-9, §6.2), the smallest request: a default `two-echelon-gold-au` scenario (22 pairs); choose Road; **Fetch Road Distances**. Verifies the path, the auth header, the response shape and `units: "mi"`. | panel reports "Fetched N"; AFTER-query returns exactly the 22 keys less unroutable |
| V3 | agent | Read-only on F1's keys: row count, null count, and the unit ratio query below restricted to the same keys. | counts match; median ratio in range |
| V4 | owner | Warm-up F2 to F6, one default scenario per remaining base network, in this order: `p-median-brazil` (625, one batch), `transport-coal` (60), `two-echelon-jade-us` (2,600), `p-median-us` (5,200: its first batch is 26 x 134 = 3,484 routes, the largest this bundle sends, so this is the one step that tests the per-request pair limit), `max-coverage-us` (5,200; fewer new rows if it shares coordinates). Wait out the 30 s cooldown between fetches. After each, V3's checks on that fetch's keys. | each AFTER-set is complete or every missing key is a recorded unroutable |
| V5 | owner and agent | **Warm-up gate.** List every key in F1..F6 with `miles IS NULL` (unroutable BASE pairs), by exact keys. If there are none: Road is ready; the owner may tell students. If there are any: STOP, report them to the owner BEFORE students are told Road exists; contingent task ROAD-C (§16) is the fix. | owner decision recorded |
| V6 | owner | One Road solve on `p-median-brazil` against a Haversine duplicate: Road objective above Haversine by a factor between 1.1 and 1.7. | in range |
| V7 | agent | Render logs for `nos-api` around the fetch times show no ORS key and no response body. Record: outcomes, pair counts, unroutable counts, elapsed seconds, the real request count against `plannedRequests` (and the daily total used, against the verified 500/day), and the measured max pairs per request. The warm-up requests also show in the admin Road quota tab (§17); record that day's total next to the SQL-derived count. | clean |

**Unit ratio (read-only, restricted to the fetch's keys):**
```sql
WITH p AS (
  SELECT miles, split_part(pair_key,'|',2) a, split_part(pair_key,'|',3) b
  FROM road_distance_cache WHERE pair_key = ANY($1) AND miles > 0
), c AS (
  SELECT miles, split_part(a,',',1)::float la1, split_part(a,',',2)::float lo1,
         split_part(b,',',1)::float la2, split_part(b,',',2)::float lo2 FROM p)
SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY miles / nullif(3959*2*asin(sqrt(
  power(sin(radians(la2-la1)/2),2)+cos(radians(la1))*cos(radians(la2))*power(sin(radians(lo2-lo1)/2),2))),0)) AS median_ratio
FROM c;
```
A median near 1.6 times what is expected (or near 0.62) means a km/mi mix-up.

**Decision table.**

| Observation | Action |
|---|---|
| V2 returns 502 "failed (HTTP 404)" or "(HTTP 401/403)" | path or header wrong; kill switch (below), fix `orsClient.ts` on a new branch |
| V2 returns 429 quota at once | the key's plan has no matrix quota; kill switch; owner checks the ORS account |
| the `p-median-us` fetch returns 502 HTTP 400/413 | the hosted per-request limit is below 3,484 routes; lower `ORS_MAX_PAIRS` (the one constant), new branch, new PR; earlier warm-up rows are unaffected (a smaller batch yields the same numbers) |
| V3 ratio wrong | kill switch, then delete exactly the keys that fetch added (below) |
| V5 finds unroutable base pairs | owner decides; ROAD-C |

**Rollback path.**
1. **Kill switch (seconds to minutes):** the owner removes `ORS_API_KEY` from `nos-api` (a live env change that restarts the service). Fetch answers 503; Textbook and Haversine are untouched; cached Road solves still work (RS-4).
2. **Bad cached values:** the cache is immutable by design, so a poisoned set is removed by owner-approved SQL naming EXACT keys: `DELETE FROM road_distance_cache WHERE pair_key = ANY($1)` where `$1` is `(keys-Fn.json keys) MINUS (keys present BEFORE that fetch)`, computed and printed for the owner's approval before it runs. Never a time window, never a table-wide delete. Results already solved on those numbers stay as stored; affected students re-solve.
3. **Code rollback:** revert the PR merge on GitHub (a revert PR, which deploys). The three tables are additive and stay. The revert build cannot parse `road` snapshots, so run V0's drain check and confirm an empty queue first. Super scenarios fetched after the deploy have no legacy blob, so after a revert their Road readiness shows missing pairs until refetched; scenarios fetched before keep the blob untouched.
   **Before the revert deploys (ROAD-R1 M1):** count, read-only, the scenarios saved with Road: `SELECT count(*) FROM scenarios WHERE inputs->>'distanceMethod' = 'road' AND model_id <> 'super-model';`. The revert build's `distanceMethod` enum has no `road`, so every such row fails input validation there (autosave 422s, solves are refused) until it is corrected. The owner decides between a backfill of those rows to `textbook` (or `haversine`) before the revert and accepting them as stuck; the agent never runs the backfill unasked.

## 13. Registration points

No new model, so most of the 18 points do not apply. The ones that do: (1) manifests gain `supportsRoadDistances` (seven); `capabilities.distanceMethods` is unchanged (RS-8); (3) each model's Zod `distanceMethod` enum gains `"road"` (the six); (6) `buildPayload` for Super; (7) `openapi.yaml`: one operation, one schema, two enum extensions (`distance-table` `method` and `DistanceTableRow.source`), one optional field (`unroutable`), one capability (`supportsRoadDistances`), one deleted operation, Orval regenerated in the same commit; (13) precheck (§7.3). `lib/dataset-schema/src/index.ts` gains `supportsRoadDistances` (the `:285` `supportsReferenceDistances` pattern); the `distanceMethods` enum at `:309` is NOT widened; `INPUT_FIELD_LABELS` needs no new key. `modelIdSetEquality.test.ts` and `registration.test.ts` stay green.

## 14. Risks

1. **R-4 unknowns** (path, header, 3,500 limit, units) are verified only after deploy (§12). Mitigations: typed errors, one batch constant, a kill switch, the smallest request first, and no ORS call anywhere on the solve path.
2. **Shared quota exhaustion (R-8).** One student can burn the hosted daily quota for everyone (one request per batch, 30 s cooldown; a full Super fetch is up to 9 requests, about 55 per day at the verified 500/day). Fetch-on-Run adds no new quota exposure (it fetches only missing required pairs, §8.4). The admin Road-quota panel (§17) is how the trigger is watched. Levers: the work cap, the cooldown, the kill switch. **No per-user daily cap (R-10). Revisit trigger:** ORS answers 429 `road_distances_quota` in production, or more than 50% of the daily Matrix quota (250 of the verified 500 requests) is used in one day; then add the per-user cap (a counter on `road_fetch_attempt`, a schema change) in a follow-up bundle.
3. **Unroutable pairs** in Brazil's north or Australian islands force D-18 entries, but only for pairs of the active network (R-9); reopening a facility can make new pairs required (usually already cached by the full fetch of §6.2).
4. **Cache poisoning.** The table is immutable and shared; a wrong value lives until an owner-approved delete (§12).
5. **Snapshot method change** is new-writes-old-reads unsafe for the old instance's drain window (§7.4); fail-safe, drained by protocol, residual window stated.
6. **Adoption writes inside a read-only GET** (idempotent cache-only rows, no per-user data).
7. **Large Super networks** need several fetch clicks (RS-5), each separated by the 30 s cooldown.
8. **e2e coupling:** Super's `super-road-*` ids live in `e2e/super-model.spec.ts:363-388`; the plan rewrites that spec in the Super task (sibling-spec rule).

## 15. Owner questions

None open. Both answered 2026-12-30: **Q-1 = B, active network only (R-9)**; **Q-2 = (b), no per-user daily cap (R-10)**. The Q-1 analysis that led there (the per-model statuses and the cost of duplicating active rules) is now §7.1's table; the per-user-cap trade-off is §14 risk 2 with its revisit trigger.

## 16. Codex review dispositions (CX-R1..R5) and the contingent task

Codex adversarial review of this spec and plan (2026-12-30). Each claim was checked against the code before folding.

| ID | Claim | Verdict | Where folded |
|---|---|---|---|
| CX-R1 (high) | Gold D-18 rows must not carry `leg` | **Correct.** `twoEchelon.ts:57-69` is a flat `{fromId,toId,distance}` with the leg inferred from id spaces; only JADE has `leg` (`jadeInputs.ts:35-38,142`). My first draft said `leg` for "JADE/gold" in the plan and the spec's channel table. | RS-10; §8.3; §9 table; plan ROAD-4 (c); plan ROAD-2 test (h) and ROAD-3 test (d): a real PATCH through `validateInputsForModel`, `buildPayload` and the precheck clears the block for JADE, gold, a matrix model and Super |
| CX-R2 (high) | An empty queue at one instant is not a safe rollout | **Correct on the mechanism, narrower on the remedy.** An old worker does terminal-fail a `road` snapshot (`jobRunner.ts:286,306,1648-1658`) and Render keeps the old instance draining up to 120 s (`render.yaml:16-19`). But the failure is fail-safe (no cache, no publish), a Road job cannot exist before a student chooses, fetches and runs, and a code guard cannot help THIS rollout (the old build is already deployed). Quiescing the API for the cutover was not adopted. | §7.4 (four layers and the honest residual window); §11 item 2; §12 V0 (drain confirmed before any Road action); plan P5(5), P6, ROAD-V |
| CX-R3 (high) | Full-matrix default can block Road on unused facilities | **Correct.** The owner chose the active network (R-9). | §4 RS-1; §7.1 (active-network table, `activeNetwork.ts`, `buildActiveTransportIds`); §7.4 (hash and digest interplay); §6.2 (fetch scope); plan ROAD-2 (c) |
| CX-R4 (high) | Verification and rollback are not scoped to the verification writes | **Correct.** The cache is shared; counts and a timestamp window can misattribute and can delete other students' rows. | RS-11; §12 (expected-key sets computed before each fetch, BEFORE/AFTER queries, rollback by exact keys minus pre-existing); plan ROAD-1 (script), ROAD-V |
| CX-R5 (medium) | API and Studio deploy independently; Road may show without an endpoint | **Partly correct.** The Studio reads capabilities from the live API (`GET /api/models`, `Workspace.tsx:1593`), so a new Studio cannot show Road against an old API. The reverse skew (new API, old Studio) WAS a real defect of the first draft, because it widened `distanceMethods`, which an old Studio would render as an unlabeled option. Fixed by not touching `distanceMethods` and advertising Road through the separate `supportsRoadDistances` that only the new Studio reads. | RS-8; §8.1; §11 item 3b; plan ROAD-4 (a) and the global constraint "capability handshake" |

**ROAD-C (contingent, NOT built unless the V5 warm-up gate finds unroutable BASE pairs; R-7).** A shared base-pair override: a value for a named base pair that applies to every scenario of the model and to every student, entered once by the owner, instead of D-18's per-scenario entry. Candidate shapes to decide with the owner only if triggered: rows in `road_distance_cache` written by an owner-approved script with a distinguishable provenance, or a checked-in data file merged by the resolver. It would need its own spec section and plan task; nothing here pre-builds it.

## 17. Admin road-usage metric (R-12)

**Purpose:** watch the shared hosted quota (verified 500 Matrix requests/day and 40/minute) so the Q-2 revisit trigger (R-10: a quota 429 in production, or more than 250 of 500 requests in a day) is visible without reading logs.

**Data.** `road_fetch_log` (§5.1), written by the fetch route (§6.2 step 8). Quota truth counts EVERY role (admin warm-up requests spend the same quota); per-student figures follow the admin dashboard's role switch.

**Endpoint.** `GET /admin/road/usage?from=&to=&includeAdmins=` (`operationId: getAdminRoadUsage`, tag Admin), mounted on the existing gated `admin` router (`routes/admin.ts`, `requireAdmin`: every non-admin caller, signed out or not, gets 404; unknown admin paths keep the JSON 404), `parseAdminRange(query, undefined, { allowModel: false })` (Chicago days, at most 90, not in the future), never the generated `*QueryParams` (the file's standing warning). Response `AdminRoadUsage` (Zod-parsed before sending, like its neighbours):

```yaml
AdminRoadUsage:
  required: [dailyLimit, reviewThreshold, days, totals, topStudents]
  dailyLimit: integer          # 500 (ORS_DAILY_REQUEST_LIMIT constant, verified owner dashboard 2026-12-30)
  reviewThreshold: integer     # 250 (R-10 revisit trigger)
  days: [{ date, requests, fetches, pairs, unroutable, quota, failed, cooldown, busy }]   # one row per Chicago day, zeros included, ALL roles
  totals: { requests, fetches, pairs, unroutable, quota, failed, cooldown, busy, peakDayRequests }
  topStudents: [{ label, fetches, requests, pairs, unroutable }]    # at most 10, by requests; role-filtered by includeAdmins
```

**No PII.** The admin dashboard shows only aggregates and WatBot message text; it shows no user id, name or email anywhere (checked: `adminMetrics.ts`, `adminFlagged.ts`, `adminCellQuestions.ts` select counts and text, not identities). `topStudents` therefore carries only a rank label ("Student 1", "Student 2", ...) assigned in that response, never a user id or any account field; the labels are not stable across requests.

**Panel.** A fifth tab, "Road quota" (`TABS`, `AdminDashboard.tsx`), built from the existing components: `Tiles` (requests today against 500 with the 250 marker; period peak day; quota 429s; unroutable pairs found), `LineCard` or `BarListCard` for requests per day with a 250 reference and a 500 reference, a `DataTable` of the days, a `BarListCard` for top students, and `AttentionStrip` entries when any day reaches 250 or any `quota` outcome exists in the range. Day boundaries are Chicago calendar days like every admin metric; the ORS quota reset time is UNVERIFIED (the panel's caption says "approximate: ORS may reset at a different hour").

**Retention.** Append-only, no purge job. Volume is bounded by the quota itself (a fetch spends at least one request, so at most about 500 rows/day plus our own cooldown/busy refusals); the table stays small for years. Revisit at about one million rows, with a pruning migration written then. The row holds no coordinates and no scenario id; `user_id` is a random id nulled when the account is deleted.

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
| `DistanceMethodToggle.tsx` (MUX-10 plan: `components/workspace/tabs/`) | same path; options from `capabilities.distanceMethods` plus `road` when `supportsRoadDistances` (RS-8) | |
| `SuperDistancesTab.tsx:34-91` `MethodSegments` | `:28-90` | |
| `Workspace.tsx` Super road | import `:95`, `onFetchRoad` `:4045`, `:4903`, dialog `:5002`; `distanceMethodProps` `:2211` | |
| `autoDistance.ts:78`, `:563` | unchanged | |
| `lib/db/src/schema/` | no `road_*` file yet; `index.ts` exports six files | |
| MUX-11 "Super-only operation still exists in this commit" | now ROAD-3 removes it | slice change |

## Appendix B. Differences from the 2026-12-28 Push 2 design

1. Ratified R-3 (`ORS_BASE_URL`) and R-4 (post-deploy verification replaces "verified against a fake only plus MUX-19 Step 3").
2. Slicing: the single MUX-11 splits into ROAD-1 (cache and fetch, no consumer) and ROAD-2 (Road resolution for the six, unreachable from the studio until ROAD-4), so each commit is green and reviewable; Super's move is ROAD-3; the studio and the capability flip are ROAD-4.
3. RS-5 replaces the 3,500 added-pair cap with a 6,000-pair work cap per request.
4. RS-9: no `reference-distances?method=road`.
5. RS-7: `road_fetch_attempt` carries the `users` FK with cascade.
6. The cooldown and size refusals are 429 `road_distances_quota`, not a new code.
7. `road_distances_unroutable` is no longer thrown by the fetcher (a null pair is stored).
8. (CX-R1..R5, R-7, R-8) Gold override shape corrected to flat; `distanceMethods` is not widened (Road rides `supportsRoadDistances`); rolling-deploy protocol instead of a queue check; verification and rollback by exact key sets; warm-up and quota decisions recorded.
9. (R-9, R-10) Required pairs are the active network, not the full matrix (RS-1, §7.1); the fetch pulls blocking pairs first and then the rest of the matrix; no per-user daily cap, with a revisit trigger.
10. (R-11, R-12) `RoadFetchResult.unroutablePairs`; fetch on Run is orchestrated by the studio (§8.4); `PrecheckError.road`; a third table `road_fetch_log` (nullable user id, SET NULL) and the admin road-usage endpoint and panel (§17, ROAD-5).
