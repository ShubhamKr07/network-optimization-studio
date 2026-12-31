// RRT-6 11/11b paint + pan on a cached Super caps scenario: node road-qa-caps-view.mjs <scenarioId>
import * as L from "./road-qa-lib.mjs";
const id = process.argv[2];
const main = await L.loginAs("main");
const b = await L.browser();
const out = { scenarioId: id, endpoint: (({ routes, ...r }) => r)(await L.roadRoutes(main.api, id)) };
for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  for (const mode of (process.env.MODES || "straight,shapes").split(",")) {
    const page = await L.pageFor(b, main.api, vp);
    if (mode === "straight") await page.route("**/road-routes**", (r) => r.abort());
    const t0 = Date.now();
    await page.goto(`${L.MODELS["super-model"].path}?scenario=${id}`, { waitUntil: "commit", timeout: 120000 });
    await page.getByTestId("workspace-page").waitFor({ timeout: 120000 });
    const tWs = Date.now() - t0;
    const tClick = Date.now();
    await page.getByTestId("sidebar-output-output-map").click({ timeout: 60000 });
    await page.getByTestId("output-map-tab").waitFor({ timeout: 60000 });
    await page.waitForFunction(() => document.querySelectorAll(".leaflet-route-pane path").length > 0, null, { timeout: 240000 });
    const tFirst = Date.now() - tClick;
    if (mode === "shapes") await page.waitForFunction(() => [...document.querySelectorAll(".leaflet-route-pane path")].filter((p) => ((p.getAttribute("d") || "").match(/[ML]/g) || []).length > 10).length > 400, null, { timeout: 60000 }).catch(() => {});
    const tShaped = Date.now() - tClick;
    const lns = await L.lanes(page);
    await page.evaluate(() => { window.__f = []; window.__lt = 0; let last = performance.now(); const loop = (t) => { window.__f.push(t - last); last = t; if (!window.__stop) requestAnimationFrame(loop); }; requestAnimationFrame(loop); try { new PerformanceObserver((l) => l.getEntries().forEach((e) => { window.__lt = Math.max(window.__lt, e.duration); })).observe({ entryTypes: ["longtask"] }); } catch {} });
    const box = await page.locator(".leaflet-container").first().boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy); await page.mouse.down();
    const tp = Date.now(); let k = 0;
    while (Date.now() - tp < 5000) { k++; await page.mouse.move(cx + 140 * Math.sin(k / 8), cy + 90 * Math.cos(k / 8)); await page.waitForTimeout(16); }
    await page.mouse.up();
    const fr = await page.evaluate(() => { window.__stop = true; return { f: window.__f.slice(1), lt: window.__lt }; });
    const s = [...fr.f].sort((a, c) => a - c);
    out[`${vp.width}-${mode}`] = { lanes: lns.length, lanesWithShape: lns.filter((l) => l.pts > 10).length, totalVertices: lns.reduce((a, l) => a + l.pts, 0), workspaceReadyMs: tWs, firstLanesMs: tFirst, allShapedMs: tShaped, pan5s: { frames: fr.f.length, avgFrameMs: +(fr.f.reduce((a, c) => a + c, 0) / fr.f.length).toFixed(1), p95FrameMs: +s[Math.floor(s.length * 0.95)].toFixed(1), maxFrameMs: +s[s.length - 1].toFixed(1), longestLongTaskMs: Math.round(fr.lt) }, errors: page.errors };
    await L.shot(page, `caps-super-${vp.width}-${mode}`);
    await page.context().close();
  }
}
console.log(JSON.stringify(out, null, 1));
await b.close();
