// IPD1.2 -- real Postgres. Requires DATABASE_URL (local nos_dev). Every row this file inserts is deleted by exact id.
import { describe, it, expect, afterAll } from "vitest";
import { getTableConfig } from "drizzle-orm/pg-core";
import { randomUUID } from "node:crypto";
import { pool, usersTable, db, emailCodesTable, appSettingsTable, instructorRequestsTable, cohortsTable, cohortMembersTable } from "@workspace/db";
import { inArray } from "drizzle-orm";

const userIds: string[] = [];
async function user(tag: string): Promise<string> {
  const [u] = await db.insert(usersTable).values({ email: `ipd12-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test` }).returning();
  userIds.push(u!.id);
  return u!.id;
}
afterAll(async () => {
  // cohorts first: instructor_id is ON DELETE RESTRICT; members cascade from cohorts
  if (userIds.length) await pool.query("delete from cohorts where instructor_id = any($1)", [userIds]);
  if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds));
  await pool.query("delete from email_codes where email like 'ipd12-%'");
  await pool.query("delete from app_settings where key like 'ipd12.%'");
});

const TABLES = [emailCodesTable, appSettingsTable, instructorRequestsTable, cohortsTable, cohortMembersTable];

describe("declared schema", () => {
  it("every timestamp column is timestamptz (lib/db/CLAUDE.md)", () => {
    let seen = 0;
    for (const t of TABLES) {
      for (const c of getTableConfig(t).columns.filter((c) => c.columnType === "PgTimestamp")) {
        seen++;
        expect(c.getSQLType(), `${getTableConfig(t).name}.${c.name}`).toBe("timestamp with time zone");
      }
    }
    expect(seen).toBe(14); // non-vacuity: 3 + 1 + 2 + 3 + 5 timestamptz columns
  });
});

describe("live catalog and constraints (the pushed database, not the declaration)", () => {
  it("the five tables exist with the expected key columns", async () => {
    const { rows } = await pool.query(
      "select table_name, column_name, data_type from information_schema.columns where table_name = any($1) and column_name in ('code_hash','link_code','invite_token_hash','faculty_url','touched_at','expiry_warned_at')",
      [["email_codes", "cohorts", "cohort_members", "instructor_requests"]],
    );
    const have = rows.map((r: { table_name: string; column_name: string }) => `${r.table_name}.${r.column_name}`).sort();
    expect(have).toEqual(["cohort_members.invite_token_hash", "cohorts.expiry_warned_at", "cohorts.link_code", "cohorts.touched_at", "email_codes.code_hash", "instructor_requests.faculty_url"]);
  });

  it("email_codes: purpose CHECK, one pending row per (purpose, email), user_id cascades", async () => {
    const u = await user("ec");
    const base = { payload: {}, code_hash: "x", browser_hash: "y" };
    const ins = (purpose: string, email: string, uid: string | null) =>
      pool.query("insert into email_codes (id, purpose, email, user_id, payload, code_hash, browser_hash, code_ends_at) values ($1,$2,$3,$4,$5,$6,$7, now() + interval '10 minutes')",
        [randomUUID(), purpose, email, uid, base.payload, base.code_hash, base.browser_hash]);
    await expect(ins("bogus", "ipd12-a@example.test", null)).rejects.toMatchObject({ code: "23514" });
    await ins("signup", "ipd12-a@example.test", null);
    await expect(ins("signup", "ipd12-a@example.test", null)).rejects.toMatchObject({ code: "23505" });
    await ins("instructor_request", "ipd12-a@example.test", u); // same address, other purpose: allowed
    await pool.query("delete from users where id = $1", [u]);
    const { rows } = await pool.query("select count(*)::int c from email_codes where email = 'ipd12-a@example.test' and purpose = 'instructor_request'");
    expect(rows[0].c).toBe(0); // user_id ON DELETE CASCADE
    userIds.splice(userIds.indexOf(u), 1);
  });

  it("instructor_requests: URL CHECK, status CHECK, at most one WAITING row per user", async () => {
    const u = await user("ir");
    const ins = (url: string, status = "waiting") =>
      pool.query("insert into instructor_requests (user_id, faculty_url, check_result, status) values ($1,$2,'pass',$3)", [u, url, status]);
    await expect(ins("ftp://x.example.edu/p")).rejects.toMatchObject({ code: "23514" });
    await expect(ins("https://x.example.edu/p", "maybe")).rejects.toMatchObject({ code: "23514" });
    await ins("https://x.example.edu/p");
    await expect(ins("https://x.example.edu/q")).rejects.toMatchObject({ code: "23505" });
    await ins("https://x.example.edu/q", "declined"); // a decided row does not count against the partial index
  });

  it("cohorts: name and threshold CHECKs, RESTRICT on the instructor, members cascade", async () => {
    const u = await user("co");
    const ins = (name: string, cols: Record<string, number> = {}) => {
      const names = ["instructor_id", "name", "link_code", ...Object.keys(cols)];
      const vals = [u, name, randomUUID(), ...Object.values(cols)];
      return pool.query(`insert into cohorts (${names.join(",")}) values (${vals.map((_, i) => "$" + (i + 1)).join(",")}) returning id`, vals);
    };
    await expect(ins("   ")).rejects.toMatchObject({ code: "23514" });
    await expect(ins("ok", { mistake_min_students: 1 })).rejects.toMatchObject({ code: "23514" });
    await expect(ins("ok", { topic_min_share: 0 })).rejects.toMatchObject({ code: "23514" });
    const { rows } = await ins("Class A");
    const cohortId = rows[0].id as number;
    // The FK is ON DELETE RESTRICT (pinned via the catalog below). The SQLSTATE differs by server version: PostgreSQL 18 reports
    // 23001 (restrict_violation), PostgreSQL 16 (CI) reports 23503 (foreign_key_violation). Either proves the delete was blocked.
    const fk = await pool.query(
      "select confdeltype from pg_constraint where conrelid = 'cohorts'::regclass and confrelid = 'users'::regclass and contype = 'f'");
    expect(fk.rows.map((r) => r.confdeltype)).toEqual(["r"]);
    await expect(pool.query("delete from users where id = $1", [u])).rejects.toSatisfy((e: { code?: string }) => ["23001", "23503"].includes(e.code ?? ""));
    expect((await pool.query("select 1 from users where id = $1", [u])).rowCount).toBe(1);
    await pool.query("insert into cohort_members (cohort_id, user_id, email, joined_at) values ($1, $2, 'ipd12-m@example.test', now())", [cohortId, u]);
    await pool.query("delete from cohorts where id = $1", [cohortId]);
    const left = await pool.query("select count(*)::int c from cohort_members where cohort_id = $1", [cohortId]);
    expect(left.rows[0].c).toBe(0);
  });

  it("cohorts defaults: link on, no labs off, thresholds 25 and 2, touched_at now, not yet warned", async () => {
    const u = await user("cd");
    const [c] = await db.insert(cohortsTable).values({ instructorId: u, name: "Defaults", linkCode: randomUUID() }).returning();
    expect(c).toMatchObject({ linkOn: true, modelsOff: [], mistakeMinShare: 25, mistakeMinStudents: 2, topicMinShare: 25, topicMinStudents: 2, expiryWarnedAt: null });
    expect(Math.abs(c!.touchedAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it("cohort_members: one OPEN class per student, one open row per address per class", async () => {
    const u = await user("cm");
    const s = await user("cms");
    const mk = async (name: string) => (await db.insert(cohortsTable).values({ instructorId: u, name, linkCode: randomUUID() }).returning())[0]!.id;
    const a = await mk("A"), b = await mk("B");
    const join = (cohort: number, email: string, joined: boolean, left = false) =>
      pool.query("insert into cohort_members (cohort_id, user_id, email, joined_at, left_at) values ($1, $2, $3, $4, $5)",
        [cohort, joined ? s : null, email, joined ? new Date() : null, left ? new Date() : null]);
    await join(a, "ipd12-s@example.test", true);
    await expect(join(b, "ipd12-s2@example.test", true)).rejects.toMatchObject({ code: "23505" }); // second open class
    await join(b, "ipd12-s@example.test", true, true); // a closed row is fine
    await join(a, "ipd12-x@example.test", false);
    await expect(join(a, "ipd12-x@example.test", false)).rejects.toMatchObject({ code: "23505" }); // same address open twice
  });

  it("app_settings: key primary key, updated_by set null when the user is deleted", async () => {
    const u = await user("as");
    await db.insert(appSettingsTable).values({ key: "ipd12.k", value: 5, updatedBy: u });
    await expect(pool.query("insert into app_settings (key, value) values ('ipd12.k', '6')")).rejects.toMatchObject({ code: "23505" });
    await pool.query("delete from users where id = $1", [u]);
    const { rows } = await pool.query("select updated_by from app_settings where key = 'ipd12.k'");
    expect(rows[0].updated_by).toBeNull();
    userIds.splice(userIds.indexOf(u), 1);
  });
});
