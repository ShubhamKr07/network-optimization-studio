// RRT-6 item 11/11b: Super at its caps (20 plants, 50 warehouses, 500 customers, 2 products). Matrix pairs are seeded straight
// into road_distance_cache (the matrix is not under test); the first REAL_N lanes go through the worker + stand-in (rough 3000-pt routes),
// the rest are pre-seeded with 600-point shapes. Measures rows, bytes, polyline length, first paint and a 5 s pan.
import * as L from "./road-qa-lib.mjs";
const REAL_N = Number(process.argv[2] || 30);
const main = await L.loginAs("main");
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pt = (i, pre) => ({ id: `${pre}-${i}`, city: `${pre} ${i}`, state: "XX", lat: +(26 + rnd() * 22).toFixed(5), lng: +(-123 + rnd() * 53).toFixed(5) });
const plants = Array.from({ length: 20 }, (_, i) => pt(i + 1, "plant"));
const warehouses = Array.from({ length: 50 }, (_, i) => ({ ...pt(i + 1, "wh"), status: "active" }));
const customers = Array.from({ length: 500 }, (_, i) => ({ ...pt(i + 1, "customer"), status: "active" }));
const products = [{ id: "product-1", name: "P1" }];
const net = {
  p: 20, gap: 0.5, timeLimitSec: 40, distanceMethod: "road", circuityFactor: 1.17, transportCosts: { icTransCost: 0.07, icMinTrans: 10, obTransCost: 0.12, obMinTrans: 10 },
  products, plants, warehouses, customers,
  plantProducts: plants.flatMap((p) => products.map((q) => ({ plantId: p.id, productId: q.id, capacity: 1e9, costPerUnit: 0 }))),
  demand: customers.flatMap((c) => products.map((q) => ({ customerId: c.id, productId: q.id, demand: Math.round(1000 + rnd() * 9000) }))),
  distanceOverrides: [],
};
const f5 = (x) => { const s = x.toFixed(5); return s === "-0.00000" ? "0.00000" : s; };
const key = (a, b) => `driving-hgv|${f5(a.lat)},${f5(a.lng)}|${f5(b.lat)},${f5(b.lng)}`;
const hav = (a, b) => { const r = (d) => d * Math.PI / 180; const x = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2; return 3958.8 * 2 * Math.asin(Math.sqrt(x)) * 1.25; };
const pairs = [...plants.flatMap((a) => warehouses.map((b) => [a, b])), ...warehouses.flatMap((a) => customers.map((b) => [a, b]))];
const keys = [], miles = [];
for (const [a, b] of pairs) { keys.push(key(a, b)); miles.push(hav(a, b).toFixed(4)); }
{
  const { execFileSync } = await import("node:child_process");
  const body = "create temp table t(k text, m double precision);\n\\copy t from stdin csv\n" + keys.map((k, n) => `"${k}",${miles[n]}`).join("\n") + "\n\\.\ninsert into road_distance_cache(pair_key, miles) select k, m from t on conflict do nothing;\n";
  execFileSync("psql", [process.env.DATABASE_URL, "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: body, encoding: "utf8", maxBuffer: 1 << 28 });
}
const cr = await main.api.post("/api/scenarios", { data: { name: "RRT6 super caps", modelId: "super-model", inputs: L.MODELS["super-model"].inputs } });
const id = (await cr.json()).id;
const imp = await main.api.post(`/api/scenarios/${id}/network/import?mode=replace`, { data: net });
if (imp.status() !== 200) throw new Error("import " + imp.status() + (await imp.text()).slice(0, 400));
const t0 = Date.now();
await L.standin("/__mode", { points: 3000, rough: true });
const job = await L.solveAndWait(main.api, id, 300);
const out = { scenarioId: id, requiredPairs: pairs.length, solveS: Math.round((Date.now() - t0) / 1000) };
const first = await L.roadRoutes(main.api, id); delete first.routes;
out.lanes = first.pending + first.cached + first.straight; out.afterSolve = first;
await L.sleep(1000);
// let the worker fetch REAL_N lanes, then pre-seed the rest with 600-point shapes
const d0 = (await L.standin("/__stats")).directions.length;
while (((await L.standin("/__stats")).directions.length - d0) < REAL_N) await L.sleep(1000);
await L.psql("update road_route_state set next_attempt_at = now() + interval '1 hour'");   // park the worker (durable pause) while we seed
await L.sleep(3000);
const real = L.psql("select count(*), avg(length(polyline))::int, max(length(polyline)) from road_route_cache");
out.realFetched = real;
const rows = L.psql("select pair_key||'~'||from_lat||'~'||from_lng||'~'||to_lat||'~'||to_lng from road_route_pending").split("\n").filter(Boolean).map((l) => l.split("~"));
const sample = L.psql("select polyline from road_route_cache limit 1");
{
  const { execFileSync } = await import("node:child_process");
  let sql = "begin;\n";
  for (const [k, a, b, c, d] of rows) {
    const [la1, lo1, la2, lo2] = [a, b, c, d].map(Number); const pts = [];
    for (let i = 0; i < 600; i++) { const t = i / 599, bend = 4 * t * (1 - t) * 0.06, n = 0.01 * ((Math.sin(i * 12.9898 + la1 * 78.233) * 43758.5453) % 1); pts.push([la1 + (la2 - la1) * t - (lo2 - lo1) * (bend + n), lo1 + (lo2 - lo1) * t + (la2 - la1) * (bend + n)]); }
    const q = (x) => "'" + x.replace(/'/g, "''") + "'";
    sql += `insert into road_route_cache(pair_key, polyline) values (${q(k)}, ${q(L.encodePolyline(pts))}) on conflict do nothing; delete from road_route_pending where pair_key = ${q(k)};\n`;
  }
  sql += "commit;\n";
  execFileSync("psql", [process.env.DATABASE_URL, "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input: sql, encoding: "utf8", maxBuffer: 1 << 28, timeout: 300000 });
}
out.final = L.psql("select count(*) as rows, pg_total_relation_size('road_route_cache') as bytes, avg(length(polyline))::int as avg_len, max(length(polyline)) as max_len from road_route_cache");
const ep = await L.roadRoutes(main.api, id); out.endpointBytes = JSON.stringify(ep).length; delete ep.routes; out.endpoint = ep;
const b = await L.browser();
for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  const page = await L.pageFor(b, main.api, vp);
  await page.goto(`${L.MODELS["super-model"].path}?scenario=${id}`);
  await page.getByTestId("workspace-page").waitFor({ timeout: 20000 });
  const tClick = Date.now();
  await page.getByTestId("sidebar-output-output-map").click({ timeout: 15000 });
  await page.getByTestId("output-map-tab").waitFor();
  const target = ep.cached;
  await page.waitForFunction(() => document.querySelectorAll(".leaflet-route-pane path").length > 0, null, { timeout: 30000 });
  const tFirstLanes = Date.now() - tClick;
  await page.waitForFunction((n) => [...document.querySelectorAll(".leaflet-route-pane path")].filter((p) => ((p.getAttribute("d") || "").match(/[ML]/g) || []).length > 10).length >= n * 0.9, ep.cached - 0, { timeout: 60000 }).catch(() => {});
  const tShaped = Date.now() - tClick;
  const lns = await L.lanes(page);
  const vertices = lns.reduce((s, l) => s + l.pts, 0);
  await page.evaluate(() => { window.__f = []; window.__lt = 0; let last = performance.now(); const loop = (t) => { window.__f.push(t - last); last = t; if (!window.__stop) requestAnimationFrame(loop); }; requestAnimationFrame(loop); try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__lt = Math.max(window.__lt, e.duration); })).observe({ entryTypes: ["longtask"] }); } catch {} });
  const box = await page.locator(".leaflet-container").first().boundingBox();
  let cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy); await page.mouse.down();
  const tp = Date.now(); let k = 0;
  while (Date.now() - tp < 5000) { k++; await page.mouse.move(cx + 140 * Math.sin(k / 8), cy + 90 * Math.cos(k / 8)); await page.waitForTimeout(16); }
  await page.mouse.up();
  const fr = await page.evaluate(() => { window.__stop = true; return { f: window.__f.slice(1), lt: window.__lt }; });
  const s = [...fr.f].sort((a, c) => a - c);
  out[vp.width] = { lanes: lns.length, shapedLanes: lns.filter((l) => l.pts > 10).length, totalVertices: vertices, firstLanesMs: tFirstLanes, allShapedMs: tShaped, pan5s: { frames: fr.f.length, avgFrameMs: +(fr.f.reduce((a, c) => a + c, 0) / fr.f.length).toFixed(1), p95FrameMs: +s[Math.floor(s.length * 0.95)].toFixed(1), maxFrameMs: +s[s.length - 1].toFixed(1), longestLongTaskMs: Math.round(fr.lt) }, errors: page.errors };
  await L.shot(page, `caps-super-${vp.width}`);
  await page.context().close();
}
await L.psql("update road_route_state set next_attempt_at = null");
console.log(JSON.stringify(out, null, 1));
await b.close();
