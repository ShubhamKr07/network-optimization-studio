// HND-A — the predicate behind an UNATTENDED DELETE needs a test.
//
// `purge-test-users.ts` runs after every e2e suite with nobody watching, and
// its blast radius is whatever `TEST_LOCAL_PREFIXES` × `TEST_DOMAINS` minus
// `PROTECTED_EMAILS` happens to mean on the day someone edits one of those
// three lists. The original falsification was manual and one-off, which is
// exactly the coverage that evaporates on the next edit.
//
// Needs a real Postgres (it inserts rows and deletes them):
//   DATABASE_URL=postgresql://... pnpm --filter @workspace/scripts exec \
//     vitest run src/__tests__/purgeTestUsers.test.ts
//
// Every row it creates is id-prefixed `pt-` and removed in afterEach, so a
// failed assertion cannot leave residue for the very script under test to
// collect on the next run.
import { describe, it, expect, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { inArray, like } from "drizzle-orm";
import { db, pool, usersTable } from "@workspace/db";
import {
  ALLOWED_HOSTS,
  PROTECTED_EMAILS,
  assertPurgeableDatabase,
  countTestUsers,
  purgeTestUsers,
  TEST_ADDRESS_PAIRS,
} from "../purge-test-users.js";

async function insertUsers(rows: Array<{ id: string; email: string }>): Promise<void> {
  await db.insert(usersTable).values(
    rows.map((r) => ({ ...r, passwordHash: "x", role: "student" as const })),
  );
}

afterEach(async () => {
  await db.delete(usersTable).where(like(usersTable.id, "pt-%"));
});

describe("assertPurgeableDatabase — the guard that replaced a provider denylist", () => {
  it("refuses production's INTERNAL Render connection string", () => {
    // The whole reason this is an allowlist. Render's internal host is the bare
    // instance id with no domain, so a /render\.com/ denylist sails past it —
    // and render.yaml records that production's DATABASE_URL is exactly this
    // form. This assertion is the regression guard for that Critical.
    expect(() =>
      assertPurgeableDatabase("postgresql://u:pw@dpg-xxxxxxxxxxxxxxxxxxxx-a/nos_postgres"),
    ).toThrow(/not in the allowlist/);
  });

  it("refuses the external Render host, Supabase's pooler and Neon's .build host", () => {
    for (const url of [
      "postgresql://u:pw@dpg-x.oregon-postgres.render.com/db",
      "postgres://u:pw@aws-0-us-east-1.pooler.supabase.com:6543/postgres",
      "postgresql://u:pw@host.eu-central-1.aws.neon.build/db",
    ]) {
      expect(() => assertPurgeableDatabase(url)).toThrow(/not in the allowlist/);
    }
  });

  it("allows localhost and refuses an unset or unparseable URL", () => {
    expect(() => assertPurgeableDatabase("postgresql://me@localhost:5432/nos_dev")).not.toThrow();
    expect(() => assertPurgeableDatabase(undefined)).toThrow(/not set/);
    expect(() => assertPurgeableDatabase("not a url")).toThrow(/not a parseable URL/);
  });

  it("keeps localhost in the allowlist (deleting it would disable every local run)", () => {
    expect(ALLOWED_HOSTS).toContain("localhost");
  });
});

describe("countTestUsers — both halves of the conjunction are load-bearing", () => {
  it("matches a test prefix on a test domain", async () => {
    await insertUsers([
      { id: "pt-1", email: "e2e-fake-1@test.com" },
      { id: "pt-2", email: "journey_test_1@example.test" },
      { id: "pt-3", email: "diag1@example.com" },
    ]);
    const { userIds } = await countTestUsers();
    // Subset, not an exact set. `countTestUsers()` reads the WHOLE database,
    // and the dev database is shared — leftover matching rows from earlier
    // e2e runs predate this test and are themselves legitimate purge targets.
    // An exact-set assertion made this test fail on the state of the machine
    // rather than on the predicate, and widening the expected set would only
    // re-break on the next leftover. The contract this case owns is that each
    // of these three shapes IS matched; the complementary "and nothing else"
    // half is the three `not.toContain` cases below, which are equally
    // indifferent to pre-existing rows.
    expect(userIds).toContain("pt-1");
    expect(userIds).toContain("pt-2");
    expect(userIds).toContain("pt-3");
  });

  it("does NOT match a human prefix on a test domain", async () => {
    await insertUsers([{ id: "pt-4", email: "alice@test.com" }]);
    expect((await countTestUsers()).userIds).not.toContain("pt-4");
  });

  it("does NOT match a test-ish prefix on a real domain", async () => {
    // `diagnostics@` starts with `diag`, so the prefix half alone would claim
    // it. The domain half is what saves a real account.
    await insertUsers([{ id: "pt-5", email: "diagnostics@realcompany.com" }]);
    expect((await countTestUsers()).userIds).not.toContain("pt-5");
  });

  it("never matches a protected address, regardless of case", async () => {
    // seed@local is protected and on no test domain, so it is excluded twice
    // over; the case-folding is what protects a future protected entry whose
    // case differs from the stored row.
    const matched = (await countTestUsers()).userIds;
    const protectedRows = await db
      .select({ id: usersTable.id })
      .from(usersTable)
      .where(inArray(usersTable.email, PROTECTED_EMAILS));
    for (const row of protectedRows) expect(matched).not.toContain(row.id);
  });

  it("matches an UPPERCASE test address (case-folded on both sides)", async () => {
    // Postgres LIKE is case-sensitive, so without lower() on both sides this
    // residue would accumulate forever while the script reported success.
    await insertUsers([{ id: "pt-6", email: "E2E-Upper-1@TEST.COM" }]);
    expect((await countTestUsers()).userIds).toContain("pt-6");
  });

  it("does NOT treat `_` in `journey_test_` as a wildcard", async () => {
    // Unescaped, `journey_test_%` also matches `journeyXtestY…`. Confined to
    // test domains so it was never dangerous, but the predicate should mean
    // what it says.
    await insertUsers([{ id: "pt-7", email: "journeyXtestY-1@test.com" }]);
    expect((await countTestUsers()).userIds).not.toContain("pt-7");
  });
});

describe("IPD1.15 e2e-adjacent harness accounts are in the purge namespace (exact prefix + domain only)", () => {
  afterEach(async () => { await db.delete(usersTable).where(like(usersTable.id, "pt-%")); });
  it("collects journey_/rrt6-/watbot-eval-/m1- residue and leaves a real address or the wrong domain", async () => {
    await insertUsers([
      { id: "pt-aj", email: "journey_super_other_1@example.test" },
      { id: "pt-ar", email: "rrt6-a-1-xyz@test.com" },
      { id: "pt-aw", email: "watbot-eval-1@test.com" },
      { id: "pt-am", email: "m1-u3@measure.local" },
      { id: "pt-kd", email: "m1-u3@realschool.edu" },      // prefix on a non-test domain
      { id: "pt-kp", email: "person@measure.local" },      // domain without the prefix
    ]);
    const ids = (await countTestUsers()).userIds;
    for (const k of ["pt-aj", "pt-ar", "pt-aw", "pt-am"]) expect(ids, k).toContain(k);
    for (const k of ["pt-kd", "pt-kp"]) expect(ids, k).not.toContain(k);
  });
});

describe("IPD1.14 e2e actors: every one, and every cohort they own, is collected (and nothing broader)", () => {
  const SPEC = new URL("../../../artifacts/studio/e2e/instructor-panel.spec.ts", import.meta.url);
  const ACTORS = ["ipd-admin", "ipd-signup", "ipd-instr", "ipd-teach", "ipd-s1", "ipd-s2", "ipd-set", "ipd-exp", "ipd-nf", "ipd-nf2"];
  const actor = (n: string) => ({ id: `pt-${n}`, email: `${n}-1767225600000-a1b2c3@example.edu` });
  const KEEP = [
    { id: "pt-keep-domain", email: "ipd-keep@realschool.edu" },   // the prefix on another domain
    { id: "pt-keep-prefix", email: "person@example.edu" },        // the domain with no test prefix
    { id: "pt-keep-other", email: "diag-keep@example.edu" },      // a listed prefix on example.edu: example.edu is NOT a general test domain
  ];
  afterEach(async () => {
    await pool.query("delete from cohorts where instructor_id like 'pt-%'");   // RESTRICT: cohorts first, or a failed assertion leaks users
    await db.delete(usersTable).where(like(usersTable.id, "pt-%"));
  });

  // The spec exists (IPD1.14); this case always runs, so a missing spec fails here rather than skipping.
  it("the spec's actor names are all in the purge namespace (a new actor that forgets the prefix fails here)", () => {
    const src = readFileSync(SPEC, "utf8");
    const named = [...src.matchAll(/actor\(browser, "(?:student|instructor|admin)", "([a-z0-9-]+)"\)/g)].map((m) => m[1]!);
    const direct = [...src.matchAll(/`([a-z0-9-]+)-\$\{stamp\(\)\}@example\.edu`/g)].map((m) => m[1]!);
    expect(named.length + direct.length, "non-vacuous: the scan found the spec's actors").toBeGreaterThanOrEqual(8);
    for (const local of [...named, ...direct]) expect(TEST_ADDRESS_PAIRS.some((p) => local.startsWith(p.prefix) && p.domain === "example.edu"), local).toBe(true);
    for (const m of src.matchAll(/`([^`]*)@example\.edu`/g)) expect(m[1]!.startsWith("${local}") || m[1]!.startsWith("ipd-"), m[1]).toBe(true);
  });

  it("removes each actor, the cohorts the instructors own, their members, requests and pending codes, and leaves the look-alikes", async () => {
    const actors = ACTORS.map(actor);
    await insertUsers([...actors, ...KEEP]);
    const id = (n: string) => `pt-${n}`;
    await pool.query("insert into cohorts (instructor_id, name, link_code) values ($1, 'E2E class', 'pt-lc-1'), ($2, 'Idle class', 'pt-lc-2')", [id("ipd-teach"), id("ipd-exp")]);
    await pool.query("insert into cohort_members (cohort_id, user_id, email, joined_at) select c.id, $1, 'a@example.edu', now() from cohorts c where c.link_code = 'pt-lc-1'", [id("ipd-s1")]);
    await pool.query("insert into cohort_members (cohort_id, email, invite_sent_at) select c.id, 'b@example.edu', now() from cohorts c where c.link_code = 'pt-lc-1'");
    await pool.query("insert into instructor_requests (user_id, faculty_url, check_result) values ($1, 'https://faculty.example.edu/a', 'pass')", [id("ipd-signup")]);
    await pool.query("insert into email_codes (purpose, email, user_id, payload, code_hash, browser_hash, code_ends_at) values ('instructor_request', 'n@example.edu', $1, '{}', 'x', 'y', now())", [id("ipd-nf")]);
    expect((await pool.query("select count(*)::int as n from cohorts where link_code like 'pt-lc-%'")).rows[0].n).toBe(2); // non-vacuous

    const counted = (await countTestUsers()).userIds;
    for (const a of actors) expect(counted, a.email).toContain(a.id);
    for (const k of KEEP) expect(counted, k.email).not.toContain(k.id);

    const result = await purgeTestUsers(db, { onlyIds: [...actors, ...KEEP].map((u) => u.id) });
    expect(result.userCount).toBe(actors.length);
    const left = (await db.select({ id: usersTable.id }).from(usersTable).where(like(usersTable.id, "pt-%"))).map((r) => r.id).sort();
    expect(left).toEqual(KEEP.map((k) => k.id).sort());
    expect((await pool.query("select count(*)::int as n from cohorts where link_code like 'pt-lc-%'")).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from cohort_members where email in ('a@example.edu','b@example.edu')")).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from instructor_requests where user_id = $1", [id("ipd-signup")])).rows[0].n).toBe(0);
    expect((await pool.query("select count(*)::int as n from email_codes where email = 'n@example.edu'")).rows[0].n).toBe(0);
  });
});
