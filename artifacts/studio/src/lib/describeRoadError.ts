import { RoadDistancesErrorCode } from "@workspace/api-client-react";
import { describeWriteError } from "@/lib/describeWriteError";

/** A road error carries its own sentence (`message`); `error` is a closed code (spec §8), never shown raw. */
export function describeRoadError(err: unknown): string {
  const data = (err as { data?: { error?: unknown; message?: unknown } } | null)?.data;
  // Spec §8.2/§8.4 — the one sentence a student sees when the server has no ORS key (the server's own message names the env var).
  if (data?.error === "road_distances_unavailable") return "Road distances are not set up on this server yet.";
  if (data && typeof data.error === "string" && (Object.values(RoadDistancesErrorCode) as string[]).includes(data.error) && typeof data.message === "string") return data.message;
  return describeWriteError(err, "Could not fetch road distances.");
}
