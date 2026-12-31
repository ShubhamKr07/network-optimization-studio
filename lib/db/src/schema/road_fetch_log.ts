import { index, integer, pgTable, serial, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth.js";

// ROAD (R-12) — append-only evidence of hosted-quota use. user_id is nullable with SET NULL so
// deleting an account never erases the requests it spent (day totals stay, the link to the person goes).
export const ROAD_FETCH_OUTCOMES = ["ok", "partial", "quota", "failed", "cooldown", "busy"] as const;
export type RoadFetchOutcome = (typeof ROAD_FETCH_OUTCOMES)[number];

export const roadFetchLogTable = pgTable("road_fetch_log", {
  id: serial("id").primaryKey(),
  userId: varchar("user_id").references(() => usersTable.id, { onDelete: "set null" }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  requests: integer("requests").notNull(),   // ORS HTTP requests this call actually sent (0 for our own refusals)
  pairs: integer("pairs").notNull(),         // pairs newly stored with a distance
  unroutable: integer("unroutable").notNull(),
  outcome: varchar("outcome").$type<RoadFetchOutcome>().notNull(),
  kind: varchar("kind").$type<"matrix" | "directions">(),   // RRT: NULL = matrix (every pre-RRT row); directions rows have user_id NULL
}, (t) => [index("IDX_road_fetch_log_started_at").on(t.startedAt)]);
