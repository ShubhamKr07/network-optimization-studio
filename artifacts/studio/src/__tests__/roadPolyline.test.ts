import { describe, it, expect } from "vitest";
import { decodePolyline } from "@/lib/roadPolyline";

describe("decodePolyline", () => {
  it("decodes the Google reference string to its three golden points", () => {
    const pts = decodePolyline("_p~iF~ps|U_ulLnnqC_mqNvxq`@");
    const gold = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
    expect(pts).toHaveLength(3);
    pts.forEach((p, i) => { expect(p[0]).toBeCloseTo(gold[i]![0]!, 5); expect(p[1]).toBeCloseTo(gold[i]![1]!, 5); });
  });
  it("an empty string is no points", () => { expect(decodePolyline("")).toEqual([]); });
});
