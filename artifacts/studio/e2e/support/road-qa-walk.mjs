// RRT-6 walk of one model: node road-qa-walk.mjs <modelId> <keepPending|cold>
import * as L from "./road-qa-lib.mjs";
import fs from "node:fs";
const [modelId, keepArg] = process.argv.slice(2);
const cold = keepArg === "cold";
const acct = await L.accountFor("main");
const b = await L.browser();
const res = { modelId, cold, keep: keepArg };
const t0 = Date.now();
const { id } = await L.makeSolved(acct.api, modelId, "road", `RRT6 ${modelId}`);
res.scenarioId = id; res.solveMs = Date.now() - t0;
await L.sleep(300);
res.pendingAfterSolve = L.pendingCount();
if (!cold) res.ff = L.fastForward(Number(keepArg));
res.pendingAfterFF = L.pendingCount();
const vp = { width: 1440, height: 900 };
const base = await L.straightBaseline(b, acct.api, modelId, id, vp);
res.baselineLanes = base.length; res.baselineMaxPts = Math.max(...base.map((l) => l.pts));
const page = await L.pageFor(b, acct.api, vp);
await L.openMap(page, modelId, id);
await L.expandDetails(page);
const samples = [];
const start = Date.now();
let first = true;
for (;;) {
  const ls = await L.lanes(page);
  const n = await L.noteInfo(page);
  const s = { t: Math.round((Date.now() - start) / 100) / 10, lanes: ls.length, shaped: ls.filter((l) => l.pts > 2).length, note: n.text, noteVisible: n.visible };
  samples.push(s);
  if (first) { await L.shot(page, `${modelId}-1440-first`); first = false; }
  else if (samples.length === 4) await L.shot(page, `${modelId}-1440-mid`);
  if ((n.text === null && s.shaped > 0 && samples.length > 2) || Date.now() - start > 240_000) break;
  if (n.text && /straight/.test(n.text) && !/Loading/.test(n.text) && samples.length > 3) break;
  await page.waitForTimeout(2000);
}
await page.waitForTimeout(1500);
await L.shot(page, `${modelId}-1440-final`);
const fin = await L.lanes(page);
res.samples = samples.length > 14 ? [...samples.slice(0, 6), "...", ...samples.slice(-6)] : samples;
res.final = { lanes: fin.length, shaped: fin.filter((l) => l.pts > 2).length, note: await L.noteInfo(page) };
// styles unchanged vs straight baseline (same lane order)
const sty = (l) => `${l.stroke}|${l.dash}|${l.op}|${l.w}`;
res.styleMismatch = fin.length === base.length ? fin.filter((l, i) => sty(l) !== sty(base[i])).length : "lane-count-differs";
// true endpoints: first/last vertex of a shaped lane equals the straight baseline's endpoints
const xy = (d) => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
let endMismatch = 0, maxStub = 0, maxStubIdx = -1, checked = 0;
fin.forEach((l, i) => {
  if (l.pts <= 2 || !base[i]) return;
  const a = xy(l.d), c = xy(base[i].d);
  checked++;
  const A0 = [a[0], a[1]], A1 = [a[a.length - 2], a[a.length - 1]], C0 = [c[0], c[1]], C1 = [c[c.length - 2], c[c.length - 1]];
  const dd = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  // baseline is drawn to->from, shaped from->to: compare as end SETS
  if (!((dd(A0, C1) < 1.5 && dd(A1, C0) < 1.5) || (dd(A0, C0) < 1.5 && dd(A1, C1) < 1.5))) endMismatch++;
  const stub = Math.max(Math.hypot(a[2] - a[0], a[3] - a[1]), Math.hypot(a[a.length - 4] - a[a.length - 2], a[a.length - 3] - a[a.length - 1]));
  if (stub > maxStub) { maxStub = stub; maxStubIdx = i; }
});
res.endpoints = { checked, endMismatch, maxFirstOrLastSegmentPx: Math.round(maxStub), idx: maxStubIdx };
res.maxShapedPts = Math.max(...fin.map((l) => l.pts));
res.consoleErrors = page.errors;
res.roadRouteRequests = page.roadReqs.length;
await page.context().close();
// 1024 x 768: shapes appear at first paint (cache is warm now)
const p2 = await L.pageFor(b, acct.api, { width: 1024, height: 768 });
await L.openMap(p2, modelId, id);
await p2.waitForTimeout(2500);
const l2 = await L.lanes(p2);
await L.expandDetails(p2);
res.w1024 = { lanes: l2.length, shaped: l2.filter((l) => l.pts > 2).length, note: await L.noteInfo(p2), errors: p2.errors };
await L.shot(p2, `${modelId}-1024`);
await p2.context().close();
await b.close();
res.totalS = Math.round((Date.now() - t0) / 1000);
fs.appendFileSync("/private/tmp/claude-501/rrt6/results.jsonl", JSON.stringify(res) + "\n");
console.log(JSON.stringify(res, null, 1));
