import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { pool } from "@workspace/db";
import * as expiry from "../services/cohortExpiry.js";
import { chicagoParts, nightlyTick, setNightlyLockKeyForTests, resetNightlyForTests, NIGHTLY_LOCK_KEY } from "../jobs/nightly.js";

const KEY = 7_204_090; // this file's own advisory-lock key, so a parallel run of the real job (or another test file) cannot interfere
beforeEach(() => { setNightlyLockKeyForTests(KEY); resetNightlyForTests(); });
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
    const spy = vi.spyOn(expiry, "runExpiry");
    expect(await nightlyTick(new Date("2027-01-15T07:30:00Z"))).toBe("skipped_early"); // 01:30 CST
    expect(spy).not.toHaveBeenCalled();
  });
  it("runs housekeeping and expiry once per Chicago day (an in-process memo; both are idempotent)", async () => {
    const run = vi.spyOn(expiry, "runExpiry").mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    const hk = vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("ran");
    expect(await nightlyTick(new Date("2027-01-15T20:00:00Z"))).toBe("already_ran");
    expect(run).toHaveBeenCalledTimes(1); expect(hk).toHaveBeenCalledTimes(1);
    expect(await nightlyTick(new Date("2027-01-16T08:30:00Z"))).toBe("ran"); // next Chicago day
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("a second connection cannot take the lock while the first holds it; it can after release; the lock is always released", async () => {
    const run = vi.spyOn(expiry, "runExpiry").mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    const holder = await pool.connect();
    try {
      await holder.query("select pg_advisory_lock($1)", [KEY]);
      expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("no_lock");
      expect(run).not.toHaveBeenCalled();
    } finally {
      await holder.query("select pg_advisory_unlock($1)", [KEY]);
      holder.release();
    }
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("ran");
    const probe = await pool.connect();
    try { expect((await probe.query("select pg_try_advisory_lock($1) as ok", [KEY])).rows[0].ok).toBe(true); await probe.query("select pg_advisory_unlock($1)", [KEY]); }
    finally { probe.release(); }
  });
  it("a failing job releases the lock and does not mark the day done, so the next tick retries", async () => {
    const run = vi.spyOn(expiry, "runExpiry").mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    await expect(nightlyTick(new Date("2027-01-15T08:30:00Z"))).rejects.toThrow("boom");
    expect(await nightlyTick(new Date("2027-01-15T08:45:00Z"))).toBe("ran");
    expect(run).toHaveBeenCalledTimes(2);
  });
  it("an unlock that fails discards the client (release(true)), so a live session never keeps the lock in the pool", async () => {
    vi.spyOn(expiry, "runExpiry").mockResolvedValue({ warned: 0, deleted: 0, failed: 0 });
    vi.spyOn(expiry, "deleteOldEmailCodes").mockResolvedValue(0);
    const release = vi.fn();
    const query = vi.fn().mockResolvedValueOnce({ rows: [{ ok: true }] }).mockRejectedValueOnce(new Error("connection lost"));
    vi.spyOn(pool, "connect").mockResolvedValue({ query, on: vi.fn(), off: vi.fn(), release } as never);
    expect(await nightlyTick(new Date("2027-01-15T08:30:00Z"))).toBe("ran");
    expect(release).toHaveBeenCalledWith(true);
  });
});
