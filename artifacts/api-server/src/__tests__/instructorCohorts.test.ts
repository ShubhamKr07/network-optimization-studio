import { describe, it, expect, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, cohortsTable, cohortMembersTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";

const ids: string[] = [];
type Acct = { id: string; email: string; cookie: string };
async function acct(role: "student" | "instructor" | "admin" = "instructor", patch: Record<string, unknown> = {}): Promise<Acct> {
  const email = `ipd19-${role}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  ids.push(res.body.user.id);
  if (role !== "student" || Object.keys(patch).length) await db.update(usersTable).set({ role, ...patch }).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id, email, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
beforeEach(() => resetLoginRateLimiterForTests());
afterAll(async () => {
  if (ids.length) {
    await pool.query("delete from cohorts where instructor_id = any($1)", [ids]);
    await db.delete(usersTable).where(inArray(usersTable.id, ids));
  }
});
const create = (a: Acct, body: object = { name: "Logistics 101" }) => request(app).post("/api/instructor/cohorts").set("Cookie", a.cookie).send(body);

describe("requireInstructor: every failure is the same 404", () => {
  it("signed out, student, admin, stale terms and a deleted account all get 404 { error: 'Not found' }", async () => {
    const student = await acct("student");
    const admin = await acct("admin");
    const stale = await acct("instructor", { termsVersion: "2000-01-01" });
    const gone = await acct("instructor");
    await db.delete(usersTable).where(eq(usersTable.id, gone.id));
    ids.splice(ids.indexOf(gone.id), 1);
    for (const cookie of [null, student.cookie, admin.cookie, stale.cookie, gone.cookie]) {
      for (const [m, p] of [["get", "/api/instructor/cohorts"], ["post", "/api/instructor/cohorts"], ["get", "/api/instructor/nope"]] as const) {
        const r = (request(app) as unknown as Record<string, (u: string) => request.Test>)[m]!(p);
        const res = await (cookie ? r.set("Cookie", cookie) : r).send({ name: "x" });
        expect(res.status, `${m} ${p}`).toBe(404);
        expect(res.body).toEqual({ error: "Not found" });
      }
    }
  });
  it("an instructor reaches the list", async () => {
    const i = await acct();
    const res = await request(app).get("/api/instructor/cohorts").set("Cookie", i.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });
});

describe("cohort CRUD", () => {
  it("creates with a random link code, link on, no labs off, and lists only this instructor's cohorts", async () => {
    const a = await acct(); const b = await acct();
    const res = await create(a, { name: "  Logistics 101  ", term: "Spring 2027", studentDomain: "  Example.EDU " });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: "Logistics 101", term: "Spring 2027", studentDomain: "example.edu", joinedCount: 0 });
    const [row] = await db.select().from(cohortsTable).where(eq(cohortsTable.id, res.body.id));
    expect(row!.linkCode).toMatch(/^[A-Za-z0-9_-]{22}$/); // 16 bytes, base64url
    expect(row).toMatchObject({ linkOn: true, modelsOff: [], instructorId: a.id });
    expect((await request(app).get("/api/instructor/cohorts").set("Cookie", a.cookie)).body.items.map((c: { id: number }) => c.id)).toEqual([res.body.id]);
    expect((await request(app).get("/api/instructor/cohorts").set("Cookie", b.cookie)).body.items).toEqual([]);
  });
  it("refuses a blank name, a name over 120 characters, and a malformed domain with one plain sentence", async () => {
    const a = await acct();
    for (const [body, sentence] of [
      [{ name: "   " }, "Name the cohort."],
      [{ name: "x".repeat(121) }, "A cohort name is at most 120 characters."],
      [{ name: "ok", studentDomain: "not a domain" }, "The student email domain looks like example.edu."],
    ] as const) {
      const res = await create(a, body);
      expect(res.status).toBe(422);
      expect(res.body).toEqual({ error: sentence });
    }
  });
  it("PATCH renames, sets and clears term and domain; GET returns the same shape with the member count", async () => {
    const a = await acct();
    const { body: c } = await create(a);
    const patched = await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ name: "Renamed", term: null, studentDomain: "sub.example.edu" });
    expect(patched.status).toBe(200);
    expect(patched.body).toMatchObject({ name: "Renamed", term: null, studentDomain: "sub.example.edu" });
    await pool.query("insert into cohort_members (cohort_id, email, joined_at) values ($1, 'ipd19-m@example.edu', now())", [c.id]);
    const got = await request(app).get(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie);
    expect(got.body).toMatchObject({ id: c.id, name: "Renamed", joinedCount: 1 });
  });
  it("DELETE needs the exact name (trimmed) and then removes the cohort and its members", async () => {
    const a = await acct();
    const { body: c } = await create(a, { name: "Delete me" });
    await pool.query("insert into cohort_members (cohort_id, email) values ($1, 'ipd19-d@example.edu')", [c.id]);
    const wrong = await request(app).delete(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ confirmName: "delete me" });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toEqual({ error: "Type the cohort name exactly to delete it." });
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id))).length).toBe(1);
    const ok = await request(app).delete(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ confirmName: "  Delete me " });
    expect(ok.status).toBe(204);
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id))).length).toBe(0);
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, c.id))).length).toBe(0);
  });
});

describe("creation and an approval undo serialise on the user row (spec §3.3), two real connections", () => {
  it("a creator that arrives while an undo holds the user row WAITS, then reads 'student' and answers 404; no cohort is written", async () => {
    const a = await acct();                    // an instructor
    const demoter = await pool.connect();      // an undo mid-flight: the demotion is written, the transaction not yet committed
    try {
      await demoter.query("BEGIN");
      await demoter.query("UPDATE users SET role = 'student' WHERE id = $1", [a.id]);
      let settled = false;
      const creating = create(a, { name: "Raced" }).then((r) => { settled = true; return r; }); // the gate still reads the committed 'instructor'
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "creation must block on the user row, not insert past the undo").toBe(false);
      await demoter.query("COMMIT");
      const res = await creating;
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: "Not found" });
    } finally {
      await demoter.query("ROLLBACK").catch(() => undefined);
      demoter.release();
    }
    expect((await pool.query("select count(*)::int as n from cohorts where instructor_id = $1", [a.id])).rows[0].n).toBe(0);
  });
});

describe("touched_at: every instructor write sets it, reads never do (spec §4.6)", () => {
  it("GET leaves it alone, PATCH moves it to now", async () => {
    const a = await acct();
    const { body: c } = await create(a);
    const old = new Date(Date.now() - 80 * 86_400_000);
    await db.update(cohortsTable).set({ touchedAt: old }).where(eq(cohortsTable.id, c.id));
    await request(app).get(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).expect(200);
    await request(app).get("/api/instructor/cohorts").set("Cookie", a.cookie).expect(200);
    expect((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime()).toBe(old.getTime());
    await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", a.cookie).send({ term: "T" }).expect(200);
    expect(Math.abs((await db.select().from(cohortsTable).where(eq(cohortsTable.id, c.id)))[0]!.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });
});
