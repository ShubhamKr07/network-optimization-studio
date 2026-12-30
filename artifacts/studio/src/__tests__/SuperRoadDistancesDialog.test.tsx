import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const { mutate, state } = vi.hoisted(() => ({ mutate: vi.fn(), state: { isError: false, error: null as unknown, isPending: false } }));
vi.mock("@workspace/api-client-react", () => ({
  useFetchRoadDistances: () => ({ mutate, reset: vi.fn(), ...state }),
  RoadDistancesErrorCode: { road_distances_unavailable: "road_distances_unavailable", road_distances_quota: "road_distances_quota",
    road_distances_failed: "road_distances_failed", road_distances_unroutable: "road_distances_unroutable", road_distances_busy: "road_distances_busy" },
}));
vi.mock("@/hooks/use-toast", () => ({ toast: vi.fn() }));
import { SuperRoadDistancesDialog } from "@/components/workspace/super/SuperRoadDistancesDialog";
import { describeRoadError } from "@/lib/describeRoadError";

beforeEach(() => { mutate.mockReset(); Object.assign(state, { isError: false, error: null, isPending: false }); });
const open = (onApplied: () => void = vi.fn()) => render(<SuperRoadDistancesDialog open onOpenChange={vi.fn()} scenarioId={7} onApplied={onApplied} />);

describe("SuperRoadDistancesDialog", () => {
  it("states every time that the coordinates of the pairs are sent to OpenRouteService", () => {
    open();
    expect(screen.getByTestId("super-road-privacy")).toHaveTextContent("This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv) road distances. Names and demand are not sent.");
  });
  it("confirm posts once to the shared endpoint for the scenario, tells the workspace to refetch, and closes when nothing remains", () => {
    const onApplied = vi.fn(), onOpenChange = vi.fn();
    mutate.mockImplementation((_v, o) => o.onSuccess({ fetched: 8, alreadyCached: 0, unroutable: 0, remaining: 0, unroutablePairs: [] }));
    render(<SuperRoadDistancesDialog open onOpenChange={onOpenChange} scenarioId={7} onApplied={onApplied} />);
    fireEvent.click(screen.getByTestId("super-road-confirm"));
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate.mock.calls[0][0]).toEqual({ scenarioId: 7 });
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it("a partial fetch keeps the dialog open and says how many remain", () => {
    const onApplied = vi.fn(), onOpenChange = vi.fn();
    mutate.mockImplementation((_v, o) => o.onSuccess({ fetched: 6000, alreadyCached: 0, unroutable: 0, remaining: 120, unroutablePairs: [] }));
    render(<SuperRoadDistancesDialog open onOpenChange={onOpenChange} scenarioId={7} onApplied={onApplied} />);
    fireEvent.click(screen.getByTestId("super-road-confirm"));
    expect(screen.getByTestId("super-road-partial")).toHaveTextContent("Fetched 6000, 120 remaining. Fetch again to continue.");
    expect(onApplied).toHaveBeenCalledTimes(1);          // readiness refetches after every call, partial or not
    expect(onOpenChange).not.toHaveBeenCalled();
  });
  it("cannot be closed while the fetch is pending, and the late success still applies", () => {
    const onApplied = vi.fn(), onOpenChange = vi.fn();
    let opts: { onSuccess: (r: unknown) => void } | undefined;
    mutate.mockImplementation((_v, o) => { opts = o; });
    const ui = () => <SuperRoadDistancesDialog open onOpenChange={onOpenChange} scenarioId={7} onApplied={onApplied} />;
    const { rerender } = render(ui());
    fireEvent.click(screen.getByTestId("super-road-confirm"));
    state.isPending = true;
    rerender(ui());
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    fireEvent.keyDown(screen.getByTestId("super-road-dialog"), { key: "Escape" });
    expect(onOpenChange).not.toHaveBeenCalled();
    opts!.onSuccess({ fetched: 1, alreadyCached: 0, unroutable: 0, remaining: 0, unroutablePairs: [] });
    expect(onApplied).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
  it.each([
    ["road_distances_quota", 429, "OpenRouteService quota reached, try again later. The daily quota is shared by everyone using this server."],
    ["road_distances_quota", 403, "OpenRouteService quota reached, try again later. The daily quota is shared by everyone using this server."],
    ["road_distances_unroutable", 422, "No road route from P1 to W1. Add a distance override for that pair."],
    ["road_distances_unavailable", 503, "Road distances are not set up on this server yet."],
    ["road_distances_failed", 502, "OpenRouteService failed (HTTP 500) for warehouses → customers 71–140."],
    ["road_distances_busy", 409, "Road distances are already being fetched on this server. Try again in a minute."],
  ])("shows the server message for %s (HTTP %s)", (code, status, message) => {
    Object.assign(state, { isError: true, error: { status, data: { error: code, message } } });
    open();
    expect(screen.getByTestId("super-road-error")).toHaveTextContent(message);
  });
  it("does not show the message of a body whose error is not a road code", () => {
    Object.assign(state, { isError: true, error: { status: 500, data: { error: "other", message: "raw text" } } });
    open();
    expect(screen.getByTestId("super-road-error")).not.toHaveTextContent("raw text");
  });
  it("an unknown body falls back to the generic write-error text", () => {
    expect(describeRoadError({ status: 500, data: { error: "Internal server error" } })).toBe("Internal server error");
  });
});
