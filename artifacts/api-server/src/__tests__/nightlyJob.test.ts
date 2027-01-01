import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { pool } from "@workspace/db";
import { chicagoParts, nightlyTick, setNightlyLockKeyForTests, resetNightlyForTests, NIGHTLY_LOCK_KEY } from "../jobs/nightly.js";

const KEY = 7_204_090; // this file's own advisory-lock key, so a parallel run of the real job (or another test file) cannot interfere
beforeEach(() => { setNightlyLockKeyForTests(KEY); resetNightlyForTests(); });
const fakes = () => ({ runExpiry: vi.fn().mockResolvedValue({ warned: 0, deleted: 0, failed: 0 }), deleteOldEmailCodes: vi.fn().mockResolvedValue(0) });
afterEach(() => { vi.restoreAllMocks(); setNightlyLockKeyForTests(null); });

describe("chicagoParts (America/Chicago, DST-safe)", () => {
  it.each([
    ["2027-07-01T07:30:00Z", { date: "2027-07-01", hour: 2 }],   // CDT, UTC-5
    ["2027-01-15T07:30:00Z", { date: "2027-01-15", hour: 1 }],   // CST, UTC-6
    ["2027-01-15T08:00:00Z", { date: "2027-01-15", hour: 2 }],
    ["2027-01-15T05:59:00Z", { date: "2027-01-14", hour: 23 }],  // still the previous Chicago day
  ])("%s", (iso, want) => expect(chicagoParts(new Date(iso))).toEqual(want));
  it("the lock key is the one next to the road keys", () => expect(NIGHTLY_LOCK_KEY).toBe(7_204_003));
});

describe("nightlyTick", () => {
  it("does nothing before 02:00 Chicago time", async () => {
    const jobs = fakes();
    expect(await nightlyTick(new Date("2027-01-15T07:30:00Z"), jobs)).toBe("skipped_early"); // 01:30 CST
    expect(jobs.runExpiry).not.toHaveBeenCalled();
  });
  it("runs housekeeping and expiry once per Chicago day (an in-process memo; both are idempotent)", async () => {
    const jobs = fakes();
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"), jobs)).toBe("ran");
    expect(await nightlyTick(new Date("2027-01-15T20:00:00Z"), jobs)).toBe("already_ran");
    expect(jobs.runExpiry).toHaveBeenCalledTimes(1); expect(jobs.deleteOldEmailCodes).toHaveBeenCalledTimes(1);
    expect(await nightlyTick(new Date("2027-01-16T08:30:00Z"), jobs)).toBe("ran"); // next Chicago day
    expect(jobs.runExpiry).toHaveBeenCalledTimes(2);
  });
  it("a second connection cannot take the lock while the first holds it; it can after release; the lock is always released", async () => {
    const jobs = fakes();
    const holder = await pool.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [KEY]);
      expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"), jobs)).toBe("no_lock");
      expect(jobs.runExpiry).not.toHaveBeenCalled();
    } finally {
      await holder.query("select pg_advisory_unlock($1)", [KEY]);
      holder.release();
    }
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"), jobs)).toBe("ran");
    const probe = await pool.connect();
    try { expect((await probe.query("select pg_try_advisory_lock($1) as ok", [KEY])).rows[0].ok).toBe(true); await probe.query("select pg_advisory_unlock($1)", [KEY]); }
    finally { probe.release(); }
  });
  it("a failing job releases the lock and does not mark the day done, so the next tick retries", async () => {
    const jobs = fakes();
    jobs.runExpiry.mockRejectedValueOnce(new Error("boom"));
    await expect(nightlyTick(new Date("2027-01-15T08:30:00Z"), jobs)).rejects.toThrow("boom");
    expect(await nightlyTick(new Date("2027-01-15T08:45:00Z"), jobs)).toBe("ran");
    expect(jobs.runExpiry).toHaveBeenCalledTimes(2);
  });
  it("an unlock that fails discards the client (release(true)), so a live session never keeps the lock in the pool", async () => {
    const release = vi.fn();
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ ok: true }] }).mockRejectedValueOnce(new Error("connection lost"));
    vi.spyOn(pool, "connect").mockResolvedValue({ query, on: vi.fn(), off: vi.fn(), release } as never);
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"), fakes())).toBe("ran");
    expect(release).toHaveBeenCalledWith(true);
  });
});
