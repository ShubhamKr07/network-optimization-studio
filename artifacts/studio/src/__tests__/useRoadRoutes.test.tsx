import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const getRoadRoutes = vi.fn();
vi.mock("@workspace/api-client-react", () => ({ getRoadRoutes: (...a: unknown[]) => getRoadRoutes(...a) }));
const { useRoadRoutes } = await import("@/hooks/useRoadRoutes");

const GOLD = "_p~iF~ps|U_ulLnnqC_mqNvxq`@";
const resp = (o: Record<string, unknown> = {}) => ({ applicable: true, enabled: true, fingerprint: "aaaaaaaaaaaaaaaa", cached: 0, pending: 0, straight: 0, routes: [], ...o });
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);
const setup = (props: { scenarioId: number | undefined; jobId: number | undefined; enabled: boolean }) =>
  renderHook((p: typeof props) => useRoadRoutes(p.scenarioId, p.jobId, p.enabled), { wrapper, initialProps: props });
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => { vi.useFakeTimers({ shouldAdvanceTime: true }); getRoadRoutes.mockReset(); });
afterEach(() => vi.useRealTimers());

describe("useRoadRoutes", () => {
  it("is idle when disabled: no request", async () => {
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: false });
    await tick(30_000);
    expect(getRoadRoutes).not.toHaveBeenCalled();
    expect(result.current.applicable).toBe(false);
  });

  it("polls while pending > 0, sends the last fingerprint and cached, and stops at 0", async () => {
    getRoadRoutes
      .mockResolvedValueOnce(resp({ pending: 2, cached: 1, routes: [{ fromId: "A", toId: "B", polyline: GOLD }] }))
      .mockResolvedValueOnce(resp({ pending: 1, cached: 2, routes: [{ fromId: "A", toId: "B", polyline: GOLD }, { fromId: "A", toId: "C", polyline: GOLD }] }))
      .mockResolvedValue(resp({ pending: 0, cached: 2, routes: null }));
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await waitFor(() => expect(result.current.pending).toBe(2));
    expect(result.current.polling).toBe(true);
    await tick(5_000);
    await waitFor(() => expect(result.current.shapes.size).toBe(2));
    await tick(5_000);
    await waitFor(() => expect(result.current.polling).toBe(false));
    expect(getRoadRoutes).toHaveBeenCalledTimes(3);
    expect(getRoadRoutes.mock.calls[0]![1]).toEqual({});
    expect(getRoadRoutes.mock.calls[1]![1]).toEqual({ fingerprint: "aaaaaaaaaaaaaaaa", cached: 1 });
    await tick(60_000);
    expect(getRoadRoutes).toHaveBeenCalledTimes(3);                                  // stopped
    expect(result.current.shapes.size).toBe(2);                                      // `routes: null` kept the held map
  });

  it("a response with routes REPLACES the map (never merges)", async () => {
    getRoadRoutes
      .mockResolvedValueOnce(resp({ pending: 1, cached: 2, routes: [{ fromId: "A", toId: "B", polyline: GOLD }, { fromId: "A", toId: "C", polyline: GOLD }] }))
      .mockResolvedValue(resp({ pending: 0, cached: 1, fingerprint: "bbbbbbbbbbbbbbbb", routes: [{ fromId: "A", toId: "D", leg: "plant_to_warehouse", polyline: GOLD }] }));
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await waitFor(() => expect(result.current.shapes.size).toBe(2));
    await tick(5_000);
    await waitFor(() => expect([...result.current.shapes.keys()]).toEqual(["plant_to_warehouse|A|D"]));
    expect(result.current.shapes.get("plant_to_warehouse|A|D")![0]![0]).toBeCloseTo(38.5, 5);
  });

  it("a history switch to an entry with the SAME shape count drops the old shapes at once and starts without a validator (CX-T3)", async () => {
    getRoadRoutes.mockResolvedValueOnce(resp({ cached: 1, routes: [{ fromId: "A", toId: "B", polyline: GOLD }] }));
    const { result, rerender } = setup({ scenarioId: 1, jobId: 10, enabled: true });
    await waitFor(() => expect(result.current.shapes.size).toBe(1));
    let release: (v: unknown) => void = () => {};
    getRoadRoutes.mockReturnValueOnce(new Promise((r) => { release = r; }));
    rerender({ scenarioId: 1, jobId: 11, enabled: true });
    expect(result.current.shapes.size).toBe(0);                                      // before the new answer arrives
    await waitFor(() => expect(getRoadRoutes).toHaveBeenCalledTimes(2));
    expect(getRoadRoutes.mock.calls[1]![1]).toEqual({ jobId: 11 });                  // no fingerprint/cached from the previous entry
    await act(async () => { release(resp({ cached: 1, fingerprint: "cccccccccccccccc", routes: [{ fromId: "X", toId: "Y", polyline: GOLD }] })); });
    await waitFor(() => expect([...result.current.shapes.keys()]).toEqual(["|X|Y"]));
  });

  it("applicable: false yields no shapes and no polling", async () => {
    getRoadRoutes.mockResolvedValue(resp({ applicable: false, pending: 3, routes: [] }));
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await waitFor(() => expect(getRoadRoutes).toHaveBeenCalled());
    await tick(60_000);
    expect(getRoadRoutes).toHaveBeenCalledTimes(1);
    expect(result.current).toMatchObject({ applicable: false, polling: false, pending: 0 });
  });

  it("stops after 20 minutes with an unchanged cached count", async () => {
    getRoadRoutes.mockResolvedValue(resp({ pending: 1, cached: 0, routes: null }));
    setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await tick(21 * 60_000);
    const n = getRoadRoutes.mock.calls.length;
    expect(n).toBeGreaterThan(5);
    await tick(10 * 60_000);
    expect(getRoadRoutes.mock.calls.length).toBe(n);
  });

  it("an HTTP error (a 404 from an older API included) means failed, no shapes, no retry", async () => {
    getRoadRoutes.mockRejectedValue(Object.assign(new Error("Not found"), { status: 404 }));
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await waitFor(() => expect(result.current.failed).toBe(true));
    await tick(60_000);
    expect(getRoadRoutes).toHaveBeenCalledTimes(1);
    expect(result.current.shapes.size).toBe(0);
  });

  it("L7: a failed poll stops polling, keeps the shapes, drops the loading state and counts pending as straight", async () => {
    getRoadRoutes
      .mockResolvedValueOnce(resp({ pending: 2, cached: 1, straight: 1, routes: [{ fromId: "A", toId: "B", polyline: GOLD }] }))
      .mockRejectedValue(new Error("boom"));
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await waitFor(() => expect(result.current.polling).toBe(true));
    await tick(5_000);
    await waitFor(() => expect(result.current.failed).toBe(true));
    expect(result.current).toMatchObject({ polling: false, pending: 0, straight: 3 });
    expect(result.current.shapes.size).toBe(1);
    const calls = getRoadRoutes.mock.calls.length;
    await tick(120_000);
    expect(getRoadRoutes).toHaveBeenCalledTimes(calls);                              // no further polling
  });

  it("at the end of the 20-minute window the lanes still pending count as straight (RRT-6b)", async () => {
    getRoadRoutes.mockResolvedValue(resp({ pending: 3, straight: 1, cached: 0, routes: null }));
    const { result } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
    await waitFor(() => expect(result.current.polling).toBe(true));
    expect(result.current).toMatchObject({ pending: 3, straight: 1 });
    await tick(21 * 60_000);
    await waitFor(() => expect(result.current.polling).toBe(false));
    expect(result.current).toMatchObject({ pending: 0, straight: 4 });
  });

  it("disabledReason off reports no straight lanes; auth and budget keep them (T-12)", async () => {
    for (const [reason, straight] of [["off", 0], ["auth", 2], ["budget", 2]] as const) {
      getRoadRoutes.mockResolvedValue(resp({ enabled: false, disabledReason: reason, straight: 2, routes: [] }));
      const { result, unmount } = setup({ scenarioId: 1, jobId: undefined, enabled: true });
      await waitFor(() => expect(result.current.applicable).toBe(true));
      expect(result.current.straight).toBe(straight);
      unmount();
    }
  });
});
