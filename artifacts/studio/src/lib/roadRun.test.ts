import { describe, it, expect, vi } from "vitest";

vi.mock("@workspace/api-client-react", () => ({
  RoadDistancesErrorCode: { road_distances_unavailable: "road_distances_unavailable", road_distances_quota: "road_distances_quota",
    road_distances_failed: "road_distances_failed", road_distances_unroutable: "road_distances_unroutable", road_distances_busy: "road_distances_busy" },
}));
import { decideRoadRun, roadPartialMessage } from "./roadRun";

const ok = (over: Record<string, unknown> = {}) => ({ result: { fetched: 0, alreadyCached: 5, unroutable: 0, remaining: 0, unroutablePairs: [], ...over } as never });

describe("decideRoadRun (spec 8.4)", () => {
  it("proceeds when nothing is missing or unroutable (including the zero-count short-circuit)", () => {
    expect(decideRoadRun(ok())).toEqual({ kind: "proceed" });
    expect(decideRoadRun(ok({ fetched: 12 }))).toEqual({ kind: "proceed" });
  });
  it("blocks on unroutable pairs and hands them to the form, even when some remain", () => {
    const pairs = [{ fromId: "A", toId: "X" }];
    expect(decideRoadRun(ok({ unroutablePairs: pairs }))).toEqual({ kind: "blockUnroutable", pairs });
    expect(decideRoadRun(ok({ unroutablePairs: pairs, remaining: 3 })).kind).toBe("blockUnroutable");
  });
  it("blocks on remaining with the Run wording", () => {
    expect(decideRoadRun(ok({ fetched: 6000, remaining: 120 }))).toEqual({ kind: "blockRemaining", message: "Fetched 6000, 120 remaining. Run again to continue." });
    expect(roadPartialMessage(1, 2, "Fetch")).toBe("Fetched 1, 2 remaining. Fetch again to continue.");
  });
  it.each([
    [503, "road_distances_unavailable", "x", "Road distances are not set up on this server yet."],
    [429, "road_distances_quota", "Road distances were fetched a moment ago. Wait 12 seconds and run again.", "Road distances were fetched a moment ago. Wait 12 seconds and run again."],
    [409, "road_distances_busy", "Another fetch is running, try again in a minute.", "Another fetch is running, try again in a minute."],
    [502, "road_distances_failed", "OpenRouteService failed (HTTP 500).", "OpenRouteService failed (HTTP 500)."],
  ])("a typed %s error is its own sentence, never the code", (status, code, message, sentence) => {
    const d = decideRoadRun({ error: { status, data: { error: code, message } } });
    expect(d).toEqual({ kind: "blockError", message: sentence });
    expect((d as { message: string }).message).not.toContain("road_distances_");
  });
});
