/**
 * Seeds a SOLVED result into the UI without running the solver (e2e convention:
 * real CBC timing belongs to pytest). Answers `GET /api/scenarios/:id` with the
 * real row plus the given `result`, `stale: false` and a fresh `solvedAt`.
 *
 * Lifted from `max-coverage-objective.spec.ts` (`installSolveStubs`, the
 * scenario-GET handler). Only the GET is intercepted, and only the exact
 * `/api/scenarios/:id` URL — sub-resources (`/export`, `/solve-jobs/...`) and
 * every write go to the real API. `page.request` is not intercepted by
 * `page.route`, so reading the row back through it still shows the real,
 * un-seeded scenario.
 */
import type { Page } from "@playwright/test";

// MUX-2: the scenario LIST (`GET /api/scenarios`) is what gates Compare (two stored results). It is patched only
// on request (`inList`), and through ONE per-page route: a second `route.fetch()` handler would not see the first's patch.
const listSeeds = new WeakMap<Page, Map<string, { result: unknown; solvedAt: string }>>();

export async function seedSolvedResult(page: Page, scenarioId: string | number, result: unknown, opts: { inList?: boolean } = {}): Promise<void> {
  // MPR-10c (F5): one run = one solvedAt. The studio now tells runs apart by solvedAt, so a fresh timestamp per GET
  // would read as a new solve on every refetch (the real server's solvedAt is stable between solves).
  const solvedAt = new Date().toISOString();
  await page.route(`**/api/scenarios/${scenarioId}`, async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, result, stale: false, solvedAt } });
  });
  if (!opts.inList) return;
  let seeds = listSeeds.get(page);
  if (!seeds) {
    seeds = new Map();
    listSeeds.set(page, seeds);
    const mine = seeds;
    await page.route(url => url.pathname === "/api/scenarios", async route => {
      if (route.request().method() !== "GET") return route.fallback();
      const response = await route.fetch();
      const rows = (await response.json()) as Array<{ id: number }>;
      await route.fulfill({ response, json: rows.map(r => (mine.has(String(r.id)) ? { ...r, ...mine.get(String(r.id)), stale: false } : r)) });
    });
  }
  seeds.set(String(scenarioId), { result, solvedAt });
}
