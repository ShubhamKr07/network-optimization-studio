import { pgTable, timestamp, varchar } from "drizzle-orm/pg-core";
import { usersTable } from "./auth.js";

// ROAD — one row per user: the last time a call reached the third-party fetch. The per-user 30 s
// cooldown is a conditional upsert on this row, atomic across processes (DB clock only).
export const roadFetchAttemptTable = pgTable("road_fetch_attempt", {
  userId: varchar("user_id").primaryKey().references(() => usersTable.id, { onDelete: "cascade" }),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
});
