import * as Sentry from "@sentry/node";
import { pool } from "@workspace/db";
import { logger } from "../lib/logger.js";
import { deleteOldEmailCodes, runExpiry } from "../services/cohortExpiry.js";

// IPD1.13 -- spec §6.3 (Phase 1 slice): housekeeping and cohort expiry only. Phase 2 adds grouping under this SAME lock and tick.
export const NIGHTLY_LOCK_KEY = 7_204_003;   // next to the road keys 7_204_001 and 7_204_002
const TICK_MS = 15 * 60 * 1000;
let lockKey = NIGHTLY_LOCK_KEY;
export const setNightlyLockKeyForTests = (k: number | null) => { lockKey = k ?? NIGHTLY_LOCK_KEY; };

let lastRunDate: string | null = null;      // in-process memo; both jobs are idempotent, so a restart that re-runs once the same day is harmless
export const resetNightlyForTests = () => { lastRunDate = null; };

export function chicagoParts(now: Date): { date: string; hour: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}

/** The two jobs are parameters so a test passes fakes: the real ones are unscoped and must never run from a test against a shared database. */
export type NightlyJobs = { deleteOldEmailCodes: (now: Date) => Promise<unknown>; runExpiry: (now: Date) => Promise<unknown> };
const REAL_JOBS: NightlyJobs = { deleteOldEmailCodes, runExpiry };

export async function nightlyTick(now: Date = new Date(), jobs: NightlyJobs = REAL_JOBS): Promise<"skipped_early" | "already_ran" | "no_lock" | "ran"> {
  const { date, hour } = chicagoParts(now);
  if (hour < 2) return "skipped_early";
  if (lastRunDate === date) return "already_ran";
  const client = await pool.connect();          // ONE client holds the session lock for the whole tick
  let discard = false;
  // Same pattern as services/roadFetchGuard.ts: an idle checked-out client emits 'error' when its connection dies; unhandled, that kills the process.
  const swallow = () => {};
  client.on("error", swallow);
  try {
    const { rows } = await client.query("select pg_try_advisory_lock($1) as ok", [lockKey]);
    if (!rows[0].ok) return "no_lock";
    try {
      await jobs.deleteOldEmailCodes(now);
      await jobs.runExpiry(now);
      lastRunDate = date;
      return "ran";
    } finally {
      // Could not unlock (connection died): destroy the client so a live session never keeps the lock in the pool.
      await client.query("select pg_advisory_unlock($1)", [lockKey]).catch(() => { discard = true; });
    }
  } finally {
    client.off("error", swallow);
    client.release(discard);
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let first: ReturnType<typeof setTimeout> | null = null;
let inFlight: Promise<unknown> = Promise.resolve();
const tick = () => { inFlight = nightlyTick().catch((err) => { logger.error({ step: "nightly-tick" }, "nightly tick failed"); Sentry.captureException(err); }); };

/** Started from index.ts, never from app.ts: tests import the app and must not start a timer. */
export function startNightly(): void {
  if (timer) return;
  timer = setInterval(tick, TICK_MS);
  first = setTimeout(tick, 30_000);             // a restart after 02:00 catches up the same day
}
export async function stopNightly(): Promise<void> {
  if (timer) clearInterval(timer); if (first) clearTimeout(first);
  timer = null; first = null;
  await inFlight;
}
