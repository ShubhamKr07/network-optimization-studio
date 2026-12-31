// RRT-1 — the production writer, real Postgres: a Directions row has NO user and kind 'directions'; Matrix rows keep kind NULL.
import { describe, it, expect, afterAll } from "vitest";
import { and, eq, gt, inArray } from "drizzle-orm";
import { db, usersTable, roadFetchLogTable } from "@workspace/db";
import { logRoadFetch } from "../services/roadFetchLog.js";
import { getAdminRoadUsage } from "../services/adminRoadUsage.js";

const ids: number[] = [];
const userId = `rrt-log-${Date.now()}-${Math.random().toString(36).slice(2)}`;
afterAll(async () => {
  if (ids.length) await db.delete(roadFetchLogTable).where(inArray(roadFetchLogTable.id, ids));
  await db.delete(usersTable).where(eq(usersTable.id, userId));
});
const maxId = async () => (await db.select({ id: roadFetchLogTable.id }).from(roadFetchLogTable).orderBy(roadFetchLogTable.id).limit(1_000_000)).at(-1)?.id ?? 0;

describe("logRoadFetch kinds", () => {
  it("writes a NULL-user directions row and a matrix row with kind NULL", async () => {
    await db.insert(usersTable).values({ id: userId, email: `${userId}@example.test` });
    const base = await maxId();
    await logRoadFetch({ kind: "directions", userId: null, requests: 7, pairs: 3, unroutable: 5, outcome: "ok" });
    await logRoadFetch({ userId, requests: 11, pairs: 13, unroutable: 17, outcome: "ok" });
    const dir = await db.select().from(roadFetchLogTable).where(and(gt(roadFetchLogTable.id, base), eq(roadFetchLogTable.requests, 7), eq(roadFetchLogTable.unroutable, 5)));
    const mat = await db.select().from(roadFetchLogTable).where(eq(roadFetchLogTable.userId, userId));
    ids.push(...dir.map((r) => r.id), ...mat.map((r) => r.id));
    expect(dir[0]).toMatchObject({ userId: null, kind: "directions", requests: 7, pairs: 3 });
    expect(mat).toHaveLength(1);
    expect(mat[0]!.kind).toBeNull();
  });
  it("Matrix totals over a range holding both kinds ignore the Directions row", async () => {
    const DAY = "2026-02-14";
    const base = await maxId();
    await logRoadFetch({ kind: "directions", userId: null, requests: 7, pairs: 3, unroutable: 5, outcome: "ok" });
    await logRoadFetch({ userId, requests: 11, pairs: 13, unroutable: 17, outcome: "ok" });
    const mine = await db.select({ id: roadFetchLogTable.id, kind: roadFetchLogTable.kind, userId: roadFetchLogTable.userId }).from(roadFetchLogTable)
      .where(and(gt(roadFetchLogTable.id, base), eq(roadFetchLogTable.requests, 7)));
    const mat = await db.select({ id: roadFetchLogTable.id }).from(roadFetchLogTable).where(and(gt(roadFetchLogTable.id, base), eq(roadFetchLogTable.userId, userId), eq(roadFetchLogTable.requests, 11)));
    ids.push(...mine.map((r) => r.id), ...mat.map((r) => r.id));
    const before = await getAdminRoadUsage({ from: DAY, to: DAY });
    await db.update(roadFetchLogTable).set({ startedAt: new Date(`${DAY}T18:00:00Z`) }).where(inArray(roadFetchLogTable.id, [...mine.map((r) => r.id), ...mat.map((r) => r.id)]));
    const after = await getAdminRoadUsage({ from: DAY, to: DAY });
    expect(after.totals.requests - before.totals.requests).toBe(11);       // the Matrix row only
    expect(after.totals.pairs - before.totals.pairs).toBe(13);
    expect(after.totals.unroutable - before.totals.unroutable).toBe(17);
  });
});
