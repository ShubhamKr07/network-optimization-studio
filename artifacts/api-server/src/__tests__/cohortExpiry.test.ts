import { describe, it, expect, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, pool, cohortsTable, cohortMembersTable, emailCodesTable } from "@workspace/db";
const sendEmail = vi.hoisted(() => vi.fn());
vi.mock("../lib/email.js", () => ({ sendEmail }));
import app from "../app.js";
import { logger } from "../lib/logger.js";
import { acct, cohortFor, cleanup, created } from "./fixtures/cohortFixtures.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { runExpiry, cohortActivityTimes, deleteIfStillExpired, deleteOldEmailCodes } from "../services/cohortExpiry.js";

const DAY = 86_400_000;
beforeEach(() => { sendEmail.mockReset(); sendEmail.mockResolvedValue(undefined); resetLoginRateLimiterForTests(); });
afterAll(async () => { await pool.query("delete from solve_jobs where user_id = any($1)", [created]); await cleanup(); }); // the solve-activity tests insert jobs for their own accounts
const daysAgo = (n: number, from = new Date()) => new Date(from.getTime() - n * DAY);
// SHARED nos_dev: every destructive call is scoped to the cohorts THIS file created, so an unfiltered run can never reach a foreign row.
const mine = new Set<number>();
const run = (now?: Date) => runExpiry(now, [...mine]);
const row = async (id: number) => (await db.select().from(cohortsTable).where(eq(cohortsTable.id, id)))[0];

/** A cohort whose only activity is `touchedDaysAgo` days old (its creation, instructor write and any membership are aged). */
async function agedCohort(touchedDaysAgo: number) {
  const instr = await acct("instructor", "ipd113i", "example.edu", ["Ada", "Example"]);
  const c = await cohortFor(instr, { name: `Expiring ${Math.random().toString(36).slice(2)}` });
  await db.update(cohortsTable).set({ touchedAt: daysAgo(touchedDaysAgo), createdAt: daysAgo(touchedDaysAgo + 1) }).where(eq(cohortsTable.id, c.id));
  mine.add(c.id);
  return { instr, ...c };
}

describe("activity is the latest of touch, joins, messages and solves", () => {
  it("computes it in one query and never stores it (only touched_at is a column)", async () => {
    const { id } = await agedCohort(80);
    const s = await acct(); await request(app).post(`/api/join/${(await row(id))!.linkCode}`).set("Cookie", s.cookie).send().expect(200);
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(40), id]);
    expect(Math.round((Date.now() - (await cohortActivityTimes([id])).get(id)!.getTime()) / DAY)).toBe(40);
    await pool.query("insert into solve_jobs (user_id, model_id, status, inputs_hash, queued_at) values ($1,'p-median-us','succeeded','h',$2)", [s.id, daysAgo(10)]);
    expect(Math.round((Date.now() - (await cohortActivityTimes([id])).get(id)!.getTime()) / DAY)).toBe(10);
    expect(Object.keys((await row(id))!)).not.toContain("activity");
  });
});

describe("the warning (day 83)", () => {
  it("sends ONE warning to the instructor with the deletion date and a plain panel link, then records it; a second run the same night sends nothing", async () => {
    const { id, instr } = await agedCohort(84);
    const r = await run();
    expect(r).toMatchObject({ warned: 1, deleted: 0, failed: 0 });
    const call = sendEmail.mock.calls.find((c) => c[0] === instr.email)!;
    expect(call[1]).toMatch(/^Your cohort Expiring .* will be deleted on /);
    expect(call[2]).toContain(`/instructor?cohort=${id}`);
    expect(call[2]).not.toMatch(/token|#/i);                    // a plain panel URL that needs the usual sign-in
    expect((await row(id))!.expiryWarnedAt).toBeInstanceOf(Date);
    sendEmail.mockClear();
    expect(await run()).toMatchObject({ warned: 0, deleted: 0 });
    expect(sendEmail).not.toHaveBeenCalled();
  });
  it("a failed send leaves expiry_warned_at unset and the next run retries, so deletion is never less than 7 days after a DELIVERED warning", async () => {
    const { id } = await agedCohort(84);
    sendEmail.mockRejectedValueOnce(new Error("Resend 500"));
    expect(await run()).toMatchObject({ warned: 0, failed: 1 });
    expect((await row(id))!.expiryWarnedAt).toBeNull();
    expect(await run()).toMatchObject({ warned: 1, failed: 0 });
    expect((await row(id))!.expiryWarnedAt).toBeInstanceOf(Date);
  });
  it("nothing happens before day 83", async () => {
    const { id } = await agedCohort(82);
    await run();
    expect((await row(id))!.expiryWarnedAt).toBeNull();
    expect(sendEmail.mock.calls.filter((c) => String(c[1]).includes("will be deleted"))).toEqual([]);
  });
});

describe("the deletion matrix (needs age >= 90 AND a fresher warning AND warning >= 7 days old)", () => {
  async function warnedCohort(activityAge: number, warnedAgo: number) {
    const c = await agedCohort(activityAge);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(warnedAgo) }).where(eq(cohortsTable.id, c.id));
    return c;
  }
  it.each([
    ["age 90, warned 7 days ago: deleted", 90, 7, true],
    ["age 95, warned 8 days ago: deleted", 95, 8, true],
    ["age 90, warned only 6 days ago: kept", 90, 6, false],
    ["age 89, warned 7 days ago: kept (not 90 yet)", 89, 7, false],
  ] as const)("%s", async (_n, age, warned, gone) => {
    const { id } = await warnedCohort(age, warned);
    await run();
    expect(!!(await row(id))).toBe(!gone);
  });
  it("an unwarned cohort at 95 days is WARNED, never deleted in the same run", async () => {
    const { id } = await agedCohort(95);
    await run();
    const r = await row(id);
    expect(r).toBeDefined();
    expect(r!.expiryWarnedAt).toBeInstanceOf(Date);
  });
  it("a warning that predates later activity no longer counts: the cohort is warned again, not deleted", async () => {
    const { id } = await agedCohort(95);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(120), touchedAt: daysAgo(95) }).where(eq(cohortsTable.id, id)); // warning is OLDER than the activity
    await run();
    const r = await row(id);
    expect(r).toBeDefined();
    expect(r!.expiryWarnedAt!.getTime()).toBeGreaterThan(daysAgo(1).getTime());
  });
  it("deleting cascades the memberships and logs cohort_expired with the cohort id only", async () => {
    const { id } = await warnedCohort(100, 10);
    await pool.query("insert into cohort_members (cohort_id, email) values ($1, 'ipd113-m@example.edu')", [id]);
    const log = vi.spyOn(logger, "info");
    await run();
    expect((await db.select().from(cohortMembersTable).where(eq(cohortMembersTable.cohortId, id))).length).toBe(0);
    const entry = log.mock.calls.find((c) => JSON.stringify(c).includes("cohort_expired"))!;
    expect(JSON.stringify(entry)).toContain(String(id));
    expect(JSON.stringify(entry)).not.toMatch(/@|Expiring/);
    log.mockRestore();
  });
});

describe("exact boundaries with an injected clock", () => {
  const NOW = new Date("2027-06-01T12:00:00Z");
  const at = async (activityAgeMs: number, warnedAgeMs: number | null) => {
    const { id } = await agedCohort(0);
    await db.update(cohortsTable).set({ touchedAt: new Date(NOW.getTime() - activityAgeMs), expiryWarnedAt: warnedAgeMs === null ? null : new Date(NOW.getTime() - warnedAgeMs) }).where(eq(cohortsTable.id, id));
    return id;
  };
  it("day 82 (one second short of 83): no warning", async () => {
    const id = await at(83 * DAY - 1000, null);
    expect(await runExpiry(NOW, [id])).toMatchObject({ warned: 0, deleted: 0 });
    expect((await row(id))!.expiryWarnedAt).toBeNull();
  });
  it("day 83 exactly: warned", async () => {
    const id = await at(83 * DAY, null);
    expect(await runExpiry(NOW, [id])).toMatchObject({ warned: 1 });
    expect((await row(id))!.expiryWarnedAt).toBeInstanceOf(Date);
  });
  it("activity 89d23h59m59s old with a 7-day warning: kept; exactly 90 days and exactly 7 days: deleted", async () => {
    const kept = await at(90 * DAY - 1000, 7 * DAY);
    expect(await runExpiry(NOW, [kept])).toMatchObject({ deleted: 0 });
    expect(await row(kept)).toBeDefined();
    const gone = await at(90 * DAY, 7 * DAY);
    expect(await runExpiry(NOW, [gone])).toMatchObject({ deleted: 1 });
    expect(await row(gone)).toBeUndefined();
  });
  it("warned one second short of 7 days: kept even though idle 100 days", async () => {
    const id = await at(100 * DAY, 7 * DAY - 1000);
    expect(await runExpiry(NOW, [id])).toMatchObject({ deleted: 0 });
    expect(await row(id)).toBeDefined();
  });
  it("a warning exactly AT the activity instant is not newer than it: not deleted", async () => {
    const id = await at(100 * DAY, 100 * DAY);
    expect(await runExpiry(NOW, [id])).toMatchObject({ deleted: 0 });
    expect(await row(id)).toBeDefined();
  });
});

describe("the delete transaction rechecks under locks (spec §4.6 concurrency)", () => {
  async function eligible() {
    const c = await agedCohort(100);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(10) }).where(eq(cohortsTable.id, c.id));
    return c;
  }
  it("control: an unchanged eligible cohort IS deleted by deleteIfStillExpired (the cancel cases below are not vacuous)", async () => {
    const { id } = await eligible();
    expect(await deleteIfStillExpired(id)).toBe(true);
    expect(await row(id)).toBeUndefined();
  });
  it("an instructor write committed before the transaction starts cancels it (the nightly run's candidate list was stale)", async () => {
    const { id } = await eligible();
    await db.update(cohortsTable).set({ touchedAt: new Date() }).where(eq(cohortsTable.id, id));
    expect(await deleteIfStillExpired(id)).toBe(false);
    expect(await row(id)).toBeDefined();
  });
  it("a student solve committed before the transaction starts cancels it (activity is recomputed ON the delete's own connection)", async () => {
    const { id, code } = await eligible(); const s = await acct();
    await request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
    await db.update(cohortsTable).set({ touchedAt: daysAgo(100) }).where(eq(cohortsTable.id, id));
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(100), id]);
    await pool.query("insert into solve_jobs (user_id, model_id, status, inputs_hash) values ($1,'p-median-us','succeeded','h')", [s.id]); // queued_at = now
    expect(await deleteIfStillExpired(id)).toBe(false);
    expect(await row(id)).toBeDefined();
  });
  it("a re-join in flight (two real connections): the delete WAITS on the member row, then sees the new activity and keeps the cohort", async () => {
    const { id, code } = await eligible(); const s = await acct();
    await request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
    await db.update(cohortsTable).set({ touchedAt: daysAgo(100) }).where(eq(cohortsTable.id, id));
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(100), id]);
    const joiner = await pool.connect();
    try {
      await joiner.query("BEGIN");
      await joiner.query("UPDATE cohort_members SET joined_at = now() WHERE cohort_id = $1", [id]);   // row locked, uncommitted
      let settled = false;
      const del = deleteIfStillExpired(id).then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "the delete must wait for the member row, not race past it").toBe(false);
      await joiner.query("COMMIT");
      expect(await del).toBe(false);
    } finally {
      await joiner.query("ROLLBACK").catch(() => undefined);
      joiner.release();
    }
    expect(await row(id)).toBeDefined();
  });
  it("an instructor write in flight (two real connections): the delete WAITS on the cohort row, then sees the new touch and keeps the cohort", async () => {
    const { id } = await eligible();
    const writer = await pool.connect();
    try {
      await writer.query("BEGIN");
      await writer.query("UPDATE cohorts SET touched_at = now() WHERE id = $1", [id]);                 // what withTouch does, uncommitted
      let settled = false;
      const del = deleteIfStillExpired(id).then((r) => { settled = true; return r; });
      await new Promise((r) => setTimeout(r, 500));
      expect(settled, "the delete must wait for the cohort row, not race past it").toBe(false);
      await writer.query("COMMIT");
      expect(await del).toBe(false);
    } finally {
      await writer.query("ROLLBACK").catch(() => undefined);
      writer.release();
    }
    expect(await row(id)).toBeDefined();
  });
});

describe("anything after the warning cancels it", () => {
  async function warned() {
    const c = await agedCohort(95);
    await db.update(cohortsTable).set({ expiryWarnedAt: daysAgo(10) }).where(eq(cohortsTable.id, c.id));
    return c;
  }
  const staysAlive = async (id: number) => { await run(); expect(await row(id)).toBeDefined(); };
  it("an instructor write (PATCH) cancels it", async () => {
    const { id, instr } = await warned();
    await request(app).patch(`/api/instructor/cohorts/${id}`).set("Cookie", instr.cookie).send({ term: "Fall" }).expect(200);
    await staysAlive(id);
  });
  it("a join cancels it", async () => {
    const { id, code } = await warned();
    await request(app).post(`/api/join/${code}`).set("Cookie", (await acct()).cookie).send().expect(200);
    await staysAlive(id);
  });
  it("a student message or a solve cancels it", async () => {
    const { id, code } = await warned(); const s = await acct();
    await request(app).post(`/api/join/${code}`).set("Cookie", s.cookie).send().expect(200);
    await db.update(cohortsTable).set({ touchedAt: daysAgo(95) }).where(eq(cohortsTable.id, id));
    await pool.query("update cohort_members set joined_at = $1 where cohort_id = $2", [daysAgo(95), id]);
    await pool.query("insert into solve_jobs (user_id, model_id, status, inputs_hash) values ($1,'p-median-us','succeeded','h')", [s.id]); // queued_at = now
    await staysAlive(id);
  });
  it("Keep restarts the 90 days: touched_at is now, the warning is cleared, and the next run does nothing", async () => {
    const { id, instr } = await warned();
    const res = await request(app).post(`/api/instructor/cohorts/${id}/keep`).set("Cookie", instr.cookie).send();
    expect(res.status).toBe(200);
    expect(res.body.deletesOn).toBeNull();
    const r = (await row(id))!;
    expect(r.expiryWarnedAt).toBeNull();
    expect(Math.abs(r.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
    sendEmail.mockClear();
    await run();
    expect(sendEmail).not.toHaveBeenCalled();
  });
  it("a READ never touches the cohort (open the panel as often as you like)", async () => {
    const { id, instr } = await agedCohort(80);
    for (const p of [`/api/instructor/cohorts`, `/api/instructor/cohorts/${id}`, `/api/instructor/cohorts/${id}/members`]) await request(app).get(p).set("Cookie", instr.cookie).expect(200);
    expect(Math.round((Date.now() - (await row(id))!.touchedAt.getTime()) / DAY)).toBe(80);
  });
});

describe("the banner: deletesOn = greatest(warned + 7 days, activity + 90 days) while a fresh warning exists", () => {
  it("is null until warned, then the later of the two dates; null again after a newer touch", async () => {
    const { id, instr } = await agedCohort(84);
    const get = async () => (await request(app).get(`/api/instructor/cohorts/${id}`).set("Cookie", instr.cookie)).body.deletesOn as string | null;
    expect(await get()).toBeNull();
    const warnedAt = daysAgo(1);
    await db.update(cohortsTable).set({ expiryWarnedAt: warnedAt }).where(eq(cohortsTable.id, id));
    const want = Math.max(warnedAt.getTime() + 7 * DAY, daysAgo(84).getTime() + 90 * DAY);
    expect(Math.abs(new Date((await get())!).getTime() - want)).toBeLessThan(60_000);
    await db.update(cohortsTable).set({ touchedAt: new Date() }).where(eq(cohortsTable.id, id));
    expect(await get()).toBeNull();
    const list = await request(app).get("/api/instructor/cohorts").set("Cookie", instr.cookie);
    expect(list.body.items.find((c: { id: number }) => c.id === id).deletesOn).toBeNull();
  });
});

describe("housekeeping", () => {
  it("deletes email_codes rows older than 24 hours and only those", async () => {
    const mk = (email: string, hoursAgo: number) => pool.query("insert into email_codes (purpose, email, payload, code_hash, browser_hash, code_ends_at, created_at) values ('signup', $1, '{}', 'x', 'y', now(), now() - ($2 || ' hours')::interval)", [email, String(hoursAgo)]);
    const mine = ["ipd113-old@example.edu", "ipd113-new@example.edu"];
    const wipe = () => pool.query("delete from email_codes where email = any($1)", [mine]); // UQ(purpose,email): a leftover row would make the insert throw
    await wipe();
    try {
      await mk(mine[0], 25); await mk(mine[1], 23);
      // No count assertion: issueCode() sweeps every >24h row on any signup request, so a concurrent test file or dev server can delete the old row first.
      await deleteOldEmailCodes(new Date(), mine);
      const left = (await db.select().from(emailCodesTable)).map((r) => r.email);
      expect(left).toContain(mine[1]); expect(left).not.toContain(mine[0]);
    } finally { await wipe(); }
  });
});
