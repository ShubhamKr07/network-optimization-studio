import { describe, it, expect } from "vitest";
import { warehouseStatusPresentation } from "@/components/workspace/map/statusPresentation";

describe("warehouseStatusPresentation", () => {
  it("maps active to Candidate/outline — NOT filled, active is Candidate", () => {
    expect(warehouseStatusPresentation.active).toEqual({ label: "Candidate", marker: "outline" });
  });

  it("maps forced_open to Force open/filled", () => {
    expect(warehouseStatusPresentation.forced_open).toEqual({ label: "Force open", marker: "filled" });
  });

  it("maps inactive to Excluded/dashed", () => {
    expect(warehouseStatusPresentation.inactive).toEqual({ label: "Excluded", marker: "dashed" });
  });

  it("is the only place the label vocabulary is declared — exactly the 3 stored statuses", () => {
    expect(Object.keys(warehouseStatusPresentation).sort()).toEqual(["active", "forced_open", "inactive"]);
  });
});
