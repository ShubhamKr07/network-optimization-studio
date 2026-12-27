import { describe, it, expect } from "vitest";
import { orderStarters } from "@/lib/watbotStarters";

const TAB_IDS = ["input-map","products","plants","warehouses","customers","demand","distances","optimization-parameters","mines","stations","refineries","capability-matrix","output-map","cost-summary","open-warehouses","customer-assignments","flows","service-stats","plantProducts","transportCosts","deliveryCosts","laneCosts","compare"];
// p-median-us's real shape: three questions, two tagged.
const QS = [
  { id: "q1", text: "What is P?", tab: "optimization-parameters" },
  { id: "q2", text: "Why these sites?", tab: "output-map" },
  { id: "q3", text: "What is a facility-location model?", tab: null },
];

// A model with no authored output-map starter (6 of the 8 models): chapter starters only, never a generic one (MPF-10, D-2).
const QS_NO_MAP = [
  { id: "q1", text: "What is P?", tab: "optimization-parameters" },
  { id: "q3", text: "What is a facility-location model?", tab: null },
];

describe("orderStarters (MPF-5, F18)", () => {
  it("the Result map never gets a generated starter or view-generic marker when none is authored", () => {
    const out = orderStarters(QS_NO_MAP, "output-map", "Result map");
    expect(out.some(o => o.generic || o.id === "view:output-map")).toBe(false);
    expect(out.map(o => o.id)).toEqual(["q3", "q1"]);
    expect(orderStarters([], "output-map", "Result map")).toEqual([]);
  });
  it.each(TAB_IDS)("every view leads with a 'this view' starter (authored on the map): %s", tab => {
    const out = orderStarters(QS, tab, "Some view");
    expect(out[0].badge).toBe("this-view");
  });
  it("every generated generic starter carries the view-generic marker; authored ones never do", () => {
    for (const tab of TAB_IDS) {
      const out = orderStarters(QS, tab, "Some view");
      for (const o of out) expect(o.generic).toBe(o.id === `view:${tab}`);
    }
    expect(orderStarters(QS, "distances", "Distances")[0].generic).toBe(true);
    expect(orderStarters(QS, "output-map", "Result map").some(o => o.generic)).toBe(false);
  });
  it("a matching tagged question leads and no generic one is added", () => {
    const out = orderStarters(QS, "output-map", "Result map");
    expect(out.map(o => o.id)).toEqual(["q2", "q3", "q1"]);
    expect(out[0].badge).toBe("this-view");
  });
  it("questions tagged for ANOTHER view are demoted below untagged ones and badged", () => {
    const out = orderStarters(QS, "distances", "Distances");
    expect(out.map(o => o.badge)).toEqual(["this-view", null, "other-view", "other-view"]);
    expect(out[0].text).toBe("Explain what Distances shows and how I should read it.");
    expect(out[1].id).toBe("q3");
  });
  it("no active view: chapter order, no badges, no generic question", () => {
    expect(orderStarters(QS, null, null).map(o => o.id)).toEqual(["q1", "q2", "q3"]);
    expect(orderStarters(QS, null, null).every(o => o.badge === null && !o.generic)).toBe(true);
  });
  it("at most two matching starters lead", () => {
    const many = [1, 2, 3].map(i => ({ id: `m${i}`, text: `t${i}`, tab: "flows" }));
    expect(orderStarters(many, "flows", "Flows").filter(o => o.badge === "this-view")).toHaveLength(2);
  });
});
