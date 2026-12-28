import { cloneElement, type ReactElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { AllProviders } from "@/__tests__/helpers/renderWithExportProvider";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LaneCostsTab } from "@/components/workspace/tabs/LaneCostsTab";
import { UnitProvider, useDisplayUnit } from "@/contexts/UnitContext";
import { makeExportProviderValue } from "@/__tests__/helpers/renderWithExportProvider";
import { ExportProvider } from "@/contexts/ExportContext";
import { chooseInputDownload, chooseUpload, filterText } from "@/__tests__/helpers/inputTable";
import { pickEntity } from "@/__tests__/helpers/pickEntity";

// chen-bands-units, Task 12 — every render now needs a UnitProvider ancestor.
// Shadow `render` (RTL's `wrapper` option + a default `canonicalUnit="mi"`,
// transport-coal's real canonical unit) rather than touching every one of
// this file's bare `render(<LaneCostsTab .../>)` call sites individually.
// `cost` here IS a distance (transportLp.ts:18-25 — the objective is
// literally distance x flow; "cost" is chapter vocabulary only), so it gets
// the identical default-unit treatment as every sibling tab's distance
// field, not a lesser one.
function withDefaultUnit(ui: ReactElement): ReactElement {
  const existing = (ui.props as { canonicalUnit?: unknown }).canonicalUnit;
  return cloneElement(ui, { canonicalUnit: existing !== undefined ? existing : "mi" } as Record<string, unknown>);
}
// T14b — `exportOverrides` is optional and additive (defaults to
// AllProviders' {scenarioId: 1, unit: "mi"}) so every pre-existing call site
// is unaffected; only the two tests needing a non-default provider state
// (disabled-until-resolved, scenarioId=7 in the export URL) pass one.
function render(
  ui: ReactElement,
  options?: Parameters<typeof rtlRender>[1],
  exportOverrides?: Partial<import("@/contexts/ExportContext").ExportProviderValue>,
) {
  if (exportOverrides) {
    const Providers = ({ children }: { children: React.ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}><UnitProvider><ExportProvider value={makeExportProviderValue(exportOverrides)}>{children}</ExportProvider></UnitProvider></QueryClientProvider>
    );
    return rtlRender(withDefaultUnit(ui), { wrapper: Providers, ...options });
  }
  return rtlRender(withDefaultUnit(ui), { wrapper: AllProviders, ...options });
}

// Task 30 (B6.1 stage 4) — Lane costs grid tab: long-format
// `{fromId, toId, cost}` rows (transport-coal's laneCostOverrides), no fixed
// baseline to enumerate (mirrors DistancesTab.test.tsx's own reasoning
// exactly — same test shapes, field name/vocabulary aside).

const overrides = [
  { fromId: "MN01", toId: "ST001", cost: 120.5 },
  { fromId: "MN01", toId: "ST002", cost: 340 },
  { fromId: "MN02", toId: "ST001", cost: 88 },
];

const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;

function jsonResponse(body: unknown, contentType = "application/json") {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": contentType } });
}

function renderWithQueryClient(
  ui: React.ReactElement,
  exportOverrides?: Partial<import("@/contexts/ExportContext").ExportProviderValue>,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  // `withDefaultUnit` (invoked by the local `render` above) sees the
  // PROVIDER element here, not `<LaneCostsTab>` itself — call sites below
  // that use this helper set `canonicalUnit` explicitly.
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>, undefined, exportOverrides);
}

beforeEach(() => {
  fetchMock.mockReset();
  (global.URL.createObjectURL as unknown) = vi.fn(() => "blob:mock");
  (global.URL.revokeObjectURL as unknown) = vi.fn();
});

describe("LaneCostsTab — rendering", () => {
  it("renders the scenario's current laneCostOverrides rows", () => {
    render(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("row-lanecost-MN01-ST001")).toBeInTheDocument();
    expect(screen.getByTestId("row-lanecost-MN01-ST002")).toBeInTheDocument();
    expect(screen.getByTestId("row-lanecost-MN02-ST001")).toBeInTheDocument();
    // MUX-8: read-only plain text with a Source, never an input.
    const row = screen.getByTestId("row-lanecost-MN01-ST001");
    expect(row).toHaveTextContent("121");
    expect(row).toHaveTextContent("Imported override");
    expect(screen.queryByTestId("input-lanecost-MN01-ST001")).not.toBeInTheDocument();
  });

  it("shows an empty message and no add-row affordance when there are no overrides yet", () => {
    render(
      <LaneCostsTab
        laneCostOverrides={[]}
        mineIds={["MN01"]}
        stationIds={["ST001"]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("lanecosts-tab-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("button-add-lanecost-row")).not.toBeInTheDocument();
  });
});

// SCU-2.P4.6 (B2.2) — From/To are FilterMenu text controls, shown above 10
// rows: pad the three-row fixture with eight more MN03 rows.
const elevenOverrides = [
  ...overrides,
  ...Array.from({ length: 8 }, (_, i) => ({ fromId: "MN03", toId: `ST1${i}`, cost: 200 + i })),
];

describe("LaneCostsTab — from/to filters", () => {
  it("filters visible rows by the from-id filter text", () => {
    render(
      <LaneCostsTab
        laneCostOverrides={elevenOverrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
    );
    filterText("from", "MN02");
    expect(screen.queryByTestId("row-lanecost-MN01-ST001")).not.toBeInTheDocument();
    expect(screen.queryByTestId("row-lanecost-MN01-ST002")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-lanecost-MN02-ST001")).toBeInTheDocument();
  });

  it("filters visible rows by the to-id filter text", () => {
    render(
      <LaneCostsTab
        laneCostOverrides={elevenOverrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
    );
    filterText("to", "ST002");
    expect(screen.queryByTestId("row-lanecost-MN01-ST001")).not.toBeInTheDocument();
    expect(screen.getByTestId("row-lanecost-MN01-ST002")).toBeInTheDocument();
    expect(screen.queryByTestId("row-lanecost-MN02-ST001")).not.toBeInTheDocument();
  });
});

describe("LaneCostsTab — client-side reference validation (nice-to-have)", () => {
  it("shows an inline warning for a fromId that doesn't resolve against known mines", () => {
    const badOverrides = [{ fromId: "GHOST", toId: "ST001", cost: 100 }];
    render(
      <LaneCostsTab
        laneCostOverrides={badOverrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("warning-unknown-from-GHOST-ST001")).toBeInTheDocument();
  });

  it("shows an inline warning for a toId that doesn't resolve against known stations", () => {
    const badOverrides = [{ fromId: "MN01", toId: "GHOST", cost: 100 }];
    render(
      <LaneCostsTab
        laneCostOverrides={badOverrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("warning-unknown-to-MN01-GHOST")).toBeInTheDocument();
  });

  it("does not warn for a row whose ids both resolve", () => {
    render(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("warning-unknown-from-MN01-ST001")).not.toBeInTheDocument();
    expect(screen.queryByTestId("warning-unknown-to-MN01-ST001")).not.toBeInTheDocument();
  });
});

// Followup — displayCodeById: added-entity uids show their human-readable
// displayCode in the From/To columns; base ids (never present in the map)
// keep showing the raw id. The underlying stored row (and what onChange
// receives on edit) always stays keyed by the uid.
describe("LaneCostsTab — displayCodeById (Followup)", () => {
  it("renders an added entity's displayCode instead of its raw uid", () => {
    const uidOverrides = [{ fromId: "am-5678", toId: "ST001", cost: 55 }];
    render(
      <LaneCostsTab
        laneCostOverrides={uidOverrides}
        mineIds={["am-5678"]}
        stationIds={["ST001"]}
        onChange={vi.fn()}
        displayCodeById={{ "am-5678": "MN-CO-DENVER-01" }}
      />,
    );
    const row = screen.getByTestId("row-lanecost-am-5678-ST001");
    expect(row).toHaveTextContent("MN-CO-DENVER-01");
    expect(row).not.toHaveTextContent("am-5678");
  });

  it("falls back to the raw id for a base dataset id with no displayCode entry", () => {
    render(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
        displayCodeById={{ "am-5678": "MN-CO-DENVER-01" }}
      />,
    );
    expect(screen.getByTestId("row-lanecost-MN01-ST001")).toHaveTextContent("MN01");
  });

});

describe("LaneCostsTab — Upload/Download (mirrors DistancesTab's wiring)", () => {
  it("Upload/Download are disabled until a scenario is resolved", () => {
    // T14b — the export buttons' disabled state now comes from the
    // ExportProvider context (scenarioId: null -> "Loading…"), not this
    // component's own scenarioId prop; Import still reads the prop directly.
    render(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
      />,
      undefined,
      { scenarioId: null },
    );
    // SCU-2.P4 (B2.3/B2.4) — one Download ▾ trigger now carries the disabled state.
    expect(screen.getByTestId("button-download-lanecosts")).toBeDisabled();
    expect(screen.getByTestId("button-import-lanecosts")).toBeDisabled();
  });

  it("Download CSV triggers the export fetch scoped to entity=laneCosts&format=csv", async () => {
    fetchMock.mockResolvedValue(new Response("fromId,toId,cost\nMN01,ST001,120.5", { status: 200, headers: { "content-type": "text/csv" } }));
    renderWithQueryClient(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
        scenarioId={7}
        canonicalUnit="mi"
      />,
      { scenarioId: 7 },
    );

    chooseInputDownload("lanecosts", "csv");

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/scenarios/7/export");
    expect(String(url)).toContain("entity=laneCosts");
    expect(String(url)).toContain("format=csv");
  });

  it("Upload button opens ImportDialog scoped to entity=laneCosts", async () => {
    renderWithQueryClient(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
        scenarioId={7}
        canonicalUnit="mi"
      />,
    );

    expect(screen.queryByText("Import laneCosts")).not.toBeInTheDocument();
    chooseUpload("lanecosts", "csv");
    expect(screen.getByText("Import laneCosts")).toBeInTheDocument();
    expect(screen.getByTestId("input-import-file-laneCosts")).toBeInTheDocument();
  });

  it("a successful import apply calls onImportApplied with the updated scenario", async () => {
    const updatedScenario = { id: 7, name: "S", modelId: "transport-coal", inputs: {}, result: null, createdAt: "x", updatedAt: "x" };
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/import")) return jsonResponse({ errors: [], changes: [{ id: "MN01|ST001", line: 2, before: {}, after: {} }], warnings: [] });
      if (url.endsWith("/import/apply")) return jsonResponse({ applied: 1, errors: [], scenario: updatedScenario });
      throw new Error(`Unhandled fetch in test: ${url}`);
    });
    const onImportApplied = vi.fn();
    renderWithQueryClient(
      <LaneCostsTab
        laneCostOverrides={overrides}
        mineIds={["MN01", "MN02"]}
        stationIds={["ST001", "ST002"]}
        onChange={vi.fn()}
        scenarioId={7}
        onImportApplied={onImportApplied}
        canonicalUnit="mi"
      />,
    );

    chooseUpload("lanecosts", "csv");
    const file = new File(["fromId,toId,cost\nMN01,ST001,120.5"], "laneCosts.csv", { type: "text/csv" });
    await userEvent.upload(screen.getByTestId("input-import-file-laneCosts"), file);
    await waitFor(() => expect(screen.getByTestId("button-import-confirm")).toBeInTheDocument());

    await userEvent.click(screen.getByTestId("button-import-confirm"));

    await waitFor(() => expect(onImportApplied).toHaveBeenCalledWith(updatedScenario));
  });
});

// T11 (workspace-fixups-2, item 2/Codex P1) — `identityById` compatibility
// resolver + the `>10` UPGRADE rule. This table previously had NO location
// source at all (bare `displayCodeById?.[id] ?? id`).
describe("LaneCostsTab — T11 identityById upgrade (item 2)", () => {
  function buildRows(n: number) {
    return Array.from({ length: n }, (_, i) => ({
      fromId: `MN01`,
      toId: `ST${String(i + 1).padStart(3, "0")}`,
      cost: 100 + i,
    }));
  }

  it("no-regression: with identityById UNSET, a table stays bare-id, byte-unchanged", () => {
    const rows = buildRows(11);
    render(
      <LaneCostsTab
        laneCostOverrides={rows}
        mineIds={["MN01"]}
        stationIds={rows.map(r => r.toId)}
        onChange={vi.fn()}
      />,
    );
    const row = screen.getByTestId("row-lanecost-MN01-ST001");
    expect(row).toHaveTextContent("MN01");
    expect(row).toHaveTextContent("ST001");
  });

  it("upgrades to the stacked City/State + mono display-id cell once the unfiltered row count exceeds 10 AND identityById is provided", () => {
    const rows = buildRows(11);
    render(
      <LaneCostsTab
        laneCostOverrides={rows}
        mineIds={["MN01"]}
        stationIds={rows.map(r => r.toId)}
        onChange={vi.fn()}
        identityById={{
          MN01: { city: "Beckley", state: "WV", displayId: "MINE-A" },
          ST001: { city: "Norfolk", state: "VA", displayId: "STN-A" },
        }}
      />,
    );
    const row = screen.getByTestId("row-lanecost-MN01-ST001");
    expect(row).toHaveTextContent("Beckley, WV");
    expect(row).toHaveTextContent("MINE-A");
    expect(row).toHaveTextContent("Norfolk, VA");
    expect(row).toHaveTextContent("STN-A");
  });

  it("shows name + mono ID at 10 rows or fewer (DU-2.R1: no row-count gate)", () => {
    const rows = buildRows(10);
    render(
      <LaneCostsTab
        laneCostOverrides={rows}
        mineIds={["MN01"]}
        stationIds={rows.map(r => r.toId)}
        onChange={vi.fn()}
        identityById={{ MN01: { city: "Beckley", state: "WV", displayId: "MINE-A" } }}
      />,
    );
    const row = screen.getByTestId("row-lanecost-MN01-ST001");
    expect(row).toHaveTextContent("Beckley, WV");
    expect(row).toHaveTextContent("MINE-A");
  });
});

// chen-bands-units, Task 12 — the display-unit draft contract, exercised
// directly against this component's value cell and add-row field. This
// block also carries the SEMANTIC regression guard: `laneCostOverrides.cost`
// values ARE distances (transportLp.ts:18-25 — the objective is literally
// distance x flow; "cost" is chapter vocabulary only, not a monetary value),
// and they DO convert under the unit toggle exactly like every sibling
// tab's distance field. A future reader must not "fix" this back to a
// non-converting field on the reasonable-sounding but wrong grounds that
// "costs aren't distances" — this test pins that claim.
function ToggleUnitButton({ to }: { to: "auto" | "km" | "mi" }) {
  const { setPref } = useDisplayUnit();
  return (
    <button data-testid={`toggle-unit-${to}`} onClick={() => setPref(to)}>
      toggle {to}
    </button>
  );
}
function renderWithToggle(ui: React.ReactElement) {
  return rtlRender(
    <QueryClientProvider client={new QueryClient()}><UnitProvider><ExportProvider value={makeExportProviderValue()}>
      <ToggleUnitButton to="km" />
      <ToggleUnitButton to="mi" />
      <ToggleUnitButton to="auto" />
      {ui}
    </ExportProvider></UnitProvider></QueryClientProvider>,
  );
}

describe("LaneCostsTab — chen-bands-units Task 12: display-unit draft contract (cost IS a distance)", () => {
  afterEach(() => {
    window.localStorage.removeItem("nos:display-unit-pref");
  });

  it("PINS THE SEMANTIC CLAIM: laneCostOverrides.cost converts under the display unit — it is a distance, not a monetary value (transportLp.ts:18-25)", () => {
    const onChange = vi.fn();
    renderWithToggle(
      <LaneCostsTab
        laneCostOverrides={[{ fromId: "MN01", toId: "ST001", cost: 10 }]}
        mineIds={["MN01"]}
        stationIds={["ST001"]}
        onChange={onChange}
        canonicalUnit="km"
      />,
    );
    // `cost` is a distance: under a forced mi display a km-canonical 10 renders as 6.2 (formatDistance), not as a literal 10.
    fireEvent.click(screen.getByTestId("toggle-unit-mi"));
    expect(screen.getByTestId("row-lanecost-MN01-ST001")).toHaveTextContent("6.2");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("the Cost column header carries a unit suffix (it had none before this bundle)", () => {
    renderWithToggle(
      <LaneCostsTab
        laneCostOverrides={[{ fromId: "MN01", toId: "ST001", cost: 10 }]}
        mineIds={["MN01"]}
        stationIds={["ST001"]}
        onChange={vi.fn()}
        canonicalUnit="mi"
      />,
    );
    expect(screen.getByRole("columnheader", { name: /Cost \(mi\)/ })).toBeInTheDocument();
  });

});
