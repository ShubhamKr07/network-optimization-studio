// IPD1.15-fix-api -- whole-branch review findings. Real Postgres. Every row here belongs to an account this file created.
import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortMembersTable, instructorRequestsTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup } from "./fixtures/cohortFixtures.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";
import { inviteLimiter, joinByInvite } from "../services/cohortJoin.js";
import { decideRequest } from "../services/instructorRequests.js";
import { openCohortFor } from "../services/cohorts.js";
import * as authUser from "../services/authUser.js";

beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); resetCodeLimitersForTests(); inviteLimiter.reset(); vi.restoreAllMocks(); });
afterAll(async () => { await cleanup(); });
const tokenOf = (call: unknown[]) => /\/invite#token=([A-Za-z0-9_-]{43})/.exec(call[2] as string)![1]!;
async function invitedToken(instr: { cookie: string }, cohortId: number, email: string) {
  await request(app).post(`/api/instructor/cohorts/${cohortId}/invites`).set("Cookie", instr.cookie).send({ emails: [email] }).expect(200);
  return tokenOf(sendEmail.mock.calls.at(-1)!);
}
/** Runs `fn` just before the NEXT transaction starts: models a concurrent write landing between an outside read and the transaction. */
function beforeNextTransaction(fn: () => Promise<unknown>) {
  const real = db.transaction.bind(db);
  vi.spyOn(db, "transaction").mockImplementationOnce(((cb: never, cfg?: never) => fn().then(() => real(cb, cfg))) as never);
}

describe("1. accepting an invitation", () => {
  it("an instructor or admin who accepts is refused 403 not_student and no member row is written", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    for (const role of ["instructor", "admin"] as const) {
      const who = await acct(role);
      const t = await invitedToken(i, c.id, who.email);
      const r = await request(app).post("/api/invite/accept").set("Cookie", who.cookie).send({ token: t });
      expect(r.status).toBe(403); expect(r.body).toEqual({ error: "not_student" });
      const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.email, who.email));
      expect(m).toMatchObject({ userId: null, joinedAt: null });
    }
  });
  it("an invite cancelled between the read and the transaction is not_found and writes nothing", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    const t = await invitedToken(i, c.id, s.email);
    beforeNextTransaction(() => pool.query("delete from cohort_members where email = $1", [s.email]));
    expect(await joinByInvite(s.id, s.email, t)).toBe("not_found");
    expect(await open(s.id)).toEqual([]);
    expect((await pool.query("select 1 from cohort_members where email = $1", [s.email])).rowCount).toBe(0);
  });
});

describe("2. approving a request closes the student's open membership", () => {
  it("sets left_at in the same transaction", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const admin = await acct("admin"); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const [r] = await db.insert(instructorRequestsTable).values({ userId: s.id, facultyUrl: "https://faculty.example.edu/x", checkResult: "pass" }).returning();
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
    expect((await decideRequest(r!.id, "approve", admin.id)).ok).toBe(true);
    expect(await open(s.id)).toEqual([]);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    expect(m!.leftAt).not.toBeNull();
  });
});

describe("4. an upper-case faculty URL is stored, not a permanent 500", () => {
  const URL_UP = "HTTPS://faculty.example.edu/ada";
  it("sign-up confirm with wantsInstructor", async () => {
    const email = `ipd115-up-${Date.now()}@example.edu`;
    const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true, wantsInstructor: true, facultyUrl: URL_UP, firstName: "Ada", lastName: "Up" });
    expect(res.status).toBe(201);
    const [r] = await db.select().from(instructorRequestsTable).where(eq(instructorRequestsTable.userId, res.body.user.id));
    expect(r!.facultyUrl).toBe(URL_UP);
    const { created } = await import("./fixtures/cohortFixtures.js"); created.push(res.body.user.id);
  });
  it("the check constraint itself accepts HTTP:// and still refuses ftp://", async () => {
    const s = await acct();
    await db.insert(instructorRequestsTable).values({ userId: s.id, facultyUrl: "HTTP://x.example.edu", checkResult: "pass" });
    await expect(db.insert(instructorRequestsTable).values({ userId: s.id, facultyUrl: "ftp://x", checkResult: "pass", status: "declined" })).rejects.toBeTruthy();
  });
});

describe("5. a cohort lookup failure carries no user id and cannot follow a set cookie", () => {
  it("openCohortFor throws a fixed message", async () => {
    vi.spyOn(db, "select").mockImplementationOnce((() => { throw new Error("params: user-secret-id"); }) as never);
    await expect(openCohortFor("user-secret-id")).rejects.toThrow(/^cohort lookup failed$/);
  });
  it("login computes the payload before it sets the session cookie", async () => {
    const s = await acct();
    vi.spyOn(authUser, "authUserPayload").mockRejectedValueOnce(new Error("cohort lookup failed"));
    const res = await request(app).post("/api/auth/login").send({ email: s.email, password: "correct horse battery" });
    expect(res.status).toBe(500);
    expect(res.headers["set-cookie"] ?? []).toEqual([]);
  });
});

describe("6. a cohort deleted between the ownership check and the write answers 404", () => {
  it.each([
    ["patch", "", { name: "Renamed" }], ["patch", "/link", { on: false }], ["patch", "/models", { modelsOff: [] }],
    ["post", "/keep", {}], ["post", "/link/replace", {}],
  ] as const)("%s %s", async (method, path, body) => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    beforeNextTransaction(() => pool.query("delete from cohorts where id = $1", [c.id]));
    const r = await request(app)[method](`/api/instructor/cohorts/${c.id}${path}`).set("Cookie", i.cookie).send(body);
    expect(r.status).toBe(404);
  });
});

describe("7. a student domain over 253 characters is a 422, not a 500", () => {
  const long = `${"a".repeat(250)}.edu`;
  it("create and update", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await request(app).post("/api/instructor/cohorts").set("Cookie", i.cookie).send({ name: "Long", studentDomain: long })).status).toBe(422);
    expect((await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", i.cookie).send({ studentDomain: long })).status).toBe(422);
  });
});

describe("8. resending to a member who has joined or left is the documented 409", () => {
  it("joined, then removed (left)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    const send = () => request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/send`).set("Cookie", i.cookie).send();
    expect((await send()).status).toBe(409);
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", i.cookie).send().expect(200);
    expect((await send()).status).toBe(409);
    expect((await request(app).post(`/api/instructor/cohorts/${c.id}/members/999999999/send`).set("Cookie", i.cookie).send()).status).toBe(404);
  });
});
void authUser;
