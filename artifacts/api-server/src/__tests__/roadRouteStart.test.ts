// RRT-1 — start is a no-op while the switch is off: no leader lock is ever taken.
import { describe, it, expect, afterAll } from "vitest";
import { pool } from "@workspace/db";
import { setRoadRouteLockKeyForTests, startRoadRouteWorker, stopRoadRouteWorker } from "../services/roadRouteWorker.js";

const LOCK = 7_500_000 + Math.floor(Math.random() * 90_000);
const env = { k: process.env.ORS_API_KEY, e: process.env.ROAD_ROUTES_ENABLED };
afterAll(() => {
  setRoadRouteLockKeyForTests(null);
  if (env.k === undefined) delete process.env.ORS_API_KEY; else process.env.ORS_API_KEY = env.k;
  if (env.e === undefined) delete process.env.ROAD_ROUTES_ENABLED; else process.env.ROAD_ROUTES_ENABLED = env.e;
});
describe("startRoadRouteWorker", () => {
  it("does nothing when ROAD_ROUTES_ENABLED is unset or the key is missing", async () => {
    setRoadRouteLockKeyForTests(LOCK);
    for (const [k, e] of [["dummy", undefined], [undefined, "1"]] as const) {
      if (k) process.env.ORS_API_KEY = k; else delete process.env.ORS_API_KEY;
      if (e) process.env.ROAD_ROUTES_ENABLED = e; else delete process.env.ROAD_ROUTES_ENABLED;
      startRoadRouteWorker();
      await new Promise((r) => setTimeout(r, 150));
      expect((await pool.query("select count(*)::int c from pg_locks where locktype = 'advisory' and objid = $1", [LOCK])).rows[0].c).toBe(0);
      await stopRoadRouteWorker();
    }
  });
});
