// RRT-6 QA harness helpers (standalone; not a Playwright spec).
//
// Required setup (the harness refuses to run otherwise):
//   1. A LOCAL scratch Postgres database whose name contains "nos_rrt6_qa"; DATABASE_URL must point at it (host localhost/127.0.0.1).
//   2. The stand-in ORS running:   node standin-ors.mjs 18999
//   3. The API started against the SAME scratch DB with ORS_BASE_URL=http://127.0.0.1:18999 (never the hosted ORS) and
//      ROAD_ROUTES_ENABLED set as the scenario needs (unset | verify | 1); ORS_API_KEY may be any dummy value.
//   4. The studio served locally; E2E_BASE_URL must be loopback, e.g. http://localhost:5601 (the API is proxied from it).
// Optional: RRT6_DIR (scratch dir for shots/accounts/state, default <os.tmpdir()>/rrt6).
import { chromium, request } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertLocalDatabase, pgSafeEnv } from "../../../../scripts/measurement/plantCode.mjs";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const BASE = process.env.E2E_BASE_URL;
if (!BASE) throw new Error("E2E_BASE_URL is required");
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(BASE)) throw new Error("E2E_BASE_URL must be a loopback http URL (this harness creates accounts and scenarios)");
export const STANDIN = "http://127.0.0.1:18999";
export const SDIR = process.env.RRT6_DIR || path.join(os.tmpdir(), "rrt6");
export const SHOTS = process.env.SHOTS || path.join(SDIR, "shots");
fs.mkdirSync(SHOTS, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function scratchUrl() {
  const url = process.env.DATABASE_URL;
  let u;
  try { u = new URL(url ?? ""); } catch { throw new Error("DATABASE_URL must be set to the local scratch DB"); }
  assertLocalDatabase(url);   // shared with the measurement scripts: loopback host, no host/hostaddr/service param, no multi-host
  if (!/nos_rrt6_qa/.test(u.pathname)) throw new Error("DATABASE_URL must be a scratch DB whose name contains nos_rrt6_qa");
  return url;
}
scratchUrl();   // fail at import, before any scenario is created
// Every psql call in the harness goes through here so the scratch-DB guard cannot be bypassed.
export function psqlRaw(input, { args = [], maxBuffer, timeout = 60_000 } = {}) {
  return execFileSync("psql", [scratchUrl(), "-X", "-q", "-v", "ON_ERROR_STOP=1", ...args], { input, encoding: "utf8", timeout, env: pgSafeEnv(), ...(maxBuffer ? { maxBuffer } : {}) });
}
export function psql(sql, vars = {}) {
  const args = ["-At"];
  for (const [k, v] of Object.entries(vars)) args.push("-v", `${k}=${v}`);
  return psqlRaw(sql, { args }).trim();
}
export async function standin(path_, body) {
  const r = await fetch(STANDIN + path_, { method: body === undefined ? "GET" : "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return r.json();
}

try { await fetch(STANDIN + "/__stats"); } catch { throw new Error("stand-in ORS is not reachable at " + STANDIN + " (start: node standin-ors.mjs 18999, and point the API's ORS_BASE_URL at it)"); }

export const MODELS = {
  "p-median-us": { path: "/chapter-3", inputs: { p: 3, distanceBands: [200, 400, 800, 1600], capacityMode: "none", uniformCapacity: null, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120 } },
  "max-coverage-us": { path: "/chapter-4", inputs: { objective: "coverage", p: 3, highServiceDistMi: 450, maxDistMi: 3400, avgServiceDistCapMi: 650, coverageFloorDemand: 0, gap: 0, timeLimitSec: 120, capacityMode: "none", distanceBands: [450, 900, 1800, 3400], warehouseOverrides: [], customerOverrides: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [] } },
  "transport-coal": { path: "/chapter-5/transport", inputs: { distanceBands: [500, 1000, 1500, 2000], gap: 0, timeLimitSec: 120, capacityFactor: 1.0, singleSource: false, capacityInactive: false } },
  "p-median-brazil": { path: "/chapter-5/brazil", inputs: { p: 7, distanceBands: [500, 1000, 2000, 4000], capacityMode: "uniform", uniformCapacity: 20000000, warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 120, singleSource: false } },
  "two-echelon-gold-au": { path: "/chapter-10/gold-refinery", inputs: { bomRatio: 1.1, refineryOverrides: [], customerOverrides: [], distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120 } },
  "two-echelon-jade-us": { path: "/chapter-9/jade", inputs: { p: 3, distanceBands: [200, 400, 800, 1600], gap: 0, timeLimitSec: 120, warehouseOverrides: [], customerOverrides: [], plantProductCapability: [], addedPlants: [], addedWarehouses: [], addedCustomers: [], distanceOverrides: [] } },
  "super-model": { path: "/super-model", inputs: JSON.parse(fs.readFileSync(path.resolve(here, "../../src/lib/superDefaults.json"), "utf8")) },
};
const SUPER_SAMPLE = path.resolve(here, "../../public/samples/super-model-sample.json");

// Register (202), plant a known code through the scratch-guarded psql above (the API must run with EMAIL_DRY_RUN=1), confirm.
// The nos_code cookie rides in the context's jar.
async function registerAccount(api, email) {
  const reg = await api.post("/api/auth/register", { data: { email, password: "correcthorse1", acceptTerms: true } });
  if (reg.status() !== 202) return reg;
  const id = psql("SELECT id FROM email_codes WHERE email = :'email' AND purpose = 'signup'", { email });
  const hash = createHmac("sha256", process.env.SESSION_SECRET || "arcadia-dev-secret").update(`${id}:123456`).digest("hex");
  psql("UPDATE email_codes SET code_hash = :'hash' WHERE id = :'id'", { hash, id });
  return api.post("/api/auth/register/confirm", { data: { email, code: "123456" } });
}

export async function newUser(tag) {
  const api = await request.newContext({ baseURL: BASE });
  const email = `rrt6-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@test.com`;
  const r = await registerAccount(api, email);
  if (r.status() !== 201) throw new Error("register " + r.status());
  return { api, email };
}

let standinVerified = false;
/** Create a scenario with distanceMethod `method`; for Road, fetch the matrix through the stand-in; solve and wait. */
export async function makeSolved(api, modelId, method, name, extra = {}) {
  const m = MODELS[modelId];
  const inputs = { ...m.inputs, distanceMethod: method, ...extra };
  const c = await api.post("/api/scenarios", { data: { name: name ?? `RRT6 ${modelId} ${method}`, modelId, inputs } });
  if (c.status() !== 201) throw new Error("create " + c.status() + await c.text());
  const id = (await c.json()).id;
  if (modelId === "super-model") {
    const imp = await api.post(`/api/scenarios/${id}/network/import?mode=replace`, { data: JSON.parse(fs.readFileSync(SUPER_SAMPLE, "utf8")) });
    if (imp.status() !== 200) throw new Error("import " + imp.status() + await imp.text());
    const g = await (await api.get(`/api/scenarios/${id}`)).json();
    const pu = await api.patch(`/api/scenarios/${id}`, { data: { inputs: { ...g.inputs, distanceMethod: method, ...extra } } });
    if (pu.status() !== 200) throw new Error("patch " + pu.status() + await pu.text());
  }
  if (method === "road") {
    const before = standinVerified ? 0 : (await standin("/__stats")).matrix;
    const f = await api.post(`/api/scenarios/${id}/road-distances`);
    if (f.status() !== 200) throw new Error("road-distances " + f.status() + await f.text());
    if (!standinVerified) {   // the first Road fetch must have reached the stand-in, or the API is talking to something else (hosted ORS)
      if ((await standin("/__stats")).matrix <= before) throw new Error("API is not using the stand-in ORS (matrix counter did not move): point ORS_BASE_URL at " + STANDIN + " (a warm matrix cache from an earlier run also needs a fresh scratch DB)");
      standinVerified = true;
    }
  }
  const job = await solveAndWait(api, id);
  return { id, job };
}
export async function solveAndWait(api, id, timeoutS = 180) {
  const s = await api.post(`/api/scenarios/${id}/solve`);
  if (s.status() !== 202) throw new Error("solve " + s.status() + await s.text());
  const { jobId } = await s.json();
  let status = "queued";
  for (let i = 0; i < timeoutS * 2 && (status === "queued" || status === "running"); i++) {
    await sleep(500);
    status = (await (await api.get(`/api/scenarios/${id}/solve-jobs/${jobId}`)).json()).status;
  }
  if (status !== "succeeded") throw new Error("solve status " + status);
  return jobId;
}
export const roadRoutes = async (api, id, q = "") => (await api.get(`/api/scenarios/${id}/road-routes${q}`)).json();

export async function browser() { return chromium.launch({ headless: true }); }
export async function pageFor(b, api, vp) {
  const ctx = await b.newContext({ viewport: vp, storageState: await api.storageState(), baseURL: BASE });
  for (const pat of ["**i.posthog.com**", "**/*.sentry.io/**"]) await ctx.route(pat, (r) => r.fulfill({ status: 200, contentType: "application/json", body: "{}" }));   // dummy analytics keys (e2e/CLAUDE.md)
  const page = await ctx.newPage();
  page.errors = [];
  page.on("console", (m) => { if (m.type() === "error") page.errors.push(m.text()); });
  page.on("pageerror", (e) => page.errors.push("pageerror: " + e.message));
  page.roadReqs = [];
  page.on("request", (r) => { if (/road-routes/.test(r.url())) page.roadReqs.push(r.url()); });
  return page;
}
export async function openMap(page, modelId, id) {
  await page.goto(`${MODELS[modelId].path}?scenario=${id}`);
  await page.getByTestId("workspace-page").waitFor({ timeout: 15_000 });
  await page.getByTestId("sidebar-output-output-map").click({ timeout: 15_000 });
  await page.getByTestId("output-map-tab").waitFor({ timeout: 15_000 });
  await page.waitForFunction(() => document.querySelectorAll(".leaflet-route-pane path").length > 0, null, { timeout: 20_000 });
}
/** Per-lane facts read from the DOM: stroke, dash, opacity, vertex count (M/L commands in the path). */
export const lanes = (page) => page.locator(".leaflet-route-pane path").evaluateAll((els) =>
  els.map((el) => {
    const d = el.getAttribute("d") || "";
    return { stroke: el.getAttribute("stroke"), dash: el.getAttribute("stroke-dasharray"), op: el.getAttribute("stroke-opacity"), w: el.getAttribute("stroke-width"), pts: (d.match(/[ML]/g) || []).length, d };
  }));
export const note = async (page) => { const l = page.getByTestId("road-shapes-note"); return (await l.count()) ? (await l.first().innerText()).trim() : null; };
export const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + ".png") });

// ---- session persistence (credentials never printed) ----
fs.mkdirSync(SDIR, { recursive: true });
export async function loginAs(name) {
  const creds = JSON.parse(fs.readFileSync(`${SDIR}/acct-${name}.json`, "utf8"));
  const api = await request.newContext({ baseURL: BASE });
  const r = await api.post("/api/auth/login", { data: { email: creds.email, password: creds.password } });
  if (r.status() !== 200) throw new Error("login " + r.status());
  return { api, ...creds };
}
export async function accountFor(name) {
  const f = `${SDIR}/acct-${name}.json`;
  if (fs.existsSync(f)) return loginAs(name);
  const api = await request.newContext({ baseURL: BASE });
  const email = `rrt6-${name}-${Date.now()}@test.com`;
  const r = await registerAccount(api, email);
  if (r.status() !== 201) throw new Error("register " + r.status());
  fs.writeFileSync(f, JSON.stringify({ email, password: "correcthorse1" }));
  return { api, email, password: "correcthorse1" };
}
export const stateFile = `${SDIR}/state.json`;
export const loadState = () => (fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, "utf8")) : {});
export const saveState = (patch) => fs.writeFileSync(stateFile, JSON.stringify({ ...loadState(), ...patch }, null, 1));

// ---- polyline encode (precision 5), used only to PRE-SEED cache rows for the lanes we do not wait on ----
export function encodePolyline(pts) {
  let plat = 0, plng = 0, out = "";
  const enc = (v) => { v = v < 0 ? ~(v << 1) : v << 1; let s = ""; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
  for (const [lat, lng] of pts) { const a = Math.round(lat * 1e5), b = Math.round(lng * 1e5); out += enc(a - plat) + enc(b - plng); plat = a; plng = b; }
  return out;
}
/** Move every pending row except the first `keep` (worker order) into the cache with a synthetic bent shape. Returns {moved, kept}. */
export function fastForward(keep) {
  const rows = psql("select pair_key||'~'||from_lat||'~'||from_lng||'~'||to_lat||'~'||to_lng from road_route_pending order by enqueued_at, pair_key").split("\n").filter(Boolean).map((l) => l.split("~"));
  const move = rows.slice(keep);
  for (const [k, a, b, c, d] of move) {
    const [la1, lo1, la2, lo2] = [a, b, c, d].map(Number);
    const pts = [];
    for (let i = 0; i < 12; i++) { const t = i / 11, bend = 4 * t * (1 - t) * 0.08; pts.push([la1 + (la2 - la1) * t - (lo2 - lo1) * bend, lo1 + (lo2 - lo1) * t + (la2 - la1) * bend]); }
    psql("insert into road_route_cache(pair_key, polyline) values (:'k', :'p') on conflict do nothing; delete from road_route_pending where pair_key = :'k';", { k, p: encodePolyline(pts) });
  }
  return { moved: move.length, kept: Math.min(keep, rows.length) };
}
export const pendingCount = () => Number(psql("select count(*) from road_route_pending"));
export async function expandDetails(page) {
  const t = page.getByTestId("solver-details-toggle");
  if ((await t.getAttribute("aria-expanded")) !== "true") await t.click();
}
export async function noteInfo(page) {
  const l = page.getByTestId("road-shapes-note");
  if (!(await l.count())) return { text: null, visible: false };
  return { text: (await l.first().textContent()).trim(), visible: await l.first().isVisible() };
}
/** Straight baseline of the SAME scenario: the road-routes request is aborted, so the map draws only straight lanes. */
export async function straightBaseline(b, api, modelId, id, vp) {
  const page = await pageFor(b, api, vp);
  await page.route("**/road-routes**", (r) => r.abort());
  await openMap(page, modelId, id);
  await page.waitForTimeout(1500);
  const ls = await lanes(page);
  await page.context().close();
  return ls;
}
