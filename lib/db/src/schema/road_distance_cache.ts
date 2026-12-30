import { doublePrecision, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

// ROAD — shared truck-road distance cache, keyed by rounded coordinates (no user id), so every
// student and every model reuses a fetched pair. Rows are immutable: the app only ever inserts
// with ON CONFLICT DO NOTHING, which is what makes a solve's overlay digest a true identity of
// the numbers it used. miles NULL = OpenRouteService found no route (unroutable).
export const roadDistanceCacheTable = pgTable("road_distance_cache", {
  pairKey: varchar("pair_key").primaryKey(),
  miles: doublePrecision("miles"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
