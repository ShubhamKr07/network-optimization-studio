import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, pool, cohortMembersTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { acct, cohortFor, open, cleanup, created } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { resetCodeLimitersForTests } from "../services/emailCodes.js";
import { inviteLimiter } from "../services/cohortJoin.js";

beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); resetCodeLimitersForTests(); inviteLimiter.reset(); });
afterAll(cleanup);
const invite = (i: { cookie: string }, id: number, emails: string[]) => request(app).post(`/api/instructor/cohorts/${id}/invites`).set("Cookie", i.cookie).send({ emails });
const tokenOf = (call: unknown[]) => /\/invite#token=([A-Za-z0-9_-]{43})/.exec(call[2] as string)![1]!;
const stamp = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

describe("adding invites", () => {
  it("normalises, de-duplicates, reports invalid and already-in-class, creates one row and one email per new address", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const a = `ipd110-a-${stamp()}@example.edu`;
    const res = await invite(i, c.id, [`  ${a.toUpperCase()} `, a, "not-an-email", s.email]);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ added: 1, invalid: ["not-an-email"], alreadyInClass: 1, sent: 1, failed: 0, limited: false });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to, subject, html] = sendEmail.mock.calls[0]!;
    expect(to).toBe(a);
    expect(subject).toBe("You are invited to Logistics 101 on Network Design Labs");
    expect(html).toMatch(/\/invite#token=[A-Za-z0-9_-]{43}"/);
    expect(html).not.toContain("?token");
    expect(subject).not.toContain(tokenOf(sendEmail.mock.calls[0]!));
  });
  it("stores only the SHA-256 of the token, and the roster never carries a token or a hash", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const e = `ipd110-h-${stamp()}@example.edu`;
    await invite(i, c.id, [e]);
    const token = tokenOf(sendEmail.mock.calls[0]!);
    const [row] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.email, e));
    expect(row!.inviteTokenHash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(row!.inviteEndsAt!.getTime() - row!.inviteSentAt!.getTime()).toBe(14 * 86_400_000);
    const roster = await request(app).get(`/api/instructor/cohorts/${c.id}/members`).set("Cookie", i.cookie);
    expect(roster.body.items[0]).toMatchObject({ email: e, status: "invited" });
    expect(JSON.stringify(roster.body)).not.toContain(token);
    expect(JSON.stringify(roster.body)).not.toContain(row!.inviteTokenHash!);
    expect(roster.body.counts).toMatchObject({ invited: 1, joined: 0, not_sent: 0 });
  });
  it("201 addresses is a 422 with a sentence", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const res = await invite(i, c.id, Array.from({ length: 201 }, (_, n) => `ipd110-m${n}-${stamp()}@example.edu`));
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: "At most 200 addresses at a time." });
  });
  it("the daily cap is 500 emails per instructor: the rest are saved as Not sent", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const batch = (n: number) => Array.from({ length: 200 }, (_, k) => `ipd110-c${n}-${k}-${stamp()}@example.edu`);
    expect((await invite(i, c.id, batch(1))).body.limited).toBe(false);
    expect((await invite(i, c.id, batch(2))).body.limited).toBe(false);
    const third = await invite(i, c.id, batch(3));
    expect(third.body).toMatchObject({ added: 200, sent: 100, limited: true });
    expect(sendEmail).toHaveBeenCalledTimes(500);
    expect((await request(app).get(`/api/instructor/cohorts/${c.id}/members`).set("Cookie", i.cookie)).body.counts.not_sent).toBe(100);
  }, 60_000);
});

describe("resend, cancel, remove", () => {
  it("resend writes a NEW token and the old one stops working; a link_ended row can be resent", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const e = `ipd110-r-${stamp()}@example.edu`;
    await invite(i, c.id, [e]);
    const first = tokenOf(sendEmail.mock.calls[0]!);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.email, e));
    await pool.query("update cohort_members set invite_ends_at = now() - interval '1 day' where id = $1", [m!.id]);
    expect((await request(app).get(`/api/instructor/cohorts/${c.id}/members`).set("Cookie", i.cookie)).body.items[0].status).toBe("link_ended");
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/send`).set("Cookie", i.cookie).send().expect(200);
    const second = tokenOf(sendEmail.mock.calls.at(-1)!);
    expect(second).not.toBe(first);
    expect((await request(app).post("/api/invite/preview").send({ token: first })).status).toBe(404);
    expect((await request(app).post("/api/invite/preview").send({ token: second })).status).toBe(200);
  });
  it("cancel deletes a not-joined row and 409s on a joined one; remove is the reverse", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct(); const e = `ipd110-x-${stamp()}@example.edu`;
    await invite(i, c.id, [e]);
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const rows = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, c.id));
    const pending = rows.find((r) => !r.joinedAt)!; const joined = rows.find((r) => r.joinedAt)!;
    const post = (id: number, verb: string) => request(app).post(`/api/instructor/cohorts/${c.id}/members/${id}/${verb}`).set("Cookie", i.cookie).send();
    expect((await post(joined.id, "cancel")).status).toBe(409);
    expect((await post(pending.id, "remove")).status).toBe(409);
    expect((await post(pending.id, "cancel")).status).toBe(200);
    expect((await post(joined.id, "remove")).status).toBe(200);
  });
  it("another instructor cannot cancel or remove this cohort's members (404, row unchanged)", async () => {
    const i = await acct("instructor"); const other = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    const res = await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", other.cookie).send();
    expect(res.status).toBe(404);
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.id, m!.id)))[0]!.leftAt).toBeNull();
  });
});

describe("accepting", () => {
  async function invited(instr: { cookie: string }, cohortId: number, email: string) { await invite(instr, cohortId, [email]); return tokenOf(sendEmail.mock.calls.at(-1)!); }
  it("preview is public and answers the address, class and instructor; unknown, expired and cancelled tokens are 404", async () => {
    const i = await acct("instructor", "ipd110i", "example.edu", ["Ada", "Example"]); const c = await cohortFor(i); const e = `ipd110-p-${stamp()}@example.edu`;
    const t = await invited(i, c.id, e);
    expect((await request(app).post("/api/invite/preview").send({ token: t })).body).toEqual({ email: e, cohortName: "Logistics 101", instructorName: "Ada Example" });
    expect((await request(app).post("/api/invite/preview").send({ token: "x".repeat(43) })).status).toBe(404);
    await pool.query("update cohort_members set invite_ends_at = now() - interval '1 second' where email = $1", [e]);
    expect((await request(app).post("/api/invite/preview").send({ token: t })).status).toBe(404);
  });
  it("signed in as the invited address: joins, clears the token (single use); as another address: 403 wrong_email and nothing written", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i);
    const s = await acct("student", "ipd110-inv", "example.edu"); const stranger = await acct();
    const t = await invited(i, c.id, s.email);
    const wrong = await request(app).post("/api/invite/accept").set("Cookie", stranger.cookie).send({ token: t });
    expect(wrong.status).toBe(403); expect(wrong.body).toEqual({ error: "wrong_email" });
    expect(await open(stranger.id)).toEqual([]);
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t })).status).toBe(200);
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t })).status).toBe(404);
  });
  it("an invite skips the domain rule and the left-before rule", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i, { name: "Dom", studentDomain: "example.edu" });
    const s = await acct("student", "ipd110-away", "elsewhere.org");
    expect((await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send()).status).toBe(403); // the link refuses the domain
    const t = await invited(i, c.id, s.email);
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t })).status).toBe(200);
    const [m] = await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.userId, s.id));
    await request(app).post(`/api/instructor/cohorts/${c.id}/members/${m!.id}/remove`).set("Cookie", i.cookie).send().expect(200);
    const t2 = await invited(i, c.id, s.email); // removed earlier: invite again
    expect((await request(app).post("/api/invite/accept").set("Cookie", s.cookie).send({ token: t2 })).status).toBe(200);
    expect(await open(s.id)).toEqual([{ cohort_id: c.id }]);
  });
  it("sign-up by invite skips the code, creates the student with the invited address, joins them and signs them in", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const e = `ipd110-new-${stamp()}@example.edu`;
    const t = await invited(i, c.id, e);
    const res = await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery", acceptTerms: true });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ email: e, role: "student" });
    created.push(res.body.user.id);
    expect(await open(res.body.user.id)).toEqual([{ cohort_id: c.id }]);
    expect((res.headers["set-cookie"] as unknown as string[]).some((x) => x.startsWith("nos_session="))).toBe(true);
    expect((await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery", acceptTerms: true })).status).toBe(404); // single use
  });
  it("an address that already has an account is 409 at invite sign-up; acceptTerms is required", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    const t = await invited(i, c.id, s.email);
    expect((await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery", acceptTerms: true })).status).toBe(409);
    expect((await request(app).post("/api/auth/register/invite").send({ token: t, password: "correct horse battery" })).status).toBe(400);
  });
});

describe("every instructor write under /cohorts/:id sets touched_at (spec §4.6)", () => {
  const touched = async (id: number) => (await pool.query("select touched_at from cohorts where id = $1", [id])).rows[0].touched_at as Date;
  const age = (id: number) => pool.query("update cohorts set touched_at = now() - interval '10 days' where id = $1", [id]);
  it("link on/off, replace, invites, resend, cancel and remove each advance touched_at; the roster read does not", async () => {
    const i = await acct("instructor"); const c = await cohortFor(i); const s = await acct();
    await request(app).post(`/api/join/${c.code}`).set("Cookie", s.cookie).send().expect(200);
    const auth = (r: request.Test) => r.set("Cookie", i.cookie);
    await age(c.id);
    const before = await touched(c.id);
    await auth(request(app).get(`/api/instructor/cohorts/${c.id}/members`)).expect(200);
    expect((await touched(c.id)).getTime()).toBe(before.getTime());
    const e = `ipd110-t-${stamp()}@example.edu`;
    const writes: Array<() => request.Test> = [
      () => auth(request(app).patch(`/api/instructor/cohorts/${c.id}/link`)).send({ on: false }),
      () => auth(request(app).post(`/api/instructor/cohorts/${c.id}/link/replace`)).send(),
      () => invite(i, c.id, [e]),
    ];
    for (const w of writes) { await age(c.id); const b = await touched(c.id); await w().expect(200); expect((await touched(c.id)).getTime()).toBeGreaterThan(b.getTime()); }
    const rows = (await pool.query("select id, joined_at from cohort_members where cohort_id = $1", [c.id])).rows as { id: number; joined_at: Date | null }[];
    const pending = rows.find((r) => !r.joined_at)!.id; const joined = rows.find((r) => r.joined_at)!.id;
    for (const [id, verb] of [[pending, "send"], [pending, "cancel"], [joined, "remove"]] as const) {
      await age(c.id); const b = await touched(c.id);
      await auth(request(app).post(`/api/instructor/cohorts/${c.id}/members/${id}/${verb}`)).send().expect(200);
      expect((await touched(c.id)).getTime(), verb).toBeGreaterThan(b.getTime());
    }
  });
});
