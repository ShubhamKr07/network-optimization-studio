// ROAD-1 (b) — the ORS matrix client for the shared cache, with an injected fetch (the hosted service is never called).
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  ORS_MAX_PAIRS, orsMatrixUrl, planMissingBatches, fetchRoadMatrix, type OrsBatch, type OrsLocation, type RoadPairReq,
} from "../services/orsClient.js";

const loc = (id: string, i: number): OrsLocation => ({ id, lat: 30 + i * 0.01, lng: -100 + i * 0.02 });
const req = (f: string, t: string, leg?: string): RoadPairReq => ({ from: loc(f, f.length * 7 + f.charCodeAt(0)), to: loc(t, t.length * 3 + t.charCodeAt(0)), ...(leg ? { leg } : {}) });
const env = { ...process.env };
afterEach(() => { process.env = { ...env }; vi.useRealTimers(); });

describe("orsMatrixUrl", () => {
  it("defaults to the hosted API and strips a trailing slash from ORS_BASE_URL", () => {
    delete process.env.ORS_BASE_URL;
    expect(orsMatrixUrl()).toBe("https://api.heigit.org/openrouteservice/v2/matrix/driving-hgv");
    process.env.ORS_BASE_URL = "https://example.test/";
    expect(orsMatrixUrl()).toBe("https://example.test/v2/matrix/driving-hgv");
  });
  it("an http: URL in production and a non-URL are road_distances_unavailable", () => {
    process.env.NODE_ENV = "production"; process.env.ORS_BASE_URL = "http://example.test";
    expect(() => orsMatrixUrl()).toThrowError(expect.objectContaining({ code: "road_distances_unavailable" }));
    process.env.NODE_ENV = "test"; process.env.ORS_BASE_URL = "not a url";
    expect(() => orsMatrixUrl()).toThrowError(expect.objectContaining({ code: "road_distances_unavailable" }));
    process.env.ORS_BASE_URL = "http://localhost:9999";   // a local stand-in is fine outside production
    expect(orsMatrixUrl()).toBe("http://localhost:9999/v2/matrix/driving-hgv");
  });
});

describe("planMissingBatches", () => {
  it("one new warehouse over 200 customers is ONE 1 x 200 batch", () => {
    const b = planMissingBatches(Array.from({ length: 200 }, (_, i) => req("NEWWH", `C${i}`)));
    expect(b).toHaveLength(1);
    expect([b[0]!.sources.length, b[0]!.destinations.length]).toEqual([1, 200]);
  });
  it("26 warehouses missing one new customer is ONE 26 x 1 batch", () => {
    const b = planMissingBatches(Array.from({ length: 26 }, (_, i) => req(`W${i}`, "NEWC")));
    expect(b).toHaveLength(1);
    expect([b[0]!.sources.length, b[0]!.destinations.length]).toEqual([26, 1]);
  });
  it("a full 26 x 200 matrix splits at the limit: first batch 26 x 134 = 3,484 routes", () => {
    const all = Array.from({ length: 26 }, (_, w) => Array.from({ length: 200 }, (_, c) => req(`W${w}`, `C${c}`))).flat();
    const b = planMissingBatches(all);
    expect(b.map((x) => x.destinations.length)).toEqual([134, 66]);
    expect(b[0]!.sources.length * b[0]!.destinations.length).toBe(3484);
  });
  it("legs are never mixed in one batch", () => {
    const b = planMissingBatches([req("A", "B", "l1"), req("B", "C", "l2")]);
    expect(b).toHaveLength(2);
  });
  it("property: no batch exceeds ORS_MAX_PAIRS routes and every pair is planned exactly once", () => {
    let seed = 12345;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    for (let t = 0; t < 40; t++) {
      const S = 1 + rnd(60), D = 1 + rnd(400), seen = new Set<string>(), pairs: RoadPairReq[] = [];
      for (let k = 0; k < 1 + rnd(3000); k++) { const f = `S${rnd(S)}`, to = `D${rnd(D)}`; if (!seen.has(f + to)) { seen.add(f + to); pairs.push(req(f, to)); } }
      const batches = planMissingBatches(pairs);
      const planned = new Set<string>();
      for (const b of batches) {
        expect(b.sources.length * b.destinations.length).toBeLessThanOrEqual(ORS_MAX_PAIRS);
        for (const s of b.sources) for (const d of b.destinations) { const k = s.id + d.id; expect(planned.has(k)).toBe(false); planned.add(k); }
      }
      expect(planned).toEqual(seen);   // grouping may only add pairs that were all missing: sources share identical destination sets
    }
  });
});

const batch = (n = 2): OrsBatch => ({ label: "b1", sources: [loc("S", 1)], destinations: Array.from({ length: n }, (_, i) => loc(`D${i}`, i + 5)) });
const okFetch = (fn: (b: Record<string, unknown>) => unknown, status = 200) =>
  vi.fn(async (_u: unknown, init?: RequestInit) => new Response(JSON.stringify(fn(JSON.parse(String(init!.body)))), { status })) as unknown as typeof fetch;

describe("fetchRoadMatrix", () => {
  it("reports a null entry as miles: null and the other pairs still arrive", async () => {
    const rows: unknown[] = [];
    const { done } = await fetchRoadMatrix({ apiKey: "k", batches: [batch(3)], fetchImpl: okFetch(() => ({ distances: [[1.5, null, 3]] })), onBatch: async (r) => { rows.push(...r); } });
    expect(done).toBe(true);
    expect(rows).toEqual([{ from: "S", to: "D0", miles: 1.5 }, { from: "S", to: "D1", miles: null }, { from: "S", to: "D2", miles: 3 }]);
  });
  it("asks units mi and metrics distance, sends [lng, lat], and carries the key in Authorization", async () => {
    const f = okFetch(() => ({ distances: [[1, 2]] }));
    await fetchRoadMatrix({ apiKey: "THEKEY", batches: [batch()], fetchImpl: f, onBatch: async () => {} });
    const [url, init] = vi.mocked(f).mock.calls[0]!;
    const body = JSON.parse(String(init!.body));
    expect(body).toMatchObject({ units: "mi", metrics: ["distance"], sources: ["0"], destinations: ["1", "2"] });
    expect(body.locations[0]).toEqual([-100 + 0.02, 30 + 0.01]);
    expect((init!.headers as Record<string, string>).Authorization).toBe("THEKEY");
    expect(url).toBe("https://api.heigit.org/openrouteservice/v2/matrix/driving-hgv");
  });
  const codeOf = (f: typeof fetch) => fetchRoadMatrix({ apiKey: "SECRETKEY", batches: [batch()], fetchImpl: f, onBatch: async () => {} })
    .then(() => "none", (e: Error & { code?: string }) => { expect(e.message).not.toContain("SECRETKEY"); return e.code; });
  it("HTTP 403 and 429 are road_distances_quota; 500, a malformed body and a timeout are road_distances_failed; the key is never in a message", async () => {
    expect(await codeOf(okFetch(() => ({}), 403))).toBe("road_distances_quota");
    expect(await codeOf(okFetch(() => ({}), 429))).toBe("road_distances_quota");
    expect(await codeOf(okFetch(() => ({}), 500))).toBe("road_distances_failed");
    expect(await codeOf(okFetch(() => ({ distances: [[1]] })))).toBe("road_distances_failed");          // row wrong length
    expect(await codeOf(okFetch(() => ({ distances: [["1", 2]] })))).toBe("road_distances_failed");     // string distance
    expect(await codeOf(okFetch(() => ({ distances: [[-1, 2]] })))).toBe("road_distances_failed");      // negative
    expect(await codeOf((async () => { throw new Error("SECRETKEY connection refused"); }) as unknown as typeof fetch)).toBe("road_distances_failed");
  });
  it("the student-facing failure sentence carries no internal batch label", async () => {
    const msg = await fetchRoadMatrix({ apiKey: "k", batches: [{ ...batch(), label: "pairs 1" }], fetchImpl: okFetch(() => ({}), 500), onBatch: async () => {} })
      .then(() => "", (e: Error) => e.message);
    expect(msg).toBe("OpenRouteService failed (HTTP 500).");
  });
  it("a request timeout is road_distances_failed", async () => {
    const hang = (async (_u: unknown, init?: RequestInit) => new Promise((_, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted"))))) as unknown as typeof fetch;
    await expect(fetchRoadMatrix({ apiKey: "k", batches: [batch()], fetchImpl: hang, requestTimeoutMs: 20, onBatch: async () => {} }))
      .rejects.toMatchObject({ code: "road_distances_failed" });
  });
  it("a deadline mid-way returns done: false after onBatch for the batches that finished", async () => {
    let n = 0;
    const f = (async (_u: unknown, init?: RequestInit) => {
      if (++n === 1) return new Response(JSON.stringify({ distances: [[1, 2]] }));
      return new Promise((_, rej) => init!.signal!.addEventListener("abort", () => rej(new Error("aborted"))));
    }) as unknown as typeof fetch;
    const seen: number[] = [];
    const out = await fetchRoadMatrix({ apiKey: "k", batches: [batch(), batch(), batch()], fetchImpl: f, deadlineMs: 60, onBatch: async (r) => { seen.push(r.length); } });
    expect(out).toEqual({ done: false });
    expect(seen).toEqual([2]);
    expect(n).toBe(2);
  });
});
