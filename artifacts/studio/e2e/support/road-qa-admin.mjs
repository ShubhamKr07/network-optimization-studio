import * as L from "./road-qa-lib.mjs";
const adm = await L.accountFor("admin");
L.psql("update users set role='admin' where email=:'e'", { e: adm.email });
const b = await L.browser();
const out = {};
for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  const page = await L.pageFor(b, adm.api, vp);
  await page.goto("/admin");
  await page.getByTestId("admin-dashboard").waitFor({ timeout: 20000 });
  await page.getByRole("tab", { name: "Road quota" }).click();
  await page.getByTestId("road-worker-line").waitFor({ timeout: 15000 });
  await page.waitForTimeout(1500);
  const txt = (await page.getByTestId("admin-dashboard").innerText());
  out[vp.width] = { workerLine: await page.getByTestId("road-worker-line").innerText(), text: txt.split("\n").filter((l) => /Directions|Road shapes|Lanes waiting|parked|Requests,|Peak day|Quota 429|Unroutable|Route worker|storage|GB/.test(l)).slice(0, 30), errors: page.errors };
  await L.shot(page, `admin-road-${vp.width}`);
  await page.context().close();
}
console.log(JSON.stringify(out, null, 1));
// API truth for comparison
const r = await (await adm.api.get("/api/admin/road-usage")).json().catch(() => null);
console.log(JSON.stringify(r && { directionsDailyLimit: r.directionsDailyLimit, routeCache: r.routeCache, worker: r.worker, queue: r.queue, totals: r.totals }));
await b.close();
