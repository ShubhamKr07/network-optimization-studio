import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { StaleOutputBanner, NoResultsNotice, OlderRunBanner } from "@/components/workspace/StaleOutputBanner";

// MPR-5 (O3) — the banner sits above a still-viewable result; it no longer blanks the view.
describe("StaleOutputBanner", () => {
  it("is a status region carrying the last solve's P", () => {
    render(<StaleOutputBanner onRunOptimizer={vi.fn()} p={3} />);
    expect(screen.getByRole("status")).toHaveTextContent("Your inputs changed after this result. You're looking at the last solve (P 3).");
  });

  it("omits the P clause when the model has none", () => {
    render(<StaleOutputBanner onRunOptimizer={vi.fn()} />);
    expect(screen.getByRole("status")).not.toHaveTextContent("(P");
  });

  it("Run optimizer calls onRunOptimizer", async () => {
    const onRunOptimizer = vi.fn();
    render(<StaleOutputBanner onRunOptimizer={onRunOptimizer} />);
    await userEvent.click(screen.getByTestId("button-stale-banner-run-optimizer"));
    expect(onRunOptimizer).toHaveBeenCalledTimes(1);
  });
});

describe("NoResultsNotice", () => {
  it("offers Run optimizer", async () => {
    const onRunOptimizer = vi.fn();
    render(<NoResultsNotice onRunOptimizer={onRunOptimizer} />);
    await userEvent.click(screen.getByTestId("button-no-results-run-optimizer"));
    expect(onRunOptimizer).toHaveBeenCalledTimes(1);
  });
});

describe("OlderRunBanner", () => {
  it("names the run and jumps to the latest", async () => {
    const onGoLatest = vi.fn();
    render(<OlderRunBanner run={1} total={3} onGoLatest={onGoLatest} />);
    expect(screen.getByRole("status")).toHaveTextContent("You're viewing run 1 of 3. This is an earlier result for this scenario.");
    await userEvent.click(screen.getByTestId("button-go-latest-run"));
    expect(onGoLatest).toHaveBeenCalledTimes(1);
  });
});

describe("NoResultsNotice — disabled reason (MPF-1, F8)", () => {
  it("disables Run and says why", () => {
    render(<NoResultsNotice onRunOptimizer={vi.fn()} disabledReason="Solving… (started 4 s ago)" />);
    expect(screen.getByTestId("button-no-results-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("no-results-reason")).toHaveTextContent("Solving… (started 4 s ago)");
    // MUX-15 (N4): the strip is the visible home of the reason; this copy is for screen readers only.
    expect(screen.getByTestId("no-results-reason")).toHaveClass("sr-only");
  });
  it("without a reason the button is enabled and no reason renders", () => {
    render(<NoResultsNotice onRunOptimizer={vi.fn()} />);
    expect(screen.getByTestId("button-no-results-run-optimizer")).toBeEnabled();
    expect(screen.queryByTestId("no-results-reason")).toBeNull();
  });
});

describe("OlderRunBanner save-as-scenario (F16)", () => {
  it("renders Save this run as a new scenario, disabled when saveDisabled", async () => {
    const onSave = vi.fn();
    const { rerender } = render(<OlderRunBanner run={1} total={2} onGoLatest={vi.fn()} onSaveAsScenario={onSave} />);
    await userEvent.click(screen.getByTestId("button-save-as-scenario"));
    expect(onSave).toHaveBeenCalledTimes(1);
    rerender(<OlderRunBanner run={1} total={2} onGoLatest={vi.fn()} onSaveAsScenario={onSave} saveDisabled />);
    expect(screen.getByTestId("button-save-as-scenario")).toBeDisabled();
  });
  it("omits the button without a handler", () => {
    render(<OlderRunBanner run={1} total={2} onGoLatest={vi.fn()} />);
    expect(screen.queryByTestId("button-save-as-scenario")).toBeNull();
  });
});

