import { describe, it, expect } from "vitest";
import { encodePolyline, simplify } from "../services/roadPolyline.js";
describe("encodePolyline", () => {
  it("matches the Google reference vector", () =>
    expect(encodePolyline([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]])).toBe("_p~iF~ps|U_ulLnnqC_mqNvxq`@"));
});
describe("simplify", () => {
  const line = Array.from({ length: 5000 }, (_, i) => [i / 100, Math.sin(i / 50) * 0.01] as [number, number]);
  it("keeps both endpoints and honours the cap", () => {
    const s = simplify(line, 0.002, 600);
    expect(s[0]).toEqual(line[0]); expect(s.at(-1)).toEqual(line.at(-1)); expect(s.length).toBeLessThanOrEqual(600);
  });
  it("a straight line collapses to its endpoints", () => expect(simplify([[0, 0], [1, 1], [2, 2]], 0.002, 600)).toEqual([[0, 0], [2, 2]]));
  it("survives 60k points without recursion limits", () => {
    const big = Array.from({ length: 60_000 }, (_, i) => [i / 1000, Math.sin(i / 7) * 0.05] as [number, number]);
    expect(simplify(big, 0.002, 600).length).toBeLessThanOrEqual(600);
  });
});
