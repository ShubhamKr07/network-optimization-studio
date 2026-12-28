import { render, screen, fireEvent } from "@testing-library/react";
import { WatBotAskContext } from "@/components/workspace/watbot/AskChip";
import { describe, it, expect, vi } from "vitest";
import type { SolveResult } from "@workspace/api-client-react";
import { ObjectiveBox, ResultCard, SummaryBox, MetricLabel } from "@/components/workspace/ResultCard";
import { buildResultFacts } from "@/lib/resultNarrative";

// MPR-6 — the result card and its facts line. Objectives are the plan's pinned
// examples: Chapter 3 P=4 (24,199,449,769 demand-mi) and a Super Model solve.
const base = {
  status: "optimal" as const, runTimeSec: 7.12, quality: "Proven optimal",
  solutionStatus: "optimal" as const, terminationReason: "optimality_proven" as const, achievedGap: null,
  edges: [], details: {}, solverUsed: "CBC", infeasibilityReason: null,
};
const chapter3P4Fixture = {
  ...base, objective: 24199449769,
  metrics: { weightedAvgDistance: 382.9, bandCoverage: [{ band: 200, percent: 43.4 }, { band: 400, percent: 80 }] },
} as unknown as SolveResult;
const superP3Fixture = { ...base, objective: 191244369.6316, metrics: {} } as unknown as SolveResult;

describe("buildResultFacts", () => {
  it("distance-objective models read 'x.xx B demand-mi'", () => {
    expect(buildResultFacts("p-median-us", chapter3P4Fixture, "mi").objectiveText).toBe("24.20 B demand-mi");
  });

  it("money models read '$x.x M'", () => {
    expect(buildResultFacts("super-model", superP3Fixture, "mi").objectiveText).toBe("$191.2 M");
  });

  it("a distance objective converts to km, a money objective never does", () => {
    expect(buildResultFacts("p-median-us", chapter3P4Fixture, "km").objectiveText).toBe("38.95 B demand-km");
    expect(buildResultFacts("super-model", superP3Fixture, "km").objectiveText).toBe("$191.2 M");
  });

  it("smaller objectives fall back to grouped whole numbers, or 'x.x M' from a million", () => {
    expect(buildResultFacts("p-median-us", { ...chapter3P4Fixture, objective: 5_500_000 }, "mi").objectiveText).toBe("5.5 M demand-mi");
    expect(buildResultFacts("p-median-us", { ...chapter3P4Fixture, objective: 12345.6 }, "mi").objectiveText).toBe("12,346 demand-mi");
  });

  it("service is the first band's share in the display unit; null without bandCoverage", () => {
    expect(buildResultFacts("p-median-us", chapter3P4Fixture, "mi").serviceText).toBe("43% of demand within 200 mi");
    expect(buildResultFacts("p-median-us", chapter3P4Fixture, "km").serviceText).toBe("43% of demand within 322 km");
    expect(buildResultFacts("super-model", superP3Fixture, "mi").serviceText).toBeNull();
  });

  it("quality and time: 'Proven optimal' + solve time; a reused result never reads as a fresh run", () => {
    const f = buildResultFacts("p-median-us", chapter3P4Fixture, "mi");
    expect(f.quality).toBe("Proven optimal");
    expect(f.timeText).toBe("Solved in 7.1 s");
    expect(buildResultFacts("p-median-us", { ...chapter3P4Fixture, reused: true }, "mi").timeText).toBe("Same inputs as an earlier run: result reused (originally 7.1 s)");
  });

  it("an unresolved distance unit renders '—' for distance figures, never a guessed unit; money is unaffected", () => {
    const f = buildResultFacts("p-median-us", chapter3P4Fixture, null);
    expect(f.objectiveText).toBe("—");
    expect(f.serviceText).toBeNull();
    expect(buildResultFacts("super-model", superP3Fixture, null).objectiveText).toBe("$191.2 M");
  });

  it("a result with no incumbent shows no objective figure", () => {
    const f = buildResultFacts("p-median-us", { ...chapter3P4Fixture, solutionStatus: "infeasible", objective: 0 } as SolveResult, "mi");
    expect(f.objectiveText).toBe("");
    expect(f.serviceText).toBeNull();
    expect(f.quality).toBe("No plan found");
  });
});

describe("ObjectiveBox / SummaryBox / ResultCard", () => {
  const facts = buildResultFacts("p-median-us", chapter3P4Fixture, "mi");
  const renderBox = (onAsk = vi.fn(), f = facts) =>
    render(
      <WatBotAskContext.Provider value={onAsk}>
        <ObjectiveBox
          facts={f}
          metrics={<span data-testid="the-metric">Weighted avg distance: 382.9 mi</span>}
          details={<span data-testid="the-bounds">Upper bound: 24.20 B</span>}
          askQuestion="Why these sites?"
        />
      </WatBotAskContext.Provider>,
    );

  it("MMO-3: the objective and metrics sit in the bar; quality/service/time/details sit in the hidden Solver Details row", () => {
    renderBox();
    const row = screen.getByTestId("solver-details");
    expect(row).toHaveAttribute("hidden");
    for (const id of ["result-card-quality", "result-card-service", "result-card-time", "the-bounds"]) expect(row).toContainElement(screen.getByTestId(id));
    expect(row).not.toContainElement(screen.getByTestId("result-card-objective"));
    expect(row).not.toContainElement(screen.getByTestId("output-map-metrics"));
    expect(screen.getByTestId("result-card-objective")).toHaveTextContent("24.20 B demand-mi");
    expect(screen.getByTestId("output-map-metrics")).toContainElement(screen.getByTestId("the-metric"));
    expect(screen.getByTestId("result-card-quality")).toHaveTextContent("Proven optimal");
    expect(screen.getByTestId("result-card-service")).toHaveTextContent("43% of demand within 200 mi");
  });

  it("MMO-3: the Solver Details button toggles aria-expanded and the row", () => {
    renderBox();
    const toggle = screen.getByTestId("solver-details-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("solver-details")).not.toHaveAttribute("hidden");
  });

  it("MUX-4: one chevron collapses and expands the 13 px summary sentence", () => {
    render(<SummaryBox narrative={{ text: "Open Boston, MA." }} />);
    const lead = screen.getByTestId("output-map-narrative-summary");
    expect(lead).toHaveTextContent("Open Boston, MA.");
    expect(lead).toHaveClass("text-[13px]");
    const toggle = screen.getByTestId("result-card-summary-toggle");
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("output-map-narrative-summary")).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByTestId("output-map-narrative-summary")).toBeInTheDocument();
  });

  it("S-11 / D-21: a non-proven result keeps a warning in the bar, outside the Solver Details row; a proven one has none", () => {
    renderBox();
    expect(screen.queryByTestId("result-card-quality-warning")).not.toBeInTheDocument();
    renderBox(vi.fn(), { ...facts, quality: "Gap 2.0%" });
    const warn = screen.getByTestId("result-card-quality-warning");
    expect(warn).toHaveTextContent("Gap 2.0%");
    expect(warn.closest('[data-testid="solver-details"]')).toBeNull();
  });

  it("the chip asks the question it was given", () => {
    const onAsk = vi.fn();
    renderBox(onAsk);
    fireEvent.click(screen.getByTestId("button-ask-result"));
    expect(onAsk).toHaveBeenCalledWith("Why these sites?", expect.any(HTMLElement));
  });

  it("a term is a focusable button that carries its one-line definition", async () => {
    renderBox();
    const term = screen.getByTestId("term-proven-optimal");
    expect(term.tagName).toBe("BUTTON");
    term.focus();
    expect((await screen.findAllByText(/proved no better plan exists/i)).length).toBeGreaterThan(0);
  });

  it("a non-optimal run shows its quality text instead of a check", () => {
    renderBox(vi.fn(), { ...facts, quality: "Gap 2.0%" });
    expect(screen.getByTestId("result-card-quality")).toHaveTextContent("Gap 2.0%");
    expect(screen.queryByTestId("term-proven-optimal")).not.toBeInTheDocument();
  });

  it("the no-plan card carries the cause, the way back and no ask chip or warning", () => {
    const onChange = vi.fn();
    render(<ResultCard narrative={{ text: "No plan." }} facts={{ ...facts, quality: "No plan found", objectiveText: "" }} metrics={null} details={null} askQuestion="q" noPlan={{ cause: "P is 5.", onChangeSettings: onChange }} />);
    expect(screen.getByTestId("result-card-cause")).toHaveTextContent("P is 5.");
    expect(screen.getByTestId("output-map-narrative-summary")).toHaveTextContent("No plan.");
    fireEvent.click(screen.getByTestId("button-change-settings"));
    expect(onChange).toHaveBeenCalled();
    expect(screen.queryByTestId("button-ask-result")).not.toBeInTheDocument();
    expect(screen.queryByTestId("result-card-quality-warning")).not.toBeInTheDocument();
  });
});

describe("MetricLabel (F19)", () => {
  it("renders a Term for a defined label and plain text otherwise", () => {
    render(<><MetricLabel label="Quality" /><MetricLabel label="Open sites" /><MetricLabel label="Weighted avg. distance (mi)" /></>);
    expect(screen.getByTestId("term-quality")).toBeInTheDocument();
    expect(screen.getByText("Open sites").closest("button")).toBeNull();
    expect(screen.getByTestId("term-weighted-avg-distance")).toHaveTextContent("Weighted avg. distance (mi)");
  });
});
