import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ScenarioChip } from "@/components/workspace/ScenarioChip";

describe("ScenarioChip — Solving indicator (MPF-1, F10)", () => {
  it("is a button that reopens the progress overlay when a handler is given", () => {
    const onShowProgress = vi.fn();
    render(<ScenarioChip name="S" p={3} autosaveSlot={null} solving={{ seconds: 5 }} onShowProgress={onShowProgress} />);
    fireEvent.click(screen.getByRole("button", { name: "Show solve progress" }));
    expect(onShowProgress).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("scenario-chip-solving")).toHaveTextContent("Solving… 5 s");
  });
  it("stays a plain status span without a handler", () => {
    render(<ScenarioChip name="S" p={null} autosaveSlot={null} solving={{ seconds: 1 }} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Solving… 1 s");
  });
});
