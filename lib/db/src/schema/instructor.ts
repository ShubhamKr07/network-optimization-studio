import { sql } from "drizzle-orm";
import {
  boolean, check, index, integer, jsonb, pgTable, serial, smallint, text, timestamp, uniqueIndex, uuid, varchar,
} from "drizzle-orm/pg-core";
import { usersTable } from "./auth.js";

// IPD1 -- Instructor Panel Phase 1 (spec 2027-01-01-instructor-panel-design.md §2.1). All timestamps are timestamptz
// (lib/db/CLAUDE.md). Every FK names its ON DELETE behaviour. Additive only: no existing table changes here.

/** What a pending email code carries until it is confirmed (spec §2.1). */
export type EmailCodePayload =
  | { firstName?: string; lastName?: string; passwordHash: string; wantsInstructor: boolean; facultyUrl?: string; joinLinkCode?: string }
  | { facultyUrl: string };

// A pending sign-up or instructor request, until its 6-digit code is confirmed. The account row does not exist yet
// for 'signup', so an unconfirmed sign-up never holds an address in `users`.
export const emailCodesTable = pgTable("email_codes", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  purpose: varchar("purpose").notNull(), // 'signup' | 'instructor_request'
  email: varchar("email").notNull(),     // lower-cased and trimmed by the writer
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }), // instructor_request only
  payload: jsonb("payload").$type<EmailCodePayload>().notNull(),
  // HMAC-SHA256(SESSION_SECRET, `${id}:${code}`) hex. Keyed because six digits are only 10^6 values.
  codeHash: varchar("code_hash").notNull(),
  browserHash: varchar("browser_hash").notNull(), // SHA-256 of the nonce in the signed cookie nos_code
  codeEndsAt: timestamp("code_ends_at", { withTimezone: true }).notNull(),
  tries: smallint("tries").notNull().default(0),
  sends: smallint("sends").notNull().default(1),
  windowStartedAt: timestamp("window_started_at", { withTimezone: true }).notNull().defaultNow(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("CK_email_codes_purpose", sql`${t.purpose} IN ('signup', 'instructor_request')`),
  uniqueIndex("UQ_email_codes_purpose_email").on(t.purpose, t.email),
]);

// Admin-editable configuration (spec §10).
export const appSettingsTable = pgTable("app_settings", {
  key: varchar("key").primaryKey(),
  value: jsonb("value").notNull(),
  updatedBy: varchar("updated_by").references(() => usersTable.id, { onDelete: "set null" }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const instructorRequestsTable = pgTable("instructor_requests", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").notNull().references(() => usersTable.id, { onDelete: "cascade" }),
  facultyUrl: varchar("faculty_url", { length: 2048 }).notNull(),
  checkResult: varchar("check_result").notNull(), // 'pass' | 'flag'
  flagReason: varchar("flag_reason"),             // admin-only; never serialised to the requester
  status: varchar("status").notNull().default("waiting"), // 'waiting' | 'approved' | 'declined'
  decidedBy: varchar("decided_by").references(() => usersTable.id, { onDelete: "set null" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("CK_instructor_requests_url", sql`${t.facultyUrl} ~* '^https?://'`),
  check("CK_instructor_requests_check_result", sql`${t.checkResult} IN ('pass', 'flag')`),
  check("CK_instructor_requests_status", sql`${t.status} IN ('waiting', 'approved', 'declined')`),
  uniqueIndex("UQ_instructor_requests_waiting").on(t.userId).where(sql`${t.status} = 'waiting'`),
]);

export const cohortsTable = pgTable("cohorts", {
  id: serial("id").primaryKey(),
  // RESTRICT backs X1 in the database, not only in the route: an instructor with a cohort cannot be deleted.
  instructorId: varchar("instructor_id").notNull().references(() => usersTable.id, { onDelete: "restrict" }),
  name: varchar("name", { length: 120 }).notNull(),
  term: varchar("term", { length: 60 }),
  studentDomain: varchar("student_domain", { length: 253 }), // lower-cased by the writer
  linkCode: varchar("link_code").notNull().unique(),         // 16 random bytes, base64url; plain because the instructor copies it
  linkOn: boolean("link_on").notNull().default(true),
  modelsOff: text("models_off").array().notNull().default(sql`'{}'::text[]`),
  mistakeMinShare: smallint("mistake_min_share").notNull().default(25),
  mistakeMinStudents: smallint("mistake_min_students").notNull().default(2),
  topicMinShare: smallint("topic_min_share").notNull().default(25),
  topicMinStudents: smallint("topic_min_students").notNull().default(2),
  touchedAt: timestamp("touched_at", { withTimezone: true }).notNull().defaultNow(), // last instructor change or Keep (spec §4.6)
  expiryWarnedAt: timestamp("expiry_warned_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  check("CK_cohorts_name", sql`length(btrim(${t.name})) > 0`),
  check("CK_cohorts_mistake_share", sql`${t.mistakeMinShare} BETWEEN 1 AND 100`),
  check("CK_cohorts_mistake_students", sql`${t.mistakeMinStudents} >= 2`),
  check("CK_cohorts_topic_share", sql`${t.topicMinShare} BETWEEN 1 AND 100`),
  check("CK_cohorts_topic_students", sql`${t.topicMinStudents} >= 2`),
  index("IDX_cohorts_instructor").on(t.instructorId),
]);

export const cohortMembersTable = pgTable("cohort_members", {
  id: serial("id").primaryKey(),
  cohortId: integer("cohort_id").notNull().references(() => cohortsTable.id, { onDelete: "cascade" }),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "cascade" }),
  email: varchar("email").notNull(), // lower-cased
  inviteTokenHash: varchar("invite_token_hash"), // SHA-256 hex of 32 random bytes (resetTokens.ts scheme)
  inviteSentAt: timestamp("invite_sent_at", { withTimezone: true }),
  inviteEndsAt: timestamp("invite_ends_at", { withTimezone: true }),
  joinedAt: timestamp("joined_at", { withTimezone: true }),
  leftAt: timestamp("left_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  // One open class per student; one open row per address in a class. The status is derived, never stored (spec §2.1).
  uniqueIndex("UQ_cohort_members_open_class").on(t.userId).where(sql`${t.joinedAt} IS NOT NULL AND ${t.leftAt} IS NULL`),
  uniqueIndex("UQ_cohort_members_open_email").on(t.cohortId, t.email).where(sql`${t.leftAt} IS NULL`),
  index("IDX_cohort_members_cohort").on(t.cohortId),
]);

export type EmailCode = typeof emailCodesTable.$inferSelect;
export type InstructorRequest = typeof instructorRequestsTable.$inferSelect;
export type Cohort = typeof cohortsTable.$inferSelect;
export type CohortMember = typeof cohortMembersTable.$inferSelect;
