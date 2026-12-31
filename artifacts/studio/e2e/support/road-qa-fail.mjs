// RRT-6 failure-mode walks on transport-coal (17 lanes): node road-qa-fail.mjs <429|quota|auth401|auth403|noroute|restart>
import * as L from "./road-qa-lib.mjs";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
const kind = process.argv[2];
const CTL = "/private/tmp/claude-501/rrt6/ctl.sh";
const ctl = (...a) => execFileSync(CTL, a, { encoding: "utf8" });
const restartApi = async (mode = "1") => { ctl("stop-api"); ctl("start-api", mode); await L.sleep(3000); };
const reset = () => L.psql("delete from road_route_cache; delete from road_route_pending; delete from road_route_state;");
const dirCount = async () => (await L.standin("/__stats")).directions.length;
const stateRow = () => L.psql("select coalesce(halt_reason,'-')||' q='||consecutive_quota||' next='||coalesce(to_char(next_attempt_at at time zone 'utc','HH24:MI:SS'),'-') from road_route_state");
const acct = await L.accountFor("main");
ctl("stop-api");
reset();
await L.standin("/__reset", {});
const out = { kind, events: [] };
const ev = (s) => { out.events.push(`${new Date().toISOString().slice(11, 19)} ${s}`); };
if (kind === "429") await L.standin("/__mode", { mode: "429", limited: true, failNext: 1 });
if (kind === "quota") await L.standin("/__mode", { mode: "quota403" });
if (kind === "auth401") await L.standin("/__mode", { mode: "auth401" });
if (kind === "auth403") await L.standin("/__mode", { mode: "auth403" });
ctl("start-api", "1"); await L.sleep(3000);
const b = await L.browser();
let near = [];
if (kind === "noroute") {
  // one customer lane answers 2009: pick the first customer of the default network by coordinate (read from the road matrix after solve)
}
const { id } = await L.makeSolved(acct.api, "transport-coal", "road", `RRT6 fail ${kind}`);
ev(`solved scenario ${id}`);
if (kind === "noroute") {
  const keys = L.psql("select pair_key from road_route_pending order by pair_key limit 1");
  const m = keys.match(/\|(-?[\d.]+),(-?[\d.]+)\|/);
  await L.standin("/__mode", { noRouteNear: [[Number(m[1]), Number(m[2])]] });
  ev(`2009 for lanes touching ${keys}`);
}
const page = await L.pageFor(b, acct.api, { width: 1440, height: 900 });
const toasts = [];
page.on("console", () => {});
await L.openMap(page, "transport-coal", id);
await L.expandDetails(page);
const sample = async () => {
  const ls = await L.lanes(page);
  const n = await L.noteInfo(page);
  const toast = await page.locator("[data-radix-toast-viewport] li, [role=status]:not(:empty)").count();
  return { shaped: ls.filter((l) => l.pts > 2).length, note: n.text, vis: n.visible, toast, dir: await dirCount(), st: stateRow() };
};
const dur = { "429": 200, quota: 75, auth401: 45, auth403: 45, noroute: 70, restart: 110 }[kind];
const t0 = Date.now();
let last = "";
let restarted = false;
while (Date.now() - t0 < dur * 1000) {
  const s = await sample();
  const line = JSON.stringify(s);
  if (line !== last) { ev(line); last = line; }
  if (kind === "429" && !restarted && s.st.includes("next=") && !s.st.endsWith("next=-")) {
    // pause is durable: restart the api inside the pause window and watch that nothing is sent until it ends
    const before = await dirCount();
    ev(`pause recorded (${s.st}); restarting api with dir=${before}`);
    await restartApi("1");
    restarted = true;
    ev(`api restarted; state ${stateRow()}`);
    await L.shot(page, `fail-429-during-pause`);
  }
  if (kind === "quota" && !restarted && s.dir >= 1 && !s.st.endsWith("next=-")) {
    const before = await dirCount();
    ev(`quota pause recorded (${s.st}); restarting api, dir=${before}`);
    await L.shot(page, `fail-quota-before-restart`);
    await restartApi("1");
    restarted = true;
    await L.sleep(30000);
    ev(`30 s after restart: directions=${await dirCount()} (was ${before}); state ${stateRow()}`);
  }
  if (kind === "restart" && !restarted && s.dir >= 6) {
    ev(`mid-run: restarting the api at dir=${s.dir}, pending=${L.pendingCount()}`);
    await restartApi("1"); restarted = true;
    ev(`api restarted; pending=${L.pendingCount()} cache=${L.psql("select count(*) from road_route_cache")} dir=${await dirCount()}`);
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByTestId("sidebar-output-output-map").click({ timeout: 15000 }).catch(() => {});
    await L.expandDetails(page).catch(() => {});
    ev(`page reloaded mid-fetch; pending=${L.pendingCount()}`);
  }
  await page.waitForTimeout(2500);
}
await L.shot(page, `fail-${kind}-final`);
out.endpoint = await L.roadRoutes(acct.api, id); delete out.endpoint.routes;
out.state = stateRow();
out.finalSample = await sample();
out.log = L.psql("select outcome||':'||count(*) from road_fetch_log where kind='directions' group by outcome").split("\n");
out.consoleErrors = page.errors;
fs.appendFileSync("/private/tmp/claude-501/rrt6/fail.jsonl", JSON.stringify(out) + "\n");
console.log(JSON.stringify(out, null, 1));
await b.close();
