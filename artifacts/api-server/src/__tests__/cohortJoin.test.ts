import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, cohortMembersTable, emailCodesTable, usersTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup, created } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";

beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); resetCodeLimitersForTests(); });
afterAll(cleanup);
const join = (code: string, cookie?: string) => { const r = request(app).post(`/api/join/${code}`); return cookie ? r.set("Cookie", cookie).send() : r.send(); };

describe("GET /join/:code/info is public and reveals only the class and the instructor's name", () => {
  it("answers the cohort name, the instructor's name (or a fallback) and whether a domain is required", async () => {
    const named = await acct("instructor", "ipd110i", "example.edu", ["Ada", "Example"]);
    const plain = await acct("instructor");
    const a = await cohortFor(named, { name: "Class A", studentDomain: "example.edu" });
    const b = await cohortFor(plain, { name: "Class B" });
    expect((await request(app).get(`/api/join/${a.code}/info`)).body).toEqual({ cohortName: "Class A", instructorName: "Ada Example", domainRequired: true });
    expect((await request(app).get(`/api/join/${b.code}/info`)).body).toEqual({ cohortName: "Class B", instructorName: "Your instructor", domainRequired: false });
  });
  it("404 for an unknown code and for a link that is off; replace invalidates the old code", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await request(app).get("/api/join/no-such-code/info")).status).toBe(404);
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: false }).expect(200);
    expect((await request(app).get(`/api/join/${c.code}/info`)).status).toBe(404);
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: true }).expect(200);
    expect((await request(app).get(`/api/join/${c.code}/info`)).status).toBe(200);
    const replaced = await request(app).post(`/api/instructor/cohorts/${c.id}/link/replace`).set("Cookie", i.cookie).send();
    expect(replaced.status).toBe(200);
    expect(replaced.body.linkUrl).not.toBe(c.linkUrl);
    expect((await request(app).get(`/api/join/${c.code}/info`)).status).toBe(404);
  });
});

describe("POST /join/:code (spec §4.2)", () => {
  it("needs a session", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    expect((await join(c.code)).status).toBe(401);
  });
  it("a student with no domain rule joins: one open row with joined_at and user_id", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct("student", "ipd110s", "elsewhere.org");
    const res = await join(c.code, s.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ cohort: { id: c.id, name: "Logistics 101" } });
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
  });
  it("the domain rule: the domain and its subdomains pass; look-alikes are 403 domain and write nothing", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const ok = await acct("student", "a", "example.edu"); const sub = await acct("student", "b", "student.example.edu");
    const bad1 = await acct("student", "c", "notexample.edu"); const bad2 = await acct("student", "d", "example.edu.evil.com");
    for (const s of [ok, sub]) expect((await join(c.code, s.cookie)).status).toBe(200);
    for (const s of [bad1, bad2]) { const r = await join(c.code, s.cookie); expect(r.status).toBe(403); expect(r.body).toEqual({ error: "domain" }); expect(await open(s.id)).toEqual([]); }
  });
  it("instructors and admins cannot join: 403 not_student", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    for (const who of [await acct("instructor"), await acct("admin")]) { const r = await join(c.code, who.cookie); expect(r.status).toBe(403); expect(r.body).toEqual({ error: "not_student" }); }
  });
  it("a role change to instructor that commits AFTER the join began (as approve does) is seen: 403 not_student, no member row", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    const b = await pool.connect();
    try {
      await b.query("begin");
      await b.query("update users set role = 'instructor' where id = $1", [s.id]); // uncommitted: the old outside read still saw 'student'
      const pending = join(c.code, s.cookie).then((r) => r);
      await new Promise((r) => setTimeout(r, 400)); // the join is now parked on the user row lock
      await b.query("commit");
      const r = await pending;
      expect(r.status).toBe(403); expect(r.body).toEqual({ error: "not_student" });
      expect(await open(s.id)).toEqual([]);
    } finally { b.release(); }
  });
  it("a student who was removed cannot rejoin by the link (409 needs_invite) and no row is written", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await join(c.code, s.cookie).expect(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", i.cookie).send().expect(200);
    const again = await join(c.code, s.cookie);
    expect(again.status).toBe(409);
    expect(again.body).toEqual({ error: "needs_invite" });
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id))).length).toBe(1);
  });
  it("one open class per student: joining B closes the open row in A", async () => {
    const i = await acct("instructor"); const a = await cohortFor(i, { name: "A" }); const b = await cohortFor(i, { name: "B" }); const s = await acct();
    await join(a.code, s.cookie).expect(200); await join(b.code, s.cookie).expect(200);
    expect(await open(s.id)).toEqual([{ cohort_id: b.id }]);
    const [closed] = (await pool.query("select left_at from cohort_members where cohort_id = $1 and user_id = $2", [a.id, s.id])).rows;
    expect(closed.left_at).not.toBeNull();
  });
  it("concurrent joins to two cohorts leave exactly ONE open row, and neither request is a 500", async () => {
    const i = await acct("instructor"); const a = await cohortFor(i, { name: "A" }); const b = await cohortFor(i, { name: "B" });
    for (let n = 0; n < 10; n++) {
      const s = await acct();
      const res = await Promise.all([join(a.code, s.cookie), join(b.code, s.cookie)]);
      for (const r of res) expect(r.status, `iteration ${n}`).toBeLessThan(500);
      expect((await open(s.id)).length, `iteration ${n}`).toBe(1);
    }
  });
});

describe("sign-up with a class link code (spec §3.1, §4.2)", () => {
  const PW = "correct horse battery";
  it("the domain rule is checked at REGISTER: an outside address is refused before any row or email", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const email = `ipd110-out-${Date.now()}@elsewhere.org`;
    const res = await request(app).post("/api/auth/register").send({ email, password: PW, acceptTerms: true, joinLinkCode: c.code });
    expect(res.status).toBe(403);
    expect(res.body).toEqual({ error: "domain" });
    expect(sendEmail).not.toHaveBeenCalled();
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.email, email))).length).toBe(0);
  });
  it("a good address registers, confirms and lands in the class; an unknown code is 404 at register", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const email = `ipd110-in-${Date.now()}@example.edu`;
    const reg = await request(app).post("/api/auth/register").send({ email, password: PW, acceptTerms: true, joinLinkCode: c.code });
    expect(reg.status).toBe(202);
    const code = /\b(\d{6})\b/.exec(sendEmail.mock.calls.at(-1)![2] as string)![1]!;
    const cookie = (reg.headers["set-cookie"] as unknown as string[]).find((x) => x.startsWith("nos_code="))!.split(";")[0]!;
    const conf = await request(app).post("/api/auth/register/confirm").set("Cookie", cookie).send({ email, code });
    expect(conf.status).toBe(201);
    created.push(conf.body.user.id);
    expect(await open(conf.body.user.id)).toEqual([{ cohort_id: c.id }]);
    expect((await request(app).post("/api/auth/register").send({ email: `x-${Date.now()}@example.edu`, password: PW, acceptTerms: true, joinLinkCode: "nope" })).status).toBe(404);
  });

  // Register validated the code and the domain; confirm must validate them AGAIN, inside its transaction (spec §3.1 item 2).
  async function pendingJoin(cohort: { id: number; code: string }, tag: string) {
    const email = `ipd110-${tag}-${Date.now()}@example.edu`;
    const reg = await request(app).post("/api/auth/register").send({ email, password: PW, acceptTerms: true, joinLinkCode: cohort.code });
    expect(reg.status).toBe(202);
    const code = /\b(\d{6})\b/.exec(sendEmail.mock.calls.at(-1)![2] as string)![1]!;
    const cookie = (reg.headers["set-cookie"] as unknown as string[]).find((x) => x.startsWith("nos_code="))!.split(";")[0]!;
    return { email, code, cookie };
  }
  const confirmJoin = (p: { email: string; code: string; cookie: string }) => request(app).post("/api/auth/register/confirm").set("Cookie", p.cookie).send({ email: p.email, code: p.code });
  async function expectRolledBack(p: { email: string }, res: request.Response) {
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: "join_unavailable" });
    expect(((res.headers["set-cookie"] as unknown as string[]) ?? []).some((c) => c.startsWith("nos_session="))).toBe(false);   // not signed in
    expect((await db.select().from(usersTable).where(eq(usersTable.email, p.email))).length).toBe(0);                          // NO user
    expect((await db.select().from(emailCodesTable).where(eq(emailCodesTable.email, p.email))).length).toBe(0);                // pending row deleted
  }
  it("the link turned OFF between register and confirm: 409 join_unavailable, no user, no session, pending row deleted", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "off");
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: false }).expect(200);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("the class domain CHANGED between register and confirm so the pending address is now outside: same rollback", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const p = await pendingJoin(c, "dom");
    await request(app).patch(`/api/instructor/cohorts/${c.id}`).set("Cookie", i.cookie).send({ studentDomain: "other.edu" }).expect(200);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("the link REPLACED between register and confirm (the old code no longer exists): same rollback", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "rep");
    await request(app).post(`/api/instructor/cohorts/${c.id}/link/replace`).set("Cookie", i.cookie).send().expect(200);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("the cohort DELETED between register and confirm: same rollback", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "del");
    await request(app).delete(`/api/instructor/cohorts/${c.id}`).set("Cookie", i.cookie).send({ confirmName: "Logistics 101" }).expect(204);
    await expectRolledBack(p, await confirmJoin(p));
  });
  it("after the rollback the address is free: a fresh sign-up WITHOUT the class link succeeds", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const p = await pendingJoin(c, "free");
    await request(app).patch(`/api/instructor/cohorts/${c.id}/link`).set("Cookie", i.cookie).send({ on: false }).expect(200);
    await expectRolledBack(p, await confirmJoin(p));
    const again = await request(app).post("/api/auth/register").send({ email: p.email, password: PW, acceptTerms: true });
    expect(again.status).toBe(202);
  });
  it("control: the link still on and the domain unchanged joins (the rollback tests are not vacuous)", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const p = await pendingJoin(c, "ok");
    const res = await confirmJoin(p);
    expect(res.status).toBe(201);
    created.push(res.body.user.id);
    expect(await open(res.body.user.id)).toEqual([{ cohort_id: c.id }]);
  });
});
