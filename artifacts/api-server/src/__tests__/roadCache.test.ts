// ROAD-1 (a) — the shared road cache on real Postgres. Keys sit at latitude ~89.97 plus a per-run random fraction so no real
// pair can collide, and every inserted key is deleted by EXACT key in afterAll.
import { describe, it, expect, afterAll } from "vitest";
import { ROAD_PROFILE, pairKey, lookupRoad, storeRoad } from "../services/roadCache.js";
import { deleteRoadKeys } from "./fixtures/roadTest.js";

const frac = Math.floor(Math.random() * 9000) + 1000;
const at = (n: number) => ({ lat: 89.97 + (frac * 10 + n) / 1e7, lng: -179.9 + n / 1e5 });
const made: string[] = [];
const key = (a: number, b: number) => { const k = pairKey(at(a), at(b)); made.push(k); return k; };
afterAll(async () => { await deleteRoadKeys(made); });

describe("pairKey", () => {
  it("is equal below 5 decimals, differs above, and is directional", () => {
    expect(pairKey({ lat: 40.123451, lng: -80.1 }, { lat: 41, lng: -81 })).toBe(pairKey({ lat: 40.123454, lng: -80.1 }, { lat: 41, lng: -81 }));
    expect(pairKey({ lat: 40.12345, lng: -80.1 }, { lat: 41, lng: -81 })).not.toBe(pairKey({ lat: 40.12346, lng: -80.1 }, { lat: 41, lng: -81 }));
    const a = { lat: 10, lng: 20 }, b = { lat: 11, lng: 21 };
    expect(pairKey(a, b)).not.toBe(pairKey(b, a));
    expect(pairKey(a, b)).toBe(`${ROAD_PROFILE}|10.00000,20.00000|11.00000,21.00000`);
  });
  it("-0.000001 and 0 give the same text (no negative zero)", () => {
    expect(pairKey({ lat: -0.000001, lng: 0 }, { lat: 0, lng: -0.000001 })).toBe(pairKey({ lat: 0, lng: 0 }, { lat: 0, lng: 0 }));
    expect(pairKey({ lat: -0.000001, lng: 0 }, { lat: 1, lng: 1 })).not.toContain("-0.00000");
  });
});

describe("roadCache on Postgres", () => {
  it("storing a key twice keeps the FIRST value (immutability)", async () => {
    const k = key(1, 2);
    expect(await storeRoad([{ key: k, miles: 10 }])).toBe(1);
    expect(await storeRoad([{ key: k, miles: 99 }])).toBe(0);
    expect((await lookupRoad([k])).get(k)?.miles).toBe(10);
  });
  it("a null miles round-trips as unroutable, with its fetchedAt", async () => {
    const k = key(3, 4);
    const at0 = new Date("2026-01-02T03:04:05.000Z");
    await storeRoad([{ key: k, miles: null }], at0);
    const got = (await lookupRoad([k])).get(k)!;
    expect(got.miles).toBeNull();
    expect(got.fetchedAt.toISOString()).toBe(at0.toISOString());
  });
  it("12,000 keys work (chunked) and only the keys present come back", async () => {
    const present = [key(5, 6), key(7, 8), key(9, 10)];
    await storeRoad(present.map((k, i) => ({ key: k, miles: i + 0.5 })));
    const absent = Array.from({ length: 12_000 }, (_, i) => `${ROAD_PROFILE}|absent-${frac}-${i}`);
    const got = await lookupRoad([...absent.slice(0, 6000), ...present, ...absent.slice(6000)]);
    expect([...got.keys()].sort()).toEqual([...present].sort());
    expect(got.get(present[1]!)?.miles).toBe(1.5);
  });
});
