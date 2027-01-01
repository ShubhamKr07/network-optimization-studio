import { describe, it, expect, afterAll, beforeEach } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable, cohortsTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { deleteAccountData } from "../services/deleteAccount.js";

const ids: string[] = [];
async function instr() {
  const email = `ipd19-del-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  ids.push(res.body.user.id);
  await db.update(usersTable).set({ role: "instructor" }).where(eq(usersTable.id, res.body.user.id));
  return { id: res.body.user.id as string, cookie: (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]! };
}
const addCohort = (id: string) => pool.query("insert into cohorts (instructor_id, name, link_code) values ($1, 'C', $2) returning id", [id, `lc-${Date.now()}-${Math.random()}`]);
beforeEach(() => resetLoginRateLimiterForTests());
afterAll(async () => { await pool.query("delete from cohorts where instructor_id = any($1)", [ids]); await db.delete(usersTable).where(inArray(usersTable.id, ids)); });

describe("X1: an instructor who owns a cohort cannot delete their account", () => {
  it("the service answers has_cohorts and deletes nothing; after the cohort goes the delete succeeds", async () => {
    const u = await instr();
    const { rows } = await addCohort(u.id);
    expect(await deleteAccountData(u.id)).toBe("has_cohorts");
    expect((await db.select().from(usersTable).where(eq(usersTable.id, u.id))).length).toBe(1);
    await pool.query("delete from cohorts where id = $1", [rows[0].id]);
    expect(await deleteAccountData(u.id)).toBe("deleted");
    ids.splice(ids.indexOf(u.id), 1);
  });

  it("the route answers 409 with the sentence and code has_cohorts, and keeps the session", async () => {
    const u = await instr();
    await addCohort(u.id);
    const res = await request(app).delete("/api/auth/account").set("Cookie", u.cookie).send({ password: "correct horse battery" });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "Delete your cohorts first.", code: "has_cohorts" });
    expect((await request(app).get("/api/auth/user").set("Cookie", u.cookie)).body.user.id).toBe(u.id);
  });

  it("a concurrent cohort insert and account delete never BOTH succeed (the DB RESTRICT backs the route)", async () => {
    for (let i = 0; i < 15; i++) {
      const u = await instr();
      const [del, ins] = await Promise.allSettled([deleteAccountData(u.id), addCohort(u.id)]);
      const deleted = del.status === "fulfilled" && del.value === "deleted";
      const inserted = ins.status === "fulfilled";
      expect(deleted && inserted, `iteration ${i}`).toBe(false);
      const [still] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, u.id));
      if (still) expect(deleted).toBe(false);
      if (deleted) ids.splice(ids.indexOf(u.id), 1);
    }
  });
});
