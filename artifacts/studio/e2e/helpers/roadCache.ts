/**
 * ROAD-4 — seed the shared road cache (and read solve_jobs) through psql, every value bound by psql itself
 * (`:'name'` variables on stdin), same pattern as adminDb.ts. Needs DATABASE_URL (local e2e gate only).
 *
 * The cache is global and immutable (spec §5), so a spec never deletes by LIKE, window or count: `seedRoad`
 * returns the EXACT keys it inserted (rows that already existed are left alone and not returned), and
 * `deleteRoadKeys` removes only those.
 */
import { execFileSync } from "node:child_process";

function psql(sql: string, vars: Record<string, string>): string[] {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required (local e2e gate only)");
  const args = [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  return execFileSync("psql", args, { input: sql, encoding: "utf8", timeout: 30_000 }).trim().split("\n").filter(Boolean);
}

export interface Coord { lat: number; lng: number }
// = services/roadPairKey.ts pairKey (kept inline: e2e does not import server code).
const f5 = (x: number): string => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };
export const roadKey = (from: Coord, to: Coord): string => `driving-hgv|${f5(from.lat)},${f5(from.lng)}|${f5(to.lat)},${f5(to.lng)}`;

const pgArray = (xs: string[]) => `{${xs.map(x => `"${x}"`).join(",")}}`;

/** Insert `{key, miles}` rows (miles null = unroutable). Returns the keys actually inserted. */
export function seedRoad(rows: { key: string; miles: number | null }[]): string[] {
  if (!rows.length) return [];
  return psql(
    "INSERT INTO road_distance_cache (pair_key, miles) SELECT k, m FROM unnest(:'keys'::text[], :'miles'::double precision[]) AS t(k, m) ON CONFLICT DO NOTHING RETURNING pair_key;\n",
    { keys: pgArray(rows.map(r => r.key)), miles: `{${rows.map(r => (r.miles === null ? "NULL" : String(r.miles))).join(",")}}` },
  );
}

export function deleteRoadKeys(keys: string[]): void {
  if (!keys.length) return;
  psql("DELETE FROM road_distance_cache WHERE pair_key = ANY(:'keys'::text[]);\n", { keys: pgArray(keys) });
}

export function countSolveJobs(scenarioId: string | number): number {
  return Number(psql("SELECT count(*) FROM solve_jobs WHERE scenario_id = :'id'::int;\n", { id: String(scenarioId) })[0] ?? "0");
}

/** A previously solved scenario: a real result row solved an hour ago, inputs last edited two hours ago (so it is NOT stale until edited). */
export function seedStoredResult(scenarioId: string | number, result: unknown): void {
  psql(
    "UPDATE scenarios SET result = :'r'::jsonb, solved_at = now() - interval '1 hour', inputs_updated_at = now() - interval '2 hours' WHERE id = :'id'::int;\n",
    { r: JSON.stringify(result), id: String(scenarioId) },
  );
}
