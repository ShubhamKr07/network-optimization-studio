import { describe, it, expect } from "vitest";
import { distanceMethodOf, DISTANCE_METHOD_LABELS } from "./distanceMethod";

describe("distanceMethodOf", () => {
  it("reads the inputs when there is no result yet, defaulting to Textbook", () => {
    expect(distanceMethodOf({ distanceMethod: "haversine" }, null)).toBe("haversine");
    expect(distanceMethodOf({}, undefined)).toBe("textbook");
    expect(distanceMethodOf(null, null)).toBe("textbook");
  });

  it("reads the result's stamp, not the inputs, once a result exists", () => {
    expect(distanceMethodOf({ distanceMethod: "textbook" }, { distanceMethod: "haversine" })).toBe("haversine");
    // inputs changed AFTER the solve: the label stays with the result
    expect(distanceMethodOf({ distanceMethod: "haversine" }, { distanceMethod: "textbook" })).toBe("textbook");
    // a pre-stamp result is Textbook whatever the inputs now say
    expect(distanceMethodOf({ distanceMethod: "haversine" }, { openWarehouseIds: [] })).toBe("textbook");
  });

  it("labels both methods", () => {
    expect(DISTANCE_METHOD_LABELS).toEqual({ textbook: "Textbook", haversine: "Haversine (straight-line)", road: "Road (truck routes)" });
  });
});
