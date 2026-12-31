import * as L from "./road-qa-lib.mjs";
const main = await L.loginAs("main");
const b = await L.browser();
const d0 = (await L.standin("/__stats")).directions.length;
const out = {};
for (const m of ["p-median-us", "max-coverage-us", "transport-coal", "p-median-brazil", "two-echelon-gold-au", "two-echelon-jade-us", "super-model"]) {
  const { id } = await L.makeSolved(main.api, m, "road", `RRT6 unset ${m}`);
  const page = await L.pageFor(b, main.api, { width: 1440, height: 900 });
  await L.openMap(page, m, id); await L.expandDetails(page); await page.waitForTimeout(6000);
  const ls = await L.lanes(page); const ep = await L.roadRoutes(main.api, id); delete ep.routes;
  out[m] = { lanes: ls.length, maxPts: Math.max(...ls.map((l) => l.pts)), note: await L.noteInfo(page), roadRouteRequests: page.roadReqs.length, endpoint: ep, errors: page.errors };
  if (m === "transport-coal") await L.shot(page, "unset-transport-coal");
  await page.context().close();
}
out.directionsDelta = (await L.standin("/__stats")).directions.length - d0;
out.pending = L.pendingCount(); out.cache = L.psql("select count(*) from road_route_cache");
console.log(JSON.stringify(out));
await b.close();
