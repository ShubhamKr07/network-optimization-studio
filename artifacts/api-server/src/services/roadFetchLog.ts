import { db, roadFetchLogTable, type RoadFetchOutcome } from "@workspace/db";
import { logger } from "../lib/logger.js";

export type { RoadFetchOutcome };

type Counts = { requests: number; pairs: number; unroutable: number; outcome: RoadFetchOutcome };
/** Matrix rows carry the student (kind NULL, as before RRT); Directions rows come from the background worker: no user, kind 'directions'. */
export type RoadFetchLogInput = (Counts & { kind?: "matrix"; userId: string }) | (Counts & { kind: "directions"; userId: null });

/** R-12 — append one row per fetch call that reached the lock. Never throws and never changes a response.
 *  No error binding: a drizzle failure's message carries the query's parameter values. */
export async function logRoadFetch(r: RoadFetchLogInput): Promise<void> {
  try {
    await db.insert(roadFetchLogTable).values(r);
  } catch {
    logger.error("road_fetch_log insert failed");
  }
}
