// ROAD (RS-11) — read-only, offline: prints the exact pair_key set a fetch of a model's base network (or of a scenario's
// inputs) would need, so every production check and rollback names exact keys and never a count, LIKE or time window.
//   pnpm --filter api-server exec tsx ./src/scripts/roadExpectedKeys.ts <modelId> [--scenario-inputs file.json]
// No DB connection, no ORS key.
import { readFileSync } from "node:fs";
import { enumerateRoadPairs } from "../services/distanceMethod.js";
import { planMissingBatches } from "../services/orsClient.js";
import { pairKey } from "../services/roadPairKey.js";

export function expectedRoadKeys(modelId: string, inputs: object = {}) {
  const pairs = enumerateRoadPairs(modelId, inputs);
  const keys = [...new Set(pairs.map((p) => pairKey(p.from, p.to)))];
  return { model: modelId, count: keys.length, keys, plannedRequests: planMissingBatches(pairs).length };
}

if (process.argv[1]?.endsWith("roadExpectedKeys.ts")) {
  const [modelId, flag, file] = process.argv.slice(2);
  if (!modelId) { console.error("usage: roadExpectedKeys.ts <modelId> [--scenario-inputs file.json]"); process.exit(2); }
  const inputs = flag === "--scenario-inputs" && file ? JSON.parse(readFileSync(file, "utf8")) : {};
  console.log(JSON.stringify(expectedRoadKeys(modelId, inputs)));
}
