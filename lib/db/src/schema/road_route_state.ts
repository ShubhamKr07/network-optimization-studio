import { integer, pgTable, timestamp, varchar } from "drizzle-orm/pg-core";

// RRT — ONE row (id = 1): the worker's durable circuit breaker and the one-lane `verify` record, so a restart or a
// deploy honours them. The worker inserts the row lazily (ON CONFLICT DO NOTHING); the schema push needs no seed.
export const roadRouteStateTable = pgTable("road_route_state", {
  id: integer("id").primaryKey(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
  haltReason: varchar("halt_reason"),                                    // null | 'auth'
  consecutiveQuota: integer("consecutive_quota").notNull().default(0),
  verifyRequests: integer("verify_requests").notNull().default(0),
  verifyPairKey: varchar("verify_pair_key"),
  verifyOutcome: varchar("verify_outcome"),                              // shape | no_route | rate_limited | quota | auth | failed
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
