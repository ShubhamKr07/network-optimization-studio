// ROAD-4 (b)(g) — the Road panel's states, each its own sentence, and the unroutable form opening at once.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { UnitProvider } from "@/contexts/UnitContext";

const { mutate, state } = vi.hoisted(() => ({ mutate: vi.fn(), state: { isError: false, error: null as unknown, isPending: false } }));
vi.mock("@workspace/api-client-react", () => ({
  useFetchRoadDistances: () => ({ mutate, reset: vi.fn(), ...state }),
  RoadDistancesErrorCode: { road_distances_unavailable: "road_distances_unavailable", road_distances_quota: "road_distances_quota",
    road_distances_failed: "road_distances_failed", road_distances_unroutable: "road_distances_unroutable", road_distances_busy: "road_distances_busy" },
}));
import { RoadDistancesPanel, type RoadDistancesPanelProps } from "@/components/workspace/tabs/RoadDistancesPanel";
import { READ_ONLY_TITLE } from "@/components/data-table/entityCells";

beforeEach(() => { mutate.mockReset(); Object.assign(state, { isError: false, error: null, isPending: false }); });

const base: RoadDistancesPanelProps = {
  scenarioId: 7, missing: 3, unroutable: [], labelOf: id => ({ name: `City ${id}`, id }), onFetched: vi.fn(), onSaveOverrides: vi.fn(), readOnly: false,
};
const r = (over: Partial<RoadDistancesPanelProps> = {}, ui: (p: RoadDistancesPanelProps) => ReactElement = p => <RoadDistancesPanel {...p} />) =>
  render(<QueryClientProvider client={new QueryClient()}><UnitProvider>{ui({ ...base, ...over })}</UnitProvider></QueryClientProvider>);
const result = (over: Record<string, unknown> = {}) => ({ fetched: 3, alreadyCached: 0, unroutable: 0, remaining: 0, unroutablePairs: [], ...over });

describe("RoadDistancesPanel states", () => {
  it("idle: counts the pairs and offers Fetch Road Distances", () => {
    r();
    expect(screen.getByTestId("road-missing")).toHaveTextContent("3 pairs need road distances.");
    expect(screen.getByRole("button", { name: "Fetch Road Distances" })).toBeInTheDocument();
  });

  it("confirming: privacy sentence, Send and Fetch, Cancel; Send posts once for the scenario", () => {
    r();
    fireEvent.click(screen.getByTestId("road-fetch"));
    expect(screen.getByTestId("road-privacy")).toHaveTextContent("This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv) road distances. Names and demand are not sent.");
    fireEvent.click(screen.getByRole("button", { name: "Send and Fetch" }));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toEqual({ scenarioId: 7 });
  });

  it("Cancel leaves confirming without a request", () => {
    r();
    fireEvent.click(screen.getByTestId("road-fetch"));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByTestId("road-privacy")).toBeNull();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("fetching: says so and Cancel and Send are disabled", () => {
    state.isPending = true;
    r();
    expect(screen.getByTestId("road-fetching")).toHaveTextContent("Fetching road distances...");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Fetching…" })).toBeDisabled();
  });

  it("partial: 'Fetched N, M remaining. Fetch again to continue.' and refetches readiness", () => {
    const onFetched = vi.fn();
    mutate.mockImplementation((_v, o) => o.onSuccess(result({ fetched: 6000, remaining: 120 })));
    r({ onFetched });
    fireEvent.click(screen.getByTestId("road-fetch"));
    fireEvent.click(screen.getByTestId("road-send"));
    expect(screen.getByTestId("road-partial")).toHaveTextContent("Fetched 6000, 120 remaining. Fetch again to continue.");
    expect(onFetched).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("road-fetch")).toBeInTheDocument();           // button re-enabled to continue
  });

  it.each([
    ["road_distances_unavailable", 503, "Road distances are not available: no OpenRouteService key is configured on this server.", "Road distances are not set up on this server yet."],
    ["road_distances_quota", 429, "Road distances were fetched a moment ago. Wait 12 seconds and run again.", "Road distances were fetched a moment ago. Wait 12 seconds and run again."],
    ["road_distances_busy", 409, "Another fetch is running.", "Another fetch is running."],
    ["road_distances_failed", 502, "OpenRouteService failed (HTTP 500).", "OpenRouteService failed (HTTP 500)."],
  ])("%s shows its own sentence, never the code", (code, status, message, sentence) => {
    Object.assign(state, { isError: true, error: { status, data: { error: code, message } } });
    r();
    expect(screen.getByTestId("road-error")).toHaveTextContent(sentence);
    expect(screen.getByTestId("road-error")).not.toHaveTextContent("road_distances_");
  });

  it("complete (nothing missing, nothing unroutable) renders nothing visible", () => {
    r({ missing: 0 });
    expect(screen.getByTestId("road-panel")).toBeEmptyDOMElement();
  });

  it("history view disables the fetch with READ_ONLY_TITLE", () => {
    r({ readOnly: true });
    const b = screen.getByTestId("road-fetch");
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute("title", READ_ONLY_TITLE);
  });

  it("controls are at least 24 px tall (sm buttons)", () => {
    r();
    expect(screen.getByTestId("road-fetch").className).toMatch(/h-(8|9)/);
  });
});

describe("R-11a: a fetch signals unroutable pairs at once", () => {
  const pairs = [{ fromId: "A", toId: "X" }];
  it("opens the form from the fetch result with no further request", () => {
    mutate.mockImplementation((_v, o) => o.onSuccess(result({ unroutable: 1, unroutablePairs: pairs })));
    r();
    expect(screen.queryByTestId("unroutable-pairs-form")).toBeNull();
    fireEvent.click(screen.getByTestId("road-fetch"));
    fireEvent.click(screen.getByTestId("road-send"));
    expect(screen.getByTestId("road-unroutable")).toHaveTextContent("No road route exists for 1 pair. Enter a distance for each below, or choose another method.");
    expect(screen.getByTestId("unroutable-input-A-X")).toBeInTheDocument();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(mutate).toHaveBeenCalledTimes(1);
  });
  it("a fetch with none shows no form", () => {
    mutate.mockImplementation((_v, o) => o.onSuccess(result()));
    r();
    fireEvent.click(screen.getByTestId("road-fetch"));
    fireEvent.click(screen.getByTestId("road-send"));
    expect(screen.queryByTestId("unroutable-pairs-form")).toBeNull();
  });
  it("on load the list comes from the distance-table prop", () => {
    r({ missing: 0, unroutable: pairs });
    expect(screen.getByTestId("unroutable-input-A-X")).toBeInTheDocument();
  });
});
