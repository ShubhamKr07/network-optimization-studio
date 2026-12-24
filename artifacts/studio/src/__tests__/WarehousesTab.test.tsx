import { describe, it, expect, vi, beforeEach } from "vitest";
import { render as rtlRender, screen, fireEvent, waitFor } from "@testing-library/react";
import { AllProviders, ExportProviderTestWrapper, makeExportProviderValue } from "@/__tests__/helpers/renderWithExportProvider";
import { ExportProvider } from "@/contexts/ExportContext";
// SCN chen-bands-units, Task 14b — this tab's export control now calls
// useExport(), which throws without an ExportProvider (and it already needed
// UnitProvider). AllProviders composes both. Passed as RTL's `wrapper`
// OPTION, never a wrapping element: an element is dropped by `rerender`.
function render(
  ui: Parameters<typeof rtlRender>[0],
  options?: Parameters<typeof rtlRender>[1],
) {
  return rtlRender(ui, { wrapper: AllProviders, ...options });
}
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WarehousesTab } from "@/components/workspace/tabs/WarehousesTab";
import { chooseInputDownload, chooseUpload } from "@/__tests__/helpers/inputTable";

const warehouses = [
  { id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 },
  { id: "LA", city: "Los Angeles", state: "CA", lat: 34.05, lng: -118.24 },
];

// A1.3 — mock at the global.fetch level (this repo's established convention,
// see ImportDialog.test.tsx), not the generated hooks, so real React Query
// mutation/query state transitions are exercised for both the import
// preview->apply flow and the export download.
const fetchMock = vi.fn();
global.fetch = fetchMock as unknown as typeof fetch;

function jsonResponse(body: unknown, contentType = "application/json") {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": contentType } });
}

function renderWithQueryClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  fetchMock.mockReset();
  (global.URL.createObjectURL as unknown) = vi.fn(() => "blob:mock");
  (global.URL.revokeObjectURL as unknown) = vi.fn();
});

describe("WarehousesTab", () => {
  it("renders the real WarehouseTable with the dataset's warehouses (not a placeholder)", () => {
    render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.getByText("CHI")).toBeInTheDocument();
    expect(screen.getByText("Chicago, IL")).toBeInTheDocument(); // place cell: "City, ST" over the ID
    expect(screen.getByText("LA")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
  });

  it("MPR-2: the status control reads Candidate / Force open / Excluded, not the raw enum or the map's words", () => {
    render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.getAllByText("Candidate").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Force open").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Excluded").length).toBeGreaterThan(0);
    for (const old of ["Potential", "Fixed-Open", "Inactive", "Active", "Forced open"]) expect(screen.queryByText(old)).not.toBeInTheDocument();
  });

  it("calls onChange with an upserted override when a status button is clicked", () => {
    const onChange = vi.fn();
    render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={onChange} />);
    fireEvent.click(screen.getByTestId("button-wh-CHI-forced_open"));
    expect(onChange).toHaveBeenCalledWith([{ id: "CHI", status: "forced_open", capacity: undefined }]);
  });

  it("shows the Capacity column only when capacityMode is per_wh", () => {
    const { rerender } = render(
      <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />,
    );
    expect(screen.queryByText("Capacity")).not.toBeInTheDocument();
    rerender(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="per_wh" onChange={vi.fn()} />);
    expect(screen.getByText("Capacity")).toBeInTheDocument();
  });

  it("filters out mine-kind candidates (not a facility-location choice)", () => {
    const withMine = [...warehouses, { id: "MINE1", city: "Kalgoorlie", state: "WA", lat: -30.7, lng: 121.4, kind: "mine" as const }];
    render(<WarehousesTab warehouses={withMine} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.queryByText("MINE1")).not.toBeInTheDocument();
  });

  it("shows an empty state when the dataset has no warehouse candidates", () => {
    render(<WarehousesTab warehouses={[]} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.getByTestId("warehouses-tab-empty")).toBeInTheDocument();
  });

  // B6 (spec §8) — audit confirmation. JADE's manifest declares
  // `capacityModes: []` (uncapacitated warehouses) — Workspace.tsx passes
  // capacityMode="none" for it, same as this test's default arg.
  it("JADE-shaped call (capacityMode='none') shows no Capacity column and no '10,000,000' text anywhere", () => {
    render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.queryByText("Capacity")).not.toBeInTheDocument();
    expect(screen.queryByText(/10,000,000/)).not.toBeInTheDocument();
    expect(screen.queryAllByRole("spinbutton").length).toBe(0);
  });

  // B6 (JADE Ch.9 Workspace Bundle, spec §10) — opt-in FilterMenu. T8
  // (Workspace fixups 2, item 3) moved the actual `useTableFilters`/
  // FilterMenu mount from WarehouseTable.tsx up into this tab's own toolbar
  // row (see WarehouseTable.test.tsx's own note pointing here).
  describe("enableFilters (B6)", () => {
    const manyWarehouses = Array.from({ length: 12 }, (_, i) => ({
      id: `WH${i}`,
      city: `City${i}`,
      state: "IL",
      lat: 41 + i * 0.01,
      lng: -87 - i * 0.01,
    }));

    // SCU-2.P4.10 (spec B2.2) — the table's FilterMenu shows above 10 rows on
    // EVERY model; enableFilters now only reaches ImportDialog's preview grids.
    it("without enableFilters the FilterMenu still shows above 10 rows (B2.2: all models)", () => {
      render(<WarehousesTab warehouses={manyWarehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
      expect(screen.getByTestId("button-filter-menu-trigger")).toBeInTheDocument();
    });

    it("enableFilters=true with <=10 rows: FilterMenu stays hidden", () => {
      render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} enableFilters />);
      expect(screen.queryByTestId("button-filter-menu-trigger")).not.toBeInTheDocument();
    });

    it("enableFilters=true with >10 rows: FilterMenu is shown", () => {
      render(<WarehousesTab warehouses={manyWarehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} enableFilters />);
      expect(screen.getByTestId("button-filter-menu-trigger")).toBeInTheDocument();
    });

    it("filtering by ID (text) narrows the rendered base-table rows", async () => {
      render(<WarehousesTab warehouses={manyWarehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} enableFilters />);
      await userEvent.click(screen.getByTestId("button-filter-menu-trigger"));
      await userEvent.type(screen.getByTestId("input-filter-id"), "WH1");
      // "WH1" matches WH1, WH10, WH11 (substring match).
      expect(screen.getByText("City1, IL")).toBeInTheDocument();
      expect(screen.getByText("City10, IL")).toBeInTheDocument();
      expect(screen.getByText("City11, IL")).toBeInTheDocument();
      expect(screen.queryByText("City2, IL")).not.toBeInTheDocument();
    });
  });

  // T8 (Workspace fixups 2, item 3) — the FilterMenu must sit on the SAME
  // header row as the Import/Export toolbar (no orphaned second filter row
  // above the table). Applies only to JADE-enabled tabs (enableFilters);
  // non-JADE tabs render no FilterMenu at all — unchanged.
  describe("FilterMenu placement (T8, item 3)", () => {
    const manyWarehouses = Array.from({ length: 12 }, (_, i) => ({
      id: `WH${i}`,
      city: `City${i}`,
      state: "IL",
      lat: 41 + i * 0.01,
      lng: -87 - i * 0.01,
    }));

    it("JADE-enabled tab: the FilterMenu trigger is inside the SAME toolbar row as the Import/Export buttons", () => {
      render(<WarehousesTab warehouses={manyWarehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} enableFilters />);
      const toolbar = screen.getByTestId("warehouses-tab-toolbar");
      // Import/Export buttons live in the toolbar...
      expect(toolbar).toContainElement(screen.getByTestId("button-download-warehouses"));
      expect(toolbar).toContainElement(screen.getByTestId("button-import-warehouses"));
      // ...and so does the FilterMenu trigger — one row, not a separate one.
      expect(toolbar).toContainElement(screen.getByTestId("button-filter-menu-trigger"));
    });

    it("non-JADE tab (enableFilters omitted): the FilterMenu sits in the same toolbar row (B2.2)", () => {
      render(<WarehousesTab warehouses={manyWarehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
      expect(screen.getByTestId("warehouses-tab-toolbar")).toContainElement(screen.getByTestId("button-filter-menu-trigger"));
    });
  });
});

// T11 (Chapter 9 JADE) — JADE has no per-warehouse capacity concept
// (spec §5: capacityModes: [], "no warehouse capacity field — uncapacitated
// model"). Its Workspace.tsx call site (T15.5) will pass capacityMode="none"
// like every other uncapacitated model — this is already the existing
// capability-driven gate (capacityMode === "per_wh" — see the test above),
// so no code change is needed here; this test documents/locks that JADE
// gets the status select with NO capacity column for free, using JADE-shaped
// warehouse rows (with a zip, matching the JADE dataset).
describe("WarehousesTab — Chapter 9 JADE (T11, capability-driven, no code change needed)", () => {
  const jadeWarehouses = [
    { id: "wh-11", city: "Phoenix", state: "AZ", lat: 33.45, lng: -112.07, zip: "85001" },
    { id: "wh-14", city: "New York", state: "NY", lat: 40.71, lng: -74.0, zip: "10001" },
  ];

  it("renders the status select with NO Capacity column when capacityMode is none (JADE's only capacity mode)", () => {
    render(<WarehousesTab warehouses={jadeWarehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.queryByText("Capacity")).not.toBeInTheDocument();
    expect(screen.getAllByText("Candidate").length).toBeGreaterThan(0);
    expect(screen.getByTestId("button-wh-wh-11-forced_open")).toBeInTheDocument();
  });
});

describe("WarehousesTab — Upload/Download (A1.3)", () => {
  it("Upload/Download are disabled until a scenario is resolved", () => {
    // T14b — the export buttons' disabled state now comes from the
    // ExportProvider context (scenarioId: null -> "Loading…"), not this
    // component's own scenarioId prop; the Import button still reads the
    // prop directly (unconverted).
    rtlRender(
      <ExportProviderTestWrapper value={{ scenarioId: null }}>
        <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />
      </ExportProviderTestWrapper>,
    );
    // SCU-2.P4 (B2.3/B2.4) — one Download ▾ trigger now carries the disabled state.
    expect(screen.getByTestId("button-download-warehouses")).toBeDisabled();
    expect(screen.getByTestId("button-import-warehouses")).toBeDisabled();
  });

  it("Download CSV triggers the export fetch scoped to entity=warehouses&format=csv", async () => {
    fetchMock.mockResolvedValue(new Response("id,status\nCHI,active", { status: 200, headers: { "content-type": "text/csv" } }));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    rtlRender(
      <QueryClientProvider client={queryClient}>
        <ExportProviderTestWrapper value={{ scenarioId: 7 }}>
          <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} scenarioId={7} />
        </ExportProviderTestWrapper>
      </QueryClientProvider>,
    );

    chooseInputDownload("warehouses", "csv");

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/scenarios/7/export");
    expect(String(url)).toContain("entity=warehouses");
    expect(String(url)).toContain("format=csv");
  });

  it("Download JSON triggers the export fetch scoped to entity=warehouses&format=json", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ warehouses: [] }));
    renderWithQueryClient(
      <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} scenarioId={7} />,
    );

    chooseInputDownload("warehouses", "json");

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("entity=warehouses");
    expect(String(url)).toContain("format=json");
  });

  // Decision 1k's legacy latest->history transition, for an INPUT entity —
  // proven against a REAL rendered control across a real rerender, not a
  // fixed-value snapshot and not stubbed. Every render call (initial AND
  // rerender) explicitly includes the same <ExportProvider> ancestor at the
  // same tree position so React reconciles in place rather than remounting.
  it("a real control disables while browsing history (no inputs snapshot to export), then re-enables back at the latest/current inputs", () => {
    const { rerender } = rtlRender(
      <ExportProvider value={makeExportProviderValue()}>
        <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />
      </ExportProvider>,
    );
    // SCU-2.P4.10 (B2.4) — the Download ▾ trigger carries the disabled state.
    const csvButton = screen.getByTestId("button-download-warehouses");
    expect(csvButton).not.toBeDisabled();

    // Student steps the result-history stepper back to an older entry —
    // `solve_jobs.result` only stores the run's RESULT, never an inputs
    // snapshot, so an input-entity export here would silently emit the
    // scenario's CURRENT saved inputs rather than what's on screen
    // (decision 1k) — the control must disable while browsing.
    rerender(
      <ExportProvider value={makeExportProviderValue({ inputDisabledReason: "Input exports reflect the current saved scenario, not this historical entry." })}>
        <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />
      </ExportProvider>,
    );
    expect(csvButton).toBeDisabled();
    expect(csvButton).toHaveAttribute("title", "Input exports reflect the current saved scenario, not this historical entry.");

    // Student steps forward again to the latest/current inputs — re-enables.
    rerender(
      <ExportProvider value={makeExportProviderValue()}>
        <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />
      </ExportProvider>,
    );
    expect(csvButton).not.toBeDisabled();
  });

  it("Upload button opens ImportDialog scoped to entity=warehouses", async () => {
    renderWithQueryClient(
      <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} scenarioId={7} />,
    );

    expect(screen.queryByText("Import warehouses")).not.toBeInTheDocument();

    chooseUpload("warehouses", "csv");

    expect(screen.getByText("Import warehouses")).toBeInTheDocument();
    expect(screen.getByTestId("input-import-file-warehouses")).toBeInTheDocument();
  });

  it("a successful import apply calls onImportApplied with the updated scenario", async () => {
    const updatedScenario = { id: 7, name: "S", modelId: "p-median-us", inputs: {}, result: null, createdAt: "x", updatedAt: "x" };
    fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/import")) return jsonResponse({ errors: [], changes: [{ id: "CHI", line: 2, before: {}, after: {} }], warnings: [] });
      if (url.endsWith("/import/apply")) return jsonResponse({ applied: 1, errors: [], scenario: updatedScenario });
      throw new Error(`Unhandled fetch in test: ${url}`);
    });
    const onImportApplied = vi.fn();
    renderWithQueryClient(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        scenarioId={7}
        onImportApplied={onImportApplied}
      />,
    );

    chooseUpload("warehouses", "csv");
    const file = new File(["id,status\nCHI,active"], "warehouses.csv", { type: "text/csv" });
    await userEvent.upload(screen.getByTestId("input-import-file-warehouses"), file);
    await waitFor(() => expect(screen.getByTestId("button-import-confirm")).toBeInTheDocument());

    await userEvent.click(screen.getByTestId("button-import-confirm"));

    await waitFor(() => expect(onImportApplied).toHaveBeenCalledWith(updatedScenario));
  });
});

// B5.2 — add/delete row for scenario-local addedWarehouses (B1.1), plus
// inline precheck warning chips (B2.1's GET /scenarios/:id/precheck).
describe("WarehousesTab — add/delete added warehouses (B5.2)", () => {
  it("does not render an Added warehouses section when the added-entity capability isn't wired (matches how any model without addedWarehouses/addedRefineries wired renders this tab)", () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("added-warehouses-section")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-add-warehouse-row")).not.toBeInTheDocument();
  });

  it("shows an empty message when there are no added warehouses yet", () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    expect(screen.getByTestId("added-warehouses-empty")).toBeInTheDocument();
  });

  it("filling the add-row form and confirming calls onAddedWarehousesChange with the new entity appended, matching addedWarehouseSchema's shape (id is now a hidden T3 uid, not user-typed)", async () => {
    const onAddedWarehousesChange = vi.fn();
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Denver");
    await userEvent.type(screen.getByTestId("create-entity-state"), "CO");
    await userEvent.type(screen.getByTestId("create-entity-lat"), "39.74");
    await userEvent.type(screen.getByTestId("create-entity-lng"), "-104.99");
    await userEvent.click(screen.getByTestId("create-entity-submit"));

    // T9 — Denver/CO is a real gazetteer hit, so the blur off the State
    // field (triggered by userEvent.type's own focus-shift to the Lat
    // field) auto-fills a display code alongside lat/lng — the student's
    // manually-typed lat/lng below still win (see the "grid-mirror" describe
    // block for the dedicated auto-fill coverage). `id` is a T3 stable uid
    // (matches CreateEntityDialog's identity model) — asserted by shape,
    // not an exact string, since it's randomly generated.
    expect(onAddedWarehousesChange).toHaveBeenCalledTimes(1);
    const [added] = onAddedWarehousesChange.mock.calls[0][0];
    expect(added).toMatchObject({
      city: "Denver",
      state: "CO",
      lat: 39.74,
      lng: -104.99,
      status: "active",
      displayCode: "WH-CO-DENVER-01",
    });
    // SCU-2.P4.10 (B2.8) — the modal omits `capacity` when capacityMode has no
    // per-warehouse capacity (the map flow's convention); the inline form sent null.
    expect(added).not.toHaveProperty("capacity");
    expect(added.id).toMatch(/^aw-/);
  });

  it("rejects an add-row missing city or state, without calling onAddedWarehousesChange", async () => {
    const onAddedWarehousesChange = vi.fn();
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-lat"), "39.74");
    await userEvent.type(screen.getByTestId("create-entity-lng"), "-104.99");
    await userEvent.click(screen.getByTestId("create-entity-submit"));

    expect(onAddedWarehousesChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("create-entity-error")).toBeInTheDocument();
  });

  // T9 (team-lead decision) — since `id` is now a hidden uid, displayCode
  // is the collision-checked user-facing field (the old "ID" input's role).
  // nextDisplayCode's own auto-generation always avoids a collision by
  // incrementing the suffix, so this only fires when the student manually
  // overrides the auto-filled displayCode to match an existing one.
  it("rejects an add-row whose displayCode collides with an existing added warehouse's, without calling onAddedWarehousesChange", async () => {
    const onAddedWarehousesChange = vi.fn();
    const existing = [{ id: "aw-existing", city: "Somewhere", state: "TX", lat: 1, lng: 2, capacity: null, status: "active" as const, displayCode: "DUPE" }];
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={existing}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Chicago");
    await userEvent.type(screen.getByTestId("create-entity-state"), "IL");
    fireEvent.blur(screen.getByTestId("create-entity-state"));
    // Manually override the auto-filled displayCode to collide.
    await userEvent.clear(screen.getByTestId("create-entity-display-code"));
    await userEvent.type(screen.getByTestId("create-entity-display-code"), "DUPE");
    await userEvent.click(screen.getByTestId("create-entity-submit"));

    expect(onAddedWarehousesChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("create-entity-error")).toBeInTheDocument();
  });

  it("renders an added warehouse row with a delete button, and clicking it calls onDeleteWarehouse with its id", async () => {
    const onDeleteWarehouse = vi.fn();
    const added = [{ id: "NEWWH", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, capacity: null, status: "active" as const }];
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={added}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={onDeleteWarehouse}
      />,
    );

    expect(screen.getByTestId("row-added-warehouse-NEWWH")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-delete-added-warehouse-NEWWH"));
    expect(onDeleteWarehouse).toHaveBeenCalledWith("NEWWH");
  });

  it("base-dataset warehouse rows have NO delete affordance — only the status toggle", () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("button-delete-added-warehouse-CHI")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-delete-added-warehouse-LA")).not.toBeInTheDocument();
    // The only "delete"-shaped affordance anywhere is scoped to entities
    // actually present in addedWarehouses — none exist here.
    expect(screen.queryAllByTestId(/^button-delete-added-warehouse-/).length).toBe(0);
  });

  it("shows a precheck warning chip on an added warehouse with incomplete distance coverage", () => {
    const added = [{ id: "NEWWH", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, capacity: null, status: "active" as const }];
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={added}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
        precheckErrors={[{ code: "completeness", message: "NEWWH missing distances to 2 customers: C1, C2" }]}
      />,
    );
    expect(screen.getByTestId("warning-precheck-added-warehouse-NEWWH")).toHaveTextContent("2");
  });

  it("does not show a precheck warning chip on a complete added warehouse", () => {
    const added = [{ id: "NEWWH", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, capacity: null, status: "active" as const }];
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={added}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
        precheckErrors={[]}
      />,
    );
    expect(screen.queryByTestId("warning-precheck-added-warehouse-NEWWH")).not.toBeInTheDocument();
  });

  it("renders the Added warehouses table with separate City/State/Lat/Lng cells (no Zip column)", () => {
    const added = [{ id: "NEWWH", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, capacity: null, status: "active" as const }];
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={added}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    const row = screen.getByTestId("row-added-warehouse-NEWWH");
    expect(row).toHaveTextContent("Denver, CO");
    // Coordinates are optional columns: hidden until the Columns menu turns them on (spec §4.3).
    expect(row).not.toHaveTextContent("39.7400");
    fireEvent.click(screen.getByRole("button", { name: /Columns/ }));
    fireEvent.click(screen.getByLabelText("Latitude"));
    fireEvent.click(screen.getByLabelText("Longitude"));
    expect(row).toHaveTextContent("39.7400");
    expect(row).toHaveTextContent("-104.9900");
    expect(screen.queryByLabelText("ZIP")).not.toBeInTheDocument(); // no ZIP data, no ZIP option
  });
});

// T9 — grid-mirror: the add-row form auto-fills lat/lng + a display code
// from City+State (T2's gazetteer + T3's nextDisplayCode), mirroring
// CreateEntityDialog's (T7) map-click flow — but additively, alongside the
// existing required "ID" input (the real join key), not replacing it.
describe("WarehousesTab — add-row grid-mirror auto-fill (T9)", () => {
  it("blurring City+State (both non-empty, a gazetteer hit) auto-fills Lat/Lng and a display code", async () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Denver");
    await userEvent.type(screen.getByTestId("create-entity-state"), "CO");
    fireEvent.blur(screen.getByTestId("create-entity-state"));

    // SCU-2.P4.10 — the modal's lat/lng are text inputs (string values).
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("39.76185");
    expect(screen.getByTestId("create-entity-lng")).toHaveValue("-104.881105");
    expect(screen.getByTestId("create-entity-display-code")).toHaveValue("WH-CO-DENVER-01");
  });

  it("a manual edit to the auto-filled Lat cell sticks — a later City/State blur does not re-overwrite it", async () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Denver");
    await userEvent.type(screen.getByTestId("create-entity-state"), "CO");
    fireEvent.blur(screen.getByTestId("create-entity-state"));
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("39.76185");

    // Manual focus+edit ungreys the cell and stops future auto-fills.
    await userEvent.clear(screen.getByTestId("create-entity-lat"));
    await userEvent.type(screen.getByTestId("create-entity-lat"), "1.2345");
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("1.2345");

    // Re-triggering the City/State blur (e.g. a further edit to State) must
    // not clobber the student's manual lat value.
    fireEvent.blur(screen.getByTestId("create-entity-state"));
    expect(screen.getByTestId("create-entity-lat")).toHaveValue("1.2345");
  });

  // SCU-2.P4.10 (B2.8) — the modal always derives a display code from
  // City/State (the map flow's rule); a gazetteer miss only leaves lat/lng blank.
  it("a gazetteer miss (unknown city/state) leaves Lat/Lng blank for manual entry; the display code is still derived", async () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Nowheresville");
    await userEvent.type(screen.getByTestId("create-entity-state"), "ZZ");
    fireEvent.blur(screen.getByTestId("create-entity-state"));

    expect(screen.getByTestId("create-entity-lat")).toHaveValue("");
    expect(screen.getByTestId("create-entity-lng")).toHaveValue("");
    expect(screen.getByTestId("create-entity-display-code")).toHaveValue("WH-ZZ-NOWHERESVILLE-01");
  });
});

// A5.3 — two-echelon-gold-au reuses this exact component (WarehouseTable +
// toolbar) as its Refineries tab via the `entity` prop, rather than forking a
// new component — `dataset.warehouses` already carries the refinery
// candidates (the mine-kind row is filtered out above regardless of entity).
describe("WarehousesTab — entity=refineries reuse (A5.3)", () => {
  it("uses refineries-scoped testids and empty-state copy when entity=refineries", () => {
    render(<WarehousesTab warehouses={[]} overrides={[]} capacityMode="none" onChange={vi.fn()} entity="refineries" />);
    expect(screen.getByTestId("refineries-tab-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("warehouses-tab-empty")).not.toBeInTheDocument();
  });

  it("Download CSV is scoped to entity=refineries, not entity=warehouses", async () => {
    fetchMock.mockResolvedValue(new Response("id,status\nR1,active", { status: 200, headers: { "content-type": "text/csv" } }));
    renderWithQueryClient(
      <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} scenarioId={7} entity="refineries" />,
    );

    chooseInputDownload("refineries", "csv");

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("entity=refineries");
  });

  it("Upload button opens ImportDialog scoped to entity=refineries", async () => {
    renderWithQueryClient(
      <WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} scenarioId={7} entity="refineries" />,
    );
    expect(screen.queryByText("Import refineries")).not.toBeInTheDocument();
    chooseUpload("refineries", "csv");
    expect(screen.getByText("Import refineries")).toBeInTheDocument();
    expect(screen.getByTestId("input-import-file-refineries")).toBeInTheDocument();
  });

  // B6.2 — the Refineries tab now gains the SAME add/delete-row UX
  // p-median-us's Warehouses tab already has, since TwoEchelonInputs gained
  // its own addedRefineries field. Workspace.tsx binds this same
  // addedWarehouses/onAddedWarehousesChange/onDeleteWarehouse prop trio to
  // inputs.addedRefineries for this reuse — capacityMode stays "none" for
  // refineries (this model has no per-refinery capacity concept), so the
  // capacity column/input never renders regardless of entity.
  it("renders the Added refineries section with refinery-worded copy when onAddedWarehousesChange is wired for entity=refineries", () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        entity="refineries"
        addedWarehouses={[]}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={vi.fn()}
      />,
    );
    expect(screen.getByTestId("added-warehouses-section")).toBeInTheDocument();
    expect(screen.getByText("Added refineries")).toBeInTheDocument();
    expect(screen.getByTestId("button-add-warehouse-row")).toHaveTextContent("+ Add refinery");
  });

  it("adding a refinery row calls onAddedWarehousesChange with a status but no capacity field set (capacityMode=none)", async () => {
    const onAddedWarehousesChange = vi.fn();
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        entity="refineries"
        addedWarehouses={[]}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Kalgoorlie West");
    await userEvent.type(screen.getByTestId("create-entity-state"), "WA");
    await userEvent.type(screen.getByTestId("create-entity-lat"), "-30.8");
    await userEvent.type(screen.getByTestId("create-entity-lng"), "121.3");
    // No capacity input rendered at all under capacityMode="none".
    expect(screen.queryByTestId("create-entity-capacity")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("create-entity-submit"));

    // T9 — "Kalgoorlie West"/WA is a gazetteer miss (US-only gazetteer, this
    // is an Australian city) — no display code gets auto-assigned, and the
    // student's manually-typed lat/lng are left exactly as entered. `id` is
    // a T3 stable uid, asserted by shape rather than an exact string.
    expect(onAddedWarehousesChange).toHaveBeenCalledTimes(1);
    const [added] = onAddedWarehousesChange.mock.calls[0][0];
    expect(added).toMatchObject({
      city: "Kalgoorlie West",
      state: "WA",
      lat: -30.8,
      lng: 121.3,
      status: "active",
    });
    expect(added).not.toHaveProperty("capacity");
    expect(added.id).toMatch(/^aw-/);
    // SCU-2.P4.10 (B2.8) — always derived (refineries reuse the "wh" prefix, DD-7).
    expect(added.displayCode).toBe("WH-WA-KALGOORLIEWEST-01");
  });

  it("deleting an added refinery row calls onDeleteWarehouse with its id", async () => {
    const onDeleteWarehouse = vi.fn();
    const added = [{ id: "ref-new-1", city: "Kalgoorlie West", state: "WA", lat: -30.8, lng: 121.3, capacity: null, status: "active" as const }];
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        entity="refineries"
        addedWarehouses={added}
        onAddedWarehousesChange={vi.fn()}
        onDeleteWarehouse={onDeleteWarehouse}
      />,
    );
    expect(screen.getByTestId("row-added-warehouse-ref-new-1")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-delete-added-warehouse-ref-new-1"));
    expect(onDeleteWarehouse).toHaveBeenCalledWith("ref-new-1");
  });
});

// CLEANUP (Workspace fixups 2, item 1) — the Added Entities tab (and its
// the per-model add/base render flags are permanently gone; this tab always
// renders its base table + toolbar TOGETHER WITH its inline "+ Add …"
// add-section in the same tab (the permanent post-revert shape, spec §1).
describe("WarehousesTab — base table + inline add-section always render together (item 1)", () => {
  const addedWarehousesProps = {
    addedWarehouses: [],
    onAddedWarehousesChange: vi.fn(),
    onDeleteWarehouse: vi.fn(),
  };

  it("renders the base table + toolbar AND the inline added section together, with no flag", () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        scenarioId={7}
        {...addedWarehousesProps}
      />,
    );
    expect(screen.getByTestId("warehouses-tab")).toBeInTheDocument();
    expect(screen.getByTestId("warehouses-tab-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("button-download-warehouses")).toBeInTheDocument();
    expect(screen.getByTestId("button-import-warehouses")).toBeInTheDocument();
    expect(screen.getByText("CHI")).toBeInTheDocument();
    expect(screen.getByTestId("added-warehouses-section")).toBeInTheDocument();
    expect(screen.getByTestId("button-add-warehouse-row")).toBeInTheDocument();
  });

  it("clicking '+ Add warehouse' opens the add-row form alongside the still-visible base table", async () => {
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        {...addedWarehousesProps}
      />,
    );
    expect(screen.queryByTestId("create-entity-dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    expect(screen.getByTestId("create-entity-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("warehouses-tab")).toBeInTheDocument();
    expect(screen.getByText("CHI")).toBeInTheDocument();
  });
});

// Chen's Cosmetics (max-coverage-us) — a China dataset where every
// warehouse row has `state: ""`. `hasStateColumn` is gated on DATA PRESENCE
// by the caller (Workspace.tsx), not modelId — this component just respects
// the prop.
describe("WarehousesTab — hasStateColumn (Chen's Cosmetics, no state data)", () => {
  it("omitting hasStateColumn (default true) keeps the State column — unchanged behavior", () => {
    render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} />);
    expect(screen.getByText("Chicago, IL")).toBeInTheDocument(); // state is part of the place name
  });

  it("hasStateColumn=false drops the State column header and cells from the base table", () => {
    render(<WarehousesTab warehouses={warehouses} overrides={[]} capacityMode="none" onChange={vi.fn()} hasStateColumn={false} />);
    expect(screen.queryByText("Chicago, IL")).not.toBeInTheDocument();
    // City still renders, without its state.
    expect(screen.getByText("Chicago")).toBeInTheDocument();
  });

  it("hasStateColumn=false hides the State input in the add-row form and drops it from the Added table", async () => {
    const onAddedWarehousesChange = vi.fn();
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
        hasStateColumn={false}
      />,
    );
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    expect(screen.queryByTestId("create-entity-state")).not.toBeInTheDocument();
  });

  it("hasStateColumn=false: add-row succeeds with city+lat+lng only (no state), state stored as empty string", async () => {
    const onAddedWarehousesChange = vi.fn();
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
        hasStateColumn={false}
      />,
    );
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-city"), "Shanghai");
    await userEvent.type(screen.getByTestId("create-entity-lat"), "31.23");
    await userEvent.type(screen.getByTestId("create-entity-lng"), "121.47");
    await userEvent.click(screen.getByTestId("create-entity-submit"));

    expect(onAddedWarehousesChange).toHaveBeenCalledTimes(1);
    const [added] = onAddedWarehousesChange.mock.calls[0][0];
    expect(added).toMatchObject({ city: "Shanghai", state: "", lat: 31.23, lng: 121.47 });
  });

  it("hasStateColumn=false: leaving City blank still rejects the add-row (city-only requirement)", async () => {
    const onAddedWarehousesChange = vi.fn();
    render(
      <WarehousesTab
        warehouses={warehouses}
        overrides={[]}
        capacityMode="none"
        onChange={vi.fn()}
        addedWarehouses={[]}
        onAddedWarehousesChange={onAddedWarehousesChange}
        onDeleteWarehouse={vi.fn()}
        hasStateColumn={false}
      />,
    );
    await userEvent.click(screen.getByTestId("button-add-warehouse-row"));
    await userEvent.type(screen.getByTestId("create-entity-lat"), "31.23");
    await userEvent.type(screen.getByTestId("create-entity-lng"), "121.47");
    await userEvent.click(screen.getByTestId("create-entity-submit"));

    expect(onAddedWarehousesChange).not.toHaveBeenCalled();
    expect(screen.getByTestId("create-entity-error")).toHaveTextContent("City is required.");
  });
});
