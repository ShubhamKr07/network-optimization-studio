import { execFileSync } from "node:child_process";
// The SAME guard the unattended purge uses (localhost only unless PURGE_ALLOW_HOST names a throwaway host for this invocation).
// The relative path crosses a package boundary on purpose: one guard, one definition.
import { assertPurgeableDatabase } from "../../../../scripts/src/lib/assertLocalDatabase";

/** Every value is bound by psql itself (`:'name'` on stdin). Returns every non-empty output line. Local e2e gate only. */
export function psqlLocalLines(sql: string, vars: Record<string, string>, timeout = 15_000): string[] {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required (local e2e gate only)");
  assertPurgeableDatabase(url);   // throws BEFORE a psql process exists
  const args = [url, "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1"];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  // libpq also reads PGHOST/PGHOSTADDR/PGSERVICE*, which can redirect a connection the URL check approved: strip them.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(PGHOST|PGSERVICE)/.test(k)));
  return execFileSync("psql", args, { input: sql, encoding: "utf8", timeout, env }).trim().split("\n").filter(Boolean);
}

/** First output line only ("" when there is none). */
export function psqlLocal(sql: string, vars: Record<string, string>): string {
  return psqlLocalLines(sql, vars)[0] ?? "";
}
