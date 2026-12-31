import { pgTable, text, timestamp, varchar } from "drizzle-orm/pg-core";

// RRT — shared road-route shape cache, keyed by the Matrix `pair_key` (so R-14 routing points apply). Rows are immutable:
// the app only inserts with ON CONFLICT DO NOTHING and never updates or deletes. polyline NULL = ORS has no route for the pair.
export const roadRouteCacheTable = pgTable("road_route_cache", {
  pairKey: varchar("pair_key").primaryKey(),
  polyline: text("polyline"),
  fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
});
