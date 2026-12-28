import { describe, expect, it, vi } from "vitest";
import { GAZETTEER } from "../gazetteer";
import { loadZipIndex, searchLocations } from "../zipIndex";

describe("searchLocations", () => {
  it("returns both Kansas Cities, each with its own state and coordinates", () => {
    const hits = searchLocations("kansas c", GAZETTEER, null);
    const kc = hits.filter((h) => h.city === "Kansas City");
    expect(kc.map((h) => h.state).sort()).toEqual(["KS", "MO"]);
    expect(new Set(kc.map((h) => `${h.lat},${h.lng}`)).size).toBe(2);
  });

  it("matches 'City, ST' prefixes and ignores an empty query", () => {
    expect(searchLocations("dallas, t", GAZETTEER, null).map((h) => h.label)).toEqual(["Dallas, TX"]);
    expect(searchLocations("  ", GAZETTEER, null)).toEqual([]);
  });

  it("resolves an exactly-five-digit ZIP from the loaded index, and [] for an unknown ZIP", async () => {
    const zips = await loadZipIndex();
    const [hit] = searchLocations("75201", GAZETTEER, zips);
    expect(hit).toMatchObject({ city: "Dallas", state: "TX" });
    expect(hit.lat).toBeCloseTo(32.8, 0);
    expect(searchLocations("00000", GAZETTEER, zips)).toEqual([]);
  });

  it("a ZIP query before the index loads returns nothing (no crash)", () => {
    expect(searchLocations("75201", GAZETTEER, null)).toEqual([]);
  });
});

describe("ZIP state comes from the prefix, never from a neighbouring state's city", () => {
  it("66101 is Kansas City, KS (its nearest centroid city is in MO)", async () => {
    const [hit] = searchLocations("66101", GAZETTEER, await loadZipIndex());
    expect(hit).toMatchObject({ city: "Kansas City", state: "KS" });
  });
  it("98660 is in WA (Vancouver), not OR, and 07030 is in NJ, not NY", async () => {
    const zips = await loadZipIndex();
    expect(searchLocations("98660", GAZETTEER, zips)[0].state).toBe("WA");
    expect(searchLocations("07030", GAZETTEER, zips)[0].state).toBe("NJ");
  });
  it("a state with no gazetteer city yields the state with an empty city", async () => {
    const [hit] = searchLocations("75201", [], await loadZipIndex());
    expect(hit).toMatchObject({ city: "", state: "TX" });
  });
});

describe("loadZipIndex failure", () => {
  it("does not cache a rejected import: the next call retries", async () => {
    vi.resetModules();
    let calls = 0;
    vi.doMock("../zip-us.json", () => {
      calls += 1;
      if (calls === 1) throw new Error("chunk load failed");
      return { default: { "75201": [32.8, -96.8] } };
    });
    const { loadZipIndex: load } = await import("../zipIndex");
    await expect(load()).rejects.toThrow();
    await expect(load()).resolves.toMatchObject({ "75201": [32.8, -96.8] });
    vi.doUnmock("../zip-us.json");
  });
});
