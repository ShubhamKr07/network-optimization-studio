// ROAD-5 — real HTTP app + real Postgres; rows are written by the real writer (logRoadFetch). Requires DATABASE_URL.
// Seed lives in January 2026 (CST, UTC-6) with exact-id cleanup, so no real row shares the range.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, roadFetchLogTable } from "@workspace/db";
import { logRoadFetch, type RoadFetchOutcome } from "../services/roadFetchLog.js";
import { GetAdminRoadUsageResponse } from "@workspace/api-zod";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";

const Q = "?from=2026-01-10&to=2026-01-12";
const userIds: string[] = [];
const logIds: number[] = [];
let admin = "", asStudent = "";

async function register(role: string) {
  const email = `road5-${role}-${Math.random().toString(36).slice(2)}@test.com`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  const id = res.body.user.id as string;
  userIds.push(id);
  await db.update(usersTable).set({ role }).where(eq(usersTable.id, id));
  return { id, cookie: (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]! };
}
type Row = [number, number, number, RoadFetchOutcome, string]; // requests, pairs, unroutable, outcome, ISO instant
// Writes through the real logRoadFetch, then moves the new rows into the seed range.
async function seed(userId: string, rows: Row[]) {
  for (const [requests, pairs, unroutable, outcome] of rows) await logRoadFetch({ userId, requests, pairs, unroutable, outcome });
  const mine = await db.select({ id: roadFetchLogTable.id }).from(roadFetchLogTable).where(eq(roadFetchLogTable.userId, userId)).orderBy(roadFetchLogTable.id);
  for (const [i, m] of mine.entries()) {
    await db.update(roadFetchLogTable).set({ startedAt: new Date(rows[i]![4]) }).where(eq(roadFetchLogTable.id, m.id));
    logIds.push(m.id);
  }
}

beforeAll(async () => {
  const s1 = await register("student"), s2 = await register("instructor"), a = await register("admin"), d = await register("student");
  admin = a.cookie; asStudent = s1.cookie;
  await seed(s1.id, [[3, 100, 1, "ok", "2026-01-10T18:00:00Z"], [0, 0, 0, "cooldown", "2026-01-10T18:01:00Z"], [0, 0, 0, "busy", "2026-01-10T18:02:00Z"]]);
  await seed(d.id, [[2, 0, 0, "failed", "2026-01-10T19:00:00Z"]]);
  await seed(s2.id, [[250, 5, 0, "ok", "2026-01-11T18:00:00Z"], [0, 0, 0, "quota", "2026-01-11T18:05:00Z"]]);
  await seed(a.id, [[500, 1, 0, "ok", "2026-01-12T18:00:00Z"]]);
  await db.delete(usersTable).where(eq(usersTable.id, d.id)); // FK SET NULL: its row stays, unlinked
});

afterAll(async () => {
  await db.delete(roadFetchLogTable).where(inArray(roadFetchLogTable.id, logIds));
  await db.delete(usersTable).where(inArray(usersTable.id, userIds));
});

const get = (q: string, cookie = admin) => request(app).get("/api/admin/road/usage" + q).set("Cookie", cookie);

describe("GET /api/admin/road/usage", () => {
  it("404s signed-out and non-admin callers; unknown road paths keep the JSON 404", async () => {
    expect((await request(app).get("/api/admin/road/usage" + Q)).status).toBe(404);
    const res = await get(Q, asStudent);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: "Not found" });
    expect((await request(app).get("/api/admin/road/nope" + Q).set("Cookie", admin)).body).toEqual({ error: "Not found" });
  });

  it("422s a reversed, future and over-90-day range with sentences", async () => {
    for (const q of ["?from=2026-01-12&to=2026-01-10", "?from=2099-01-01&to=2099-01-02", "?from=2026-01-01&to=2026-06-01", "?from=x&to=y"]) {
      const res = await get(q);
      expect(res.status).toBe(422);
      expect(res.body.error).toMatch(/^[A-Z][^[{]*\.$/);
    }
  });

  it("aggregates every role per Chicago day, zeros included; quota/cooldown/busy are counted apart from requests", async () => {
    const res = await get(Q);
    expect(res.status).toBe(200);
    expect(res.body.dailyLimit).toBe(500);
    expect(res.body.reviewThreshold).toBe(250);
    expect(res.body.days).toMatchObject([
      { date: "2026-01-10", requests: 5, fetches: 2, pairs: 100, unroutable: 1, quota: 0, failed: 1, cooldown: 1, busy: 1 },
      { date: "2026-01-11", requests: 250, fetches: 2, pairs: 5, unroutable: 0, quota: 1, failed: 0, cooldown: 0, busy: 0 },
      { date: "2026-01-12", requests: 500, fetches: 1, pairs: 1, unroutable: 0, quota: 0, failed: 0, cooldown: 0, busy: 0 },
    ]);
    expect(res.body.totals).toMatchObject({ requests: 755, fetches: 5, pairs: 106, unroutable: 1, quota: 1, failed: 1, cooldown: 1, busy: 1, peakDayRequests: 500 });
    const zero = await get("?from=2026-01-05&to=2026-01-06");
    expect(zero.body.days.map((d: { requests: number }) => d.requests)).toEqual([0, 0]);
    expect(zero.body.topStudents).toEqual([]);
  });

  it("topStudents follows the role switch, ranks by requests, excludes deleted accounts, and is rank labels only", async () => {
    const off = (await get(Q)).body.topStudents;
    expect(off).toEqual([
      { label: "Student 1", fetches: 2, requests: 250, pairs: 5, unroutable: 0 },
      { label: "Student 2", fetches: 1, requests: 3, pairs: 100, unroutable: 1 },
    ]);
    const on = (await get(Q + "&includeAdmins=true")).body;
    expect(on.topStudents.map((s: { requests: number }) => s.requests)).toEqual([500, 250, 3]);
    expect(on.totals.requests).toBe(755); // day totals ignore the switch
    expect((await get(Q + "&includeAdmins=false")).body.topStudents).toEqual(off);
  });

  it("carries no ids or account fields anywhere, and validates against the generated response schema", async () => {
    const { body } = await get(Q + "&includeAdmins=true");
    expect(Object.keys(body).sort()).toEqual(["dailyLimit", "days", "directionsDailyLimit", "queue", "reviewThreshold", "routeCache", "topStudents", "totals", "worker"]);
    for (const s of body.topStudents) { expect(Object.keys(s).sort()).toEqual(["fetches", "label", "pairs", "requests", "unroutable"]); expect(s.label).toMatch(/^Student \d+$/); }
    const text = JSON.stringify(body);
    for (const id of userIds) expect(text).not.toContain(id);
    expect(text).not.toMatch(/@|user_?id/i);
    expect(() => GetAdminRoadUsageResponse.parse(body)).not.toThrow();
  });
});
