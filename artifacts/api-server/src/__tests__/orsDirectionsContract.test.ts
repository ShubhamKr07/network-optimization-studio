// HAND-AUTHORED from the ORS Directions V2 documentation (not live-verified). RRT-V replaces these fixtures with a
// sanitized real response; until then they only pin the shapes the client claims to understand.
import { describe, it, expect } from "vitest";
import { fetchRoute } from "../services/orsDirections.js";

const doc = {
  type: "FeatureCollection", bbox: [-91.5, 41.5, -90.5, 42.5],
  features: [{ type: "Feature", properties: { summary: { distance: 1000, duration: 100 } }, geometry: { type: "LineString", coordinates: [[-90.5, 41.5, 180.2], [-91.0, 42.0, 175.0], [-91.5, 42.5, 170.9]] } }],
  metadata: { query: { profile: "driving-hgv" } },
};
const run = (res: Response) => fetchRoute({ apiKey: "k", from: { lat: 41.5, lng: -90.5 }, to: { lat: 42.5, lng: -91.5 }, fetchImpl: async () => res });
describe("documented Directions shapes", () => {
  it("a documented GeoJSON response (with elevation) is a shape", async () => {
    expect((await run(new Response(JSON.stringify(doc)))).kind).toBe("shape");
  });
  it.each([2004, 2009, 2010])("documented error code %i is no_route", async (code) => {
    expect(await run(new Response(JSON.stringify({ error: { code, message: "x" }, info: { engine: {} } }), { status: 400 }))).toEqual({ kind: "no_route" });
  });
});
