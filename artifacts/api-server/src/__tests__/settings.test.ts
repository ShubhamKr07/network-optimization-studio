import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { db, appSettingsTable } from "@workspace/db";
import {
  SETTING_DEFS, resolveSetting, getSetting, putSetting, resetSetting, listSettings, invalidateSettingsCache, isSettingKey,
  UNIVERSITY_DOMAINS, PERSONAL_DOMAINS, STUDENT_HOST_DOMAINS,
} from "../services/settings.js";

describe("resolveSetting: database row, then env var, then default", () => {
  const cap = SETTING_DEFS["watbot.monthlyCapUsd"];
  it("a valid database value wins over env and default", () => {
    expect(resolveSetting(cap, 25, "40")).toEqual({ value: 25, source: "db" });
  });
  it("an invalid database value is ignored, not trusted", () => {
    expect(resolveSetting(cap, 9999, "40")).toEqual({ value: 40, source: "env" });
    expect(resolveSetting(cap, "ten", undefined)).toEqual({ value: 10, source: "default" });
  });
  it("env applies when there is no row, and only when it keeps the old WATBOT_MONTHLY_USD meaning (> 0)", () => {
    expect(resolveSetting(cap, undefined, "40")).toEqual({ value: 40, source: "env" });
    expect(resolveSetting(cap, undefined, "0")).toEqual({ value: 10, source: "default" });
    expect(resolveSetting(cap, undefined, "abc")).toEqual({ value: 10, source: "default" });
  });
  it("a setting with no env var ignores the environment", () => {
    expect(resolveSetting(SETTING_DEFS["watbot.studentDailyLimit"], undefined, "7")).toEqual({ value: 50, source: "default" });
  });
});

describe("bounds (spec §10)", () => {
  it("cap is 0 to 500, daily limit 1 to 500 and an integer", () => {
    const cap = SETTING_DEFS["watbot.monthlyCapUsd"].schema;
    expect([cap.safeParse(0).success, cap.safeParse(500).success, cap.safeParse(500.01).success, cap.safeParse(-1).success]).toEqual([true, true, false, false]);
    const lim = SETTING_DEFS["watbot.studentDailyLimit"].schema;
    expect([lim.safeParse(1).success, lim.safeParse(500).success, lim.safeParse(0).success, lim.safeParse(2.5).success]).toEqual([true, true, false, false]);
  });
  it("domain lists accept valid lower-case domains, reject junk, and cap at 5,000 entries", () => {
    const s = SETTING_DEFS["emailCheck.universityDomains"].schema;
    expect(s.safeParse(["example.edu", "ucl.ac.uk"]).success).toBe(true);
    for (const bad of [["Example.edu"], ["no_underscore.edu"], ["nodot"], ["a b.edu"], ["http://x.edu"], [""], [1]]) expect(s.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    expect(s.safeParse(Array.from({ length: 5000 }, (_, i) => `d${i}.edu`)).success).toBe(true);
    expect(s.safeParse(Array.from({ length: 5001 }, (_, i) => `d${i}.edu`)).success).toBe(false);
  });
  it("the seeded lists are themselves valid and non-empty (so the check never starts blind)", () => {
    for (const [key, list] of [["emailCheck.universityDomains", UNIVERSITY_DOMAINS], ["emailCheck.personalDomains", PERSONAL_DOMAINS], ["emailCheck.studentHosts", STUDENT_HOST_DOMAINS]] as const) {
      expect(list.length, key).toBeGreaterThan(3);
      expect(SETTING_DEFS[key].schema.safeParse(list).success, key).toBe(true);
    }
    expect(UNIVERSITY_DOMAINS).toContain("example.edu");
  });
  it("isSettingKey only admits registered keys (no Phase 2 or 3 keys yet)", () => {
    expect(isSettingKey("watbot.monthlyCapUsd")).toBe(true);
    expect(isSettingKey("nightly.monthlyCapUsd")).toBe(false);
    expect(isSettingKey("__proto__")).toBe(false);
  });
});

// Real database. The key is global on the shared nos_dev, so each test restores whatever row existed.
describe("the store: write, cache invalidation, reset", () => {
  const KEY = "watbot.studentDailyLimit" as const;
  let previous: { value: unknown } | undefined;
  beforeEach(async () => {
    [previous] = await db.select({ value: appSettingsTable.value }).from(appSettingsTable).where(eq(appSettingsTable.key, KEY));
    invalidateSettingsCache();
  });
  afterAll(async () => {
    await db.delete(appSettingsTable).where(eq(appSettingsTable.key, KEY));
    if (previous) await db.insert(appSettingsTable).values({ key: KEY, value: previous.value });
    invalidateSettingsCache();
  });

  it("put writes the row, answers the new entry with its source, and the next read sees it at once", async () => {
    const before = await getSetting(KEY); // primes the 30 s cache
    const out = await putSetting(KEY, 33, "ipd14-user-does-not-need-to-exist");
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.entry).toMatchObject({ key: KEY, value: 33, source: "db" });
    expect(await getSetting(KEY)).toBe(33);
    expect(before).not.toBe(33);
    await resetSetting(KEY);
    expect(await getSetting(KEY)).toBe(50);
    expect((await listSettings()).find((e) => e.key === KEY)).toMatchObject({ source: "default", value: 50, default: 50 });
  });

  it("an out-of-bounds put is refused with a plain sentence and writes nothing", async () => {
    await resetSetting(KEY);
    const out = await putSetting(KEY, 501, "ipd14-user");
    expect(out).toEqual({ ok: false, error: "Student daily limit must be a whole number from 1 to 500." });
    expect(await getSetting(KEY)).toBe(50);
  });
});
