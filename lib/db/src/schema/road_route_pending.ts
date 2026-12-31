import { doublePrecision, index, integer, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

// RRT — the persisted route queue. A row is deleted when its shape is cached; attempts >= 5 = parked (never retried).
// Holds the ROUTING coordinates (already remapped) and no user data (R-13).
export const roadRoutePendingTable = pgTable("road_route_pending", {
  pairKey: varchar("pair_key").primaryKey(),
  fromLat: doublePrecision("from_lat").notNull(),
  fromLng: doublePrecision("from_lng").notNull(),
  toLat: doublePrecision("to_lat").notNull(),
  toLng: doublePrecision("to_lng").notNull(),
  enqueuedAt: timestamp("enqueued_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
}, (t) => [index("IDX_road_route_pending_enqueued_at").on(t.enqueuedAt)]);
