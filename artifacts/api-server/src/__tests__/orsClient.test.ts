// ROAD-3 — the Super-only client surface (planBatches, fetchRoadPairs, runIfIdle) is gone; what stays here is the timing
// contract of the shared client (O2, O3) and the constants, now driven through fetchRoadMatrix. Tests inject fetch only.
import { describe, it, expect, vi, afterEach } from "vitest";
import { ORS_DEADLINE_MS, ORS_REQUEST_TIMEOUT_MS, fetchRoadMatrix, type OrsBatch, type OrsLocation } from "../services/orsClient.js";

const loc = (id: string, i: number): OrsLocation => ({ id, lat: 40 + i * 0.01, lng: -100 - i * 0.01 });
const batch = (): OrsBatch => ({ label: "b", sources: [loc("S", 0)], destinations: [loc("D", 1)] });
type Body = { sources: string[]; destinations: string[] };
const ok = (b: Body) => new Response(JSON.stringify({ distances: b.sources.map(() => b.destinations.map(() => 1)) }));
afterEach(() => vi.useRealTimers());

describe("shared ORS client timing", () => {
  it("defaults are 30 s per request and 120 s overall (O3)", () => {
    expect([ORS_REQUEST_TIMEOUT_MS, ORS_DEADLINE_MS]).toEqual([30_000, 120_000]);
  });
  it("O2: a completed request's timer is cleared, so its signal never aborts later", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const f = vi.fn(async (_u: unknown, init?: RequestInit) => { signals.push(init!.signal!); return ok(JSON.parse(String(init!.body))); }) as unknown as typeof fetch;
    await fetchRoadMatrix({ apiKey: "k", batches: [batch(), batch()], fetchImpl: f, onBatch: async () => {} });
    await vi.advanceTimersByTimeAsync(ORS_DEADLINE_MS * 2);
    expect(signals).toHaveLength(2);
    expect(signals.every((sg) => !sg.aborted)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
  it("O3: the shared 120 s deadline ends a LATER request even though each request is under 30 s", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const slow = vi.fn((_u: unknown, init?: RequestInit) => new Promise<Response>((resolve, reject) => {
      calls++;
      const t = setTimeout(() => resolve(ok(JSON.parse(String(init!.body)))), 25_000);
      init!.signal!.addEventListener("abort", () => { clearTimeout(t); reject(new DOMException("aborted", "AbortError")); });
    })) as unknown as typeof fetch;
    const run = fetchRoadMatrix({ apiKey: "k", batches: Array.from({ length: 9 }, batch), fetchImpl: slow, onBatch: async () => {} });
    await vi.advanceTimersByTimeAsync(ORS_DEADLINE_MS + 1);
    expect(await run).toEqual({ done: false });
    expect(calls).toBe(5);                     // requests at 0, 25, 50, 75, 100 s; the 5th is aborted at 120 s
    expect(vi.getTimerCount()).toBe(0);
  });
});
