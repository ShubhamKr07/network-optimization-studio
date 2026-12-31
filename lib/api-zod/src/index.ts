export * from "./generated/api";
export * from "./generated/types";
// exportScenario is the first operation with both a path param (Zod
// ExportScenarioParams value, from generated/api) and a same-named
// query-params TS type (from generated/types) — an explicit re-export
// resolves the ambiguous-star-export error for the type position; the
// value position is unambiguous since only generated/api exports it.
export type { ExportScenarioParams } from "./generated/types";
// T5 (SCND scaling — Chen bands & units): updateDistanceBands hits the same
// ambiguous-star-export pattern — a same-named Zod body schema (value, from
// generated/api) and TS body type (from generated/types).
export type { UpdateDistanceBandsBody, UpdateInboundDistanceBandsBody } from "./generated/types";
// SM-6: the network import/export operations hit the same ambiguous-star-export
// pattern (Zod path-params value vs same-named TS query-params type).
export type { ImportScenarioNetworkBody, ImportScenarioNetworkParams, ExportScenarioNetworkParams } from "./generated/types";
// MUX-9: getReferenceDistances (now with a `method` query) and the new
// getScenarioDistanceTable hit the same Zod-path-params vs TS-query-params collision.
export type { GetReferenceDistancesParams, GetScenarioDistanceTableParams } from "./generated/types";
// RRT-2: getRoadRoutes (path param + jobId/fingerprint/cached query) hits the same collision.
export type { GetRoadRoutesParams } from "./generated/types";
