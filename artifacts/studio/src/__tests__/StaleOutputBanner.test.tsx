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
