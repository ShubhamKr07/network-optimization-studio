import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { RunStatusStrip } from "@/components/workspace/RunStatusStrip";
import { NoResultsNotice } from "@/components/workspace/StaleOutputBanner";

// MQF-1 — the strip is absent without a reason; MUX-15 (N4) — a reason is said at most twice.
const blocked = { kind: "blocked" as const, text: "P can't exceed 1 candidate." };

describe("RunStatusStrip (N4)", () => {
  it("renders nothing without a reason (no empty gap under the header) and a row with one", () => {
    const { rerender, container } = render(<RunStatusStrip reason={blocked} />);
    expect(screen.getByTestId("run-optimizer-reason")).toBeInTheDocument();
    rerender(<RunStatusStrip reason={null} />);
    expect(container).toBeEmptyDOMElement();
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
