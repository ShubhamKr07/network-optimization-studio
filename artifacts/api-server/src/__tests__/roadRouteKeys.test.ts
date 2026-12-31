// RRT-1 — the offline script prints exactly the keys the queue computes (same laneKeys), with no DB and no ORS key.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { ROUTE_KEY_VERSION } from "../services/roadPairKey.js";
import { roadRouteKeys } from "../scripts/roadRouteKeys.js";

const f = (x: number) => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };
const key = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => `v${ROUTE_KEY_VERSION}|driving-hgv|${f(a.lat)},${f(a.lng)}|${f(b.lat)},${f(b.lng)}`;
const pairs = enumerateRoadPairs("two-echelon-gold-au", {}).slice(0, 8);
const edges = pairs.map((p) => ({ fromId: p.from.id, toId: p.to.id, ...(p.leg ? { leg: p.leg } : {}) }));

describe("roadRouteKeys", () => {
  it("the function equals the independently computed set", () => {
    const out = roadRouteKeys("two-echelon-gold-au", edges);
    expect(new Set(out.keys)).toEqual(new Set(pairs.map((p) => key(p.from, p.to))));
    expect(out.count).toBe(out.keys.length);
  });
  it("the CLI runs with DATABASE_URL and ORS_API_KEY unset and prints the JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "rrt-keys-"));
    const file = join(dir, "result.json"); writeFileSync(file, JSON.stringify({ edges }));
    const env = { ...process.env }; delete env.DATABASE_URL; delete env.ORS_API_KEY;
    const script = fileURLToPath(new URL("../scripts/roadRouteKeys.ts", import.meta.url));
    const r = spawnSync("pnpm", ["exec", "tsx", script, "two-echelon-gold-au", "--result", file], { env, cwd: fileURLToPath(new URL("../..", import.meta.url)), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(roadRouteKeys("two-echelon-gold-au", edges));
  });
});
