import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, pool, usersTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { instructorRoutesForTests } from "../routes/instructor.js";

const src = readFileSync(new URL("../routes/instructor.ts", import.meta.url), "utf8");
const index = readFileSync(new URL("../routes/index.ts", import.meta.url), "utf8");
const HANDLER = /^instructor\.(get|post|patch|put|delete)\(\s*"(\/cohorts\/:id[^"]*)"/;

function handlers() {
  const lines = src.split("\n");
  const starts = lines.map((l, i) => (HANDLER.test(l) ? i : -1)).filter((i) => i >= 0);
  return starts.map((s, k) => {
    const m = HANDLER.exec(lines[s]!)!;
    return { method: m[1]!, path: m[2]!, body: lines.slice(s, k + 1 < starts.length ? starts[k + 1] : lines.length).join("\n") };
  });
}

describe("source scan", () => {
  const hs = handlers();
  it("finds the cohort-scoped handlers (not vacuous)", () => expect(hs.length).toBe(13));
  it("every /cohorts/:id handler calls loadOwnedCohort BEFORE it parses a body", () => {
    for (const h of hs) {
      const own = h.body.indexOf("loadOwnedCohort(");
      expect(own, `${h.method} ${h.path}`).toBeGreaterThan(-1);
      const parse = h.body.search(/\.safeParse\(|req\.body/);
      if (parse !== -1) expect(own, `${h.method} ${h.path} parses before the ownership check`).toBeLessThan(parse);
    }
  });
  it("updateCohort (the route file's one cohort-row writer) itself goes through withTouch", () => {
    expect(/const updateCohort = [^\n]*\n\s*withTouch\(/.test(src)).toBe(true);
  });
  it("every write handler goes through withTouch (delete deletes the row instead)", () => {
    for (const h of hs.filter((x) => x.method !== "get")) {
      expect(/withTouch\(|updateCohort\(|deleteCohortTx\(|addInvites\(|sendInvite\(/.test(h.body), `${h.method} ${h.path}`).toBe(true);
    }
  });
  // The two handlers above that delegate (IPD1.10): the named services must themselves touch in the write's transaction.
  it("the delegated invite writers (addInvites, sendInvite) each call withTouch", () => {
    const join = readFileSync(new URL("../services/cohortJoin.ts", import.meta.url), "utf8");
    for (const fn of ["addInvites", "sendInvite"]) {
      const start = join.indexOf(`export async function ${fn}(`);
      expect(start, fn).toBeGreaterThan(-1);
      const next = join.indexOf("\nexport ", start + 10);
      expect(join.slice(start, next === -1 ? undefined : next), fn).toMatch(/withTouch\(/);
    }
  });
  it("no handler reads a cohort by id any other way (loadOwnedCohort is the only query)", () => {
    expect(src).not.toMatch(/from\(cohortsTable\)[^;]*req\.params\.id/s);
    expect((src.match(/req\.params\.id/g) ?? []).length).toBe(0); // the id is read inside loadOwnedCohort only
  });
  it("instructorRouter is mounted right after adminRouter, before any router that mounts requireAuth path-lessly", () => {
    const order = [...index.matchAll(/router\.use\((\w+)\)/g)].map((m) => m[1]);
    expect(order.indexOf("instructorRouter")).toBe(order.indexOf("adminRouter") + 1);
  });
});

const ids: string[] = [];
async function instr() {
  const email = `ipd19-own-${Date.now()}-${Math.random().toString(36).slice(2)}@example.edu`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  ids.push(res.body.user.id);
  await db.update(usersTable).set({ role: "instructor" }).where(eq(usersTable.id, res.body.user.id));
  return (res.headers["set-cookie"] as unknown as string[]).find((c) => c.startsWith("nos_session="))!.split(";")[0]!;
}
beforeEach(() => resetLoginRateLimiterForTests());
afterAll(async () => {
  await pool.query("delete from cohorts where instructor_id = any($1)", [ids]);
  await db.delete(usersTable).where(inArray(usersTable.id, ids));
});

describe("behaviour: another instructor's cohort and an unknown id are 404 on EVERY :id route", () => {
  it("walks the real router stack", async () => {
    const stack = instructorRoutesForTests.stack as { route?: { path: string; methods: Record<string, boolean> } }[];
    const routes = stack.flatMap((l) => (l.route && l.route.path.startsWith("/cohorts/:id") ? [l.route] : []));
    expect(routes.length).toBe(13);
    const owner = await instr(); const intruder = await instr();
    const created = await request(app).post("/api/instructor/cohorts").set("Cookie", owner).send({ name: "Mine" });
    const mine = created.body.id as number;
    for (const route of routes) {
      for (const method of Object.keys(route.methods).filter((m) => route.methods[m])) {
        for (const id of [mine, 2_000_000_000]) {
          const path = "/api/instructor" + route.path.replace(":id", String(id)).replace(/:\w+/g, "1");
          const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[method]!(path).set("Cookie", intruder).send({ garbage: true });
          expect(res.status, `${method} ${path} as the wrong instructor`).toBe(404);
          expect(res.body).toEqual({ error: "Not found" });
        }
      }
    }
    // non-vacuity: the OWNER is not 404 on the same walk's GET
    expect((await request(app).get(`/api/instructor/cohorts/${mine}`).set("Cookie", owner)).status).toBe(200);
  });
});
