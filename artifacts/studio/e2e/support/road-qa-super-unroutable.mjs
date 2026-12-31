import * as L from "./road-qa-lib.mjs";
import fs from "node:fs";
const main = await L.accountFor("main");
const sample = JSON.parse(fs.readFileSync(new URL("../../public/samples/super-model-sample.json", import.meta.url), "utf8"));
const wh = new Set(sample.warehouses.map((w) => `${w.lat},${w.lng}`));
const c = sample.customers.find((c) => !wh.has(`${c.lat},${c.lng}`) && c.id !== "customer-1");
await L.standin("/__mode", { matrixNullNear: [[c.lat, c.lng]] });
const m = L.MODELS["super-model"];
const cr = await main.api.post("/api/scenarios", { data: { name: "RRT6 super unroutable", modelId: "super-model", inputs: { ...m.inputs, distanceMethod: "road" } } });
const id = (await cr.json()).id;
const imp = await main.api.post(`/api/scenarios/${id}/network/import?mode=replace`, { data: sample }); if (imp.status() !== 200) throw new Error("import " + imp.status() + (await imp.text()).slice(0, 300));
const g = await (await main.api.get(`/api/scenarios/${id}`)).json();
const pu = await main.api.patch(`/api/scenarios/${id}`, { data: { inputs: { ...g.inputs, distanceMethod: "road", distanceOverrides: [] } } }); if (pu.status() !== 200) throw new Error("patch " + pu.status() + (await pu.text()).slice(0, 300));
const f = await main.api.post(`/api/scenarios/${id}/road-distances`);
const fb = await f.json();
console.log("fetch body", JSON.stringify(fb).slice(0,500)); const out = { customer: c.id, fetchStatus: f.status(), fetchKeys: Object.keys(fb), unroutableInFetch: (fb.unroutable ?? []).length };
const pre = await (await main.api.get(`/api/scenarios/${id}/precheck`)).json();
out.precheckRoadUnroutable = (pre.roadUnroutable ?? []).length;
const b = await L.browser();
for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
  const page = await L.pageFor(b, main.api, vp);
  await page.goto(`/super-model?scenario=${id}`);
  await page.getByTestId("workspace-page").waitFor({ timeout: 15000 });
  await page.getByTestId("sidebar-input-distances").click({ timeout: 15000 });
  await page.waitForTimeout(3000);
  const form = page.getByTestId("unroutable-pairs-form");
  out[vp.width] = { formVisible: await form.isVisible().catch(() => false), rows: await page.locator('[data-testid^="unroutable-row-"]').count(), runPressed: false, errors: page.errors };
  await L.shot(page, `super-unroutable-${vp.width}`);
  // reload and look again, still without pressing anything
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByTestId("sidebar-input-distances").click({ timeout: 15000 });
  await page.waitForTimeout(3000);
  out[vp.width].afterReload = { formVisible: await form.isVisible().catch(() => false), rows: await page.locator('[data-testid^="unroutable-row-"]').count() };
  await page.context().close();
}
await L.standin("/__mode", { matrixNullNear: [] });
console.log(JSON.stringify(out, null, 1));
await b.close();
