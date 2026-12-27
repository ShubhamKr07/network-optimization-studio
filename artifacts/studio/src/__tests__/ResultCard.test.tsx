import { render, screen, fireEvent } from "@testing-library/react";
import { WatBotAskContext } from "@/components/workspace/watbot/AskChip";
import { describe, it, expect, vi } from "vitest";
import type { SolveResult } from "@workspace/api-client-react";
import { ResultCard, MetricLabel } from "@/components/workspace/ResultCard";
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
    expect(buildResultFacts("p-median-us", { ...chapter3P4Fixture, reused: true }, "mi").timeText).toBe("Reused saved result (originally 7.1 s)");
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
    expect(f.quality).toBe("No incumbent");
  });
});

describe("ResultCard", () => {
  const facts = buildResultFacts("p-median-us", chapter3P4Fixture, "mi");
  const renderCard = (onAsk = vi.fn()) =>
    render(
      <WatBotAskContext.Provider value={onAsk}>
      <ResultCard
        narrative={{ text: "Open Boston, MA." }}
        facts={facts}
        details={<span data-testid="the-bounds">Upper bound: 24.20 B</span>}
        askQuestion="Why these sites?"
      />
      </WatBotAskContext.Provider>,
    );

  it("renders the lead sentence, 'Proven optimal' and the objective text", () => {
    renderCard();
    expect(screen.getByTestId("output-map-narrative-summary")).toHaveTextContent("Open Boston, MA.");
    expect(screen.getByTestId("result-card-quality")).toHaveTextContent("Proven optimal");
    expect(screen.getByTestId("result-card-objective")).toHaveTextContent("24.20 B demand-mi");
    expect(screen.getByTestId("result-card-service")).toHaveTextContent("43% of demand within 200 mi");
  });

  it("keeps the bounds inside a collapsed 'Solver details'", () => {
    renderCard();
    const details = screen.getByTestId("solver-details") as HTMLDetailsElement;
    expect(details.open).toBe(false);
    expect(details).toContainElement(screen.getByTestId("the-bounds"));
    expect(screen.getByTestId("solver-details-toggle")).toHaveTextContent("Solver details");
  });

  it("MPR-10b F21: a short lead has no expand control; a long one is clamped to two lines until expanded", () => {
    renderCard();
    expect(screen.queryByTestId("result-card-expand")).not.toBeInTheDocument();
    const long = "Open Baltimore, MD, Dallas, TX and Los Angeles, CA. A typical unit ships about 383 miles from the warehouse to the customer.";
    render(<ResultCard narrative={{ text: long }} facts={facts} details={null} askQuestion="q" />);
    const lead = screen.getByText(long);
    expect(lead).toHaveClass("line-clamp-2");
    const toggle = screen.getByTestId("result-card-expand");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(lead).not.toHaveClass("line-clamp-2");
    expect(toggle).toHaveTextContent("Show less");
  });

  it("the chip asks the question it was given", () => {
    const onAsk = vi.fn();
    renderCard(onAsk);
    fireEvent.click(screen.getByTestId("button-ask-result"));
    expect(onAsk).toHaveBeenCalledWith("Why these sites?", expect.any(HTMLElement));
  });

  it("a term is a focusable button that carries its one-line definition", async () => {
    renderCard();
    const term = screen.getByTestId("term-proven-optimal");
    expect(term.tagName).toBe("BUTTON");
    term.focus();
    expect((await screen.findAllByText(/proved no better plan exists/i)).length).toBeGreaterThan(0);
  });

  it("without a narrative the facts still render; a non-optimal run shows its quality text instead of a check", () => {
    render(
      <ResultCard
        narrative={null}
        facts={{ ...facts, quality: "Gap 2.0%" }}
        details={null}
        askQuestion="q"
      />,
    );
    expect(screen.queryByTestId("output-map-narrative-summary")).not.toBeInTheDocument();
    expect(screen.getByTestId("result-card-quality")).toHaveTextContent("Gap 2.0%");
    expect(screen.queryByTestId("term-proven-optimal")).not.toBeInTheDocument();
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
