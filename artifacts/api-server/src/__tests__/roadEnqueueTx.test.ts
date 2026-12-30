// ROAD-R1 H1 — enqueueScenarioSolve runs resolveSolveInput inside db.transaction. The resolver's cache reads/writes must use that
// transaction's connection: a second pool checkout per in-flight enqueue deadlocks the pool at max connections. Proof: rows that
// exist ONLY inside an uncommitted transaction are visible through the passed `tx` and invisible to the pool, and legacy adoption
// writes through `tx` (rolled back here, so nothing persists and nothing needs cleanup).
import { describe, it, expect } from "vitest";
import { db } from "@workspace/db";
import { lookupRoad, storeRoad } from "../services/roadCache.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { pairKey } from "../services/roadPairKey.js";
import { superNet, legacyBlob, REQUIRED_PAIRS } from "./fixtures/superRoadNet.js";

const ROLLBACK = new Error("rollback");
const inRolledBackTx = (fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<void>) =>
  expect(db.transaction(async (tx) => { await fn(tx); throw ROLLBACK; })).rejects.toBe(ROLLBACK);

describe("road cache access inside a transaction uses the transaction", () => {
  it("lookupRoad(keys, tx) sees a row only the transaction has; the pool does not", async () => {
    const key = JSON.stringify(["r1-tx", Math.random()]);
    await inRolledBackTx(async (tx) => {
      await storeRoad([{ key, miles: 3.5 }], undefined, tx);
      expect((await lookupRoad([key], tx)).get(key)?.miles).toBe(3.5);
      expect((await lookupRoad([key])).size).toBe(0);
    });
  });
  it("resolveSolveInput(super, tx) adopts a legacy blob through tx: the adopted rows exist inside tx and never reach the pool", async () => {
    const v = superNet();
    const keys = enumerateRoadPairs("super-model", v).map((p) => pairKey(p.from, p.to));
    await inRolledBackTx(async (tx) => {
      const { resolved } = await resolveSolveInput({ modelId: "super-model", inputs: { ...v, roadDistances: legacyBlob(v, REQUIRED_PAIRS) } }, tx);
      expect(resolved).not.toBeNull();
      expect((await lookupRoad(keys, tx)).size).toBe(8);
      expect((await lookupRoad(keys)).size).toBe(0);
    });
  });
});
