import { and, eq, sql } from "drizzle-orm";
import { scenariosTable } from "@workspace/db";

const norm = (s: string) => s.trim().toLowerCase();

/** "Base" -> "Base (2)" -> "Base (3)". Case-insensitive, trimmed; a requested "(n)" suffix increments n. */
export function nextFreeName(requested: string, taken: readonly string[]): string {
  const used = new Set(taken.map(norm));
  if (!used.has(norm(requested))) return requested;
  const m = /^(.*?)\s*\((\d+)\)$/.exec(requested.trim());
  const base = m ? m[1] : requested.trim();
  for (let n = m ? Number(m[2]) + 1 : 2; ; n++) {
    const candidate = `${base} (${n})`;
    if (!used.has(norm(candidate))) return candidate;
  }
}

/**
 * Per user AND model (OQ-12). Takes a transaction-scoped advisory lock first so two simultaneous
 * writes by one user serialise; callers that also lock the scenario row must call this BEFORE that
 * lock (same order everywhere, no deadlock). `excludeId` is the scenario being renamed.
 */
export async function reserveName(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- drizzle's tx type is not exported
  tx: any,
  userId: string,
  modelId: string,
  requested: string,
  excludeId?: number,
): Promise<string> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`${userId}:${modelId}`}))`);
  const rows: { id: number; name: string }[] = await tx.select({ id: scenariosTable.id, name: scenariosTable.name }).from(scenariosTable)
    .where(and(
      eq(scenariosTable.userId, userId),
      eq(scenariosTable.modelId, modelId),
    ));
  return nextFreeName(requested, rows.filter((r) => r.id !== excludeId).map((r) => r.name));
}
