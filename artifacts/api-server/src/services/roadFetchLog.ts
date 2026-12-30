import { db, roadFetchLogTable, type RoadFetchOutcome } from "@workspace/db";
import { logger } from "../lib/logger.js";

export type { RoadFetchOutcome };

/** R-12 — append one row per fetch call that reached the lock. Never throws and never changes a response.
 *  No error binding: a drizzle failure's message carries the query's parameter values. */
export async function logRoadFetch(r: { userId: string; requests: number; pairs: number; unroutable: number; outcome: RoadFetchOutcome }): Promise<void> {
  try {
    await db.insert(roadFetchLogTable).values(r);
  } catch {
    logger.error("road_fetch_log insert failed");
  }
}
