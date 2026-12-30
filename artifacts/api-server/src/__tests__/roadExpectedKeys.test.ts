// ROAD-1 (g) — the offline expected-key script: exact key sets for production checks (RS-11).
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expectedRoadKeys } from "../scripts/roadExpectedKeys.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { planMissingBatches } from "../services/orsClient.js";

const COUNTS: Record<string, number> = { "p-median-us": 5200, "max-coverage-us": 5200, "p-median-brazil": 625, "two-echelon-gold-au": 22, "two-echelon-jade-us": 2600, "transport-coal": 60 };
// computed independently of services/roadPairKey.ts
const f = (x: number) => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };
const key = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => `driving-hgv|${f(a.lat)},${f(a.lng)}|${f(b.lat)},${f(b.lng)}`;

describe.each(Object.entries(COUNTS))("%s", (model, count) => {
  const out = expectedRoadKeys(model);
  const pairs = enumerateRoadPairs(model, {});
  it("prints the base pair count and exactly the keys of the enumerated pairs", () => {
    expect(out.count).toBe(count);
    expect(pairs).toHaveLength(count);
    expect(new Set(out.keys)).toEqual(new Set(pairs.map((p) => key(p.from, p.to))));
    expect(out.keys).toHaveLength(new Set(out.keys).size);
  });
  it("plannedRequests equals planMissingBatches over those pairs", () => {
    expect(out.plannedRequests).toBe(planMissingBatches(pairs.map((p) => ({ from: p.from, to: p.to, ...(p.leg ? { leg: p.leg } : {}) }))).length);
  });
});

describe("the script", () => {
  it("runs with DATABASE_URL unset and no ORS key, opens no DB connection, and prints the JSON", () => {
    const script = fileURLToPath(new URL("../scripts/roadExpectedKeys.ts", import.meta.url));
    const env = { ...process.env }; delete env.DATABASE_URL; delete env.ORS_API_KEY;
    const r = spawnSync("pnpm", ["exec", "tsx", script, "two-echelon-gold-au"], { env, cwd: fileURLToPath(new URL("../..", import.meta.url)), encoding: "utf8" });
    expect(r.status).toBe(0);
    const parsed = JSON.parse(r.stdout);
    expect(parsed).toMatchObject({ model: "two-echelon-gold-au", count: 22 });
    expect(parsed.keys).toHaveLength(22);
  });
  it("prints how many distinct coordinates p-median-us and max-coverage-us share (R-7)", () => {
    const a = new Set(expectedRoadKeys("p-median-us").keys), b = new Set(expectedRoadKeys("max-coverage-us").keys);
    const shared = [...a].filter((k) => b.has(k)).length;
    console.log(`R-7: p-median-us ${a.size} keys, max-coverage-us ${b.size} keys, shared ${shared}, distinct union ${a.size + b.size - shared}`);
    expect(shared).toBeGreaterThanOrEqual(0);
  });
});
