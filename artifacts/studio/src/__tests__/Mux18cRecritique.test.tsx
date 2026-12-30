// MUX-18c — regression tests for the re-critique findings A1-A4, A9, B2.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement, ReactNode } from "react";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import { DistancesTab } from "@/components/workspace/tabs/DistancesTab";
import { JadeDistancesTab } from "@/components/workspace/tabs/JadeDistancesTab";
import { MapLegend } from "@/components/workspace/map/MapLegend";
import { UnitProvider } from "@/contexts/UnitContext";
import { TERMS } from "@/components/workspace/ResultCard";
import { SUPER_TABLE_TERMS } from "@/components/workspace/super/superTables";

const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;
beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ pairs: [], distanceUnit: "mi" }), { status: 200, headers: { "content-type": "application/json" } }));
});
function Providers({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><AllProviders>{children}</AllProviders></QueryClientProvider>;
}
const r = (ui: ReactElement) => render(ui, { wrapper: Providers });
const method = { distanceMethods: ["textbook", "haversine"] as const, distanceMethod: "textbook" as const, onDistanceMethodChange: vi.fn() };

describe("A1 distance method is labelled and its note points at the control", () => {
  it("ch3 Distances: visible 'Distance method' label, no 'above', says Haversine changes the solve", () => {
    r(<DistancesTab distanceOverrides={[]} warehouseIds={["A"]} customerIds={["X"]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method} />);
    expect(screen.getByTestId("distance-method-label")).toHaveTextContent("Distance method");
    const note = screen.getByTestId("distances-read-only-note").textContent!;
    expect(note).not.toMatch(/above/);
    expect(note).toMatch(/Haversine \(straight-line\) and Road \(truck routes\) distances change the solve and differ from the textbook answer/);
  });
});

describe("A2 JADE Distances carries the same read-only note", () => {
  it("renders distances-read-only-note", () => {
    r(<JadeDistancesTab distanceOverrides={[]} plantIds={["A"]} warehouseIds={["X"]} customerIds={[]} onChange={vi.fn()} canonicalUnit="mi" scenarioId={1} {...method} />);
    expect(screen.getByTestId("distances-read-only-note")).toHaveTextContent("This table is read only");
  });
});

describe("A3 the Source column term explains every value", () => {
  it("TERMS['Distance source'] names Textbook, Haversine and Imported override; both tabs use it", () => {
    for (const w of ["Textbook", "Haversine (straight-line)", "Road", "Imported override", "Entered override"]) expect(TERMS["Distance source"]).toContain(w);
    for (const f of ["DistancesTab", "JadeDistancesTab"]) {
      const s = readFileSync(resolve(__dirname, `../components/workspace/tabs/${f}.tsx`), "utf8");
      expect(s).toMatch(/header: HEADER\.source,\s*term: "Distance source"/);
    }
  });
});

describe("A4 Super Distances footnote is accurate for plant-warehouse rows", () => {
  it("the Distance definition names both lane types and the table still lists it", () => {
    expect(TERMS.Distance).toMatch(/plant and a warehouse/);
    expect(TERMS.Distance).toMatch(/warehouse and a customer/);
    expect(SUPER_TABLE_TERMS.distanceOverrides).toContain("Distance");
  });
});

describe("A9 legend lists Candidate only when a candidate marker exists", () => {
  it("hasCandidates=false drops the row; default keeps it", () => {
    expect(render(<UnitProvider><MapLegend variant="output" hasCandidates={false} /></UnitProvider>).queryByText("Candidate")).toBeNull();
    expect(render(<UnitProvider><MapLegend variant="output" /></UnitProvider>).getAllByText("Candidate").length).toBe(1);
  });
});

describe("B2 floating legend clears the attribution line", () => {
  it("anchors at bottom-5 (20 px), not bottom-4 (16 px)", () => {
    const { container } = render(<UnitProvider><MapLegend /></UnitProvider>);
    const cls = (container.querySelector('[data-testid="map-legend"]') as HTMLElement).className;
    expect(cls).toContain("bottom-5");
    expect(cls).not.toContain("bottom-4");
  });
});
