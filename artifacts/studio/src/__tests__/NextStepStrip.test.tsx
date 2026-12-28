import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextStepStrip } from "@/components/workspace/NextStepStrip";

describe("NextStepStrip (MUX-16, F28)", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => vi.restoreAllMocks());

  it("reads the next step and dismisses; stays dismissed for that scenario but not another", () => {
    const view = render(<NextStepStrip scenarioId={7} supportsP />);
    expect(screen.getByTestId("next-step-strip")).toHaveTextContent("Next: set P on Optimization Parameters, then Run Optimizer.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("next-step-strip")).not.toBeInTheDocument();
    view.unmount();
    render(<NextStepStrip scenarioId={7} supportsP />);
    expect(screen.queryByTestId("next-step-strip")).not.toBeInTheDocument();
    view.unmount();
    render(<NextStepStrip scenarioId={8} supportsP />);
    expect(screen.getByTestId("next-step-strip")).toBeInTheDocument();
  });

  it("renders and dismisses without storage", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("denied"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("denied"); });
    render(<NextStepStrip scenarioId={9} supportsP />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("next-step-strip")).not.toBeInTheDocument();
  });

  it("does not mention P on a model without P", () => {
    render(<NextStepStrip scenarioId={10} supportsP={false} />);
    expect(screen.getByTestId("next-step-strip")).toHaveTextContent("Next: review the inputs, then Run Optimizer.");
    expect(screen.getByTestId("next-step-strip")).not.toHaveTextContent(/\bP\b/);
  });
});
