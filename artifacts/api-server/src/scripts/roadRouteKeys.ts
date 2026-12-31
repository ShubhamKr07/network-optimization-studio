// RRT (RT-9, §13) — read-only, offline: prints the exact pair_key set of the lanes of a solved result, through the same
// `laneKeys` the queue and the endpoint use. No DB connection, no ORS key.
//   pnpm --filter api-server exec tsx ./src/scripts/roadRouteKeys.ts <modelId> --result result.json [--scenario-inputs inputs.json]
import { readFileSync } from "node:fs";
import { laneKeys, type LaneEdge } from "../services/roadRouteLanes.js";

export function roadRouteKeys(modelId: string, edges: LaneEdge[], inputs: object = {}) {
  const keys = [...new Set(laneKeys(modelId, inputs, edges).filter((l) => !l.zero).map((l) => l.key))];
  return { model: modelId, count: keys.length, keys };
}

if (process.argv[1]?.endsWith("roadRouteKeys.ts")) {
  const [modelId, ...rest] = process.argv.slice(2);
  const arg = (f: string) => { const i = rest.indexOf(f); return i >= 0 ? rest[i + 1] : undefined; };
  const resultFile = arg("--result");
  if (!modelId || !resultFile) { console.error("usage: roadRouteKeys.ts <modelId> --result result.json [--scenario-inputs inputs.json]"); process.exit(2); }
  const inputsFile = arg("--scenario-inputs");
  const result = JSON.parse(readFileSync(resultFile, "utf8")) as { edges: LaneEdge[] };
  console.log(JSON.stringify(roadRouteKeys(modelId, result.edges, inputsFile ? JSON.parse(readFileSync(inputsFile, "utf8")) : {})));
}
