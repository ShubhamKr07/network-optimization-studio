// RRT-6 / ROAD-6 QA stand-in for OpenRouteService. NOT a spec (no *.spec.ts suffix: Playwright never runs it).
// Hosted ORS must never be called from QA: point the api at this with ORS_BASE_URL=http://127.0.0.1:<port>.
//
//   node standin-ors.mjs <port>
//
// Serves
//   POST /v2/matrix/driving-hgv                    -> { distances } in miles (great-circle * 1.25)
//   POST /v2/directions/driving-hgv/geojson        -> GeoJSON FeatureCollection, a bent road-like LineString [lng, lat]
// Control (any HTTP client):
//   POST /__mode   { mode, limited?, failNext?, delayMs?, points?, noRouteNear?, matrixNullNear? }
//        retryAfter: seconds, sent as a Retry-After header on 429 responses (omitted when unset)
//        mode: ok | 429 | quota403 | auth401 | auth403 | noroute | 500
//        limited:true + failNext:N: apply `mode` to the next N Directions requests only, then answer ok (429 once, then recovery)
//        points: points per route (default 40); rough:true adds +-0.01 deg noise per point (worst-case storage run: points 3000)
//        noRouteNear: [[lat,lng],...]  a Directions request whose from OR to is within 0.01 deg answers 400 code 2009
//        matrixNullNear: [[lat,lng],...]  Matrix cells touching these points are null
//   GET  /__stats  -> { directions: [{t, from, to}], matrix: n }       POST /__reset
import http from "node:http";

const port = Number(process.argv[2] || 18999);
let cfg = { mode: "ok", failNext: 0, delayMs: 0, points: 40, noRouteNear: [], matrixNullNear: [] };
let directions = [];
let matrix = 0;

const near = (list, [lat, lng]) => list.some(([a, b]) => Math.abs(a - lat) < 0.01 && Math.abs(b - lng) < 0.01);
const rad = (d) => (d * Math.PI) / 180;
function miles([lng1, lat1], [lng2, lat2]) {
  const a = Math.sin(rad(lat2 - lat1) / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(a)) * 1.25;
}
// A quadratic bend (peak offset 9% of the span, perpendicular) plus a small deterministic wiggle: obviously not a straight line.
function route([lng1, lat1], [lng2, lat2], n, rough = false) {
  const dx = lng2 - lng1, dy = lat2 - lat1;
  const sign = ((Math.round(lat1 * 1000) + Math.round(lng2 * 1000)) & 1) ? 1 : -1;
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const bend = 4 * t * (1 - t) * 0.09 * sign;
    const wig = 0.0012 * Math.sin(t * 37) * Math.sqrt(dx * dx + dy * dy) + (rough ? 0.01 * (Math.sin(i * 12.9898 + dx * 78.233) * 43758.5453 % 1) : 0);
    out.push([lng1 + dx * t - dy * (bend + wig), lat1 + dy * t + dx * (bend + wig)]);
  }
  out[0] = [lng1, lat1];
  out[n - 1] = [lng2, lat2];
  return out;
}
const body = (req) => new Promise((res) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => res(s ? JSON.parse(s) : {})); });
const send = (res, code, json, headers = {}) => { res.writeHead(code, { "Content-Type": "application/json", ...headers }); res.end(JSON.stringify(json)); };

http.createServer(async (req, res) => {
  const url = req.url ?? "";
  try {
    if (url === "/__mode") { cfg = { ...cfg, ...(await body(req)) }; return send(res, 200, cfg); }
    if (url === "/__reset") { directions = []; matrix = 0; cfg = { mode: "ok", failNext: 0, delayMs: 0, points: 40, noRouteNear: [], matrixNullNear: [] }; return send(res, 200, {}); }
    if (url === "/__stats") return send(res, 200, { directions, matrix, cfg });
    if (req.method !== "POST") return send(res, 404, { error: "not found" });
    const b = await body(req);
    if (url === "/v2/matrix/driving-hgv") {
      matrix++;
      const locs = b.locations, src = b.sources.map(Number), dst = b.destinations.map(Number);
      return send(res, 200, { distances: src.map((i) => dst.map((j) => (near(cfg.matrixNullNear, [locs[i][1], locs[i][0]]) || near(cfg.matrixNullNear, [locs[j][1], locs[j][0]]) ? null : miles(locs[i], locs[j])))) });
    }
    if (url === "/v2/directions/driving-hgv/geojson") {
      const [from, to] = b.coordinates;
      directions.push({ t: Date.now(), from, to });
      if (cfg.delayMs) await new Promise((r) => setTimeout(r, cfg.delayMs));
      let mode = cfg.mode;
      if (cfg.limited) { if (cfg.failNext > 0) cfg.failNext--; else mode = "ok"; }   // `limited`: `mode` applies to the next failNext requests only
      if (near(cfg.noRouteNear, [from[1], from[0]]) || near(cfg.noRouteNear, [to[1], to[0]])) mode = "noroute";
      if (mode === "429") return send(res, 429, { error: "rate limit" }, cfg.retryAfter != null ? { "Retry-After": String(cfg.retryAfter) } : {});
      if (mode === "quota403") return send(res, 403, { error: { message: "Quota exceeded" } });
      if (mode === "auth401") return send(res, 401, { error: "unauthorised" });
      if (mode === "auth403") return send(res, 403, { error: "Access to this API has been disallowed" });
      if (mode === "500") return send(res, 500, { error: "boom" });
      if (mode === "noroute") return send(res, 400, { error: { code: 2009, message: "Route could not be found between locations" } });
      const coords = route(from, to, Math.max(2, cfg.points), !!cfg.rough);
      return send(res, 200, { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] });
    }
    return send(res, 404, { error: "not found" });
  } catch (e) { return send(res, 500, { error: String(e) }); }
}).listen(port, "127.0.0.1", () => console.log(`standin-ors on ${port}`));
