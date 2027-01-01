import { createHash } from "node:crypto";
import { psqlLocal as psql } from "./psqlLocal";

// IPD1.14 -- local e2e gate only. This helper plants invite hashes, ages cohorts and deletes settings, so it goes through the
// SAME guarded psqlLocal as every other helper (IPD1.7 Step 6b): it throws on any non-local DATABASE_URL before a process starts.
// Every value is bound by psql (`:'name'` on stdin).

export const cohortIdByName = (name: string): number => {
  const id = psql("SELECT id FROM cohorts WHERE name = :'name' ORDER BY id DESC LIMIT 1;\n", { name });
  if (!id) throw new Error(`no cohort named ${name}`);
  return Number(id);
};
/** Age a cohort's last activity and mark it warned, as 84 idle days and a warning one day ago would. */
export const ageAndWarn = (cohortId: number, touchedDaysAgo: number, warnedDaysAgo: number): void => {
  psql("UPDATE cohorts SET touched_at = now() - (:'t' || ' days')::interval, created_at = now() - (:'t' || ' days')::interval - interval '1 day', expiry_warned_at = now() - (:'w' || ' days')::interval WHERE id = :'id'::int RETURNING id;\n",
    { id: String(cohortId), t: String(touchedDaysAgo), w: String(warnedDaysAgo) });
};
/** "null" when the row exists and the column is NULL; a missing row throws (it must not read as "cleared"). */
export const warnedAt = (cohortId: number): string => {
  const v = psql("SELECT CASE WHEN expiry_warned_at IS NULL THEN 'null' ELSE expiry_warned_at::text END FROM cohorts WHERE id = :'id'::int;\n", { id: String(cohortId) });
  if (!v) throw new Error(`no cohort with id ${cohortId}`);
  return v;
};
/** The invite email carries a token the suite cannot read (only its hash is stored), so plant a known one. */
export const plantInviteToken = (cohortId: number, email: string, token: string): void => {
  const hash = createHash("sha256").update(token).digest("hex");
  const id = psql("UPDATE cohort_members SET invite_token_hash = :'h', invite_sent_at = now(), invite_ends_at = now() + interval '14 days' WHERE cohort_id = :'c'::int AND email = :'e' AND left_at IS NULL RETURNING id;\n", { h: hash, c: String(cohortId), e: email.toLowerCase() });
  if (!id) throw new Error(`no open invite row for ${email}`);
};
export const resetSetting = (key: string): void => { psql("DELETE FROM app_settings WHERE key = :'k' RETURNING key;\n", { k: key }); };
