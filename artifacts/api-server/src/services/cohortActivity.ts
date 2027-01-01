import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { KNOWN_MODEL_IDS } from "../registry/modelRegistry.js";
import { isModelLocked } from "../middlewares/lockedModel.js";
import { joinedCount } from "./cohorts.js";

// IPD1.12 -- spec §4.5. Distinct MEMBERS per lab over the last 7 days. Counts only: no user id leaves this module.
export const ACTIVITY_WINDOW_DAYS = 7;

export interface LabActivity { modelId: string; active: number; solved: number; stuck: number }

export async function cohortActivity(cohortId: number, modelsOff: readonly string[], now: Date = new Date()) {
  const since = new Date(now.getTime() - ACTIVITY_WINDOW_DAYS * 86_400_000);
  const { rows } = await db.execute(sql`
    WITH win AS (
      SELECT user_id, joined_at AS from_at, COALESCE(left_at, 'infinity'::timestamptz) AS to_at
      FROM cohort_members WHERE cohort_id = ${cohortId} AND joined_at IS NOT NULL AND user_id IS NOT NULL
    ), ev AS (
      SELECT sj.model_id, sj.user_id, CASE WHEN sj.status = 'succeeded' THEN 'solved' ELSE 'active' END AS kind
      FROM solve_jobs sj JOIN win ON win.user_id = sj.user_id AND sj.queued_at >= win.from_at AND sj.queued_at < win.to_at
      WHERE sj.queued_at >= ${since} AND sj.queued_at <= ${now} AND sj.model_id IS NOT NULL
      UNION ALL
      SELECT wc.model_id, wm.user_id, CASE WHEN wm.message_type = 'stuck_or_wants_answer' THEN 'stuck' ELSE 'active' END AS kind
      FROM watbot_messages wm JOIN watbot_conversations wc ON wc.id = wm.conversation_id
      JOIN win ON win.user_id = wm.user_id AND wm.created_at >= win.from_at AND wm.created_at < win.to_at
      WHERE wm.role = 'student' AND wm.created_at >= ${since} AND wm.created_at <= ${now}
    )
    SELECT model_id,
           COUNT(DISTINCT user_id)::int AS active,
           (COUNT(DISTINCT user_id) FILTER (WHERE kind = 'solved'))::int AS solved,
           (COUNT(DISTINCT user_id) FILTER (WHERE kind = 'stuck'))::int AS stuck
    FROM ev GROUP BY model_id`);
  const byModel = new Map((rows as Array<{ model_id: string; active: number; solved: number; stuck: number }>).map((r) => [r.model_id, r]));
  const labs: LabActivity[] = KNOWN_MODEL_IDS.filter((id) => !isModelLocked(id) && !modelsOff.includes(id)).map((id) => {
    const r = byModel.get(id);
    return { modelId: id, active: r?.active ?? 0, solved: r?.solved ?? 0, stuck: r?.stuck ?? 0 };
  });
  return { windowDays: ACTIVITY_WINDOW_DAYS as 7, joined: await joinedCount(cohortId), labs };
}
