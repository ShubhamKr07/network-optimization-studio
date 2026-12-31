// RRT-6 item 11 (custom-entity network): max-coverage-us with added warehouses/customers, rough 3000-pt routes through the worker.
import * as L from "./road-qa-lib.mjs";
const main = await L.loginAs("main");
await L.standin("/__mode", { points: 3000, rough: true });
const { id } = await L.makeSolved(main.api, "max-coverage-us", "road", "RRT6 custom entities", {
  addedWarehouses: [{ id: "custom-wh-1", city: "Custom A", state: "ZZ", lat: 44.5, lng: -100.2, status: "forced_open" }, { id: "custom-wh-2", city: "Custom B", state: "ZZ", lat: 35.2, lng: -90.1, status: "active" }],
  addedCustomers: [{ id: "custom-c-1", city: "Cust X", state: "ZZ", lat: 45.1, lng: -99.0, demand: 5000000 }, { id: "custom-c-2", city: "Cust Y", state: "ZZ", lat: 34.0, lng: -89.0, demand: 4000000 }],
  p: 4,
});
await L.sleep(1500);
const first = await L.roadRoutes(main.api, id); delete first.routes;
const before = await L.psql("select count(*) from road_route_pending");
const ff = L.fastForward(20);   // 20 lanes stay for the real worker (rough 3000-pt routes)
for (let i = 0; i < 90 && L.pendingCount() > 0; i++) await L.sleep(1000);
const ep = await L.roadRoutes(main.api, id); delete ep.routes;
console.log(JSON.stringify({ id, first, pendingBefore: before, ff, end: ep, stats: L.psql("select count(*), pg_total_relation_size('road_route_cache'), avg(length(polyline))::int, max(length(polyline)) from road_route_cache"), realOnly: L.psql("select count(*), avg(length(polyline))::int, max(length(polyline)) from (select polyline from road_route_cache order by length(polyline) desc limit 20) x") }, null, 1));
await L.standin("/__mode", { points: 40, rough: false });
