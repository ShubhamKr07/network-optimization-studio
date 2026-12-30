import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { ScenarioChip } from "@/components/workspace/ScenarioChip";

describe("ScenarioChip ROAD-6b", () => {
  it("says Fetching road distances (no clock) before a job exists, Solving once there is one", () => {
    const { rerender } = render(<ScenarioChip name="S" p={3} autosaveSlot={null} solving={{ seconds: 1, fetching: true }} />);
    expect(screen.getByTestId("scenario-chip-solving")).toHaveTextContent("Fetching road distances…");
    expect(screen.getByTestId("scenario-chip-solving")).not.toHaveTextContent("Solving");
    rerender(<ScenarioChip name="S" p={3} autosaveSlot={null} solving={{ seconds: 1 }} />);
    expect(screen.getByTestId("scenario-chip-solving")).toHaveTextContent("Solving… 1 s");
  });
});
