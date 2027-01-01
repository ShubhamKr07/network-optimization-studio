import { expect, vi } from "vitest";
import request from "supertest";
import { pool } from "@workspace/db";
import app from "../../app.js";
import { pairKey } from "../../services/roadPairKey.js";
import { registerAccount } from "./registerAccount.js";

// ROAD test helpers. The hosted ORS is NEVER called from a test: every fetch goes through an injected stub, and every
// cache row a test caused is deleted by EXACT key (never LIKE, never a table-wide delete): nos_dev is shared.

export async function registerUser(): Promise<{ id: string; cookie: string }> {
  const email = `road-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  return { id: res.body.user.id as string, cookie: (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]! };
}

export interface OrsBody { locations: [number, number][]; sources: string[]; destinations: string[]; metrics: string[]; units: string }
type Ll = { lng: number; lat: number };

/** Answers every matrix request with `answer(from, to)` (default 42.5; null = no route; a number otherwise) and records what it served. */
export function orsStub(o: { answer?: (from: Ll, to: Ll) => number | null; status?: number; hang?: (callNo: number) => boolean } = {}) {
  const calls: OrsBody[] = [];
  const served = new Set<string>();
  const fn = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
    const b = JSON.parse(String(init!.body)) as OrsBody;
    calls.push(b);
    if (o.hang?.(calls.length)) {
      await new Promise<void>((_, rej) => init!.signal!.addEventListener("abort", () => rej(new DOMException("a", "AbortError"))));
    }
    if (o.status) return new Response("", { status: o.status });
    const pt = (i: string): Ll => ({ lng: b.locations[Number(i)]![0], lat: b.locations[Number(i)]![1] });
    const d = b.sources.map((s) => b.destinations.map((t) => {
      served.add(pairKey(pt(s), pt(t)));
      return o.answer ? o.answer(pt(s), pt(t)) : 42.5;
    }));
    return new Response(JSON.stringify({ distances: d }));
  }) as unknown as typeof fetch & { mock: { calls: unknown[][] } };
  return { fn, calls, served };
}

export const deleteRoadKeys = async (keys: Iterable<string>) => {
  const k = [...keys];
  if (k.length) await pool.query("delete from road_distance_cache where pair_key = any($1)", [k]);
};
export const countRoadKeys = async (keys: string[]) =>
  Number((await pool.query("select count(*)::int c from road_distance_cache where pair_key = any($1)", [keys])).rows[0].c);

/** `road_route_state` is ONE shared row that both roadRoutesRoute.test and roadRouteWorker.test write. Vitest runs files in
 *  parallel workers, so each holds this advisory lock for its whole run (beforeAll) and releases it in afterAll. */
export async function lockRoadRouteState(): Promise<() => Promise<void>> {
  const c = await pool.connect();
  await c.query("select pg_advisory_lock(7204099)");
  return async () => { try { await c.query("select pg_advisory_unlock(7204099)"); } finally { c.release(); } };
}
