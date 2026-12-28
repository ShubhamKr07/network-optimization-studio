import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunStatusStrip } from "@/components/workspace/RunStatusStrip";
import { NoResultsNotice } from "@/components/workspace/StaleOutputBanner";

// MUX-15 (N4) — the strip holds its height with or without a reason, and says it at most twice.
const blocked = { kind: "blocked" as const, text: "P can't exceed 1 candidate." };

describe("RunStatusStrip (N4)", () => {
  it("reserves the same height with and without a reason (no layout shift)", () => {
    const { rerender } = render(<RunStatusStrip reason={blocked} />);
    const withReason = screen.getByTestId("run-optimizer-reason");
    expect(withReason.className).toContain("min-h-7");
    rerender(<RunStatusStrip reason={null} />);
    const without = screen.getByTestId("run-status-strip-spacer");
    expect(without.className).toContain("min-h-7");
    expect(without).toHaveAttribute("aria-hidden", "true");
    expect(screen.queryByTestId("run-optimizer-reason")).toBeNull();
  });

  it("history: the strip keeps its (screen-reader) text for the Run button but shows nothing the older-run banner already says", () => {
    render(<RunStatusStrip reason={{ kind: "history", text: "You're viewing an earlier run." }} />);
    const strip = screen.getByTestId("run-optimizer-reason");
    expect(strip).toHaveTextContent("You're viewing an earlier run.");
    expect(screen.getByText("You're viewing an earlier run.").className).toContain("sr-only");
  });

  it("a visible reason appears once in the strip and the no-results notice repeats it only for screen readers", () => {
    render(<><RunStatusStrip reason={blocked} /><NoResultsNotice onRunOptimizer={() => {}} disabledReason={blocked.text} /></>);
    const copies = screen.getAllByText(blocked.text);
    expect(copies).toHaveLength(2);
    expect(copies.filter(el => !el.className.includes("sr-only"))).toHaveLength(1);
  });
});
