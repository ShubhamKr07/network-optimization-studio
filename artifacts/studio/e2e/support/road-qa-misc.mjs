// RRT-6 misc browser walks with ROAD_ROUTES_ENABLED=1: node road-qa-misc.mjs <second|textbook|history|png|stub404|compare|admin|wy>
import * as L from "./road-qa-lib.mjs";
import fs from "node:fs";
const which = process.argv[2];
const main = await L.accountFor("main");
const b = await L.browser();
const vp = { width: 1440, height: 900 };
const out = { which };
const dirCount = async () => (await L.standin("/__stats")).directions.length;
const shapedCount = async (page) => (await L.lanes(page)).filter((l) => l.pts > 2).length;

if (which === "second") {
  const d0 = await dirCount(); const pend0 = L.pendingCount();
  const u2 = await L.newUser("student2");
  const { id } = await L.makeSolved(u2.api, "transport-coal", "road", "RRT6 second student");
  const page = await L.pageFor(b, u2.api, vp);
  await L.openMap(page, "transport-coal", id);
  const t = Date.now();
  await L.expandDetails(page);
  const first = { shaped: await shapedCount(page), note: await L.noteInfo(page), ms: Date.now() - t };
  await page.waitForTimeout(6000);
  out.second = { first, after6s: { shaped: await shapedCount(page), note: await L.noteInfo(page) }, directionsBefore: d0, directionsAfter: await dirCount(), pendingBefore: pend0, pendingAfter: L.pendingCount(), endpoint: (({ routes, ...r }) => r)(await L.roadRoutes(u2.api, id)), errors: page.errors };
  await L.shot(page, "second-student");
}
if (which === "textbook") {
  const d0 = await dirCount();
  for (const method of ["textbook", "haversine"]) {
    const { id } = await L.makeSolved(main.api, "transport-coal", method, `RRT6 ${method} on`);
    const page = await L.pageFor(b, main.api, vp);
    await L.openMap(page, "transport-coal", id); await L.expandDetails(page);
    await page.waitForTimeout(7000);
    const ls = await L.lanes(page);
    out[method] = { lanes: ls.length, maxPts: Math.max(...ls.map((l) => l.pts)), note: await L.noteInfo(page), roadRouteRequests: page.roadReqs.length, errors: page.errors };
    await L.shot(page, `textbook-on-${method}`);
    await page.context().close();
  }
  out.directionsDelta = (await dirCount()) - d0;
}
if (which === "history") {
  const { id } = await L.makeSolved(main.api, "p-median-brazil", "road", "RRT6 history");
  for (let i = 0; i < 90 && L.pendingCount() > 0; i++) await L.sleep(1000);
  const page = await L.pageFor(b, main.api, vp);
  await L.openMap(page, "p-median-brazil", id); await L.expandDetails(page);
  await page.waitForTimeout(2500);
  out.run1 = { shaped: await shapedCount(page), note: await L.noteInfo(page) };
  await page.getByTestId("sidebar-input-distances").click();
  await page.getByTestId("distance-method-textbook").click({ timeout: 10000 });
  await page.waitForTimeout(1500);
  await page.getByTestId("button-run-optimizer").click({ timeout: 10000 });
  await page.getByTestId("text-result-history-position").waitFor({ timeout: 60000 });
  await page.getByTestId("sidebar-output-output-map").click();
  await page.waitForTimeout(2500);
  out.position2 = await page.getByTestId("text-result-history-position").textContent();
  await L.expandDetails(page);
  out.run2Textbook = { shaped: await shapedCount(page), note: await L.noteInfo(page), method: await page.getByTestId("output-map-distance-method").textContent() };
  await L.shot(page, "history-run2-textbook");
  const reqsBeforeBack = page.roadReqs.length;
  await page.getByTestId("button-result-back").click();
  // sample quickly: shapes of Run 1 appear
  const seq = [];
  for (let i = 0; i < 8; i++) { seq.push(await shapedCount(page)); await page.waitForTimeout(400); }
  await page.waitForTimeout(2000);
  await L.expandDetails(page);
  out.backToRoad = { samples: seq, shaped: await shapedCount(page), note: await L.noteInfo(page), position: await page.getByTestId("text-result-history-position").textContent(), method: await page.getByTestId("output-map-distance-method").textContent(), newRoadRouteRequests: page.roadReqs.length - reqsBeforeBack };
  await L.shot(page, "history-run1-road");
  await page.getByTestId("button-result-forward").click();
  const seq2 = [];
  for (let i = 0; i < 6; i++) { seq2.push(await shapedCount(page)); await page.waitForTimeout(150); }
  out.forwardToTextbook = { samplesShapedFirst900ms: seq2, shaped: await shapedCount(page), method: await page.getByTestId("output-map-distance-method").textContent() };
  out.errors = page.errors;
}
if (which === "png") {
  const ids = process.argv.slice(3);   // [fullyShaped, withStraightNote]
  for (const [tag, id, expand] of [["shapes", ids[0], false], ["shapes-expanded", ids[0], true], ["note", ids[1], true]]) {
    const ctx = await b.newContext({ viewport: vp, storageState: await main.api.storageState(), acceptDownloads: true });
    for (const pat of ["**i.posthog.com**", "**/*.sentry.io/**"]) await ctx.route(pat, (r) => r.fulfill({ status: 200, body: "{}" }));
    const page = await ctx.newPage();
    await page.goto(`/chapter-5/transport?scenario=${id}`.replace(/^/, L.BASE));
    await page.getByTestId("sidebar-output-output-map").click({ timeout: 15000 });
    await page.getByTestId("output-map-tab").waitFor();
    await page.waitForFunction(() => document.querySelectorAll(".leaflet-route-pane path").length > 0);
    await page.waitForTimeout(3000);
    if (expand) await L.expandDetails(page);
    const [dl] = await Promise.all([page.waitForEvent("download", { timeout: 30000 }), page.getByTestId("button-download-map-png").click()]);
    const p = `${L.SHOTS}/png-${tag}.png`; await dl.saveAs(p);
    out[tag] = { file: p, bytes: fs.statSync(p).size, filename: dl.suggestedFilename(), shaped: await shapedCount(page), note: await L.noteInfo(page) };
    await ctx.close();
  }
}
if (which === "stub404") {
  const { id } = await L.makeSolved(main.api, "transport-coal", "road", "RRT6 stub404");
  const page = await L.pageFor(b, main.api, vp);
  await page.route("**/road-routes**", (r) => r.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ error: "Not found" }) }));
  await L.openMap(page, "transport-coal", id); await L.expandDetails(page);
  await page.waitForTimeout(8000);
  out.stub404 = { shaped: await shapedCount(page), note: await L.noteInfo(page), toasts: await page.locator("[data-radix-toast-viewport] li").count(), roadReqs: page.roadReqs.length, errors: page.errors };
  await L.shot(page, "stub404");
}
if (which === "compare") {
  const { id } = await L.makeSolved(main.api, "transport-coal", "road", "RRT6 compare");
  await L.makeSolved(main.api, "transport-coal", "textbook", "RRT6 compare tb");
  const page = await L.pageFor(b, main.api, vp);
  await page.goto(`/chapter-5/transport?scenario=${id}`);
  await page.getByTestId("workspace-page").waitFor();
  await page.getByTestId("sidebar-output-compare").click({ timeout: 15000 });
  await page.waitForTimeout(3000);
  out.compare = { url: page.url(), roadReqs: page.roadReqs.length, leafletLanes: await page.locator(".leaflet-route-pane path").count(), visibleText: (await page.locator("main").first().innerText().catch(() => "")).slice(0, 300), errors: page.errors };
  await L.shot(page, "compare");
}
console.log(JSON.stringify(out, null, 1));
await b.close();
