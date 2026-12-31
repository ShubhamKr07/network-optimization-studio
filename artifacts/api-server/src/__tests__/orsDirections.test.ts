// RRT-1 — Directions client; injected fetch only, hosted ORS is never called.
import { describe, it, expect, afterEach } from "vitest";
import { fetchRoute, orsDirectionsUrl } from "../services/orsDirections.js";
import { encodePolyline, simplify } from "../services/roadPolyline.js";
import { ROUTE_MAX_POINTS, ROUTE_TOLERANCE_DEG } from "../services/roadRouteConfig.js";

const KEY = "sekrit-key-xyz";
const from = { lat: 41.5, lng: -90.5 }, to = { lat: 42.5, lng: -91.5 };
const LINE = [[-90.5, 41.5], [-90.8, 41.9], [-91.0, 42.0], [-91.5, 42.5]];
const ok = (coordinates: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(typeof coordinates === "object" && coordinates !== null && "features" in coordinates ? coordinates : { type: "FeatureCollection", features: [{ geometry: { type: "LineString", coordinates } }] }), { status, headers });
const body = (status: number, b: unknown, headers: Record<string, string> = {}) => new Response(typeof b === "string" ? b : JSON.stringify(b), { status, headers });
const run = (f: typeof fetch) => fetchRoute({ apiKey: KEY, from, to, fetchImpl: f });
const saved = { base: process.env.ORS_BASE_URL, node: process.env.NODE_ENV };
afterEach(() => { process.env.ORS_BASE_URL = saved.base; if (saved.base === undefined) delete process.env.ORS_BASE_URL; (process.env as Record<string, string | undefined>).NODE_ENV = saved.node; });

describe("orsDirectionsUrl", () => {
  it("uses ORS_BASE_URL, strips trailing slashes, ends in the geojson path", () => {
    process.env.ORS_BASE_URL = "http://localhost:9999/ors//";
    expect(orsDirectionsUrl()).toBe("http://localhost:9999/ors/v2/directions/driving-hgv/geojson");
  });
  it("refuses http in production", () => {
    process.env.ORS_BASE_URL = "http://example.test"; (process.env as Record<string, string>).NODE_ENV = "production";
    expect(() => orsDirectionsUrl()).toThrow();
  });
});

describe("fetchRoute", () => {
  it("sends exactly two [lng, lat] coordinates, instructions false, the key only in Authorization", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const r = await run(async (url, init) => { seen = { url: String(url), init: init! }; return ok(LINE); });
    expect(seen!.url).toMatch(/\/v2\/directions\/driving-hgv\/geojson$/);
    expect(JSON.parse(String(seen!.init.body))).toEqual({ coordinates: [[-90.5, 41.5], [-91.5, 42.5]], instructions: false, radiuses: [-1, -1] });   // RT-15: unlimited snap, one per coordinate
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe(KEY);
    expect(String(seen!.init.body)).not.toContain(KEY);
    expect(seen!.url).not.toContain(KEY);
    expect(r).toEqual({ kind: "shape", polyline: encodePolyline(simplify(LINE as [number, number][], ROUTE_TOLERANCE_DEG, ROUTE_MAX_POINTS).map(([lng, lat]) => [lat, lng])) });
  });
  it("2010 (could not find routable point) is a permanent no_route, not a retryable failure", async () => {
    expect(await run(async () => body(400, { error: { code: 2010, message: "Could not find routable point within a radius of 350.0 meters" } }))).toEqual({ kind: "no_route" });
  });
  it("tolerates an elevation third value", async () => {
    expect((await run(async () => ok([[-90.5, 41.5, 10], [-91.5, 42.5, 12]]))).kind).toBe("shape");
  });
  it.each([
    ["404", () => body(404, "{}")],
    ["2009", () => body(400, { error: { code: 2009 } })],
    ["2010", () => body(400, { error: { code: 2010 } })],
    ["2004", () => body(400, { error: { code: 2004 } })],
  ])("maps %s to no_route", async (_n, mk) => { expect(await run(async () => mk())).toEqual({ kind: "no_route" }); });
  it("maps a 400 with another code to failed", async () => { expect(await run(async () => body(400, { error: { code: 2001 } }))).toEqual({ kind: "failed" }); });
  it("maps 429 with Retry-After", async () => {
    expect(await run(async () => body(429, "{}", { "Retry-After": "90" }))).toEqual({ kind: "rate_limited", retryAfterSec: 90 });
    expect(await run(async () => body(429, "{}"))).toEqual({ kind: "rate_limited" });
  });
  it("splits 403 into quota (names quota/limit) and auth; 401 is auth", async () => {
    expect(await run(async () => body(403, { error: "Rate limit exceeded: Quota exceeded" }))).toEqual({ kind: "quota" });
    expect(await run(async () => body(403, { error: "Access to this API has been disallowed" }))).toEqual({ kind: "auth" });
    expect(await run(async () => body(401, "{}"))).toEqual({ kind: "auth" });
  });
  it.each([
    ["500", async () => body(500, "boom")],
    ["thrown fetch", async () => { throw new Error(`timeout with ${KEY}`); }],
    ["not a FeatureCollection", async () => body(200, { nope: 1 })],
    ["one-point line", async () => ok([[-90.5, 41.5]])],
    ["non-JSON", async () => body(200, "<html>")],
  ])("maps %s to failed and never echoes the key", async (_n, f) => {
    const r = await run(f as typeof fetch);
    expect(r).toEqual({ kind: "failed" });
    expect(JSON.stringify(r)).not.toContain(KEY);
  });
  it("bad base url is failed, not thrown", async () => {
    process.env.ORS_BASE_URL = "not a url";
    expect(await run(async () => ok(LINE))).toEqual({ kind: "failed" });
  });
});
