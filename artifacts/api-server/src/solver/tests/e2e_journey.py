#!/usr/bin/env python3
"""
E2E User Journey Test Suite
============================
Tests the full API lifecycle a user would follow through the Studio — auth,
dataset inspection, scenario CRUD, async solving, cloning — for four of the
lab problem types.

STANDALONE SCRIPT, not pytest-discovered (no `test_*.py` name) —
`python3 -m pytest tests/ -x` does NOT run this. Run it directly:

    python3 e2e_journey.py                              # default local dev server
    python3 e2e_journey.py http://localhost:3001         # explicit base URL
    python3 e2e_journey.py <BASE_URL> [section]          # section: auth|dataset|pmedian|transport|delivery|brazil|super

A non-loopback BASE_URL is refused unless --allow-remote is given, and even then the sign-up (which plants a code in
the LOCAL database) refuses a remote target, so --allow-remote only serves sections that need no account.

Sign-up needs a code (IPD1.7): the script registers, plants a KNOWN code in the LOCAL database, then confirms. Run it
with DATABASE_URL set to the API's local database and the API started with EMAIL_DRY_RUN=1 (no Resend key locally).

A13a repair (2026-09-24): this script was fully non-runnable before this
fix — it authenticated via `POST /login {userId}`, the legacy endpoint
removed in Phase 1 (A1.1, `db7b9db`), so it 401'd on the very first request
and never reached any solver/scenario code (see CLAUDE.md's e2e_journey.py
gotcha). Rewritten onto the current contract:

  - Auth: register + `POST /auth/login` (argon2), session cookie,
    `GET /auth/user`, `POST /auth/logout` — the real Phase-1 auth surface.
  - Scenarios: `{name, modelId, inputs}` (post-D0 opaque-inputs shape), not
    the pre-D0 flat `{problemType, pValue, warehouseStatuses, ...}` fields.
  - Solve: async — `POST /scenarios/:id/solve` returns `202 {jobId}`
    (G3.1), polled via `GET /scenarios/:id/solve-jobs/:jobId` until a
    terminal `status`, then the published envelope is read back from
    `GET /scenarios/:id` (`result.status/objective/edges/metrics/...`,
    the G2.1/Phase4-prereq standardized envelope) — not the old synchronous
    `{result: {assignments, openWarehouseIds, weightedAvgDistanceMi}}` shape.

Two prior journeys are DELIBERATELY DROPPED, not merely left broken, because
their endpoints no longer exist in this codebase:
  - `POST /scenarios/compare` — removed in SCN v0.3 Phase 3.2 (commit
    `c045548`); Compare.tsx and its route are gone.
  - `/progress` (XP/level/streak/badges) — removed in Phase 1 de-gamification
    (A3.1, commit `cd642fc`); there is no gamification subsystem to test.
Re-adding either journey would require inventing behavior this app no
longer has — out of scope for an auth+shape repair.
"""

import json
import os
import sys
import time
import urllib.request
import urllib.error
from typing import Any

# ── Config ───────────────────────────────────────────────────────────────────
# The old default pointed at a long-dead Replit deployment. Default to the
# documented local-dev api-server address (CLAUDE.md: `PORT=3001 pnpm
# --filter api-server run dev`); override via argv for a real target.
DEFAULT_URL = "http://localhost:3001"
ALLOW_REMOTE = "--allow-remote" in sys.argv
sys.argv = [a for a in sys.argv if a != "--allow-remote"]
BASE_URL    = (sys.argv[1].rstrip("/") if len(sys.argv) > 1 and sys.argv[1].startswith("http") else DEFAULT_URL)
SECTION     = (sys.argv[2].lower() if len(sys.argv) > 2 else
               (sys.argv[1].lower() if len(sys.argv) > 1 and not sys.argv[1].startswith("http") else "all"))
_run_id     = time.time_ns()  # ns, not s: two sections started in the same second must not collide (409)
TEST_EMAIL  = f"journey_test_{_run_id}@example.test"
TEST_PASSWORD = "journey-test-pw-12345"

# ── Counters ─────────────────────────────────────────────────────────────────
_counts = {"total": 0, "passed": 0, "failed": 0}
_failures: list[str] = []
_session_cookie: str | None = None

PASS  = "\033[32mPASS\033[0m"
FAIL  = "\033[31mFAIL\033[0m"
STEP  = "\033[33m•\033[0m"


def _section(title: str) -> None:
    bar = "─" * 62
    print(f"\n{bar}\n  {title}\n{bar}")


def _check(label: str, cond: bool, detail: str = "") -> bool:
    _counts["total"] += 1
    if cond:
        _counts["passed"] += 1
        print(f"  {PASS}  {label}")
    else:
        _counts["failed"] += 1
        msg = label + (f"  [{detail}]" if detail else "")
        _failures.append(msg)
        print(f"  {FAIL}  {msg}")
    return cond


def _step(msg: str) -> None:
    print(f"\n  {STEP}  {msg}")


def _d(body: Any) -> dict:
    """Safely coerce a response body to dict (returns {} for non-dict responses)."""
    return body if isinstance(body, dict) else {}


# ── HTTP client ───────────────────────────────────────────────────────────────
def _request(method: str, path: str, body: dict | None = None,
             timeout: int = 30) -> tuple[int, Any]:
    global _session_cookie
    url = f"{BASE_URL}/api{path}"
    data = json.dumps(body).encode() if body is not None else None
    headers: dict[str, str] = {"Content-Type": "application/json", "Accept": "application/json"}
    if _session_cookie:
        headers["Cookie"] = _session_cookie
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode()
            sc = resp.headers.get("Set-Cookie")
            if sc:
                _session_cookie = sc.split(";")[0]
            try:
                return resp.status, json.loads(raw) if raw else {}
            except Exception:
                return resp.status, raw
    except urllib.error.HTTPError as e:
        raw = e.read().decode()
        try:
            return e.code, json.loads(raw)
        except Exception:
            return e.code, raw
    except Exception as ex:
        return 0, {"_error": str(ex)}


def GET(path: str, **kw):    return _request("GET",    path, **kw)
def POST(path: str, body: dict | None = None, **kw): return _request("POST",  path, body, **kw)
def PATCH(path: str, body: dict | None = None, **kw): return _request("PATCH", path, body, **kw)
def DELETE(path: str, **kw): return _request("DELETE", path, **kw)


def _is_loopback(url: str) -> bool:
    from urllib.parse import urlparse
    return urlparse(url).hostname in ("localhost", "127.0.0.1", "::1")


def _assert_local_db(url: str) -> None:
    """Mirrors scripts/src/lib/assertLocalDatabase.ts (assertPurgeableDatabase, no PURGE_ALLOW_HOST); keep in step."""
    from urllib.parse import urlparse, parse_qs
    try:
        u = urlparse(url)
        host, query = u.hostname, parse_qs(u.query, keep_blank_values=True)
    except ValueError:
        sys.exit("Refusing to plant a code: DATABASE_URL is not a parseable URL.")
    for key in ("host", "hostaddr", "service"):
        if key in query:
            sys.exit(f'Refusing to plant a code: DATABASE_URL carries a "{key}" query parameter, which libpq honours over the URL host.')
    if "," in u.netloc:
        sys.exit("Refusing to plant a code: DATABASE_URL lists several hosts.")
    if host not in ("localhost", "127.0.0.1", "::1"):
        sys.exit("e2e_journey plants a sign-up code in the database: DATABASE_URL must be a LOCAL database")


def _plant_signup_code(email: str, code: str = "123456") -> None:
    """Plant a KNOWN code on the pending sign-up row (IPD1.7). LOCAL database only: needs DATABASE_URL, and the API
    must run with EMAIL_DRY_RUN=1 (no Resend key locally; register answers 503 when the send fails)."""
    import hashlib, hmac, subprocess
    url = os.environ.get("DATABASE_URL", "")
    _assert_local_db(url)
    # libpq also reads PGHOST/PGHOSTADDR/PGSERVICE*, which could redirect a connection the URL check approved.
    env = {k: v for k, v in os.environ.items() if not k.startswith(("PGHOST", "PGSERVICE"))}
    def psql(sql: str, **v: str) -> str:
        args = ["psql", url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"] + [a for k, x in v.items() for a in ("-v", f"{k}={x}")]
        return subprocess.run(args, input=sql, text=True, capture_output=True, check=True, timeout=15, env=env).stdout.strip().split("\n")[0]
    row_id = psql("SELECT id FROM email_codes WHERE email = :'email' AND purpose = 'signup';\n", email=email)
    secret = os.environ.get("SESSION_SECRET") or "arcadia-dev-secret"
    digest = hmac.new(secret.encode(), f"{row_id}:{code}".encode(), hashlib.sha256).hexdigest()
    psql("UPDATE email_codes SET code_hash = :'h' WHERE id = :'i' RETURNING id;\n", h=digest, i=row_id)


def register_account(email: str, password: str):
    """Register (202), plant a known code, confirm. Returns the confirm response (201 + session), or the register
    response unchanged when it did not answer 202 (400, 409, ...)."""
    # Guards BEFORE the POST: a refused target must not create an account it cannot confirm.
    if not _is_loopback(BASE_URL):
        sys.exit(f"Refusing to sign up against {BASE_URL}: sign-up plants a code in the LOCAL database, so the API must be loopback.")
    _assert_local_db(os.environ.get("DATABASE_URL", ""))
    status, body = POST("/auth/register", {"email": email, "password": password, "acceptTerms": True})
    if status != 202:
        return status, body
    _plant_signup_code(email)
    return POST("/auth/register/confirm", {"email": email, "code": "123456"})


# ── Helpers ───────────────────────────────────────────────────────────────────
def _solve_and_wait(scenario_id: int, poll_timeout: int = 180) -> dict:
    """POST the async solve route, poll the job to a terminal state, then read
    the published result back from the scenario row. Returns the job-poll
    body's terminal snapshot merged with `result` (the full envelope)."""
    _step(f"POST /scenarios/{scenario_id}/solve (enqueue)")
    status, body = POST(f"/scenarios/{scenario_id}/solve")
    b = _d(body)
    if not _check("Solve enqueue → 202", status == 202, f"HTTP {status} {b}"):
        return {"status": "enqueue_failed"}
    job_id = b.get("jobId")
    _check("Enqueue response has jobId", job_id is not None)

    t0 = time.time()
    job: dict = {}
    while time.time() - t0 < poll_timeout:
        jstatus, jbody = GET(f"/scenarios/{scenario_id}/solve-jobs/{job_id}")
        job = _d(jbody)
        if jstatus == 200 and job.get("status") in ("succeeded", "failed"):
            break
        time.sleep(0.5)
    elapsed = round(time.time() - t0, 1)

    terminal = job.get("status", "?")
    print(f"     job={job_id}  terminal={terminal}  t={elapsed}s")
    _check(f"Job {job_id} reaches a terminal state within {poll_timeout}s",
           terminal in ("succeeded", "failed"), f"last status={terminal}")

    scen_status, scen_body = GET(f"/scenarios/{scenario_id}")
    scen = _d(scen_body)
    _check("GET scenario after solve → 200", scen_status == 200, f"HTTP {scen_status}")
    result = scen.get("result") or {}
    if result:
        print(f"     result.status={result.get('status')}  objective={result.get('objective')}  "
              f"edges={len(result.get('edges') or [])}")
    return {**job, "result": result, "scenario": scen}


def _open_facility_ids(result: dict) -> set:
    """The envelope has no top-level `openWarehouseIds` (that was the
    pre-envelope shape) — derive the open facility set from unique
    `edges[].fromId` instead, exactly as the frontend's compareDiff.ts does."""
    return {e.get("fromId") for e in (result.get("edges") or [])}


def _cleanup(ids: list[int]) -> None:
    for sid in ids:
        DELETE(f"/scenarios/{sid}")
    if ids:
        print(f"     Cleaned up scenarios: {ids}")


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 0 · Auth
# ─────────────────────────────────────────────────────────────────────────────
def journey_auth() -> None:
    global _session_cookie
    _section("JOURNEY 0 · Authentication")

    _step("Health check (/api/healthz)")
    status, body = GET("/healthz")
    b = _d(body)
    _check("GET /api/healthz returns 200", status == 200,    f"HTTP {status}")
    _check("Health body has status=ok",    b.get("status") == "ok", str(body)[:100])

    _step(f"Register {TEST_EMAIL!r}")
    status, body = register_account(TEST_EMAIL, TEST_PASSWORD)
    b = _d(body)
    _check("register account → 201", status == 201, f"HTTP {status} {b}")
    _check("Register returns user.email",  _d(b.get("user")).get("email") == TEST_EMAIL)
    _check("Register returns user.role",   _d(b.get("user")).get("role") == "student")
    _check("Session cookie is set",        _session_cookie is not None)

    _step("Verify session via /auth/user")
    status, body = GET("/auth/user")
    b = _d(body)
    _check("GET /auth/user returns 200",   status == 200, f"HTTP {status}")
    _check("Returned user.email matches",
           _d(b.get("user")).get("email") == TEST_EMAIL)

    _step("Register validation — password too short")
    status, _ = register_account(f"short_{_run_id}@example.test", "x")
    _check("Short password → 400",         status == 400, f"HTTP {status}")

    _step("Register validation — duplicate email")
    status, _ = register_account(TEST_EMAIL, TEST_PASSWORD)
    _check("Duplicate email → 409",        status == 409, f"HTTP {status}")

    _step("Logout")
    status, body = POST("/auth/logout")
    b = _d(body)
    _check("POST /auth/logout returns 200", status == 200, f"HTTP {status}")
    _check("Logout body success=true",      b.get("success") is True)

    _step("Session cleared after logout")
    status, body = GET("/auth/user")
    b = _d(body)
    _check("User is null after logout",    b.get("user") is None)

    _step("Login with wrong password")
    status, _ = POST("/auth/login", {"email": TEST_EMAIL, "password": "definitely-wrong", "acceptTerms": True})
    _check("Wrong password → 401",         status == 401, f"HTTP {status}")

    _step(f"Login as {TEST_EMAIL!r}")
    status, body = POST("/auth/login", {"email": TEST_EMAIL, "password": TEST_PASSWORD, "acceptTerms": True})
    b = _d(body)
    _check("POST /api/auth/login → 200",   status == 200, f"HTTP {status}")
    _check("Login returns user.email",     _d(b.get("user")).get("email") == TEST_EMAIL)
    _check("Session cookie is set again",  _session_cookie is not None)
    print(f"     Logged in as {TEST_EMAIL!r}")


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 1 · Dataset
# ─────────────────────────────────────────────────────────────────────────────
def journey_dataset() -> None:
    _section("JOURNEY 1 · Dataset Inspection (p-median-us)")

    _step("Fetch /api/dataset (p-median-us — the only model with no ?modelId param)")
    status, body = GET("/dataset")
    b = _d(body)
    _check("GET /dataset returns 200",     status == 200, f"HTTP {status}")
    whs = b.get("warehouses") or []
    cus = b.get("customers")  or []
    _check("Response has warehouses key",  isinstance(whs, list))
    _check("Response has customers key",   isinstance(cus, list))
    _check("26 warehouse candidates",      len(whs) == 26, f"got {len(whs)}")
    _check("200 customers",                len(cus) == 200, f"got {len(cus)}")

    wh_ids = {w.get("id") for w in whs}
    for wid in ["CHI", "LA", "DAL", "ATL", "SEA"]:
        _check(f"Warehouse {wid} present", wid in wh_ids)

    if whs:
        first = whs[0]
        for field in ["id", "city", "state", "lat", "lng"]:
            _check(f"Warehouse has field '{field}'", field in first)
    if cus:
        first_c = cus[0]
        for field in ["id", "lat", "lng", "demand"]:
            _check(f"Customer has field '{field}'", field in first_c)

    total_demand = sum(c.get("demand", 0) for c in cus)
    _check("Total customer demand > 0",    total_demand > 0, f"got {total_demand:,}")

    _step("GET /api/models lists the registered models")
    status, body = GET("/models")
    models = body if isinstance(body, list) else []
    _check("GET /models returns 200",      status == 200, f"HTTP {status}")
    model_ids = {m.get("id") for m in models}
    for mid in ["p-median-us", "transport-coal", "p-median-brazil"]:
        _check(f"Model '{mid}' registered", mid in model_ids)


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 2 · P-Median Lab  (Al's Athletics)
# ─────────────────────────────────────────────────────────────────────────────
def journey_pmedian() -> None:
    _section("JOURNEY 2 · P-Median Lab (Al's Athletics)")
    created: list[int] = []

    base_inputs = {
        "p": 3,
        "distanceBands": [200, 400, 800, 1600],
        "capacityMode": "none",
        "uniformCapacity": None,
        "warehouseOverrides": [],
        "customerOverrides": [],
        "gap": 0,
        "timeLimitSec": 120,
        "addedWarehouses": [],
        "addedCustomers": [],
        "distanceOverrides": [],
    }

    # ── Create base scenario (P=3, uncapacitated) ────────────────────────────
    _step("Create base scenario: P=3, uncapacitated")
    status, scen = POST("/scenarios", {
        "name": "Journey · P-Median P=3",
        "modelId": "p-median-us",
        "inputs": base_inputs,
    })
    b = _d(scen)
    _check("Create P=3 scenario → 201",    status == 201, f"HTTP {status} {b}")
    _check("Has id",                       "id" in b)
    _check("name stored",                  b.get("name") == "Journey · P-Median P=3")
    _check("modelId = p-median-us",        b.get("modelId") == "p-median-us")
    _check("inputs.p = 3",                 _d(b.get("inputs")).get("p") == 3)
    _check("result is null (unsolved)",    b.get("result") is None)
    base_id = b["id"]
    created.append(base_id)

    # ── Fetch by ID ───────────────────────────────────────────────────────────
    _step(f"GET /scenarios/{base_id}")
    status, fetched = GET(f"/scenarios/{base_id}")
    _check("GET /scenarios/:id → 200",     status == 200, f"HTTP {status}")
    _check("Fetched ID matches",           _d(fetched).get("id") == base_id)

    # ── Solve P=3 (async: enqueue → poll → read back) ────────────────────────
    outcome3 = _solve_and_wait(base_id)
    r3 = outcome3.get("result") or {}
    _check("P=3: job terminal status succeeded", outcome3.get("status") == "succeeded",
           outcome3.get("status", "?"))
    _check("P=3: envelope status optimal", r3.get("status") == "optimal", r3.get("status", "?"))
    open3 = _open_facility_ids(r3)
    _check("P=3: exactly 3 WHs open",      len(open3) == 3, str(open3))
    customer_ids3 = {e.get("toId") for e in (r3.get("edges") or [])}
    _check("P=3: 200 customers served",    len(customer_ids3) == 200, f"got {len(customer_ids3)}")
    _check("P=3: objective > 0",           (r3.get("objective") or 0) > 0)
    _check("P=3: weightedAvgDistance > 0",
           ((r3.get("metrics") or {}).get("weightedAvgDistance") or 0) > 0)
    obj_p3 = r3.get("objective") or 0

    # ── Update P to 5 and re-solve ────────────────────────────────────────────
    _step("PATCH inputs.p=5 → re-solve")
    patched_inputs = {**base_inputs, "p": 5}
    status, patched = PATCH(f"/scenarios/{base_id}", {"inputs": patched_inputs})
    _check("PATCH → 200",                  status == 200,  f"HTTP {status}")
    _check("inputs.p updated to 5",        _d(patched).get("inputs", {}).get("p") == 5)
    _check("PATCH marks scenario stale (result exists, inputs changed)",
           _d(patched).get("stale") is True)

    outcome5 = _solve_and_wait(base_id)
    r5 = outcome5.get("result") or {}
    _check("P=5: envelope status optimal", r5.get("status") == "optimal", r5.get("status", "?"))
    open5 = _open_facility_ids(r5)
    _check("P=5: exactly 5 WHs open",      len(open5) == 5, str(open5))
    obj_p5 = r5.get("objective") or 0
    _check("A/B obj(P=5) < obj(P=3)  — more WHs → lower cost",
           obj_p5 < obj_p3 * 1.001,
           f"P=5={obj_p5:,.0f}  P=3={obj_p3:,.0f}")
    _check("Re-solve clears staleness",    outcome5.get("scenario", {}).get("stale") is False)

    # ── New scenario: CHI forced-open (P=3) ──────────────────────────────────
    _step("New scenario: P=3 with CHI forced-open")
    forced_inputs = {
        **base_inputs,
        "warehouseOverrides": [{"id": "CHI", "status": "forced_open"}],
    }
    status, forced_scen = POST("/scenarios", {
        "name": "Journey · P-Median CHI Forced",
        "modelId": "p-median-us",
        "inputs": forced_inputs,
    })
    _check("Create forced-open scenario → 201", status == 201, f"HTTP {status}")
    forced_id = _d(forced_scen)["id"]
    created.append(forced_id)

    outcome_f = _solve_and_wait(forced_id)
    rf = outcome_f.get("result") or {}
    _check("Forced-open: envelope status optimal", rf.get("status") == "optimal", rf.get("status", "?"))
    open_f = _open_facility_ids(rf)
    _check("Forced-open: CHI in open WHs", "CHI" in open_f, str(open_f))
    _check("Forced-open: exactly 3 WHs",   len(open_f) == 3, str(open_f))
    obj_forced = rf.get("objective") or 0
    _check("A/B obj(forced CHI) ≥ obj(free P=3)  — forced site costs ≥ free",
           obj_forced >= obj_p3 * 0.999,
           f"forced={obj_forced:,.0f}  free={obj_p3:,.0f}")

    # ── Clone the P=5 scenario ────────────────────────────────────────────────
    _step(f"Clone scenario {base_id}")
    status, clone = POST(f"/scenarios/{base_id}/clone")
    c = _d(clone)
    _check("Clone → 201",                  status == 201, f"HTTP {status}")
    # MUX-14 (D-10): the server names a clone by the unique-name rule ("Base" -> "Base (2)"), no longer "(copy)".
    base_name = _d(fetched).get("name") or ""
    _check("Clone name is the base name with a ' (2)' suffix", (c.get("name") or "") == f"{base_name} (2)", f"base={base_name!r} clone={c.get('name')!r}")
    _check("Clone has new ID",             c.get("id") != base_id)
    _check("Clone inherits p=5",           _d(c.get("inputs")).get("p") == 5)
    clone_id = c["id"]
    created.append(clone_id)

    outcome_c = _solve_and_wait(clone_id)
    rc = outcome_c.get("result") or {}
    _check("Clone solve: optimal",         rc.get("status") == "optimal")
    _check("Clone solve: 5 WHs",           len(_open_facility_ids(rc)) == 5)
    obj_clone = rc.get("objective") or 0
    _check("Clone obj ≈ parent obj  (same config)",
           abs(obj_clone - obj_p5) / max(obj_p5, 1) < 0.01,
           f"clone={obj_clone:,.0f}  parent={obj_p5:,.0f}")

    # ── Ownership: 404 on missing/cross-user scenario ─────────────────────────
    _step("GET /scenarios/9999999 → 404")
    status, _ = GET("/scenarios/9999999")
    _check("Missing scenario → 404",       status == 404, f"HTTP {status}")

    # ── List scenarios (spot check) ───────────────────────────────────────────
    _step("List all scenarios")
    status, all_sc = GET("/scenarios")
    _check("GET /scenarios → 200",         status == 200, f"HTTP {status}")
    all_ids = {s.get("id") for s in (all_sc if isinstance(all_sc, list) else [])}
    _check("Created scenarios appear in list",
           all(sid in all_ids for sid in created))

    # ── Cleanup ───────────────────────────────────────────────────────────────
    _step("Cleanup P-Median scenarios")
    _cleanup(created)
    for sid in created:
        st, _ = GET(f"/scenarios/{sid}")
        _check(f"Scenario {sid} deleted → 404", st == 404, f"HTTP {st}")


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 3 · Transport LP Lab  (Coal Mines → Power Stations)
# ─────────────────────────────────────────────────────────────────────────────
def journey_transport() -> None:
    _section("JOURNEY 3 · Transport LP Lab (Coal Mines → Power Stations)")
    created: list[int] = []

    base_inputs = {
        "distanceBands": [500, 1000, 1500, 2000],
        "gap": 0,
        "timeLimitSec": 120,
        "capacityFactor": 1.0,
        "singleSource": False,
        "capacityInactive": False,
    }

    _step("Create base Transport LP scenario")
    status, scen = POST("/scenarios", {
        "name": "Journey · Transport Base LP",
        "modelId": "transport-coal",
        "inputs": base_inputs,
    })
    b = _d(scen)
    _check("Create Transport → 201",       status == 201, f"HTTP {status} {b}")
    _check("modelId = transport-coal",     b.get("modelId") == "transport-coal")
    base_id = b["id"]
    created.append(base_id)

    outcome = _solve_and_wait(base_id)
    rb = outcome.get("result") or {}
    _check("Base LP: envelope status optimal", rb.get("status") == "optimal", rb.get("status", "?"))
    edges = rb.get("edges") or []
    station_ids = {e.get("toId") for e in edges}
    mine_ids    = {e.get("fromId") for e in edges}
    _check("Base LP: 15 stations served",  len(station_ids) == 15, f"got {len(station_ids)}")
    _check("Base LP: mine IDs ⊆ KY/WY/PA/IA", mine_ids <= {"KY", "WY", "PA", "IA"}, str(mine_ids))
    avg_dist = (rb.get("metrics") or {}).get("weightedAvgDistance") or 0
    _check("Base LP: avg distance in [100, 3000] mi", 100 < avg_dist < 3000, f"got {avg_dist}")
    obj_base = rb.get("objective") or 0

    # ── Clone → uncapacitated (LP relaxation) ─────────────────────────────────
    _step("Clone → set capacityInactive=True → solve uncapacitated LP")
    _, clone_uncap = POST(f"/scenarios/{base_id}/clone")
    uncap_id = _d(clone_uncap)["id"]
    created.append(uncap_id)
    PATCH(f"/scenarios/{uncap_id}", {
        "inputs": {**base_inputs, "capacityInactive": True},
    })
    outcome_u = _solve_and_wait(uncap_id)
    ru = outcome_u.get("result") or {}
    _check("Uncap LP: envelope status optimal", ru.get("status") == "optimal")
    obj_uncap = ru.get("objective") or 0
    _check("A/B obj(uncap) ≤ obj(cap)  — LP relaxation bound",
           obj_uncap <= obj_base * 1.001,
           f"uncap={obj_uncap:,.0f}  cap={obj_base:,.0f}")

    # ── Clone → under-capacity (factor=0.5, must be infeasible) ──────────────
    _step("Clone → set capacityFactor=0.5 → expect infeasible")
    _, clone_uc = POST(f"/scenarios/{base_id}/clone")
    uc_id = _d(clone_uc)["id"]
    created.append(uc_id)
    PATCH(f"/scenarios/{uc_id}", {
        "inputs": {**base_inputs, "capacityFactor": 0.5},
    })
    outcome_uc = _solve_and_wait(uc_id)
    ruc = outcome_uc.get("result") or {}
    _check("Under-cap (0.5×): envelope status infeasible  — capacity < demand",
           ruc.get("status") == "infeasible", ruc.get("status", "?"))

    # ── Cleanup ───────────────────────────────────────────────────────────────
    _step("Cleanup Transport scenarios")
    _cleanup(created)
    for sid in created:
        st, _ = GET(f"/scenarios/{sid}")
        _check(f"Scenario {sid} deleted → 404", st == 404, f"HTTP {st}")


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 4 · Brazil Capacitated P-Median Lab
# ─────────────────────────────────────────────────────────────────────────────
def journey_brazil() -> None:
    _section("JOURNEY 4 · Brazil Capacitated P-Median Lab")
    created: list[int] = []

    base_inputs = {
        "p": 7,
        "distanceBands": [500, 1000, 2000, 4000],
        "capacityMode": "uniform",
        "uniformCapacity": 20_000_000,
        "warehouseOverrides": [],
        "customerOverrides": [],
        "gap": 0.05,
        "timeLimitSec": 180,
        "singleSource": False,
        "addedWarehouses": [],
        "addedCustomers": [],
        "distanceOverrides": [],
    }

    # ── P=3, default cap=20M → infeasible (3×20M < 98.7M demand) ─────────────
    _step("Create Brazil P=3 scenario (expect infeasible: 3×20M=60M < 98.7M demand)")
    status, scen = POST("/scenarios", {
        "name": "Journey · Brazil P=3",
        "modelId": "p-median-brazil",
        "inputs": {**base_inputs, "p": 3},
    })
    b = _d(scen)
    _check("Create Brazil P=3 → 201",      status == 201, f"HTTP {status} {b}")
    _check("modelId = p-median-brazil",    b.get("modelId") == "p-median-brazil")
    p3_id = b["id"]
    created.append(p3_id)

    outcome3 = _solve_and_wait(p3_id)
    r3 = outcome3.get("result") or {}
    _check("Brazil P=3: envelope status infeasible  — 3×20M < 98.7M",
           r3.get("status") == "infeasible", r3.get("status", "?"))

    # ── P=7, default cap=20M → optimal (notebook default) ─────────────────────
    _step("Create Brazil P=7 scenario (notebook default, cap=20M)")
    status, scen7 = POST("/scenarios", {
        "name": "Journey · Brazil P=7",
        "modelId": "p-median-brazil",
        "inputs": base_inputs,
    })
    _check("Create Brazil P=7 → 201",      status == 201, f"HTTP {status}")
    p7_id = _d(scen7)["id"]
    created.append(p7_id)

    outcome7 = _solve_and_wait(p7_id)
    r7 = outcome7.get("result") or {}
    _check("Brazil P=7: envelope status optimal or feasible",
           r7.get("status") in ("optimal", "feasible"), r7.get("status", "?"))
    open7 = _open_facility_ids(r7)
    _check("Brazil P=7: 7 WHs open",       len(open7) == 7, str(open7))
    edges7 = r7.get("edges") or []
    region_ids = {e.get("toId") for e in edges7}
    _check("Brazil P=7: 25 regions served", len(region_ids) == 25, f"got {len(region_ids)}")
    _check("Brazil P=7: DF region present", "DF" in region_ids)
    _check("Brazil P=7: SE region present", "SE" in region_ids)
    _check("Brazil P=7: RR absent (removed in notebook)", "RR" not in region_ids)
    _check("Brazil P=7: TO absent (removed in notebook)", "TO" not in region_ids)
    obj_p7 = r7.get("objective") or 0

    # ── Clone P=7 → set P=5 → verify feasible (5×20M=100M ≥ 98.7M) ───────────
    _step("Clone P=7 → set P=5 → verify feasible (5×20M=100M ≥ 98.7M)")
    _, clone5 = POST(f"/scenarios/{p7_id}/clone")
    p5_id = _d(clone5)["id"]
    created.append(p5_id)
    PATCH(f"/scenarios/{p5_id}", {"name": "Journey · Brazil P=5", "inputs": {**base_inputs, "p": 5}})
    outcome5 = _solve_and_wait(p5_id)
    r5 = outcome5.get("result") or {}
    _check("Brazil P=5: envelope status optimal or feasible",
           r5.get("status") in ("optimal", "feasible"), r5.get("status", "?"))
    obj_p5 = r5.get("objective") or 0
    _check("A/B obj(P=7) ≤ obj(P=5)  — more WHs → lower cost",
           obj_p7 <= obj_p5 * 1.001,
           f"P=7={obj_p7:,.0f}  P=5={obj_p5:,.0f}")

    # ── Clone P=7 → P=10 (monotone in P) ─────────────────────────────────────
    _step("Clone P=7 → set P=10 → solve (P-monotonicity)")
    _, clone10 = POST(f"/scenarios/{p7_id}/clone")
    p10_id = _d(clone10)["id"]
    created.append(p10_id)
    PATCH(f"/scenarios/{p10_id}", {"name": "Journey · Brazil P=10", "inputs": {**base_inputs, "p": 10}})
    outcome10 = _solve_and_wait(p10_id)
    r10 = outcome10.get("result") or {}
    _check("Brazil P=10: envelope status optimal or feasible",
           r10.get("status") in ("optimal", "feasible"), r10.get("status", "?"))
    _check("Brazil P=10: exactly 10 WHs", len(_open_facility_ids(r10)) == 10,
           str(_open_facility_ids(r10)))
    obj_p10 = r10.get("objective") or 0
    _check("A/B obj(P=10) ≤ obj(P=7)",    obj_p10 <= obj_p7 * 1.001,
           f"P=10={obj_p10:,.0f}  P=7={obj_p7:,.0f}")

    # ── Cleanup ───────────────────────────────────────────────────────────────
    _step("Cleanup Brazil scenarios")
    _cleanup(created)
    for sid in created:
        st, _ = GET(f"/scenarios/{sid}")
        _check(f"Scenario {sid} deleted → 404", st == 404, f"HTTP {st}")


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 5 · Delivery Company Teaching Example (Chapter 5, modified)
# ─────────────────────────────────────────────────────────────────────────────
def journey_delivery() -> None:
    """`delivery-teaching-us` — 33 candidate DCs, 313 customers, a
    dollar-rate cost-adjustment toggle. Run 1 (toggle off) is the case
    study's Scenario 1 (pytest golden: objective 88,240,913,478.10, open
    {W1, W2, W60}, weightedAvgDistance 422.5511); Run 2 flips
    costAdjustEnabled on (Scenario 2 golden: open {W6, W43, W45},
    weightedAvgDistance 508.6534). This script asserts loose bounds, not
    the exact goldens — pytest (test_delivery.py) already owns those to
    4-5 significant figures; this journey only proves the HTTP/solve
    round-trip is wired end to end."""
    _section("JOURNEY 5 · Delivery Company Teaching Example")
    created: list[int] = []

    _step("Fetch /api/dataset?modelId=delivery-teaching-us")
    status, body = GET("/dataset?modelId=delivery-teaching-us")
    b = _d(body)
    _check("GET /dataset?modelId=delivery-teaching-us → 200", status == 200, f"HTTP {status}")
    whs = b.get("warehouses") or []
    cus = b.get("customers") or []
    _check("33 candidate DCs",             len(whs) == 33, f"got {len(whs)}")
    _check("313 customers",                len(cus) == 313, f"got {len(cus)}")
    warehouse_ids = {w.get("id") for w in whs}

    base_inputs = {
        "p": 3,
        "distanceBands": [400, 800, 1200, 1600],
        "gap": 0,
        "timeLimitSec": 300,
        "costAdjustEnabled": False,
        "distanceThreshold": 800,
        "costPerMile": 1,
        "costPerMileOver": 10,
        "laneCostOverrides": [],
    }

    # ── Run 1: toggle OFF (Scenario 1) ────────────────────────────────────────
    _step("Create scenario: costAdjustEnabled=False (Scenario 1)")
    status, scen = POST("/scenarios", {
        "name": "Journey · Delivery Scenario 1",
        "modelId": "delivery-teaching-us",
        "inputs": base_inputs,
    })
    b = _d(scen)
    _check("Create scenario → 201",        status == 201, f"HTTP {status} {b}")
    _check("modelId = delivery-teaching-us", b.get("modelId") == "delivery-teaching-us")
    base_id = b["id"]
    created.append(base_id)

    outcome1 = _solve_and_wait(base_id)
    r1 = outcome1.get("result") or {}
    _check("Run 1: job terminal status succeeded", outcome1.get("status") == "succeeded",
           outcome1.get("status", "?"))
    _check("Run 1: envelope status optimal", r1.get("status") == "optimal", r1.get("status", "?"))
    customers1 = {e.get("toId") for e in (r1.get("edges") or [])}
    _check("Run 1: 313 customers served", len(customers1) == 313, f"got {len(customers1)}")
    open1 = _open_facility_ids(r1)
    _check("Run 1: open ids ⊆ the 33 warehouse ids", open1 <= warehouse_ids, str(open1 - warehouse_ids))
    wad1 = (r1.get("metrics") or {}).get("weightedAvgDistance") or 0
    # Golden is 422.5511; [400, 450] survives a CBC tie but is tight enough
    # to catch a cost-per-unit number rendered under a distance label
    # (test_avg_distance_not_derived_from_objective's bug class).
    _check("Run 1: weightedAvgDistance in [400, 450]", 400 <= wad1 <= 450, f"got {wad1}")

    # ── Run 2: toggle ON (Scenario 2) ─────────────────────────────────────────
    _step("PATCH costAdjustEnabled=True → re-solve (Scenario 2)")
    status, patched = PATCH(f"/scenarios/{base_id}", {"inputs": {**base_inputs, "costAdjustEnabled": True}})
    _check("PATCH → 200",                  status == 200, f"HTTP {status}")
    _check("PATCH marks scenario stale",   _d(patched).get("stale") is True)

    outcome2 = _solve_and_wait(base_id)
    r2 = outcome2.get("result") or {}
    _check("Run 2: envelope status optimal", r2.get("status") == "optimal", r2.get("status", "?"))
    open2 = _open_facility_ids(r2)
    _check("Run 2: open set changes with the toggle on", open2 != open1, f"{open2} == {open1}")
    wad2 = (r2.get("metrics") or {}).get("weightedAvgDistance") or 0
    # Golden is 508.6534.
    _check("Run 2: weightedAvgDistance in [490, 530]", 490 <= wad2 <= 530, f"got {wad2}")

    # ── Cleanup ───────────────────────────────────────────────────────────────
    _step("Cleanup Delivery scenarios")
    _cleanup(created)
    for sid in created:
        st, _ = GET(f"/scenarios/{sid}")
        _check(f"Scenario {sid} deleted → 404", st == 404, f"HTTP {st}")


# ─────────────────────────────────────────────────────────────────────────────
# JOURNEY 6 · Super Model (SM-14)
# ─────────────────────────────────────────────────────────────────────────────
_REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../../../.."))
_SUPER_SAMPLE = os.path.join(_REPO_ROOT, "artifacts/studio/public/samples/super-model-sample.json")
_SUPER_DEFAULTS = os.path.join(_REPO_ROOT, "artifacts/studio/src/lib/superDefaults.json")


def journey_super() -> None:
    """`super-model` — import the shipped sample as the raw JSON body of
    `POST /scenarios/:id/network/import?mode=replace`, precheck, solve with real
    CBC, and assert the Chapter 9 ground truth (objective 254060828.6157,
    open {wh-11, wh-14}; the sample FORCES both open at p=2, so the objective
    is the optimality proof). Also proves cross-user isolation (404, hard rule 5)."""
    global _session_cookie
    _section("JOURNEY 6 · Super Model")
    created: list[int] = []
    owner_cookie = _session_cookie

    try:
        with open(_SUPER_SAMPLE, encoding="utf-8") as fh:
            sample = json.load(fh)
        with open(_SUPER_DEFAULTS, encoding="utf-8") as fh:
            defaults = json.load(fh)
    except OSError as exc:
        _check("Load super-model sample + defaults files", False, str(exc))
        return

    _step("POST /scenarios (modelId=super-model, empty default inputs)")
    status, scen = POST("/scenarios", {"name": f"Journey Super {_run_id}", "modelId": "super-model", "inputs": defaults})
    sid = _d(scen).get("id")
    _check("Create super-model scenario → 201", status == 201 and sid is not None, f"HTTP {status} {str(scen)[:200]}")
    if sid is None:
        return
    created.append(sid)

    try:
        _step(f"POST /scenarios/{sid}/network/import?mode=replace (sample as raw body)")
        status, body = POST(f"/scenarios/{sid}/network/import?mode=replace", sample, timeout=60)
        imported = _d(_d(body).get("scenario")).get("inputs") or {}
        _check("Import (replace) → 200", status == 200, f"HTTP {status} {str(body)[:300]}")
        _check("Imported 100 customers", len(imported.get("customers") or []) == 100,
               f"got {len(imported.get('customers') or [])}")

        _step("GET precheck")
        status, body = GET(f"/scenarios/{sid}/precheck")
        _check("Precheck → 200 ok=true", status == 200 and _d(body).get("ok") is True, f"HTTP {status} {str(body)[:300]}")

        solved = _solve_and_wait(sid, poll_timeout=240)
        _check("Job terminal status = succeeded", solved.get("status") == "succeeded", f"status={solved.get('status')}")
        res = solved.get("result") or {}
        m = _d(res.get("metrics"))
        obj = res.get("objective")
        _check("Objective ≈ 254060828.6157 (rel 1e-6)",
               isinstance(obj, (int, float)) and abs(obj - 254060828.6157) <= 1e-6 * 254060828.6157, f"objective={obj}")
        open_ids = set(m.get("openFacilityIds") or [])
        _check("Open warehouses == {wh-11, wh-14}", open_ids == {"wh-11", "wh-14"}, f"open={sorted(open_ids)}")
        _check("metrics.plantVariableCost == 0", m.get("plantVariableCost") == 0, f"plantVariableCost={m.get('plantVariableCost')}")
        tc, ib, ob, pv = m.get("totalCost"), m.get("inboundCost"), m.get("outboundCost"), m.get("plantVariableCost")
        # solve.py rounds each of the four to 2 dp independently, so the sum can
        # drift by up to 1.5 cents of rounding; 0.011 covers three half-cent errors.
        _check("totalCost ≈ inbound + outbound + plantVariableCost (2-dp rounding tolerance)",
               all(isinstance(x, (int, float)) for x in (tc, ib, ob, pv)) and abs(tc - (ib + ob + pv)) <= 0.011,
               f"total={tc} inbound={ib} outbound={ob} plantVariable={pv}")

        _step("Cross-user isolation — a second user cannot see or import into the scenario")
        st, body = GET(f"/scenarios/{sid}")
        before_updated = _d(body).get("updatedAt")
        _check("Owner scenario has updatedAt before the attempt", st == 200 and before_updated is not None, f"HTTP {st}")
        _session_cookie = None
        other_email = f"journey_super_other_{_run_id}@example.test"
        st, _ = register_account(other_email, TEST_PASSWORD)
        _check("Register second user → 201", st == 201, f"HTTP {st}")
        if not _check("Second user session cookie is set", _session_cookie is not None):
            return
        st, _ = GET(f"/scenarios/{sid}")
        _check("Other user GET scenario → 404", st == 404, f"HTTP {st}")
        # A valid, observably different payload (3 customers): only ownership can block it.
        # Demand rows and distance overrides are filtered to the kept customers so the
        # payload is self-consistent (an inconsistent one would 422 for the owner too).
        keep = sample["customers"][:3]
        keep_ids = {c["id"] for c in keep}
        other_payload = {
            **sample,
            "customers": keep,
            "demand": [d for d in sample["demand"] if d["customerId"] in keep_ids],
            "distanceOverrides": [o for o in sample["distanceOverrides"]
                                  if o["fromId"] not in {c["id"] for c in sample["customers"]} - keep_ids
                                  and o["toId"] not in {c["id"] for c in sample["customers"]} - keep_ids],
        }
        st, _ = POST(f"/scenarios/{sid}/network/import?mode=replace", other_payload, timeout=60)
        _check("Other user import → 404", st == 404, f"HTTP {st}")
        _session_cookie = owner_cookie
        st, body = GET(f"/scenarios/{sid}")
        _check("Owner's data intact: still 100 customers and updatedAt unchanged",
               st == 200 and len(_d(_d(body).get("inputs")).get("customers") or []) == 100
               and _d(body).get("updatedAt") == before_updated,
               f"HTTP {st} updatedAt before={before_updated} after={_d(body).get('updatedAt')}")
    finally:
        _session_cookie = owner_cookie
        _cleanup(created)


# ─────────────────────────────────────────────────────────────────────────────
# Entry point
# ─────────────────────────────────────────────────────────────────────────────
JOURNEYS: dict[str, Any] = {
    "auth":      journey_auth,
    "dataset":   journey_dataset,
    "pmedian":   journey_pmedian,
    "transport": journey_transport,
    "delivery":  journey_delivery,
    "brazil":    journey_brazil,
    "super":     journey_super,
}


def main() -> None:
    if not _is_loopback(BASE_URL) and not ALLOW_REMOTE:
        sys.exit(f"Refusing non-loopback BASE_URL {BASE_URL}: this suite creates accounts and scenarios. Pass --allow-remote to override (sign-up will still refuse).")
    print(f"\n  Base URL : {BASE_URL}")
    print(f"  Test user: {TEST_EMAIL}")
    print(f"  Section  : {SECTION}")

    if SECTION == "all":
        for fn in JOURNEYS.values():
            fn()
    elif SECTION in JOURNEYS:
        journey_auth()
        if SECTION != "auth":
            JOURNEYS[SECTION]()
    else:
        print(f"Unknown section '{SECTION}'. Choose: {', '.join(JOURNEYS)} or 'all'")
        sys.exit(1)

    _step("Final logout")
    status, b = POST("/auth/logout")
    _check("Final logout → 200",           status == 200, f"HTTP {status}")

    total, passed, failed = _counts["total"], _counts["passed"], _counts["failed"]
    bar = "═" * 62
    print(f"\n{bar}")
    print(f"  SUMMARY  {passed}/{total} passed  {'✓ ALL PASS' if failed == 0 else f'✗ {failed} FAILED'}")
    print(bar)
    if _failures:
        print("\nFailed checks:")
        for msg in _failures:
            print(f"  ✗  {msg}")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()
