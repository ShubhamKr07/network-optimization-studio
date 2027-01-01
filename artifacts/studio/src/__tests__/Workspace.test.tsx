import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render as rtlRender, screen, fireEvent, act, waitFor, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import path from "node:path";
import { UnitProvider } from "@/contexts/UnitContext";

// chen-bands-units, Part D — components rendered inside this tree now read the
// display-unit preference via useDisplayUnit(), which throws without a
// provider. main.tsx already wraps the real app (T10); these tests render the
// component directly, so they need the same ancestor. RTL's `wrapper` option is
// used rather than a wrapping element so `rerender` keeps the provider too.
const render = (
  ui: Parameters<typeof rtlRender>[0],
  options?: Parameters<typeof rtlRender>[1],
) => rtlRender(ui, { wrapper: UnitProvider, ...options });


// ── Mock toast ────────────────────────────────────────────────────────────────
const { mockToast } = vi.hoisted(() => ({ mockToast: vi.fn() }));
vi.mock("@/hooks/use-toast", () => ({ toast: mockToast }));

// ── Mock wouter ───────────────────────────────────────────────────────────────
// `mockNavigate` is a single persistent fn (not a fresh vi.fn() per call) so
// tests can assert on call order/arguments — needed for the back-to-Landing
// navigation regression test below. `useSearch` is a real vi.fn() (not an
// inline arrow) so Bundle 6 T2's last-solved-default tests can override its
// return value per-test (e.g. no `?scenario=` at all).
const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));
vi.mock("wouter", () => ({
  useSearch: vi.fn(() => "?scenario=1"),
  useLocation: () => ["/chapter-3", mockNavigate],
}));

// ── Mock React Query ──────────────────────────────────────────────────────────
const mockQueryClient = { invalidateQueries: vi.fn(), setQueryData: vi.fn(), removeQueries: vi.fn(), fetchQuery: vi.fn() };
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: vi.fn(() => mockQueryClient),
}));

// ── Fixtures ───────────────────────────────────────────────────────────────────
const pmedianInputs = {
  p: 3,
  distanceBands: [200, 400, 800, 1600],
  capacityMode: "none",
  uniformCapacity: null,
  warehouseOverrides: [],
  customerOverrides: [],
  gap: 0,
  timeLimitSec: 120,
};

const scenario = {
  id: 1,
  name: "3 Warehouses",
  modelId: "p-median-us",
  inputs: pmedianInputs,
  result: null,
  stale: false,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const dataset = {
  // MPR-10c: P is bounded by the candidate count, so the shared fixture carries enough candidates for the P values these tests use.
  warehouses: [{ id: "CHI", city: "Chicago", state: "IL", lat: 41.88, lng: -87.62 }, ...Array.from({ length: 9 }, (_, i) => ({ id: `FILL${i}`, city: `Filler ${i}`, state: "IL", lat: 40 + i / 10, lng: -88 })) ],
  customers: [{ id: "C1", city: "New York", state: "NY", lat: 40.71, lng: -74.0, demand: 100 }],
};

const manyCandidates = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `CAND${i}`, city: `Candidate ${i}`, state: "IL", lat: 40, lng: -88 }));

const scenario2 = {
  id: 2,
  name: "Alt scenario",
  modelId: "p-median-us",
  inputs: pmedianInputs,
  result: null,
  stale: false,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

// ── Mock the generated API client hooks (mock at the generated-hooks level,
// per this repo's established convention — see Studio.test.tsx) ─────────────
const mockUpdateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockSolveScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCreateScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockCloneScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
const mockDeleteScenario = { mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false };
// WF-3 — stabilized (was a fresh object from a new `vi.fn(() => ({...}))`
// call on every render) so a test can configure `mutate`'s onError/onSuccess
// before rendering, the same way every other mutation mock here does.
const mockUpdateDistanceBands = { mutate: vi.fn(), isPending: false };
const mockUpdateInboundDistanceBands = { mutate: vi.fn(), isPending: false };

// DU-6.2 (D15) — debounce 0 so RTL waits with `waitFor` on real timers; the 1 s value is pinned in autosave.test.ts.
vi.mock("@/lib/autosave", async importOriginal => ({ ...(await importOriginal<typeof import("@/lib/autosave")>()), AUTOSAVE_DEBOUNCE_MS: 0 }));
vi.mock("@workspace/api-client-react", () => ({
  useGetCurrentAuthUser: vi.fn(() => ({ data: { user: null } })), // IPD1.11: WatBotPanel mounts CohortPrivacyBanner
  useListScenarios: vi.fn(() => ({ data: [scenario, scenario2] })),
  useGetScenario: vi.fn(() => ({ data: scenario })),
  useGetDataset: vi.fn(() => ({ data: dataset })),
  useUpdateScenario: vi.fn(() => mockUpdateScenario),
  // DU-6.2 — the autosave queue writes through the generated plain functions (default: echo the sent body).
  getScenario: vi.fn(),
  updateScenario: vi.fn(async (id: number, body: { inputs: unknown }) => ({ id, inputs: body.inputs })),
  updateDistanceBands: vi.fn(async (id: number, body: { distanceBands: number[] }) => ({ id, inputs: { distanceBands: body.distanceBands } })),
  updateInboundDistanceBands: vi.fn(async (id: number) => ({ id, inputs: {} })),
  // chen-bands-units, T14 - field-scoped distanceBands PATCH.
  useUpdateDistanceBands: vi.fn(() => mockUpdateDistanceBands),
  useUpdateInboundDistanceBands: vi.fn(() => mockUpdateInboundDistanceBands),
  useSolveScenario: vi.fn(() => mockSolveScenario),
  useFetchRoadDistances: vi.fn(() => ({ mutate: vi.fn(), reset: vi.fn(), isPending: false })),
  useCreateScenario: vi.fn(() => mockCreateScenario),
  useCloneScenario: vi.fn(() => mockCloneScenario),
  useDeleteScenario: vi.fn(() => mockDeleteScenario),
  useGetSolveJob: vi.fn(() => ({ data: undefined })),
  useGetWatBotStatus: vi.fn(() => ({ data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } })),
  useCreateWatBotConversation: vi.fn(() => ({ mutateAsync: vi.fn() })),
  useListWatBotConversations: vi.fn(() => ({ isLoading: false, data: [{ id: 3, modelId: "p-median-us", title: "Old chat", updatedAt: "2026-11-20T10:00:00Z" }] })),
  getWatBotConversation: vi.fn(),
  getGetWatBotStatusQueryKey: vi.fn(() => ["watbot-status"]),
  // T9 (B2.2-T7 mock gap) — DistancesTab now calls useGetReferenceDistances
  // unconditionally (Rules of Hooks); every test file that can render it
  // (any test opening the Distances tab) needs this mock, even though most
  // scenarios here have referenceCapable disabled and never actually fire it.
  useGetReferenceDistances: vi.fn(() => ({ data: undefined })),
  getGetReferenceDistancesQueryKey: vi.fn((id: string) => ["reference-distances", id]),
  // MUX-10 — the distance tabs read the method-driven table through this hook.
  useGetScenarioDistanceTable: vi.fn(() => ({ data: { pairs: [], missing: 0 } })),
  getGetScenarioDistanceTableQueryKey: vi.fn((id: number, params?: unknown) => ["distance-table", id, params]),
  // Task 11 — DeliveryCostsTab now calls useGetReferenceCosts unconditionally
  // (Rules of Hooks), mirroring useGetReferenceDistances's own mock above.
  useGetReferenceCosts: vi.fn(() => ({ data: undefined })),
  getGetReferenceCostsQueryKey: vi.fn((id: string) => ["reference-costs", id]),
  // C6.1, Task 4 — capabilities.outputGrids is now read by Workspace.tsx's
  // output-grid gating (activeModelManifest?.capabilities.outputGrids), so
  // every model this test file exercises needs a real capabilities object,
  // not just id/countryBounds. Values copied verbatim from each model's real
  // manifest.json (Task 1), not guessed.
  useListModels: vi.fn(() => ({
    data: [
      {
        id: "p-median-us",
        distanceUnit: "mi",
        countryBounds: { sw: [24, -125], ne: [50, -66] },
        // WF-5 — required[] copied verbatim from solvers/p-median-us/
        // manifest.json's own inputsSchema.required, not guessed. This is
        // what lets the "no notice while every required field is present"
        // test below actually reach missingRequiredInputs's VALUE filter
        // instead of returning [] before it, via the fails-closed branch
        // (`!Array.isArray(req)`) — every other model in this file still
        // carries no inputsSchema, so that branch stays covered too.
        inputsSchema: { required: ["p", "capacityMode", "distanceBands", "gap", "timeLimitSec"] },
        capabilities: {
          supportsP: true,
          capacityModes: ["none", "uniform", "per_wh"],
          demandEditable: true,
          outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
          // T9 (B2.2-T7 wiring) — matches solvers/p-median-us/manifest.json's
          // real capability exactly (the only model with this true).
          supportsReferenceDistances: true,
          distanceMethods: ["textbook", "haversine"],
        },
      },
      {
        id: "p-median-brazil",
        distanceUnit: "mi",
        countryBounds: { sw: [-30.04, -67.82], ne: [0.04, -34.86] },
        capabilities: {
          supportsP: true,
          capacityModes: ["uniform"],
          demandEditable: false,
          outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
        },
      },
      {
        id: "transport-coal",
        distanceUnit: "mi",
        countryBounds: { sw: [29.76, -122.42], ne: [47.61, -73.61] },
        capabilities: {
          supportsP: false,
          capacityModes: ["per_mine"],
          demandEditable: true,
          outputGrids: ["flows", "costSummary", "serviceStats"],
        },
      },
      {
        id: "two-echelon-gold-au",
        distanceUnit: "mi",
        countryBounds: { sw: [-38.5, 113.0], ne: [-16.0, 154.5] },
        capabilities: {
          supportsP: false,
          capacityModes: [],
          demandEditable: true,
          outputGrids: ["openWarehouses", "flows", "assignments", "costSummary", "serviceStats"],
        },
      },
      // C4.12/C4.13 — Chen's Cosmetics (Chapter 4, max-coverage-us), a km
      // coverage model with capacityMode "none" only. Capabilities copied
      // verbatim from solvers/max-coverage-us/manifest.json (C4.2) —
      // supportsFacilityStatus/supportsAddedCustomerExclusion/
      // supportsReferenceDistances added in C4.13 so the Input-Map/Distances
      // parity paths (added-customer status control, base reference column)
      // exercise their real capability gates.
      {
        id: "max-coverage-us",
        distanceUnit: "mi",
        countryBounds: { sw: [25.78, -123.11], ne: [47.67, -71.02] },
        capabilities: {
          supportsP: true,
          capacityModes: ["none"],
          demandEditable: true,
          supportsFacilityStatus: true,
          supportsAddedCustomerExclusion: true,
          supportsReferenceDistances: true,
          outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
        },
      },
      // Task 11 (Chapter 5) — delivery-teaching-us. Capabilities copied
      // verbatim from solvers/delivery-teaching-us/manifest.json: no
      // capacity modes, the Delivery Costs tab's own base matrix
      // (supportsReferenceCosts), no reference distances, no flows output
      // grid. ch5-edit-5 (§14) — demandEditable and supportsFacilityStatus
      // are both true now (customer demand/exclusion and warehouse status
      // are editable via their own Warehouses/Customers tabs); this fixture
      // previously had both false, silently testing the pre-§14 world
      // (found by audit, not the brief).
      {
        id: "delivery-teaching-us",
        distanceUnit: "mi",
        countryBounds: { sw: [24, -125], ne: [50, -66] },
        capabilities: {
          supportsP: true,
          capacityModes: [],
          demandEditable: true,
          outputGrids: ["openWarehouses", "assignments", "costSummary", "serviceStats"],
          supportsFacilityStatus: true,
          supportsReferenceDistances: false,
          supportsReferenceCosts: true,
          supportsAddedCustomerExclusion: false,
        },
      },
    ],
  })),
  // B5.2 — precheck query. Defaults to ok:true/no errors so every existing
  // test in this file (none of which care about precheck chips) is
  // unaffected; the dedicated "Workspace — precheck (B5.2)" describe block
  // below overrides this per-test.
  usePrecheckScenario: vi.fn(() => ({ data: { ok: true, errors: [] } })),
  getGetScenarioQueryKey: vi.fn((id: number) => ["scenarios", id]),
  getListScenariosQueryKey: vi.fn(() => ["scenarios"]),
  getGetSolveJobQueryKey: vi.fn((scenarioId: number, jobId: number) => ["solve-jobs", scenarioId, jobId]),
  getGetDatasetQueryKey: vi.fn(() => ["dataset"]),
  getPrecheckScenarioQueryKey: vi.fn((id: number) => ["precheck", id]),
}));

import { Workspace, defaultInputsForModel } from "@/pages/Workspace";
import { updateScenario as patchScenario, updateDistanceBands as patchBands, updateInboundDistanceBands as patchInbound } from "@workspace/api-client-react";
const mockPatchScenario = vi.mocked(patchScenario);
const mockPatchBands = vi.mocked(patchBands);
const mockPatchInbound = vi.mocked(patchInbound);
import { getScenario as fetchScenario, useGetSolveJob, useCreateWatBotConversation, useGetWatBotStatus, getWatBotConversation, useListScenarios, usePrecheckScenario, useGetReferenceCosts, useGetScenario, useListModels, useGetDataset, getGetScenarioQueryKey, getListScenariosQueryKey } from "@workspace/api-client-react";
import { useSearch } from "wouter";
import { pickEntity } from "@/__tests__/helpers/pickEntity";

const mockUseGetSolveJob = vi.mocked(useGetSolveJob);
const mockUseListModels = vi.mocked(useListModels);
const mockUseListScenarios = vi.mocked(useListScenarios);
const mockUsePrecheckScenario = vi.mocked(usePrecheckScenario);
const mockUseGetScenario = vi.mocked(useGetScenario);
const mockUseSearch = vi.mocked(useSearch);

// DU-6.2 — the arguments of the Nth autosave whole-input write, shaped like the old `useUpdateScenario.mutate`
// variables ({ scenarioId, data: { inputs } }) so existing payload assertions read unchanged.
async function autosavedArgs(n = 0) {
  await waitFor(() => expect(mockPatchScenario.mock.calls.length).toBeGreaterThan(n));
  const [scenarioId, data] = mockPatchScenario.mock.calls[n];
  return { scenarioId, data };
}

function renderWorkspace() {
  return render(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
}

beforeEach(() => {
  vi.clearAllMocks();
  // `vi.clearAllMocks()` clears call history but NOT a previously-set
  // `mockImplementation` (see the existing "mockReset() guards against a
  // leftover mockImplementation" note on the Solve-dialog tests below) — a
  // mutate mock's onSuccess/onError implementation set by one test can leak
  // into a later test that never calls onError/onSuccess, causing an
  // unrelated later test (e.g. rename's) to crash if the leaked
  // implementation invokes a callback the later call site never passed.
  // Full `mockReset()` on every mutate fn, every test, closes that off file-wide.
  mockUpdateScenario.mutate.mockReset();
  mockSolveScenario.mutate.mockReset();
  mockCreateScenario.mutate.mockReset();
  mockCloneScenario.mutate.mockReset();
  mockDeleteScenario.mutate.mockReset();
  mockUpdateDistanceBands.mutate.mockReset();
  mockUpdateScenario.isPending = false;
  mockSolveScenario.isPending = false;
  mockCreateScenario.isPending = false;
  mockCloneScenario.isPending = false;
  mockDeleteScenario.isPending = false;
  mockUpdateDistanceBands.isPending = false;
  // DU-6.2 — the autosave queue's writers: echo the sent body as the persisted row (the server's response).
  mockPatchScenario.mockReset().mockImplementation(async (id, body) => ({ ...scenario, id, inputs: { ...(body.inputs as object) } }) as never);
  mockPatchBands.mockReset().mockImplementation(async (id, body) => ({ ...scenario, id, inputs: { ...scenario.inputs, distanceBands: body.distanceBands } }) as never);
  mockPatchInbound.mockReset().mockImplementation(async (id) => ({ ...scenario, id }) as never);
  mockQueryClient.invalidateQueries.mockReset();
  mockQueryClient.setQueryData.mockReset();
  mockQueryClient.removeQueries.mockReset();
  mockQueryClient.fetchQuery.mockReset().mockResolvedValue({ ok: true, errors: [] });
  mockUseGetSolveJob.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetSolveJob>);
  mockUseListScenarios.mockReturnValue({ data: [scenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
  mockUsePrecheckScenario.mockReturnValue({ data: { ok: true, errors: [] } } as unknown as ReturnType<typeof usePrecheckScenario>);
  mockUseGetScenario.mockReturnValue({ data: scenario } as unknown as ReturnType<typeof useGetScenario>);
  mockUseSearch.mockReturnValue("?scenario=1");
});

// MPR-5 — a sidebar row's Rename / Duplicate / Delete live in its "⋯" menu .
async function rowAction(action: "rename" | "clone" | "delete", id: number) {
  await userEvent.click(screen.getByTestId(`button-scenario-menu-${id}`));
  await userEvent.click(screen.getByTestId(`button-${action}-scenario-${id}`));
}

describe("Workspace — WatBot panel toggle", () => {
  it("button-watbot opens and closes the docked panel", () => {
    renderWorkspace();
    const btn = screen.getByTestId("button-watbot");
    // MUX-3: icon-only launcher on the map (the glyph is decorative); the button's name stays "WatBot".
    expect(btn).toHaveTextContent("");
    expect(screen.getByRole("button", { name: "WatBot" })).toBe(btn);
    expect(screen.queryByTestId("watbot-panel")).toBeNull();
    fireEvent.click(btn);
    expect(screen.getByTestId("watbot-panel")).toBeInTheDocument();
    expect(btn).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(btn);
    expect(screen.queryByTestId("watbot-panel")).toBeNull();
  });
});

describe("Workspace — WatBot context and error copy", () => {
  const askBody = async (removeChip: boolean) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: done\ndata: {"messageId":1}\n\n')); c.close(); } }), { status: 200 }));
    global.fetch = fetchMock;
    vi.mocked(useCreateWatBotConversation).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 7 }) } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-watbot"));
    if (removeChip) fireEvent.click(screen.getByRole("button", { name: "Remove context" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Ask WatBot" }), { target: { value: "Why?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    return JSON.parse((fetchMock.mock.calls[0]![1] as RequestInit).body as string);
  };
  afterEach(() => { vi.mocked(useCreateWatBotConversation).mockReturnValue({ mutateAsync: vi.fn() } as never); });

  it("sends {tab, scenarioId} with the chip on, and context:null once the chip is removed", async () => {
    const on = await askBody(false);
    expect(on.context).toEqual({ tab: expect.any(String), scenarioId: scenario.id });
    cleanup();
    expect((await askBody(true)).context).toBeNull();
  });

  const askAndFail = async (error: string, status = 429, onFetch?: () => void) => {
    global.fetch = vi.fn(async () => { onFetch?.(); return new Response(JSON.stringify({ error }), { status }); });
    vi.mocked(useCreateWatBotConversation).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 7 }) } as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-watbot"));
    fireEvent.change(screen.getByRole("textbox", { name: "Ask WatBot" }), { target: { value: "Why?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));
  };

  it.each([
    ["watbot_project_limit", "WatBot has reached its monthly limit. It will be back next month."],
    ["watbot_student_limit", "You've reached your question limit for now. Try again later."],
    ["watbot_unavailable", "WatBot is unavailable right now. Your conversation is saved."],
    ["watbot_refused", "I can't help with that one."],
    ["watbot_failed", "Something went wrong. Try again."],
    ["watbot_busy", "WatBot is still answering your last question."],
    ["Not found", "Something went wrong. Try again."],
  ])("error %s shows its own copy", async (code, copy) => {
    await askAndFail(code, code === "Not found" ? 404 : 429);
    expect(await screen.findByTestId("watbot-error")).toHaveTextContent(copy);
  });

  it("suppresses the alert when the panel Notice already covers the state", async () => {
    // Status is healthy when the student asks, and has refetched to "limit reached" by the time the error lands.
    let flipped = false;
    const ok = { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false };
    vi.mocked(useGetWatBotStatus).mockImplementation((() => ({ data: flipped ? { ...ok, studentRemaining: 0 } : ok })) as never);
    try {
      await askAndFail("watbot_student_limit", 429, () => { flipped = true; });
      expect(await screen.findByText(/You've asked 50 questions/)).toBeInTheDocument();
      expect(screen.queryByTestId("watbot-error")).toBeNull();
    } finally {
      vi.mocked(useGetWatBotStatus).mockImplementation((() => ({ data: ok })) as never);
    }
  });

  it("a slow history pick that resolves after a new ask does not load over it", async () => {
    global.fetch = vi.fn().mockResolvedValue(new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: done\ndata: {"messageId":1}\n\n')); c.close(); } }), { status: 200 }));
    vi.mocked(useCreateWatBotConversation).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 7 }) } as never);
    let resolve!: (v: unknown) => void;
    vi.mocked(getWatBotConversation).mockReturnValue(new Promise((r) => { resolve = r; }) as never);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-watbot"));
    fireEvent.click(screen.getByRole("button", { name: "Conversation history" }));
    fireEvent.click(screen.getByRole("button", { name: /Old chat/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Ask WatBot" }), { target: { value: "Fresh question" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));
    expect(await screen.findByText("Fresh question")).toBeInTheDocument();
    await act(async () => { resolve({ messages: [{ role: "tutor", id: 5, blocks: [{ text: "Stale loaded answer", citations: [] }] }] }); });
    expect(screen.queryByText("Stale loaded answer")).toBeNull();
    expect(screen.getByText("Fresh question")).toBeInTheDocument();
  });
});

describe("Workspace — WatBot focus", () => {
  it("opening moves focus into the panel; closing returns it to button-watbot", () => {
    renderWorkspace();
    const btn = screen.getByTestId("button-watbot");
    fireEvent.click(btn);
    expect(screen.getByTestId("watbot-panel")).toContainElement(document.activeElement as HTMLElement);
    expect(btn).not.toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Close WatBot panel" }));
    expect(screen.queryByTestId("watbot-panel")).toBeNull();
    expect(btn).toHaveFocus();
  });
});

describe("Workspace — Added Entities removed (workspace-fixups-2 item 1, review Minor-2)", () => {
  it("no model exposes an 'Added Entities' sidebar entry (the tab was removed; add is inline in each base tab)", () => {
    renderWorkspace();
    // The Warehouses base tab still exists (add-section is now inline there)...
    expect(screen.getByTestId("sidebar-input-warehouses")).toBeInTheDocument();
    // ...but there is no separate Added Entities sidebar entry.
    expect(screen.queryByTestId("sidebar-input-added-entities")).not.toBeInTheDocument();
  });
});

describe("Workspace — Warehouses tab", () => {
  it("opening the Warehouses sidebar entry renders the real WarehouseTable with the scenario's warehouse data, not a placeholder", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(screen.getByText("CHI")).toBeInTheDocument();
    expect(screen.getByText("Chicago, IL")).toBeInTheDocument(); // place cell: "City, ST" over the ID
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
  });

  it("applies DD-6's label mapping in the Workspace tab", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    // MPR-2: the table's words are Candidate / Force open / Excluded (the map keeps its own legend words).
    expect(screen.getAllByText("Candidate").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Force open").length).toBeGreaterThan(0);
  });

  it("opening the tab writes nothing and shows no Save and no autosave indicator", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(screen.queryByTestId("autosave-status")).not.toBeInTheDocument();
    expect(mockPatchScenario).not.toHaveBeenCalled();
  });

  it("an edit saves itself through the whole-input PATCH (DU-6.2): there is no Save button", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    fireEvent.click(screen.getByTestId("button-wh-CHI-forced_open"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [id, body] = mockPatchScenario.mock.calls[0];
    expect(id).toBe(1);
    expect(body).toEqual({
      inputs: expect.objectContaining({
        warehouseOverrides: [{ id: "CHI", status: "forced_open", capacity: undefined }],
      }),
    });
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    expect(screen.getByTestId("autosave-status")).toHaveTextContent("Saved");
  });
});

describe("Workspace — Customers tab", () => {
  it("opening the Customers sidebar entry renders the real CustomerTable with the scenario's customer data, not a placeholder", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    expect(screen.getByText("C1")).toBeInTheDocument();
    expect(screen.getByText("New York, NY")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
  });

  it("an edit saves itself through the whole-input PATCH (DU-6.2)", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    fireEvent.change(screen.getByTestId("input-customer-demand-C1"), { target: { value: "250" } });

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [id, body] = mockPatchScenario.mock.calls[0];
    expect(id).toBe(1);
    expect(body).toEqual({
      inputs: expect.objectContaining({
        customerOverrides: [{ id: "C1", status: "active", demand: 250 }],
      }),
    });
  });
});

describe("Workspace — placeholder tabs", () => {
  // Every p-median-us input tab is now real content (Customers, Warehouses,
  // Distances, Optimization Parameters) — the standalone "Demand" entry that
  // used to be this test's placeholder example was removed as dead
  // scaffolding (real demand editing already lives inline in the
  // Customers/Stations tabs via CustomerOverride.demand/StationOverride.demand).
  // T5 (Bundle 2, Step 2b) — p-median-brazil's Warehouses/Customers/Distances
  // tabs are now ALSO real content, so this test's own example moved to
  // transport-coal's Input Map tab; T6 moved it on again to
  // two-echelon-gold-au's Input Map (the last "legacy" pin-drop model); T7
  // (Bundle 2) gave two-echelon-gold-au its own full-v2 editor too, closing
  // the last gap — every INPUT tab, on every model, now has a real Save
  // affordance somewhere. Retargeted to an OUTPUT tab instead: `isEditableInputTab`
  // is structurally scoped to `activeTab.kind === "input"` (Workspace.tsx),
  // so an output-kind tab is a permanent, always-true example of "no Save
  // toolbar" — not a moving target that the next model fast-follow would
  // obsolete again.
  it("does not show a Save toolbar for an output tab (isEditableInputTab is input-only)", () => {
    // Bundle 6 T2 (item 1) — Output Map's sidebar entry is disabled until a
    // solved run exists (SidebarTree's hasSolvedRun gate), so this needs a
    // solved scenario for the click to actually activate the output-map
    // tab (replacing the one-shot-seeded Input Map tab as the active tab).
    const solvedScenario = {
      ...scenario,
      result: {
        status: "optimal" as const,
        objective: 1,
        runTimeSec: 0.1,
        quality: "Proven optimal",
        edges: [],
        metrics: {},
        details: {},
        solverUsed: "CBC",
        infeasibilityReason: null,
      },
      stale: false,
    };
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });
});

describe("Workspace — output grid tabs (Phase C, Task 3)", () => {
  const solvedScenario = {
    ...scenario,
    result: {
      status: "optimal" as const,
      objective: 29873735731,
      runTimeSec: 0.45,
      quality: "Proven optimal",
      edges: [{ fromId: "CHI", toId: "C1", flow: 100, distance: 42.1, band: 0 }],
      metrics: { weightedAvgDistance: 42.1, utilizationByNode: [{ warehouseId: "CHI", city: "Chicago", utilization: 0.5 }] },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
  };

  it("renders the Customer Assignments grid when its sidebar entry is opened on a solved p-median-us scenario", async () => {
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-customer-assignments"));
    // "Customer Assignments" text alone is ambiguous (sidebar entry + tab
    // bar + AssignmentsTab's own header all render it) — assert on the
    // actual grid content instead, which only exists once the real
    // AssignmentsTab component (not a placeholder) is mounted.
    expect(await screen.findByTestId("assignment-row-C1")).toHaveTextContent("CHI");
  });

  // C6.1, Task 4 — capabilities.outputGrids-driven gating replaces the old
  // hardcoded modelId === "p-median-us" check.
  it("renders Open Warehouses for a solved two-echelon-gold-au scenario (previously blocked to p-median-us only)", async () => {
    const twoEchelonScenario = {
      ...solvedScenario,
      modelId: "two-echelon-gold-au",
      result: {
        ...solvedScenario.result,
        edges: [{ fromId: "daggar-hills", toId: "sydney", flow: 80, distance: 2381.79, leg: "refinery_to_customer" }],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: twoEchelonScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [twoEchelonScenario] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="two-echelon-gold-au" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    expect(await screen.findByTestId("open-warehouse-row-daggar-hills")).toBeInTheDocument();
  });

  // Task 12 (Chapter 5, delivery-teaching-us) — this model has no capacity
  // concept (manifest capabilities.capacityModes: []). OpenWarehousesTab.tsx
  // keys "Demand Served" vs "Total Flow"/"Utilization" on `capacityModes`
  // being an EMPTY ARRAY, not merely absent (built from the OpenWarehousesTab
  // component-level guard at OpenWarehousesTab.test.tsx:169-171 — no
  // Workspace-level test covered this for any model before). Workspace.tsx's
  // own jade-only gate (`facilityDisplayedInputs`'s capacityModes
  // pass-through) is widened to include delivery-teaching-us alongside
  // two-echelon-jade-us; gold-au stays excluded by name, unaffected.
  it("shows a 'Demand Served' column (not Total Flow/Utilization) for a solved delivery-teaching-us scenario", async () => {
    const deliveryScenario = {
      ...solvedScenario,
      modelId: "delivery-teaching-us",
      result: {
        ...solvedScenario.result,
        edges: [{ fromId: "W1", toId: "C1", flow: 100, distance: 42.1 }],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: deliveryScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [deliveryScenario] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="delivery-teaching-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    expect(await screen.findByTestId("open-warehouse-row-W1")).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: /Demand served/ })).toBeInTheDocument();
    expect(screen.queryByText("Total Flow")).not.toBeInTheDocument();
    expect(screen.queryByText("Utilization")).not.toBeInTheDocument();
    expect(screen.getByTestId("open-warehouse-row-W1")).not.toHaveTextContent("%");
  });

  it("renders the Flows tab for a solved transport-coal scenario", async () => {
    const transportSolved = {
      ...solvedScenario,
      modelId: "transport-coal",
      result: {
        ...solvedScenario.result,
        edges: [{ fromId: "KY", toId: "CHI", flow: 500, distance: 300 }],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: transportSolved } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [transportSolved] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-output-flows"));
    expect(await screen.findByTestId("flow-row-KY-CHI")).toBeInTheDocument();
  });

  // T9 (B2) — the sidebar entry itself is now gated by
  // capabilities.outputGrids (was: entry always present, content fell back
  // to a placeholder). Open Warehouses isn't in transport-coal's
  // outputGrids (["flows","costSummary","serviceStats"]), so its sidebar
  // entry no longer renders at all — replaces the old
  // "click it, see a placeholder" assertion.
  it("hides the sidebar entry entirely for a grid not in the model's outputGrids capability (Open Warehouses for transport-coal)", () => {
    const transportSolved = { ...solvedScenario, modelId: "transport-coal" };
    mockUseGetScenario.mockReturnValue({ data: transportSolved } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [transportSolved] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
    expect(screen.queryByTestId("sidebar-output-open-warehouses")).not.toBeInTheDocument();
    expect(screen.queryByTestId("sidebar-output-customer-assignments")).not.toBeInTheDocument();
    // Its own real outputs stay present.
    expect(screen.getByTestId("sidebar-output-flows")).toBeInTheDocument();
  });

  // T9 (B2) — Flows is p-median-us's own missing capability (mirror of the
  // transport-coal case above).
  it("hides the Flows sidebar entry for p-median-us (not in its outputGrids capability)", () => {
    renderWorkspace();
    expect(screen.queryByTestId("sidebar-output-flows")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-output-open-warehouses")).toBeInTheDocument();
  });

  it("shows the Flows sidebar entry for a model whose outputGrids includes it (transport-coal)", () => {
    const transportSolved = { ...solvedScenario, modelId: "transport-coal" };
    mockUseGetScenario.mockReturnValue({ data: transportSolved } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [transportSolved] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
    expect(screen.getByTestId("sidebar-output-flows")).toBeInTheDocument();
  });

  // T9 (T6 wiring) — Open Warehouses/Customer Assignments now receive
  // `displayedInputs`, built from the SAVED snapshot (never `localInputs`).
  // `solvedScenario`'s own inputs default `capacityMode: "none"` (the
  // fixture's real p-median-us default), so the Utilization column must be
  // hidden end-to-end, not merely absent from a hand-built unit test.
  it("T9 (T6): the Utilization column is hidden end-to-end for the default fixture's capacityMode 'none'", async () => {
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    await screen.findByTestId("open-warehouse-row-CHI");
    expect(screen.queryByText("Utilization")).not.toBeInTheDocument();
  });

  it("T9 (T6): the Utilization column shows once the displayed snapshot's capacityMode is not 'none'", async () => {
    const capacitated = { ...solvedScenario, inputs: { ...solvedScenario.inputs, capacityMode: "uniform" } };
    mockUseGetScenario.mockReturnValue({ data: capacitated } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [capacitated, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    await screen.findByTestId("open-warehouse-row-CHI");
    expect(screen.getByText("Utilization")).toBeInTheDocument();
  });

  it("T9 (T6): an added warehouse's displayCode (from the SAVED snapshot's addedWarehouses) renders in Open Warehouses and Customer Assignments, not its raw uid", async () => {
    const withAdded = {
      ...solvedScenario,
      inputs: {
        ...solvedScenario.inputs,
        addedWarehouses: [
          { id: "aw-1", displayCode: "WH-NV-RENO-01", city: "Reno", state: "NV", lat: 39.5, lng: -119.8, status: "active" },
        ],
      },
      result: {
        ...solvedScenario.result,
        edges: [{ fromId: "aw-1", toId: "C1", flow: 100, distance: 12.3, band: 0 }],
      },
    };
    mockUseGetScenario.mockReturnValue({ data: withAdded } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [withAdded, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-output-open-warehouses"));
    expect(await screen.findByTestId("open-warehouse-row-aw-1")).toHaveTextContent("WH-NV-RENO-01");

    fireEvent.click(screen.getByTestId("sidebar-output-customer-assignments"));
    expect(await screen.findByTestId("assignment-row-C1")).toHaveTextContent("WH-NV-RENO-01");
  });
});

describe("Workspace — Distances tab (B5.1)", () => {
  it("opening the Distances sidebar entry renders the real grid with the scenario's distanceOverrides, not a placeholder", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.getByTestId("distances-tab-empty")).toBeInTheDocument();
  });

  it("the Distances tab has no Save (DU-6.2): its edits autosave", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });

  it("MUX-8: Clear Overrides confirms, then autosaves distanceOverrides: [] through the normal scenario update", async () => {
    mockUseGetScenario.mockReturnValue({
      data: { ...scenario, inputs: { ...pmedianInputs, distanceOverrides: [{ fromId: "CHI", toId: "C1", distance: 250 }, { fromId: "FILL0", toId: "C1", distance: 90 }] } },
    } as unknown as ReturnType<typeof useGetScenario>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("row-distance-CHI-C1")).toHaveTextContent("Imported override");
    fireEvent.click(screen.getByTestId("button-import-distances"));
    fireEvent.click(screen.getByTestId("button-clear-overrides-distances"));
    expect(screen.getByTestId("clear-overrides-count")).toHaveTextContent("Clear 2 distance overrides from this scenario?");
    expect(mockPatchScenario).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("clear-overrides-confirm-button"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 1,
      data: { inputs: expect.objectContaining({ distanceOverrides: [] }) },
    });
  });

  it("MUX-10: choosing Haversine autosaves inputs.distanceMethod through the normal scenario update (so the result goes stale)", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByRole("radio", { name: /Textbook/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: /Haversine/ }));
    const args = await autosavedArgs();
    expect(args).toEqual({ scenarioId: 1, data: { inputs: expect.objectContaining({ distanceMethod: "haversine" }) } });
  });

  it("MUX-R1 M1: a saved change refetches the server distance table (Clear Overrides under Haversine would otherwise show stale rows)", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    fireEvent.click(screen.getByRole("radio", { name: /Haversine/ }));
    await autosavedArgs();
    await waitFor(() => {
      const keys = mockQueryClient.invalidateQueries.mock.calls.map((c) => JSON.stringify((c[0] as { queryKey: unknown }).queryKey));
      expect(keys).toContain(JSON.stringify(["distance-table", 1, null]));
    });
  });

  it("the grid's known-ids existence check is sourced from the loaded dataset (CHI/C1 resolve, no warning)", () => {
    mockUseGetScenario.mockReturnValue({
      data: { ...scenario, inputs: { ...pmedianInputs, distanceOverrides: [{ fromId: "CHI", toId: "C1", distance: 250 }] } },
    } as unknown as ReturnType<typeof useGetScenario>);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("row-distance-CHI-C1")).toBeInTheDocument();
    expect(screen.queryByTestId("warning-unknown-from-CHI-C1")).not.toBeInTheDocument();
    expect(screen.queryByTestId("warning-unknown-to-CHI-C1")).not.toBeInTheDocument();
  });

  // T9 (T7 wiring) — modelId/referenceCapable/inactiveWarehouseIds/
  // excludedCustomerIds are now supplied at the Workspace.tsx call site.
  // p-median-us's real manifest capability is true (mocked to match above),
  // so the reference section must actually render.
  it("T9 (T7): the reference-distances section appears for p-median-us (referenceCapable/modelId wired from the manifest)", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("distances-reference-section")).toBeInTheDocument();
  });

  // p-median-brazil's manifest has no supportsReferenceDistances at all
  // (defaults false) — the reference section must stay hidden there, proving
  // this is genuinely capability-driven, not just "always on for any model".
  it("T9 (T7): the reference-distances section stays hidden for a model without the capability (p-median-brazil)", () => {
    const brazilScenario = { ...scenario, id: 9, modelId: "p-median-brazil" };
    mockUseListScenarios.mockReturnValue({ data: [brazilScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: brazilScenario } as unknown as ReturnType<typeof useGetScenario>);
    render(<Workspace modelId="p-median-brazil" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.queryByTestId("distances-reference-section")).not.toBeInTheDocument();
  });
});

// B5.2 — add/delete row for scenario-local addedWarehouses/addedCustomers
// (B1.1), wired end-to-end through Workspace.tsx (deleteAddedEntityAndOverrides,
// the precheck query). WarehousesTab.test.tsx/CustomersTab.test.tsx already
// cover the component-level add/delete/precheck-chip behavior in isolation —
// these tests cover Workspace.tsx's OWN wiring: the cross-array
// distanceOverrides purge on delete, and that the precheck query result
// actually reaches the tab.
describe("Workspace — add/delete added warehouses & customers (B5.2)", () => {
  it("adding a warehouse and saving PATCHes the new entry into inputs.addedWarehouses", async () => {
    renderWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — the add-row form is
    // back inline on the base Warehouses tab (Added Entities is gone).
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    fireEvent.click(screen.getByTestId("button-add-warehouse-row"));
    // T9 (grid-mirror) — `id` is a hidden T3 stable uid (`aw-<uuid>`).
    // SCU-2.P4.10 (B2.8) — the add flow is the CreateEntityDialog modal,
    // which derives `displayCode` from City/State.
    fireEvent.change(screen.getByTestId("create-entity-city"), { target: { value: "Denver" } });
    fireEvent.change(screen.getByTestId("create-entity-state"), { target: { value: "CO" } });
    fireEvent.change(screen.getByTestId("create-entity-lat"), { target: { value: "39.74" } });
    fireEvent.change(screen.getByTestId("create-entity-lng"), { target: { value: "-104.99" } });
    fireEvent.click(screen.getByTestId("create-entity-submit"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 1,
      data: {
        inputs: expect.objectContaining({
          addedWarehouses: [
            expect.objectContaining({
              id: expect.stringMatching(/^aw-/),
              city: "Denver",
              state: "CO",
              lat: 39.74,
              lng: -104.99,
              // SCU-2.P4.10 (B2.8) — the modal derives the display code and,
              // under capacityMode "none", omits `capacity` (was null inline).
              displayCode: "WH-CO-DENVER-01",
              status: "active",
            }),
          ],
        }),
      },
    });
  });

  it("deleting an added warehouse removes it from addedWarehouses AND purges any distanceOverrides referencing it, in the SAME save", async () => {
    mockUseGetScenario.mockReturnValue({
      data: {
        ...scenario,
        inputs: {
          ...pmedianInputs,
          addedWarehouses: [{ id: "NEWWH", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, capacity: null, status: "active" }],
          distanceOverrides: [
            { fromId: "NEWWH", toId: "C1", distance: 250 },
            { fromId: "CHI", toId: "C1", distance: 100 },
          ],
        },
      },
    } as unknown as ReturnType<typeof useGetScenario>);
    renderWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — added-row delete is
    // back inline on the base Warehouses tab.
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));

    expect(screen.getByTestId("row-added-warehouse-NEWWH")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-delete-added-warehouse-NEWWH"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 1,
      data: {
        inputs: expect.objectContaining({
          addedWarehouses: [],
          // The CHI->C1 override (unrelated to NEWWH) survives; only the
          // NEWWH->C1 override (referencing the deleted warehouse) is gone.
          distanceOverrides: [{ fromId: "CHI", toId: "C1", distance: 100 }],
        }),
      },
    });
  });

  it("base-dataset warehouse rows have no delete affordance in the real Workspace tab (only the status toggle)", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(screen.queryByTestId("button-delete-added-warehouse-CHI")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-wh-CHI-forced_open")).toBeInTheDocument();
  });

  it("adding a customer and saving PATCHes the new entry into inputs.addedCustomers", async () => {
    renderWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — the add-row form is
    // back inline on the base Customers tab.
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    fireEvent.click(screen.getByTestId("button-add-customer-row"));
    fireEvent.change(screen.getByTestId("create-entity-city"), { target: { value: "Denver" } });
    fireEvent.change(screen.getByTestId("create-entity-state"), { target: { value: "CO" } });
    fireEvent.change(screen.getByTestId("create-entity-lat"), { target: { value: "39.74" } });
    fireEvent.change(screen.getByTestId("create-entity-lng"), { target: { value: "-104.99" } });
    fireEvent.change(screen.getByTestId("create-entity-demand"), { target: { value: "500" } });
    fireEvent.click(screen.getByTestId("create-entity-submit"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args.scenarioId).toBe(1);
    // Input Map v2 / option A: no manual ID input — id is a minted ac-<uuid>.
    // displayCode stays undefined here (fireEvent.change fires no City/State
    // blur, so the auto-fill never runs — its behavior is covered by
    // CustomersTab.test.tsx with a real blur); assert the wiring + id prefix.
    const addedC = (args.data.inputs as { addedCustomers: Array<Record<string, unknown>> }).addedCustomers;
    expect(addedC).toHaveLength(1);
    expect(addedC[0]).toMatchObject({ city: "Denver", state: "CO", lat: 39.74, lng: -104.99, demand: 500 });
    expect(addedC[0].id as string).toMatch(/^ac-/);
  });

  it("deleting an added customer removes it from addedCustomers AND purges any distanceOverrides referencing it", async () => {
    mockUseGetScenario.mockReturnValue({
      data: {
        ...scenario,
        inputs: {
          ...pmedianInputs,
          addedCustomers: [{ id: "NEWC", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, demand: 500 }],
          distanceOverrides: [
            { fromId: "CHI", toId: "NEWC", distance: 250 },
            { fromId: "CHI", toId: "C1", distance: 100 },
          ],
        },
      },
    } as unknown as ReturnType<typeof useGetScenario>);
    renderWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — added-row delete is
    // back inline on the base Customers tab.
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));

    fireEvent.click(screen.getByTestId("button-delete-added-customer-NEWC"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 1,
      data: {
        inputs: expect.objectContaining({
          addedCustomers: [],
          distanceOverrides: [{ fromId: "CHI", toId: "C1", distance: 100 }],
        }),
      },
    });
  });

  it("the precheck query result reaches the Warehouses tab as a per-row warning chip", () => {
    mockUseGetScenario.mockReturnValue({
      data: {
        ...scenario,
        inputs: {
          ...pmedianInputs,
          addedWarehouses: [{ id: "NEWWH", city: "Denver", state: "CO", lat: 39.74, lng: -104.99, capacity: null, status: "active" }],
        },
      },
    } as unknown as ReturnType<typeof useGetScenario>);
    mockUsePrecheckScenario.mockReturnValue({
      data: { ok: false, errors: [{ code: "completeness", message: "NEWWH missing distances to 1 customer: C1" }] },
    } as unknown as ReturnType<typeof usePrecheckScenario>);
    renderWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — the precheck chip is
    // part of the added-rows table, back inline on the base Warehouses tab.
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));

    expect(screen.getByTestId("warning-precheck-added-warehouse-NEWWH")).toHaveTextContent("1");
  });
});

// Task 30 (B6.1 stage 4) — transport-coal's Mines/Stations tabs' add/delete
// wiring, and the new Lane costs tab, mirroring the p-median-us "add/delete
// added warehouses & customers (B5.2)" and "Distances tab (B5.1)" blocks
// above exactly. MinesTab.test.tsx/StationsTab.test.tsx/LaneCostsTab.test.tsx
// already cover component-level behavior in isolation — these tests cover
// Workspace.tsx's OWN wiring: the cross-array laneCostOverrides purge on
// delete, the precheck query reaching the tab, and that the sidebar/render
// gates actually route to these components for modelId="transport-coal".
describe("Workspace — transport-coal Mines/Stations/Lane costs tabs (Task 30)", () => {
  const transportInputs = {
    distanceBands: [500, 1000, 1500, 2000],
    gap: 0,
    timeLimitSec: 120,
    capacityFactor: 1.0,
    singleSource: false,
    capacityInactive: false,
    mineCapacities: {},
    stationDemands: {},
    addedMines: [],
    addedStations: [],
    laneCostOverrides: [],
  };

  const transportScenario = {
    id: 8,
    name: "Coal Base Case",
    modelId: "transport-coal",
    inputs: transportInputs,
    result: null,
    stale: false,
    createdAt: "2026-01-02T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
  };

  function renderTransportWorkspace() {
    return render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
  }

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [transportScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: transportScenario } as unknown as ReturnType<typeof useGetScenario>);
  });

  it("sidebar shows a 'Lane costs' entry (not 'Distances') for transport-coal", () => {
    renderTransportWorkspace();
    expect(screen.getByTestId("sidebar-input-laneCosts")).toHaveTextContent("Lane costs");
    expect(screen.queryByTestId("sidebar-input-distances")).not.toBeInTheDocument();
  });

  it("opening the Mines sidebar entry renders the real MineTable, not a placeholder", () => {
    renderTransportWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-mines"));
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.getByTestId("mines-tab")).toBeInTheDocument();
  });

  it("adding a mine and saving PATCHes the new entry into inputs.addedMines", async () => {
    renderTransportWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — the add-row form is
    // back inline on the base Mines tab.
    fireEvent.click(screen.getByTestId("sidebar-input-mines"));
    fireEvent.click(screen.getByTestId("button-add-mine-row"));
    // T11 (Step A, grid-mirror) — the manual "ID" input is gone; `id` is now
    // a hidden T3 stable uid (`am-<uuid>`) minted by handleAddRow itself,
    // and `displayCode` (left blank here — never focused, so City/State's
    // blur auto-fill never fires under `fireEvent.change`) is the optional
    // human-facing label. Mirrors the equivalent warehouse test exactly.
    fireEvent.change(screen.getByTestId("create-entity-city"), { target: { value: "Bristol" } });
    fireEvent.change(screen.getByTestId("create-entity-state"), { target: { value: "VA" } });
    fireEvent.change(screen.getByTestId("create-entity-lat"), { target: { value: "36.6" } });
    fireEvent.change(screen.getByTestId("create-entity-lng"), { target: { value: "-82.19" } });
    fireEvent.click(screen.getByTestId("create-entity-submit"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 8,
      data: {
        inputs: expect.objectContaining({
          addedMines: [
            expect.objectContaining({
              id: expect.stringMatching(/^am-/),
              city: "Bristol",
              state: "VA",
              lat: 36.6,
              lng: -82.19,
              capacity: null,
            }),
          ],
        }),
      },
    });
  });

  it("deleting an added mine removes it from addedMines AND purges any laneCostOverrides referencing it, in the SAME save", async () => {
    mockUseGetScenario.mockReturnValue({
      data: {
        ...transportScenario,
        inputs: {
          ...transportInputs,
          addedMines: [{ id: "MNEW", city: "Bristol", state: "VA", lat: 36.6, lng: -82.19, capacity: null }],
          laneCostOverrides: [
            { fromId: "MNEW", toId: "CHI", cost: 250 },
            { fromId: "KY", toId: "CHI", cost: 100 },
          ],
        },
      },
    } as unknown as ReturnType<typeof useGetScenario>);
    renderTransportWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — added-row delete is
    // back inline on the base Mines tab.
    fireEvent.click(screen.getByTestId("sidebar-input-mines"));

    expect(screen.getByTestId("row-added-mine-MNEW")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-delete-added-mine-MNEW"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 8,
      data: {
        inputs: expect.objectContaining({
          addedMines: [],
          // The KY->CHI override (unrelated to MNEW) survives; only the
          // MNEW->CHI override (referencing the deleted mine) is gone.
          laneCostOverrides: [{ fromId: "KY", toId: "CHI", cost: 100 }],
        }),
      },
    });
  });

  it("adding a station and saving PATCHes the new entry into inputs.addedStations", async () => {
    renderTransportWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — the add-row form is
    // back inline on the base Stations tab.
    fireEvent.click(screen.getByTestId("sidebar-input-stations"));
    fireEvent.click(screen.getByTestId("button-add-station-row"));
    // T11 (Step A, grid-mirror) — mirrors the mine test's own comment above.
    fireEvent.change(screen.getByTestId("create-entity-city"), { target: { value: "Newtown" } });
    fireEvent.change(screen.getByTestId("create-entity-state"), { target: { value: "NC" } });
    fireEvent.change(screen.getByTestId("create-entity-lat"), { target: { value: "35.5" } });
    fireEvent.change(screen.getByTestId("create-entity-lng"), { target: { value: "-80.2" } });
    fireEvent.change(screen.getByTestId("create-entity-demand"), { target: { value: "900000" } });
    fireEvent.click(screen.getByTestId("create-entity-submit"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 8,
      data: {
        inputs: expect.objectContaining({
          addedStations: [
            expect.objectContaining({
              id: expect.stringMatching(/^as-/),
              city: "Newtown",
              state: "NC",
              lat: 35.5,
              lng: -80.2,
              demand: 900000,
            }),
          ],
        }),
      },
    });
  });

  it("deleting an added station removes it from addedStations AND purges any laneCostOverrides referencing it", async () => {
    mockUseGetScenario.mockReturnValue({
      data: {
        ...transportScenario,
        inputs: {
          ...transportInputs,
          addedStations: [{ id: "SNEW", city: "Newtown", state: "NC", lat: 35.5, lng: -80.2, demand: 900000 }],
          laneCostOverrides: [
            { fromId: "KY", toId: "SNEW", cost: 250 },
            { fromId: "KY", toId: "CHI", cost: 100 },
          ],
        },
      },
    } as unknown as ReturnType<typeof useGetScenario>);
    renderTransportWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — added-row delete is
    // back inline on the base Stations tab.
    fireEvent.click(screen.getByTestId("sidebar-input-stations"));

    fireEvent.click(screen.getByTestId("button-delete-added-station-SNEW"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 8,
      data: {
        inputs: expect.objectContaining({
          addedStations: [],
          laneCostOverrides: [{ fromId: "KY", toId: "CHI", cost: 100 }],
        }),
      },
    });
  });

  it("the precheck query result reaches the Mines tab as a per-row warning chip", () => {
    mockUseGetScenario.mockReturnValue({
      data: {
        ...transportScenario,
        inputs: {
          ...transportInputs,
          addedMines: [{ id: "MNEW", city: "Bristol", state: "VA", lat: 36.6, lng: -82.19, capacity: null }],
        },
      },
    } as unknown as ReturnType<typeof useGetScenario>);
    mockUsePrecheckScenario.mockReturnValue({
      data: { ok: false, errors: [{ code: "completeness", message: "MNEW missing lane costs to 1 station: C1" }] },
    } as unknown as ReturnType<typeof usePrecheckScenario>);
    renderTransportWorkspace();
    // jade-INT (workspace-fixups-2, item 1 revert) — the precheck chip is
    // part of the added-rows table, back inline on the base Mines tab.
    fireEvent.click(screen.getByTestId("sidebar-input-mines"));

    expect(screen.getByTestId("warning-precheck-added-mine-MNEW")).toHaveTextContent("1");
  });

  it("opening the Lane costs sidebar entry renders the real grid, not a placeholder", () => {
    renderTransportWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-laneCosts"));
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.getByTestId("lanecosts-tab-empty")).toBeInTheDocument();
  });

  it("the Lane costs tab has no Save (DU-6.2): its edits autosave", () => {
    renderTransportWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-laneCosts"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });

});

// Task 11 — delivery-teaching-us's Delivery Costs tab. Mirrors the
// transport-coal "Lane costs" Save-path block immediately above (the
// isEditableInputTab guard for R7 row 20): without the
// `(activeTab.entity === "deliveryCosts" && modelId === "delivery-teaching-us")`
// row in Workspace.tsx's own isEditableInputTab chain, the shared toolbar
// Save button never renders for this tab and the dirty state is never
// tracked — the "shows a Save toolbar" case below fails on the missing
// button if that wiring regresses.
describe("Workspace — delivery-teaching-us Delivery Costs tab (Task 11)", () => {
  const deliveryInputs = {
    p: 3,
    distanceBands: [400, 800, 1200, 1600],
    gap: 0,
    timeLimitSec: 120,
    costAdjustEnabled: false,
    distanceThreshold: 800,
    costPerMile: 1,
    costPerMileOver: 10,
    laneCostOverrides: [],
  };

  const deliveryScenario = {
    id: 9,
    name: "Delivery base case",
    modelId: "delivery-teaching-us",
    inputs: deliveryInputs,
    result: null,
    stale: false,
    createdAt: "2026-01-05T00:00:00Z",
    updatedAt: "2026-01-05T00:00:00Z",
  };

  function renderDeliveryWorkspace() {
    return render(<Workspace modelId="delivery-teaching-us" userEmail="student@example.com" />);
  }

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [deliveryScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: deliveryScenario } as unknown as ReturnType<typeof useGetScenario>);
  });

  // ch5-edit-5 (§14) — Warehouses/Customers joined the sidebar (demand,
  // exclusion and facility status are now editable); this test previously
  // asserted the pre-§14 three-tab surface and would otherwise now be a
  // false negative on the very tabs Task 5 adds. Distances stays absent —
  // this model still has no editable distance surface (Delivery Costs is
  // its analogous editable-cost surface instead).
  it("sidebar shows 'Delivery Costs', 'Warehouses' and 'Customers' entries but no Distances entry", () => {
    renderDeliveryWorkspace();
    expect(screen.getByTestId("sidebar-input-deliveryCosts")).toHaveTextContent("Delivery Costs");
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveTextContent("Warehouses");
    expect(screen.getByTestId("sidebar-input-customers")).toHaveTextContent("Customers");
    expect(screen.queryByTestId("sidebar-input-distances")).not.toBeInTheDocument();
  });

  it("opening the Delivery Costs sidebar entry renders the real grid, not a placeholder", () => {
    renderDeliveryWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.getByTestId("delivery-costs-tab")).toBeInTheDocument();
  });

  it("DU-6.2 / OQ7: no Save anywhere on the Delivery Costs tab or Optimization Parameters, and no toolbar row renders for a non-Super model", () => {
    renderDeliveryWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(screen.queryByTestId("data-table-action-slot")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-toolbar-row")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-toolbar-row")).not.toBeInTheDocument();
  });

  describe("with reference costs loaded", () => {
    beforeEach(() => {
      vi.mocked(useGetReferenceCosts).mockReturnValue({
        data: { pairs: [{ fromId: "CHI", fromCode: "CHI", toId: "C1", toCode: "C1", cost: 10.005 }], distanceUnit: "mi" },
        isLoading: false,
        isError: false,
      } as unknown as ReturnType<typeof useGetReferenceCosts>);
    });
    afterEach(() => {
      vi.mocked(useGetReferenceCosts).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetReferenceCosts>);
    });

    it("WQF-C4: names From/To from the model's dataset", () => {
      renderDeliveryWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
      const cells = within(screen.getByTestId("row-deliverycost-CHI-C1")).getAllByRole("cell");
      expect(cells[0]).toHaveTextContent(/^Chicago, ILCHI$/);
      expect(cells[1]).toHaveTextContent(/^New York, NYC1$/);
    });

    it("WQF-C5: Apply writes Base × m for every filtered row in ONE whole-input save", async () => {
      renderDeliveryWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
      fireEvent.change(screen.getByTestId("input-deliverycost-multiplier"), { target: { value: "1.5" } });
      fireEvent.click(screen.getByTestId("button-deliverycost-apply-multiplier"));
      await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
      const args = await autosavedArgs();
      expect(args).toEqual({
        scenarioId: 9,
        data: { inputs: expect.objectContaining({ laneCostOverrides: [{ fromId: "CHI", toId: "C1", cost: 15.01 }] }) },
      });
    });

    it("WQF-C5 / OQ8: Apply is blocked only while autosave is in error, and its title is the autosave sentence", async () => {
      const sentence = "laneCostOverrides row 1 cost must be a number.";
      mockPatchScenario.mockRejectedValueOnce(Object.assign(new Error("HTTP 422 Unprocessable Content: {}"), { status: 422, data: { error: sentence } }));
      renderDeliveryWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
      fireEvent.change(screen.getByTestId("input-deliverycost-multiplier"), { target: { value: "2" } });
      // A pending (not failed) write does not block Apply.
      expect(screen.getByTestId("button-deliverycost-apply-multiplier")).toBeEnabled();
      fireEvent.change(screen.getByTestId("input-deliverycost-CHI-C1"), { target: { value: "4" } });
      fireEvent.blur(screen.getByTestId("input-deliverycost-CHI-C1"));
      await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "error"));
      expect(screen.getByTestId("button-deliverycost-apply-multiplier")).toBeDisabled();
      expect(screen.getByTestId("button-deliverycost-apply-multiplier")).toHaveAttribute("title", `Your last change isn't saved: ${sentence}`);
    });

    it("WQF-C5: a rejected Apply write shows the server's sentence via describeWriteError in autosave-status", async () => {
      const sentence = "laneCostOverrides row 1 cost must be a number.";
      mockPatchScenario.mockRejectedValueOnce(Object.assign(new Error("HTTP 422 Unprocessable Content: {}"), { status: 422, data: { error: sentence } }));
      renderDeliveryWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
      fireEvent.change(screen.getByTestId("input-deliverycost-multiplier"), { target: { value: "2" } });
      fireEvent.click(screen.getByTestId("button-deliverycost-apply-multiplier"));
      await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "error"));
      // MPF-9 (N1): the header chip is compact; the sentence appears once, in the run-status strip.
      expect(screen.getByTestId("autosave-status")).toHaveTextContent("Not saved");
      expect(screen.getByTestId("autosave-status")).not.toHaveTextContent(sentence);
      expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent(sentence);
      expect(screen.getByTestId("run-optimizer-reason")).not.toHaveTextContent("HTTP 422");
    });

    it("WQF-C5: an Apply whose body would exceed the write limit writes nothing and says how many rows fit", async () => {
      // Five equal-length pairs: each applied override {"fromId":"CHI","toId":"Cn","cost":2x} is 38 bytes.
      vi.mocked(useGetReferenceCosts).mockReturnValue({
        data: { pairs: [1, 2, 3, 4, 5].map(i => ({ fromId: "CHI", fromCode: "CHI", toId: `C${i}`, toCode: `C${i}`, cost: 9 + i })), distanceUnit: "mi" },
        isLoading: false,
        isError: false,
      } as unknown as ReturnType<typeof useGetReferenceCosts>);
      const applyTimesTwo = () => {
        fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
        fireEvent.change(screen.getByTestId("input-deliverycost-multiplier"), { target: { value: "2" } });
        fireEvent.click(screen.getByTestId("button-deliverycost-apply-multiplier"));
      };

      // 1) Default limit (MAX_IMPORT_BYTES): the write goes out. Capture the exact body the save sent.
      const first = renderDeliveryWorkspace();
      applyTimesTwo();
      await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
      const sent = mockPatchScenario.mock.calls[0][1] as { inputs: Record<string, unknown> };
      expect(sent.inputs.laneCostOverrides).toHaveLength(5); // non-vacuity: the applied rows are in the body
      const bytesWithout = new TextEncoder().encode(JSON.stringify({ inputs: { ...sent.inputs, laneCostOverrides: [] } })).length;
      first.unmount();
      mockPatchScenario.mockClear();
      mockToast.mockClear();

      // 2) Injected limit 100 bytes above the body without overrides. The 5 applied overrides add
      // 5 × 38 + 4 commas = 194 bytes = 38.8 per row, so the body is over the limit and floor(100 / 38.8) = 2 fit.
      render(<Workspace modelId="delivery-teaching-us" userEmail="student@example.com" writeLimitBytes={bytesWithout + 100} />);
      applyTimesTwo();
      await new Promise(r => setTimeout(r, 30));
      expect(mockPatchScenario).not.toHaveBeenCalled();
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
        title: "Too many rows to apply at once",
        description: "Filter to 2 rows or fewer, then apply again.",
        variant: "destructive",
      }));
      // Every row unchanged: no Cost became an override.
      for (const i of [1, 2, 3, 4, 5]) expect(screen.queryByTestId(`badge-deliverycost-overridden-CHI-C${i}`)).not.toBeInTheDocument();
    });
  });

  it("adding a delivery cost override and saving PATCHes the new entry into inputs.laneCostOverrides", async () => {
    vi.mocked(useGetReferenceCosts).mockReturnValue({
      data: { pairs: [{ fromId: "W1", fromCode: "W1", toId: "C1", toCode: "C1", cost: 10 }], distanceUnit: "mi" },
      isLoading: false,
      isError: false,
    } as unknown as ReturnType<typeof useGetReferenceCosts>);
    renderDeliveryWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-deliveryCosts"));
    fireEvent.click(screen.getByTestId("button-add-deliverycost-row"));
    await pickEntity("input-new-deliverycost-from", "W1");
    await pickEntity("input-new-deliverycost-to", "C1");
    fireEvent.change(screen.getByTestId("input-new-deliverycost-value"), { target: { value: "250" } });
    fireEvent.click(screen.getByTestId("button-add-deliverycost-confirm"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 9,
      data: {
        inputs: expect.objectContaining({
          laneCostOverrides: [{ fromId: "W1", toId: "C1", cost: 250 }],
        }),
      },
    });
    vi.mocked(useGetReferenceCosts).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetReferenceCosts>);
  });

  // whole-branch review, Important 2 — the merge (16021ec) hand-resolved a
  // delete-hunk-vs-modify-hunk conflict onto exactly this line
  // (`pMax={modelId === "delivery-teaching-us" ? 33 : undefined}` at the
  // dialog call site, since removed) with NO test on either branch protecting it:
  // the Chen D27 pair only asserts max-coverage-us's cap, and MIG-8's source
  // grep only matches `"max-coverage-us"`. Dropping this prop fails silent —
  // no type error, no other red test — and a delivery student could drag P
  // to the default max of 50 and get a server-side 400 from
  // artifacts/api-server/src/validation/inputs/delivery.ts's `.max(33)`.
  // Mutation-proven: deleting the `pMax` prop from the call site turns this
  // red (aria-valuemax reverts to the unbounded-slider default) before being
  // restored.
  it("caps P at 33 on the Optimization Parameters slider for delivery-teaching-us", () => {
    // MPR-10c: P is also bounded by the candidates, so the dataset must hold at least 33 for the static cap to be the binding one.
    vi.mocked(useGetDataset).mockImplementation((() => ({ data: { ...dataset, warehouses: manyCandidates(40) } })) as never);
    try {
      renderDeliveryWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
      const thumb = screen.getByTestId("slider-p-value").querySelector('[role="slider"]');
      expect(thumb).toHaveAttribute("aria-valuemax", "33");
    } finally {
      vi.mocked(useGetDataset).mockImplementation((() => ({ data: dataset })) as never);
    }
  });
});

// Task 6 (ch5-edit-6, §14.5) — a full-Workspace integration test, not just
// an InputMapTab component test, specifically because the review-B1 bug
// this task closes lived in Workspace.tsx's own call-site wiring
// (`PMEDIAN_MAP_READONLY_NOOP`), not inside InputMapTab.tsx. A component
// test that supplies its own `onInputsChange` directly (as
// InputMapTab.deliveryFixedGeography.test.tsx does) can never observe a
// regression in which handler Workspace.tsx actually wires up — only
// rendering the real page can. This same reasoning is why ch5-edit-6b's own
// Save-button test lives here too, rather than in
// deliveryEditableInputs.test.tsx (Task 5's persistence-test home): that
// file mocks react-leaflet's `Marker` down to `null` (it exists to test the
// Warehouses/Customers TABLE editors, which don't need a real map), so there
// is no `.leaflet-marker-icon` DOM node there to right-click — only this
// file renders react-leaflet for real and already has the
// `contextmenu` → `map-action-edit` → `EditWarehouseDialog` interaction
// working (proven by the pre-existing tests below).
//
// ch5-edit-6b — the human's explicit decision closing concern 4 from
// ch5-edit-6's report: delivery-teaching-us was the only one of seven
// models with an editable Input Map and no Save affordance visible on that
// tab (isEditableInputTab's "input-map" row didn't include it). §14.5's
// "keep the map Save path hidden" governs InputMapTab.tsx's OWN
// Layers-row Save only (still true — see the second test below); it never
// said the SHARED toolbar Save should stay hidden too. Fixed by joining
// delivery-teaching-us into isEditableInputTab's existing p-median/
// max-coverage "input-map" disjunct (it renders through the same "pmedian"
// arm with the same PMedianMapInputs shape) while leaving `saveInLayersRow`
// untouched.
describe("Workspace — delivery-teaching-us Input Map fixedGeography (Task 6/6b, §14.5)", () => {
  const deliveryInputs = {
    p: 3,
    distanceBands: [400, 800, 1200, 1600],
    gap: 0,
    timeLimitSec: 120,
    costAdjustEnabled: false,
    distanceThreshold: 800,
    costPerMile: 1,
    costPerMileOver: 10,
    laneCostOverrides: [],
  };

  const deliveryScenario = {
    id: 22,
    name: "Delivery map edit case",
    modelId: "delivery-teaching-us",
    inputs: deliveryInputs,
    result: null,
    stale: false,
    createdAt: "2026-01-06T00:00:00Z",
    updatedAt: "2026-01-06T00:00:00Z",
  };

  function renderDeliveryWorkspace() {
    return render(<Workspace modelId="delivery-teaching-us" userEmail="student@example.com" />);
  }

  beforeEach(() => {
    mockUseListScenarios.mockReturnValue({ data: [deliveryScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: deliveryScenario } as unknown as ReturnType<typeof useGetScenario>);
  });

  // ch5-edit-6b — the round trip this whole fix exists for: a status edit made on the map autosaves the real
  // warehouseOverrides payload without any tab switch (DU-6.2: the edit dialog's button reads "Apply").
  it("a warehouse status edit on the Input Map autosaves the real warehouseOverrides payload without switching tabs", async () => {
    renderDeliveryWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));

    expect(mockPatchScenario).not.toHaveBeenCalled();

    // `dataset` fixture (top of file) has exactly one warehouse, id "CHI".
    const marker = document.querySelector(".leaflet-marker-icon")!;
    fireEvent.contextMenu(marker);
    fireEvent.click(screen.getByTestId("map-action-edit"));
    fireEvent.click(screen.getByTestId("edit-warehouse-status-inactive"));
    expect(screen.getByTestId("edit-warehouse-save")).toHaveTextContent("Apply");
    fireEvent.click(screen.getByTestId("edit-warehouse-save"));

    // Still on the Input Map tab — no sidebar click in between.
    expect(screen.getByTestId("sidebar-input-input-map")).toBeInTheDocument();

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 22,
      data: {
        inputs: expect.objectContaining({
          warehouseOverrides: expect.arrayContaining([
            expect.objectContaining({ id: "CHI", status: "inactive" }),
          ]),
        }),
      },
    });
  });

  // DU-6.2 — no Save anywhere on this view, in the Layers row or the toolbar row.
  it("the Input Map renders no Save and no shared toolbar row", () => {
    renderDeliveryWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-input-map"));

    expect(screen.getByTestId("pmedian-map-toolbar")).toBeInTheDocument();
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-toolbar-row")).not.toBeInTheDocument();
  });
});

describe("Workspace — Optimization Parameters tab", () => {
  it("opening the sidebar entry renders the real form with the scenario's values, not a placeholder", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("3");
    expect(screen.getByTestId("input-gap")).toHaveValue(0);
    expect(screen.getByTestId("input-time-limit")).toHaveValue(120);
  });

  it("opening the tab writes nothing and shows no Save", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(mockPatchScenario).not.toHaveBeenCalled();
    expect(mockPatchBands).not.toHaveBeenCalled();
  });

  it("an edit autosaves through the whole-input PATCH, the same shared mechanism as Warehouses/Customers", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 1,
      data: {
        inputs: expect.objectContaining({ p: 5 }),
      },
    });
  });

  it("gap/timeLimitSec edits coalesce into ONE whole-input write, and the band edit goes through the field-scoped route after it (D8)", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "0.05" } });
    fireEvent.change(screen.getByTestId("input-time-limit"), { target: { value: "300" } });
    fireEvent.click(screen.getByTestId("button-remove-band-400"));

    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(1));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
    const args = await autosavedArgs();
    expect(args).toEqual({
      scenarioId: 1,
      data: { inputs: expect.objectContaining({ gap: 0.05, timeLimitSec: 300 }) },
    });
    expect(mockPatchBands.mock.calls[0].slice(0, 2)).toEqual([1, { distanceBands: [200, 800, 1600] }]);
    // inputs are sent before the band lens, so the lens can only move forward
    expect(mockPatchScenario.mock.invocationCallOrder[0]).toBeLessThan(mockPatchBands.mock.invocationCallOrder[0]);
  });

  it("shows no indicator until the first edit, then Saving… and Saved (OQ5)", async () => {
    let landWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { landWrite = () => resolve({ ...scenario, inputs: body.inputs } as never); }),
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("autosave-status")).not.toBeInTheDocument();
    expect(screen.queryByTestId("text-unsaved-changes")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    expect(screen.getByTestId("autosave-status")).toHaveTextContent("Saving…");
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    await act(async () => { landWrite(); });
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveTextContent("Saved"));
  });

  // WF-5 — the regression the rejected design (gating the notice on
  // `highServiceDistMi != null`, a Chen-only model discriminator) would have
  // failed: a p-median scenario has no Chapter 4 fields at all, and its
  // fixture (`pmedianInputs`) is missing `highServiceDistMi`/`maxDistMi`/
  // `avgServiceDistCapMi`/`coverageFloorDemand` simply because this model
  // doesn't have them — not because its row is damaged. The mock
  // `useListModels` entry for "p-median-us" now carries a REAL
  // `inputsSchema.required` (copied from the manifest above), so this test
  // actually reaches the by-VALUE filter inside `missingRequiredInputs`
  // instead of returning `[]` before it via the fails-closed branch —
  // `pmedianInputs.gap` is `0`, every model's stored default, which is
  // exactly the value a `!values[k]` mutant (falsy-coerces `0`) would wrongly
  // flag as missing. Opens the Optimization Parameters tab (not just the
  // page) so the notice has somewhere to render — otherwise the assertion
  // would pass vacuously regardless of what Workspace.tsx computes.
  it("shows no missing-inputs notice for a p-median scenario with every required field present (gap: 0 included)", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("missing-required-inputs")).not.toBeInTheDocument();
  });

  // WF-5 — the fails-closed branch, kept as its own case now that the test
  // above exercises the real filter: p-median-brazil's mock manifest entry
  // carries no `inputsSchema` at all, so `missingRequiredInputs` must return
  // `[]` via `!Array.isArray(req)` rather than render a notice from an
  // unreadable manifest.
  it("shows no missing-inputs notice when the manifest's inputsSchema is unreadable (fails closed)", () => {
    const brazilScenario = { ...scenario, id: 9, modelId: "p-median-brazil" };
    mockUseListScenarios.mockReturnValue({ data: [brazilScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: brazilScenario } as unknown as ReturnType<typeof useGetScenario>);
    render(<Workspace modelId="p-median-brazil" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("missing-required-inputs")).not.toBeInTheDocument();
  });

  // WF-3 gap fix, now through the autosave queue — a rejected write is never silent: the header indicator shows the
  // describeWriteError sentence (never the raw "HTTP 422" body), the edit stays on screen, and Run Optimizer is blocked.
  it("a rejected autosave shows the server's sentence, never the raw body, and keeps the edit", async () => {
    // ApiError-shaped: a bare Error fixture can't discriminate describeWriteError(err) from err.message.
    const apiErr = Object.assign(new Error("HTTP 422 Unprocessable Entity: inputs fails model-specific validation"), {
      status: 422,
      data: { error: "inputs fails model-specific validation" },
    });
    mockPatchScenario.mockRejectedValueOnce(apiErr);
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));

    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "error"));
    expect(screen.getByTestId("autosave-status")).toHaveTextContent("Not saved");
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("inputs fails model-specific validation");
    expect(screen.getByTestId("run-optimizer-reason")).not.toHaveTextContent("HTTP 422");
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("5");
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("title", expect.stringContaining("inputs fails model-specific validation"));

    // Retry re-sends the same payload and clears the block.
    const firstBody = mockPatchScenario.mock.calls[0][1];
    fireEvent.click(screen.getByTestId("button-autosave-retry"));
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    expect(mockPatchScenario.mock.calls[1][1]).toEqual(firstBody);
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
  });
});

// DU-6.2 (OQ1) — replaces chen-bands-units' dirty-nav prompt: stepping through result history replaces the draft, so
// the pending autosave write lands first, and a failed save keeps the student on the entry. Builds the same 2-entry
// history Task 6's own tests establish (resultA/p=3, resultB/p=5), then edits on top of the latest entry.
describe("Workspace — history stepping flushes the autosave (DU-6.2, replaces the dirty-nav prompt)", () => {
  const resultA = {
    status: "optimal" as const, objective: 111, runTimeSec: 0.1, quality: "Proven optimal",
    edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
  };
  const resultB = { ...resultA, objective: 222 };
  const scenarioWithA = { ...scenario, inputs: { ...pmedianInputs, p: 3 }, result: resultA, stale: false };
  const scenarioWithB = { ...scenario, inputs: { ...pmedianInputs, p: 5 }, result: resultB, stale: false };

  async function buildTwoEntryHistoryAtLatest() {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 7 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    const view = renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithA } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithB } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));

    // The setup solves must not leak into the assertions below.
    mockPatchScenario.mockClear();
    mockPatchBands.mockClear();
    mockToast.mockClear();
    return view;
  }

  it("stepping back with a pending edit waits for the write, then steps", async () => {
    await buildTwoEntryHistoryAtLatest();
    let landWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { landWrite = () => resolve({ ...scenarioWithB, inputs: body.inputs } as never); }),
    );

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("7");

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("button-result-back"));
    await new Promise(r => setTimeout(r, 20));
    // The write has not landed: the index has NOT changed yet.
    expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");
    await act(async () => { landWrite(); });
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2"));
    expect((mockPatchScenario.mock.calls[0][1].inputs as { p: number }).p).toBe(7);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    // Stepped to the entry that produced resultA (p=3); the stepping itself wrote nothing more.
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("3");
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
  });

  it("stepping back while the save fails keeps the student on the entry and shows the sentence", async () => {
    await buildTwoEntryHistoryAtLatest();
    // Persistent: the retry that stepping triggers fails too (a 422 can never save by retrying).
    mockPatchScenario.mockRejectedValue(
      Object.assign(new Error("HTTP 422: invalid input"), { status: 422, data: { error: "P must be between 1 and 33." } }),
    );

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "error"));

    fireEvent.click(screen.getByTestId("button-result-back"));
    await waitFor(() =>
      expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
        title: "Your last change isn't saved yet",
        description: "P must be between 1 and 33.",
        variant: "destructive",
      })),
    );
    // Index unchanged, draft unchanged.
    expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("7");
  });

  it("Undo is disabled while an older result is displayed, and stepping clears the undo history (OQ4)", async () => {
    await buildTwoEntryHistoryAtLatest();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));
    await waitFor(() => expect(screen.getByTestId("button-undo")).toBeEnabled());

    fireEvent.click(screen.getByTestId("button-result-back"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2"));
    expect(screen.getByTestId("button-undo")).toBeDisabled();           // browsing history
    fireEvent.click(screen.getByTestId("button-result-forward"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2"));
    expect(screen.getByTestId("button-undo")).toBeDisabled();           // the step cleared the stack
  });

  it("Go to latest restores the SAVED row, so the next edit's write keeps the changes made since the last run (MPR-11 SF2)", async () => {
    await buildTwoEntryHistoryAtLatest();                      // latest run snapshot: p=5
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));    // autosaved: the saved row is now p=7
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    fireEvent.click(screen.getByTestId("button-result-back"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2"));
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    fireEvent.click(screen.getByTestId("button-go-latest-run"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2"));
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("7"); // the saved row, not the run-2 snapshot (5)
    mockPatchScenario.mockClear();
    fireEvent.change(screen.getByTestId("input-time-limit"), { target: { value: "60" } });
    const { data } = await autosavedArgs(0);
    expect(data.inputs).toMatchObject({ p: 7, timeLimitSec: 60 });
  });

  it("a kept-working solve landing while browsing an older run keeps the student on it, and Go to latest restores the saved row (MPR-11b)", async () => {
    const view = await buildTwoEntryHistoryAtLatest();         // runs 1-2; latest snapshot p=5
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));    // the saved row is now p=7
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));

    const job = (status: string) => ({ data: { id: 9, status, error: null, resultSummary: null } });
    const running = job("running"), done = job("succeeded"), idle = { data: undefined };
    const pollWith = (j: typeof running) => mockUseGetSolveJob.mockImplementation(((_s: number, jobId: number) => (jobId ? j : idle)) as never);
    mockSolveScenario.mutate.mockImplementation((_v: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) => opts.onSuccess({ jobId: 9 }));
    pollWith(running);
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    fireEvent.click(screen.getByTestId("solve-progress-keep-working"));
    fireEvent.click(screen.getByTestId("button-result-back"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2"));

    // the solve lands (published: resultRunId === jobId) while the student is on run 1
    const resultC = { ...resultA, objective: 333 };
    const rowC = { ...scenario, inputs: { ...pmedianInputs, p: 7 }, result: resultC, solvedAt: "2026-01-01T00:00:09Z", resultRunId: 9, stale: false };
    vi.mocked(fetchScenario).mockResolvedValue(rowC as never);
    mockUseGetScenario.mockReturnValue({ data: rowC } as unknown as ReturnType<typeof useGetScenario>);
    pollWith(done);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    await waitFor(() => expect(fetchScenario).toHaveBeenCalledWith(1));
    fireEvent.click(screen.getByTestId("sidebar-output-output-map"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 3"));

    fireEvent.click(screen.getByTestId("button-go-latest-run"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 3 of 3"));
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    mockPatchScenario.mockClear();
    fireEvent.change(screen.getByTestId("input-time-limit"), { target: { value: "60" } });
    const { data } = await autosavedArgs(0);
    expect(data.inputs).toMatchObject({ p: 7, timeLimitSec: 60 }); // B's value survives, not run 1's p=3
  });

  it("a band-lens-only edit lands through the field-scoped route and does not stop stepping", async () => {
    await buildTwoEntryHistoryAtLatest();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-400"));

    fireEvent.click(screen.getByTestId("button-result-back"));
    await waitFor(() => expect(screen.getByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2"));
    expect(mockPatchBands).toHaveBeenCalledTimes(1);
    expect(mockPatchScenario).not.toHaveBeenCalled();
  });
});

// DU-6.2 (spec §5.6) — the flush callers: every action that reads the saved row, or leaves the scenario, first lets
// the pending write land. Real autosave behaviour end to end; the 1 s debounce is pinned in autosave.test.ts.
describe("Workspace — autosave flush callers (DU-6.2)", () => {
  // A write held in flight until released.
  function holdWrite() {
    let land: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { land = () => resolve({ ...scenario, inputs: body.inputs } as never); }),
    );
    return () => land();
  }
  const editP = () => {
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
  };

  it("switching scenario mid-edit writes the edit to the OLD scenario before navigating", async () => {
    const land = holdWrite();
    renderWorkspace();
    editP();
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("sidebar-scenario-2"));
    await new Promise(r => setTimeout(r, 20));
    expect(mockNavigate).not.toHaveBeenCalled();           // waiting on the write
    await act(async () => { land(); });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("?scenario=2"));
    expect(mockPatchScenario.mock.calls[0][0]).toBe(1);
    expect(mockPatchScenario.mock.invocationCallOrder[0]).toBeLessThan(mockNavigate.mock.invocationCallOrder.at(-1)!);
  });

  it("with a failed save the student stays on the scenario and sees the sentence (OQ1)", async () => {
    mockPatchScenario.mockRejectedValue(Object.assign(new Error("HTTP 422"), { status: 422, data: { error: "P must be between 1 and 33." } }));
    renderWorkspace();
    editP();
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "error"));
    fireEvent.click(screen.getByTestId("sidebar-scenario-2"));
    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Your last change isn't saved yet", description: "P must be between 1 and 33.", variant: "destructive",
    })));
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("5");
  });

  it("the back-to-chapters button waits for the write", async () => {
    const land = holdWrite();
    renderWorkspace();
    editP();
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("button-page-back"));
    await new Promise(r => setTimeout(r, 20));
    expect(mockNavigate).not.toHaveBeenCalledWith("/");
    await act(async () => { land(); });
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith("/"));
  });

  it("pagehide sends the pending edit with keepalive", async () => {
    renderWorkspace();
    editP();
    // Synchronously after the edit the debounce timer has not fired yet, so the edit is still pending.
    window.dispatchEvent(new Event("pagehide"));
    expect(mockPatchScenario).toHaveBeenCalledWith(1, expect.anything(), { keepalive: true });
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
  });

  it("a response that lands after a newer edit is not adopted over it (D4), and the newer edit is what gets saved", async () => {
    const land = holdWrite();
    renderWorkspace();
    editP();                                                    // p = 5, written and held in flight
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));    // newer edit while it is in flight
    await act(async () => { land(); });                         // the p = 5 response arrives late
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(2));
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("7");
    expect((mockPatchScenario.mock.calls[1][1].inputs as { p: number }).p).toBe(7);
  });

  // DU-6.3 (D14, OQ2) — undo restores the last edit through the normal setters; the restored value is saved as an
  // ordinary write and is not itself undoable.
  it("the header Undo restores the last edit and saves the restored value", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(screen.getByTestId("button-undo")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-wh-CHI-forced_open"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    fireEvent.click(screen.getByTestId("button-undo"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(2));
    const restored = mockPatchScenario.mock.calls[1][1].inputs as { warehouseOverrides?: { id: string; status: string }[] };
    expect(restored.warehouseOverrides ?? []).toEqual([]);
    expect(screen.getByTestId("button-undo")).toBeDisabled();           // the undo itself is not undoable
  });

  it("Ctrl+Z undoes outside text inputs, is ignored inside one, and does nothing once the stack is empty", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    const demand = screen.getByTestId("input-customer-demand-C1");
    fireEvent.change(demand, { target: { value: "250" } });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    fireEvent.keyDown(demand, { key: "z", ctrlKey: true });
    await new Promise(r => setTimeout(r, 20));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(2));
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });      // nothing left: no third write
    await new Promise(r => setTimeout(r, 20));
    expect(mockPatchScenario).toHaveBeenCalledTimes(2);
  });

  it("a band edit is undoable through the field-scoped route", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-400"));
    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("button-undo")).toBeEnabled());
    fireEvent.click(screen.getByTestId("button-undo"));
    await waitFor(() => expect(mockPatchBands).toHaveBeenCalledTimes(2));
    expect(mockPatchBands.mock.calls[1].slice(0, 2)).toEqual([1, { distanceBands: [200, 400, 800, 1600] }]);
    expect(mockPatchScenario).not.toHaveBeenCalled();
  });

  it("a burst of edits to one field inside a save window undoes as ONE step (OQ2)", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-p-quick-7"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    fireEvent.click(screen.getByTestId("button-undo"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(2));
    expect((mockPatchScenario.mock.calls[1][1].inputs as { p: number }).p).toBe(3);   // the window's first "before"
    expect(screen.getByTestId("button-undo")).toBeDisabled();
  });

  it("a WatBot question asked with scenario context waits for the write; without context it does not", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('event: done\ndata: {"messageId":1}\n\n')); c.close(); } }), { status: 200 }));
    global.fetch = fetchMock;
    vi.mocked(useCreateWatBotConversation).mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue({ id: 7 }) } as never);
    const land = holdWrite();
    try {
      renderWorkspace();
      editP();
      await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
      fireEvent.click(screen.getByTestId("sidebar-input-input-map")); // MUX-3: the launcher lives on the map
      fireEvent.click(screen.getByTestId("button-watbot"));
      fireEvent.change(screen.getByRole("textbox", { name: "Ask WatBot" }), { target: { value: "Why?" } });
      fireEvent.click(screen.getByRole("button", { name: "Send question" }));
      await new Promise(r => setTimeout(r, 30));
      expect(fetchMock).not.toHaveBeenCalled();                 // the answer's context is built from the SAVED row
      await act(async () => { land(); });
      await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    } finally {
      vi.mocked(useCreateWatBotConversation).mockReturnValue({ mutateAsync: vi.fn() } as never);
    }
  });
});

// ── A2.1 — Run Optimizer (dialog-free since MPR-4a) ──────────────────────────
describe("Workspace — Run Optimizer", () => {
  it("Run Optimizer solves directly: POST /solve fires and no solve-dialog-* element ever renders", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
    expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();
  });

  it("the Optimization Parameters tab shows the scenario's current p/gap/timeLimitSec", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("3");
    expect(screen.getByTestId("input-gap")).toHaveValue(0);
    expect(screen.getByTestId("input-time-limit")).toHaveValue(120);
  });

  it("the tab keeps no Solve button, only the pointer line", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.queryByTestId("button-tab-solve")).not.toBeInTheDocument();
    expect(screen.getByTestId("run-pointer")).toBeInTheDocument();
  });

  it("editing gap on the Optimization Parameters tab is what the next solve flushes", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.change(screen.getByTestId("input-gap"), { target: { value: "0.05" } });
    expect(screen.getByTestId("input-gap")).toHaveValue(0.05);
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
    expect(mockPatchScenario.mock.calls[0][1].inputs).toMatchObject({ gap: 0.05 });
  });

  // T4/R5 — same "single source of truth" contract as p/gap above, now for
  // the new distance-band editor: this dialog and the Optimization
  // Parameters tab both read/write the SAME localInputs.distanceBands draft.
  it("editing distance bands on the Optimization Parameters tab removes the band from the lens", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-1600"));
    expect(screen.queryByTestId("button-remove-band-1600")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-remove-band-800")).toBeInTheDocument();
  });

  // chen-bands-units, Part D (no-fallback rule), Task 14 Step 6a — this
  // test's fixture used to (correctly, at the time) describe the model
  // manifest fixture as having no `distanceUnit`, and asserted the dialog
  // fell back to a GUESSED "mi" label — exactly the fallback this bundle
  // deletes. `canonicalUnit` is now threaded into the parameters tab with NO
  // fallback: while the manifest is genuinely unresolved, the editor must
  // render a loading placeholder, never a guessed unit — a Chen (km) value
  // must never transiently render (or be editable) under an "mi" label.
  it("renders a loading placeholder, never a guessed unit, when the model manifest has no distanceUnit resolved", () => {
    // A persistent `mockImplementation` override (a `mockReturnValueOnce`
    // queue leaks into later tests if this test triggers more re-renders
    // than values queued — `clearAllMocks()` in `beforeEach` clears call
    // history, not a pending once-queue). Captured/restored explicitly so
    // this override cannot outlive this one test.
    const defaultImpl = mockUseListModels.getMockImplementation();
    mockUseListModels.mockImplementation(
      () => ({ data: [{ id: "p-median-us", capabilities: {} }] }) as unknown as ReturnType<typeof useListModels>,
    );
    try {
      renderWorkspace();
      fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
      expect(screen.queryByText(/Distance bands \(m/i)).not.toBeInTheDocument();
      expect(screen.getByTestId("bands-unit-pending")).toBeInTheDocument();
      expect(screen.getByTestId("button-bands-plus")).toBeDisabled();
    } finally {
      if (defaultImpl) mockUseListModels.mockImplementation(defaultImpl);
    }
  });

  // chen-bands-units — bands are the dedicated LENS (decision 1f), never a solver input. DU-6.2: a band edit is an
  // ordinary autosave through the field-scoped route, so Solve flushes it first and sends NO whole-input write.
  it("clicking Run optimizer after editing ONLY bands flushes the band write, with no whole-input save", async () => {
    renderWorkspace();

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-1600"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
    expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
    expect(mockPatchBands).toHaveBeenCalledTimes(1);
    expect(mockPatchBands.mock.calls[0].slice(0, 2)).toEqual([1, { distanceBands: [200, 400, 800] }]);
    expect(mockPatchScenario).not.toHaveBeenCalled();
    expect(mockPatchBands.mock.invocationCallOrder[0]).toBeLessThan(mockSolveScenario.mutate.mock.invocationCallOrder[0]);
  });

  // WF-3 — a failed band write is never silent: the indicator carries the writer's own sentence, never the raw body.
  it("a 422 on a band autosave shows the server's sentence, never the raw body, in the indicator", async () => {
    const apiErr = Object.assign(new Error("HTTP 422 Unprocessable Content: Coverage floor is required."), {
      status: 422,
      data: { error: "Coverage floor is required." },
    });
    mockPatchBands.mockRejectedValue(apiErr);

    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-remove-band-1600"));

    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "error"));
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent("Coverage floor is required.");
    expect(screen.getByTestId("run-optimizer-reason")).not.toHaveTextContent("HTTP 422");
    expect(mockPatchScenario).not.toHaveBeenCalled();
  });

  // The one test that must exist per the task brief: this repo already shipped
  // and fixed this exact bug once in Studio.tsx (CLAUDE.md's "Round 2" —
  // handleSolve firing against stale persisted inputs because POST /solve has
  // no body and reads whatever's already saved). Run optimizer
  // must let every pending autosave write land first, and only enqueue the solve once
  // that write succeeds.
  it("clicking Solve with unsaved edits FLUSHES THE AUTOSAVE FIRST, then solves only after the write succeeds", async () => {
    renderWorkspace();

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));

    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
    const [id, body] = mockPatchScenario.mock.calls[0];
    expect(id).toBe(1);
    expect(body).toEqual({ inputs: expect.objectContaining({ p: 5 }) });
    expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
    expect(mockPatchScenario.mock.invocationCallOrder[0]).toBeLessThan(mockSolveScenario.mutate.mock.invocationCallOrder[0]);
  });

  it("clicking Solve with a pending write does NOT enqueue the solve before the write resolves", async () => {
    // The write stays in flight until released.
    let landWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { landWrite = () => resolve({ ...scenario, inputs: body.inputs } as never); }),
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));

    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    expect(mockSolveScenario.mutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("solve-progress-phase")).toHaveTextContent(/Saving/);
    await act(async () => { landWrite(); });
    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
  });

  it("clicking Solve with no unsaved changes solves immediately, without saving first", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(mockPatchScenario).not.toHaveBeenCalled();
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
  });

  // CH4UX-6 — the in-flight progress state moved out of the dialog onto
  // SolveProgressOverlay, so this no longer asserts a disabled Solve button
  // (that button is unmounted with the dialog). What it still uniquely
  // covers, and the CH4UX-6 block at the end of this file does not, is that
  // the overlay names the right PHASE: a clean draft goes straight to
  // "Solving…", never through "Saving changes…".
  it("shows the solving phase on the overlay while the solve is in flight", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(screen.getByTestId("solve-progress-phase")).toHaveTextContent("Solving…");
  });

  it("shows a destructive toast and an inline error, and does not proceed to solve, when the pre-solve flush is rejected", async () => {
    // A failed autosave first shows in the indicator and blocks Run; here Run is clicked from the dialog while the
    // write is still pending, so the rejection surfaces on the overlay's error card.
    let failWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { failWrite = () => reject(new Error("HTTP 422 Unprocessable Entity: inputs fails model-specific validation")); }),
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));

    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    await act(async () => { failWrite(); });

    await waitFor(() => expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Couldn't save your changes",
      variant: "destructive",
    })));
    expect(mockSolveScenario.mutate).not.toHaveBeenCalled();
    // CH4UX-6 — the inline dialog error became the overlay's error card, and
    // "the Solve button is re-enabled" became "the overlay offers a way
    // back": Adjust & re-solve reopens the dialog with the draft intact.
    expect(screen.getByTestId("solve-progress-error")).toBeInTheDocument();
    expect(screen.getByTestId("solve-progress-adjust")).toBeInTheDocument();
  });

  it("shows a destructive toast when enqueuing the solve itself fails", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onError: (err: unknown) => void }) => {
      opts.onError(new Error("HTTP 429: queue depth limit exceeded"));
    });
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Solve failed to start",
      variant: "destructive",
    }));
  });

  // SEC-3 — the server now refuses a second active solve on a scenario with
  // 409 + the in-flight jobId (every model); the client attaches to that job.
  it("attaches to the in-flight job when enqueue answers 409 with a jobId", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onError: (err: unknown) => void }) => {
      opts.onError(Object.assign(new Error("HTTP 409 Conflict: A solve is already running for this scenario"), {
        status: 409,
        data: { error: "A solve is already running for this scenario", jobId: 7 },
      }));
    });
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId === 7
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(mockToast).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Solve failed to start" }));
    expect(screen.getByTestId("sidebar-output-output-map")).toHaveAttribute("aria-current", "true");
  });

  it("on a successful poll, opens and activates the Output Map tab and closes the dialog", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) => {
      opts.onSuccess({ jobId: 7 });
    });
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();
    // COSM-1 — the open-tab strip is gone, so "activated Output Map" is now
    // the sidebar's aria-current PLUS the content region having actually left
    // Input Map for the Output Map view. This fixture's scenario carries
    // `result: null`, so the Output Map view's own not-yet-solved branch
    // (StaleOutputBanner) is what that view renders — the assertion's point
    // is that the content region navigated, not what the banner says.
    expect(screen.getByTestId("sidebar-output-output-map")).toHaveAttribute("aria-current", "true");
    expect(screen.queryByTestId("input-map-tab")).not.toBeInTheDocument();
    expect(screen.getByTestId("no-results-notice")).toBeInTheDocument();
  });

  it("shows a destructive toast and does not open Output Map when the polled job fails", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) => {
      opts.onSuccess({ jobId: 7 });
    });
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "failed", error: "Solver timed out", resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Solve failed",
      description: "Solver timed out",
    }));
    // COSM-1 — a failed solve must not navigate anywhere. The seeded Input
    // Map view is still what the content region shows, and the Output Map
    // sidebar row was never made current.
    expect(screen.getByTestId("input-map-tab")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-output-output-map")).toHaveAttribute("aria-current", "false");
  });

  // A9 (SCND correctness, §2.11/A5) — a job carrying the permanent
  // errorCode/errorMessage prefers errorMessage over the DEPRECATED
  // transitional `error` alias. CH4UX-6 — the surface is the overlay's
  // error card, and the way back is "Adjust & re-solve" (unconditional; no
  // longer errorCode-derived).
  it("prefers errorMessage over the deprecated error alias, and offers Adjust & re-solve (SOLVE_FAILED)", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) => {
      opts.onSuccess({ jobId: 7 });
    });
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "failed", error: "Solve failed", errorCode: "SOLVE_FAILED", errorMessage: "Solve failed — please try again", resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(mockToast).toHaveBeenCalledWith(expect.objectContaining({
      title: "Solve failed",
      description: "Solve failed — please try again",
    }));
    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Solve failed — please try again");
    expect(screen.getByTestId("solve-progress-adjust")).toBeInTheDocument();
  });

  it("offers Adjust & re-solve for a TIMEOUT failure too", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) => {
      opts.onSuccess({ jobId: 7 });
    });
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "failed", error: null, errorCode: "TIMEOUT", errorMessage: "Solve timed out", resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Solve timed out");
    expect(screen.getByTestId("solve-progress-adjust")).toBeInTheDocument();
  });

  it("falls back to the deprecated error alias when errorMessage is absent (an older API build or historical row)", () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) => {
      opts.onSuccess({ jobId: 7 });
    });
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "failed", error: "Solver timed out", resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Solver timed out");
  });
});

// ── Task 6 (C5.1) — result-history stepper ───────────────────────────────────
describe("Workspace — result history stepper (Task 6)", () => {
  it("hides the stepper buttons when there is no result history yet", () => {
    // Default `scenario` fixture is unsolved (result: null) — no history to step through yet.
    renderWorkspace();
    expect(screen.queryByTestId("button-result-back")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-result-forward")).not.toBeInTheDocument();
  });

  it("accumulates each new solve into history and steps back/forward through both result and inputs", async () => {
    const resultA = {
      status: "optimal" as const, objective: 111, runTimeSec: 0.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
    const resultB = { ...resultA, objective: 222 };
    const scenarioWithA = { ...scenario, inputs: { ...pmedianInputs, p: 3 }, result: resultA, stale: false };
    const scenarioWithB = { ...scenario, inputs: { ...pmedianInputs, p: 5 }, result: resultB, stale: false };

    // Save (used by the second, dirty-draft solve) and solve both resolve
    // synchronously via their mocked onSuccess callbacks.
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 7 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );

    const view = renderWorkspace();

    // First solve: scenario starts unsolved, no unsaved edits — solves
    // immediately, no save needed. This is the flow that produces
    // `scenarioWithA` on the wire — simulated here by re-mocking
    // useGetScenario and forcing a re-render, standing in for the async
    // useGetScenario refetch that a real invalidateQueries triggers (jobRunner
    // itself is fully mocked in this test file).
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithA } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();

    // Change P (dirty draft), solve again — handleSolve saves first, then
    // solves, producing `scenarioWithB` (objective B, p=5) on the wire.
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithB } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);

    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");

    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2");
    // Stepping back restores the RESPECTIVE inputs too (p reverts to 3, the
    // value that produced resultA), not just the displayed result.
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("3");

    fireEvent.click(screen.getByTestId("button-result-forward"));
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");
  });

  // C5.1 fix — final-whole-branch-review Important finding: stepping through
  // result history updated `localInputs` (input tabs) but every OUTPUT
  // surface kept reading `currentScenario.result` (always the LATEST solve),
  // so the Cost Summary/Assignments/Open Warehouses/Service Stats grids,
  // Output Map, and Reports tab all silently kept showing the newest result
  // even while the input tabs showed a stepped-to historical snapshot. This
  // test proves an output grid tab (Cost Summary — simplest reliable
  // assertion via its `cost-summary-value-objective` testid) tracks the
  // stepper, not just the input tabs Task 6's own test already covers.
  it("wires the stepped-to history entry's result into an output grid tab (Cost Summary), not just the input tabs", async () => {
    const resultA = {
      status: "optimal" as const, objective: 111, runTimeSec: 0.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
    const resultB = { ...resultA, objective: 222 };
    const scenarioWithA = { ...scenario, inputs: { ...pmedianInputs, p: 3 }, result: resultA, stale: false };
    const scenarioWithB = { ...scenario, inputs: { ...pmedianInputs, p: 5 }, result: resultB, stale: false };

    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 7 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );

    const view = renderWorkspace();

    // Build the same 2-entry history as Task 6's own test (resultA then
    // resultB, objective 111 then 222).
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithA } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithB } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");

    // Currently at entry 2 (objective 222) — the Cost Summary tab should show it.
    fireEvent.click(screen.getByTestId("sidebar-output-cost-summary"));
    expect(await screen.findByTestId("cost-summary-value-objective")).toHaveTextContent("222");

    // Step back to entry 1 (objective 111) — the ALREADY-OPEN Cost Summary
    // tab must update to reflect it, not keep showing 222.
    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2");
    expect(await screen.findByTestId("cost-summary-value-objective")).toHaveTextContent("111");

    // Step forward again — restores 222.
    fireEvent.click(screen.getByTestId("button-result-forward"));
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");
    expect(await screen.findByTestId("cost-summary-value-objective")).toHaveTextContent("222");
  });
});

// ── Task 7 (C5.1) — "Save as scenario" from a history entry (DD-7) ──────────
describe("Workspace — save as scenario from a history entry (Task 7)", () => {
  it("creates a new scenario from the currently-viewed history entry's inputs and triggers a solve when Save as scenario is clicked", async () => {
    const resultA = {
      status: "optimal" as const, objective: 111, runTimeSec: 0.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
    const resultB = { ...resultA, objective: 222 };
    const scenarioWithA = { ...scenario, inputs: { ...pmedianInputs, p: 3 }, result: resultA, stale: false };
    const scenarioWithB = { ...scenario, inputs: { ...pmedianInputs, p: 5 }, result: resultB, stale: false };

    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 7 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );

    const view = renderWorkspace();

    // Build a 2-entry history (same setup as Task 6's own test), then step
    // back to entry 1 (p=3, resultA) — that's the "currently-viewed" entry
    // this test asserts Save as scenario reads from, NOT entry 2 (p=5).
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithA } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithB } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");

    fireEvent.click(screen.getByTestId("button-result-back"));
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 1 of 2");

    // Now clicking Save as scenario must create a scenario from entry 1's
    // inputs (p=3), not entry 2's (p=5).
    const created = {
      id: 42,
      name: "3 Warehouses (saved run)",
      modelId: "p-median-us",
      inputs: { ...pmedianInputs, p: 3 },
      result: null,
      stale: false,
      createdAt: "x",
      updatedAt: "x",
    };
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess(created);
    });

    fireEvent.click(screen.getByTestId("button-save-as-scenario"));

    expect(mockCreateScenario.mutate).toHaveBeenCalledTimes(1);
    const [args] = mockCreateScenario.mutate.mock.calls[0];
    expect(args).toEqual({
      data: {
        name: "3 Warehouses (saved run)",
        modelId: "p-median-us",
        inputs: { ...pmedianInputs, p: 3 },
      },
    });

    // handleSolve is not called for this path — Save as scenario triggers the
    // solve mutation directly (a freshly-created scenario is never dirty).
    expect(mockSolveScenario.mutate).toHaveBeenCalledWith(
      { scenarioId: 42 },
      expect.anything(),
    );
    expect(mockNavigate).toHaveBeenCalledWith("?scenario=42");
  });
});

// ── A4.1 — sidebar scenario operations ───────────────────────────────────────
const pmedianDefaultInputs = {
  p: 3,
  distanceBands: [200, 400, 800, 1600],
  capacityMode: "none",
  uniformCapacity: null,
  warehouseOverrides: [],
  customerOverrides: [],
  gap: 0,
  timeLimitSec: 120,
};

describe("Workspace — create scenario", () => {
  it("clicking + in the sidebar opens a create-scenario dialog, pre-filled with a sequential default name", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    expect(screen.getByTestId("input-new-scenario-name")).toHaveValue("Scenario 3");
  });

  it("confirming create calls useCreateScenario with the p-median-us default inputs shape (Studio.tsx's own default, not invented)", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    fireEvent.change(screen.getByTestId("input-new-scenario-name"), { target: { value: "New Scenario" } });
    fireEvent.click(screen.getByTestId("button-create-confirm"));

    expect(mockCreateScenario.mutate).toHaveBeenCalledTimes(1);
    const [args] = mockCreateScenario.mutate.mock.calls[0];
    expect(args).toEqual({
      data: {
        name: "New Scenario",
        modelId: "p-median-us",
        inputs: pmedianDefaultInputs,
      },
    });
  });

  // CRITICAL — the one regression this task must not reintroduce (CLAUDE.md's
  // "post-migration bug audit," Task 2 finding, already fixed once in
  // Studio.tsx's handleCreateConfirm/handleClone/handleDelete).
  it("CRITICAL — writes the created scenario into the scenarios-list cache BEFORE navigating, then refreshes in the background", () => {
    const callOrder: string[] = [];
    mockQueryClient.setQueryData.mockImplementation(() => callOrder.push("setQueryData"));
    mockNavigate.mockImplementation(() => callOrder.push("navigate"));
    const created = { id: 99, name: "New Scenario", modelId: "p-median-us", inputs: pmedianDefaultInputs, result: null, stale: false, createdAt: "x", updatedAt: "x" };
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess(created);
    });

    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    fireEvent.change(screen.getByTestId("input-new-scenario-name"), { target: { value: "New Scenario" } });
    fireEvent.click(screen.getByTestId("button-create-confirm"));

    expect(callOrder).toEqual(["setQueryData", "navigate"]);
    expect(mockNavigate).toHaveBeenCalledWith("?scenario=99");
    // background consistency refresh — non-blocking, strictly after navigate.
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalled();
  });

  it("closes the dialog after a successful create", () => {
    const created = { id: 99, name: "New Scenario", modelId: "p-median-us", inputs: pmedianDefaultInputs, result: null, stale: false, createdAt: "x", updatedAt: "x" };
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess(created);
    });
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    fireEvent.click(screen.getByTestId("button-create-confirm"));
    expect(screen.queryByTestId("input-new-scenario-name")).not.toBeInTheDocument();
  });

  it("MUX-16 — creating a scenario shows the dismissible next-step strip for it", () => {
    window.localStorage.clear();
    const created = { id: 1, name: "New Scenario", modelId: "p-median-us", inputs: pmedianDefaultInputs, result: null, stale: false, createdAt: "x", updatedAt: "x" };
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess(created);
    });
    renderWorkspace();
    expect(screen.queryByTestId("next-step-strip")).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    fireEvent.click(screen.getByTestId("button-create-confirm"));
    expect(screen.getByTestId("next-step-strip")).toHaveTextContent("Next: set P on Optimization Parameters, then Run Optimizer.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByTestId("next-step-strip")).not.toBeInTheDocument();
  });

  it("MUX-14 — a server-suffixed name surfaces the name-adjusted note; an unchanged name does not", () => {
    mockToast.mockClear();
    const created = { id: 99, name: "Base (2)", modelId: "p-median-us", inputs: pmedianDefaultInputs, result: null, stale: false, createdAt: "x", updatedAt: "x" };
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess(created);
    });
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    fireEvent.change(screen.getByTestId("input-new-scenario-name"), { target: { value: "Base" } });
    fireEvent.click(screen.getByTestId("button-create-confirm"));
    const { description } = mockToast.mock.calls.at(-1)![0];
    rtlRender(description);
    expect(screen.getByTestId("name-adjusted-note")).toHaveTextContent('"Base" was already used, so this scenario is named "Base (2)".');

    mockToast.mockClear();
    cleanup();
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess({ ...created, name: "Base" });
    });
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-create-scenario"));
    fireEvent.change(screen.getByTestId("input-new-scenario-name"), { target: { value: "Base" } });
    fireEvent.click(screen.getByTestId("button-create-confirm"));
    expect(mockToast).not.toHaveBeenCalled();
  });
});

describe("Workspace — clone scenario", () => {
  it("clicking Clone on a sidebar row clones that scenario", async () => {
    renderWorkspace();
    await rowAction("clone", 2);
    expect(mockCloneScenario.mutate).toHaveBeenCalledTimes(1);
    expect(mockCloneScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 2 });
  });

  it("CRITICAL — writes the cloned scenario into the scenarios-list cache BEFORE navigating, then refreshes in the background", async () => {
    const callOrder: string[] = [];
    mockQueryClient.setQueryData.mockImplementation(() => callOrder.push("setQueryData"));
    mockNavigate.mockImplementation(() => callOrder.push("navigate"));
    const cloned = { id: 42, name: "Alt scenario (copy)", modelId: "p-median-us", inputs: pmedianInputs, result: null, stale: false, createdAt: "x", updatedAt: "x" };
    mockCloneScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof cloned) => void }) => {
      opts.onSuccess(cloned);
    });

    renderWorkspace();
    await rowAction("clone", 2);

    expect(callOrder).toEqual(["setQueryData", "navigate"]);
    expect(mockNavigate).toHaveBeenCalledWith("?scenario=42");
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalled();
  });
});

describe("Workspace — delete scenario", () => {
  it("delete requires an explicit sidebar confirm before useDeleteScenario fires", async () => {
    renderWorkspace();
    await rowAction("delete", 2);
    expect(mockDeleteScenario.mutate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-confirm-delete-2"));
    expect(mockDeleteScenario.mutate).toHaveBeenCalledWith({ scenarioId: 2 }, expect.anything());
  });

  // CRITICAL — same cache-write-before-navigate ordering as create/clone.
  it("CRITICAL — deleting the currently active scenario writes the trimmed list into cache BEFORE navigating to the next remaining scenario", async () => {
    const callOrder: string[] = [];
    mockQueryClient.setQueryData.mockImplementation(() => callOrder.push("setQueryData"));
    mockNavigate.mockImplementation(() => callOrder.push("navigate"));
    mockDeleteScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: () => void }) => {
      opts.onSuccess();
    });

    renderWorkspace(); // active scenario is id=1 (mocked ?scenario=1)
    await rowAction("delete", 1);
    fireEvent.click(screen.getByTestId("button-confirm-delete-1"));

    expect(mockDeleteScenario.mutate).toHaveBeenCalledWith({ scenarioId: 1 }, expect.anything());
    expect(callOrder).toEqual(["setQueryData", "navigate"]);
    expect(mockNavigate).toHaveBeenCalledWith("?scenario=2");
    expect(mockQueryClient.invalidateQueries).toHaveBeenCalled();
  });

  it("a FAILED delete keeps the pending edit and still writes it (MPR-11 SF3)", async () => {
    let land: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      (_id, body) => new Promise(resolve => { land = () => resolve({ ...scenario, inputs: body.inputs } as never); }),
    );
    mockDeleteScenario.mutate.mockImplementation((_vars: unknown, opts: { onError: (e: unknown) => void }) => {
      opts.onError(new Error("nope"));
    });
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1)); // p=5 in flight
    fireEvent.click(screen.getByTestId("button-p-quick-7"));                // p=7 queued behind it
    await rowAction("delete", 1);
    fireEvent.click(screen.getByTestId("button-confirm-delete-1"));
    await act(async () => { land(); });
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(2));
    expect((mockPatchScenario.mock.calls[1][1].inputs as { p: number }).p).toBe(7);
  });

  it("deleting a scenario that is NOT the active one removes it from the sidebar cache but does not navigate", async () => {
    mockDeleteScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: () => void }) => {
      opts.onSuccess();
    });
    renderWorkspace();
    await rowAction("delete", 2);
    fireEvent.click(screen.getByTestId("button-confirm-delete-2"));

    expect(mockDeleteScenario.mutate).toHaveBeenCalledWith({ scenarioId: 2 }, expect.anything());
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(mockQueryClient.setQueryData).toHaveBeenCalled();
  });

  it("deleting the last remaining scenario navigates back to the bare chapter path", async () => {
    mockUseListScenarios.mockReturnValue({ data: [scenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockDeleteScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: () => void }) => {
      opts.onSuccess();
    });
    renderWorkspace();
    await rowAction("delete", 1);
    fireEvent.click(screen.getByTestId("button-confirm-delete-1"));

    expect(mockNavigate).toHaveBeenCalledWith("/chapter-3");
    // Regression (delete-all CTA bug): the deleted scenario's per-id cache
    // must be purged so a lingering ?scenario=<deletedId> / stale
    // scenarioFromApi can't resurrect it and hide the create-first CTA.
    expect(mockQueryClient.removeQueries).toHaveBeenCalledWith({
      queryKey: getGetScenarioQueryKey(1),
    });
    // And the optimistic list update must derive its key from the real
    // modelId-scoped params (not the phantom no-arg key that silently
    // no-op'd against the live ['/api/scenarios', {modelId}] cache entry).
    expect(getListScenariosQueryKey).toHaveBeenCalledWith({ modelId: "p-median-us" });
  });
});

// The design nuance this task's brief calls out explicitly: rename fires its
// own immediate {name}-only PATCH, independent of the active scenario's
// input-editing Save flow (A1.1/A1.2) — a sibling row's rename has no
// "active scenario Save" context to defer to.
describe("Workspace — rename scenario", () => {
  it("renaming a SIBLING (non-active) scenario fires its own immediate name-only PATCH, independent of the active scenario's autosaved tab-editing state", async () => {
    renderWorkspace();
    // Dirty the ACTIVE scenario's (id=1) unsaved input state first.
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));

    // Rename scenario 2 — a sibling, not the active one.
    await rowAction("rename", 2);
    fireEvent.change(screen.getByTestId("input-rename-scenario-2"), { target: { value: "Renamed sibling" } });
    fireEvent.keyDown(screen.getByTestId("input-rename-scenario-2"), { key: "Enter" });

    expect(mockUpdateScenario.mutate).toHaveBeenCalledTimes(1);
    const [args] = mockUpdateScenario.mutate.mock.calls[0];
    expect(args).toEqual({
      scenarioId: 2,
      data: { name: "Renamed sibling" },
    });

    // The active scenario's dirty editing state (a wholly separate concern)
    // is untouched by the sibling's rename.
    expect(screen.getByTestId("text-p-value")).toHaveTextContent("5");
  });

  it("renaming the active scenario also fires the same immediate name-only PATCH (not bundled with inputs)", async () => {
    renderWorkspace();
    await rowAction("rename", 1);
    fireEvent.change(screen.getByTestId("input-rename-scenario-1"), { target: { value: "Renamed active" } });
    fireEvent.keyDown(screen.getByTestId("input-rename-scenario-1"), { key: "Enter" });

    expect(mockUpdateScenario.mutate).toHaveBeenCalledTimes(1);
    const [args] = mockUpdateScenario.mutate.mock.calls[0];
    expect(args).toEqual({
      scenarioId: 1,
      data: { name: "Renamed active" },
    });
  });
});

// Bundle 6 T2 (items 2/3) — Workspace's self-contained header (chosen
// instead of wrapping in AppShell, to avoid a double-header — see A0.2's
// review) still needs a way back to Landing, but no longer offers its own
// logout: the scenario dropdown / user-email / logout button were all
// removed from the header (Landing's own header still has logout).
describe("Workspace — back to Landing", () => {
  it("the back-to-Landing control navigates to \"/\", matching Studio.tsx's page-back convention", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-page-back"));
    expect(mockNavigate).toHaveBeenCalledWith("/");
  });

  it("no longer renders the scenario dropdown, user-email span, or logout button", () => {
    renderWorkspace();
    expect(screen.queryByTestId("select-scenario-context")).not.toBeInTheDocument();
    expect(screen.queryByTestId("text-user-email")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-logout")).not.toBeInTheDocument();
  });
});

describe("Workspace — header chapter/summary (B2.1-T3, items 4/5; Bundle 6 T2 items 2/3)", () => {
  it("item 4: renders a chapter+summary block with the chapter and description for p-median-us", () => {
    renderWorkspace();
    const summary = screen.getByTestId("workspace-chapter-summary");
    expect(summary).toHaveTextContent("Chapter 3");
    expect(summary).toHaveTextContent(
      "Facility-location: choose which warehouses to open to minimize weighted distance to customers."
    );
  });

  it("DU-2.5: header shows the chapter title and a description subtitle, each truncating on its own; the actions column does not", () => {
    renderWorkspace();
    const title = screen.getByTestId("workspace-chapter-title");
    expect(title).toHaveTextContent("AL's Athletics");
    expect(title.className).toContain("line-clamp-2"); // MPF-2 F16: wraps to two lines, never ellipsised on one
    const subtitle = screen.getByTestId("workspace-chapter-subtitle");
    expect(subtitle).toHaveTextContent("Facility-location: choose which warehouses");
    expect(subtitle).toHaveAttribute("title", expect.stringContaining("Facility-location"));
    expect(subtitle.className).toContain("truncate");
    expect(screen.getByTestId("button-run-optimizer").closest("div")!.className).not.toContain("truncate");
    expect(screen.getByTestId("button-run-optimizer").className).toContain("bg-primary");
  });

  it("item 4: renders the chapter+summary block for transport-coal too (a second model, not just p-median-us)", () => {
    const transportScenario = { ...scenario, id: 8, modelId: "transport-coal" };
    mockUseListScenarios.mockReturnValue({ data: [transportScenario] } as unknown as ReturnType<typeof useListScenarios>);
    mockUseGetScenario.mockReturnValue({ data: transportScenario } as unknown as ReturnType<typeof useGetScenario>);
    render(<Workspace modelId="transport-coal" userEmail="student@example.com" />);
    const summary = screen.getByTestId("workspace-chapter-summary");
    expect(summary).toHaveTextContent("Chapter 5");
    expect(summary).toHaveTextContent("Transportation LP: route coal from mines to power stations at minimum cost.");
  });

  it("item 5: header controls (result-history stepper's save-as-scenario, Run Optimizer) still render alongside the summary", () => {
    renderWorkspace();
    expect(screen.getByTestId("workspace-chapter-summary")).toBeInTheDocument();
    expect(screen.getByTestId("button-run-optimizer")).toBeInTheDocument();
  });

  // Bundle 6 T2 (item 3) — the chapter summary now lives in the LEFT zone,
  // beside the back arrow, rather than centered across the whole header.
  it("item 3: the chapter summary follows the back-arrow in DOM order, in the same left-hand zone", () => {
    renderWorkspace();
    const back = screen.getByTestId("button-page-back");
    const summary = screen.getByTestId("workspace-chapter-summary");
    // eslint-disable-next-line no-bitwise
    expect(back.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const leftZone = back.closest('[class*="min-w-0"]') as HTMLElement;
    expect(leftZone).toContainElement(summary);
  });
});

// Bundle 6 T2 (items 2/3, resolution #2) — responsive two-track grid header
// (left: back-arrow + chapter summary; right: result-history stepper +
// "Save as scenario" + Run Optimizer), replacing the old 3-track
// selector/summary/account layout. Below `md` the grid collapses to a
// single stacked column so nothing overflows a 375px viewport.
describe("Workspace — header grid layout (Bundle 6 T2)", () => {
  it("removes the old title/subtitle block (text-app-name) entirely", () => {
    renderWorkspace();
    expect(screen.queryByTestId("text-app-name")).not.toBeInTheDocument();
  });

  it("lays out the chapter summary (left) before Run Optimizer (right), in that DOM order", () => {
    renderWorkspace();
    const summary = screen.getByTestId("workspace-chapter-summary");
    const runOptimizer = screen.getByTestId("button-run-optimizer");
    // eslint-disable-next-line no-bitwise
    expect(summary.compareDocumentPosition(runOptimizer) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("the header uses a responsive grid-cols-1 -> md:grid-cols-[minmax(0,1fr)_auto] track layout, not a fixed-width flex row", () => {
    renderWorkspace();
    const grid = screen.getByTestId("workspace-chapter-summary").closest('[class*="grid-cols"]') as HTMLElement;
    expect(grid).not.toBeNull();
    expect(grid.className).toContain("grid-cols-1");
    expect(grid.className).toContain("lg:grid-cols-[minmax(14rem,1fr)_auto]");
  });

  it("the settings gear and Run Optimizer share the right-hand grid track (Save is only offered on an older run, MPR-4b)", () => {
    const solvedScenario = {
      ...scenario,
      result: {
        status: "optimal" as const,
        objective: 1,
        runTimeSec: 0.1,
        quality: "Proven optimal",
        edges: [],
        metrics: {},
        details: {},
        solverUsed: "CBC",
        infeasibilityReason: null,
      },
      stale: false,
    };
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedScenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    const runOptimizer = screen.getByTestId("button-run-optimizer");
    const saveAsScenario = screen.getByTestId("button-display-settings");
    expect(screen.queryByTestId("button-save-as-scenario")).not.toBeInTheDocument();
    // Both live in the SAME right-hand zone (share a common ancestor closer
    // than the header itself).
    const rightZone = runOptimizer.closest('[class*="justify-end"]') as HTMLElement;
    expect(rightZone).toContainElement(saveAsScenario);
  });

  // Bundle 6 T2 (item 3) — the stepper now uses lucide ChevronLeft/
  // ChevronRight icons (svgs), not literal "←"/"→" glyph text.
  it("the result-history stepper renders ChevronLeft/ChevronRight icon buttons, not literal arrow-glyph text", async () => {
    // DU-2.4: the stepper only exists from the 2nd run, so build two entries.
    const resultA = {
      status: "optimal" as const, objective: 1, runTimeSec: 0.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
    const scenarioWithA = { ...scenario, inputs: { ...pmedianInputs, p: 3 }, result: resultA, stale: false };
    const scenarioWithB = { ...scenario, inputs: { ...pmedianInputs, p: 5 }, result: { ...resultA, objective: 2 }, stale: false };
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 7 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 7, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    const view = renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithA } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: scenarioWithB } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("text-result-history-position")).toHaveTextContent("Run 2 of 2");
    const back = screen.getByTestId("button-result-back");
    const forward = screen.getByTestId("button-result-forward");
    expect(back).toBeInTheDocument();
    expect(forward).toBeInTheDocument();
    expect(back.querySelector("svg")).not.toBeNull();
    expect(forward.querySelector("svg")).not.toBeNull();
    expect(back.textContent).not.toContain("←");
    expect(forward.textContent).not.toContain("→");
  });

  // Narrow-viewport behavior — the grid collapses to one column (via
  // Tailwind's `md:` prefix) rather than forcing horizontal overflow; every
  // control stays reachable in the DOM regardless of viewport (jsdom doesn't
  // evaluate media queries, so this asserts the RESPONSIVE CLASSES that
  // drive that collapse are present, matching AppShell.test.tsx's own
  // established narrow-viewport convention for this repo). Re-anchored
  // (Bundle 6 T2) off `workspace-chapter-summary`/`button-page-back` — the
  // old anchor, `select-scenario-context`, no longer exists.
  it("at a narrow (375px) viewport, every header control stays reachable and the responsive grid classes are present", () => {
    const originalWidth = window.innerWidth;
    Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: 375 });
    window.dispatchEvent(new Event("resize"));
    try {
      renderWorkspace();
      expect(screen.getByTestId("button-page-back")).toBeInTheDocument();
      expect(screen.getByTestId("workspace-chapter-summary")).toBeInTheDocument();
      expect(screen.getByTestId("button-run-optimizer")).toBeInTheDocument();
      expect(screen.queryByTestId("select-scenario-context")).not.toBeInTheDocument();
      expect(screen.queryByTestId("text-user-email")).not.toBeInTheDocument();
      expect(screen.queryByTestId("button-logout")).not.toBeInTheDocument();

      const summary = screen.getByTestId("workspace-chapter-summary");
      expect(screen.getByTestId("workspace-chapter-title").className).toContain("line-clamp-2");
      expect(summary.className).toContain("min-w-0");

      const grid = screen.getByTestId("workspace-chapter-summary").closest('[class*="grid-cols-1"]') as HTMLElement;
      expect(grid).not.toBeNull();
      expect(grid.className).toContain("lg:grid-cols-[minmax(14rem,1fr)_auto]");
    } finally {
      Object.defineProperty(window, "innerWidth", { writable: true, configurable: true, value: originalWidth });
    }
  });
});

// Bundle 3 (T6) — book-cover dark band recolor. Grid/testids/handlers are
// covered by the pre-existing describe blocks above; this only asserts the
// new band styling landed.
describe("Workspace — header band (Bundle 3, T6)", () => {
  it("the header carries the scnd-band utility class", () => {
    renderWorkspace();
    const header = screen.getByTestId("workspace-chapter-summary").closest("header") as HTMLElement;
    expect(header).not.toBeNull();
    expect(header.className).toContain("scnd-band");
  });

  it("every header control (back arrow, summary, run optimizer) is still present after the recolor", () => {
    renderWorkspace();
    expect(screen.getByTestId("button-page-back")).toBeInTheDocument();
    expect(screen.getByTestId("workspace-chapter-summary")).toBeInTheDocument();
    expect(screen.getByTestId("button-run-optimizer")).toBeInTheDocument();
  });
});

// Bundle 6 T2 (item 1, Step 1) — when there's no `?scenario=` in the URL,
// the default scenario is the most-recently-solved one (greatest non-null
// `solvedAt`), falling back to the most-recently-updated one when none are
// solved — replacing the old `scenarios?.[0]` (array-order, not meaningful)
// fallback.
describe("Workspace — last-solved scenario default (Bundle 6 T2)", () => {
  it("with no ?scenario= and some scenarios solved, the greatest-solvedAt scenario is active", () => {
    const sOld = { ...scenario, id: 101, name: "Old solve", solvedAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-02T00:00:00Z" };
    const sNewest = { ...scenario, id: 102, name: "Newest solve", solvedAt: "2026-03-01T00:00:00Z", updatedAt: "2026-03-01T00:00:00Z" };
    const sUnsolved = { ...scenario, id: 103, name: "Never solved", solvedAt: null, updatedAt: "2026-05-01T00:00:00Z" };
    mockUseSearch.mockReturnValue("");
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [sOld, sNewest, sUnsolved] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    expect(screen.getByTestId("sidebar-scenario-102")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("sidebar-scenario-101")).toHaveAttribute("aria-current", "false");
    expect(screen.getByTestId("sidebar-scenario-103")).toHaveAttribute("aria-current", "false");
  });

  it("with no ?scenario= and none solved, the greatest-updatedAt scenario is active", () => {
    const sOlder = { ...scenario, id: 201, name: "Older edit", solvedAt: null, updatedAt: "2026-01-01T00:00:00Z" };
    const sNewer = { ...scenario, id: 202, name: "Newer edit", solvedAt: null, updatedAt: "2026-04-01T00:00:00Z" };
    mockUseSearch.mockReturnValue("");
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [sOlder, sNewer] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    expect(screen.getByTestId("sidebar-scenario-202")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("sidebar-scenario-201")).toHaveAttribute("aria-current", "false");
  });

  it("an explicit ?scenario= in the URL still wins over the last-solved default", () => {
    const sNewest = { ...scenario, id: 301, name: "Newest solve", solvedAt: "2026-03-01T00:00:00Z", updatedAt: "2026-03-01T00:00:00Z" };
    const sExplicit = { ...scenario, id: 302, name: "Explicitly selected", solvedAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z" };
    mockUseSearch.mockReturnValue("?scenario=302");
    mockUseGetScenario.mockReturnValue({ data: sExplicit } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [sNewest, sExplicit] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();
    expect(screen.getByTestId("sidebar-scenario-302")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("sidebar-scenario-301")).toHaveAttribute("aria-current", "false");
  });
});

// Bundle 6 T2 (item 1, Step 2, resolution #3) — one-shot Input Map seeding:
// opens the Input Map view exactly once per model entry, keyed on `modelId`.
// COSM-1 — the tab strip is gone, so this is now about which view the
// sidebar lands on, and the close-behavior case it used to carry was deleted
// along with the strip's close affordance.
describe("Workspace — one-shot Input Map seeding (Bundle 6 T2)", () => {
  it("opens the Input Map view on mount", async () => {
    renderWorkspace();
    expect(await screen.findByTestId("input-map-tab")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-input-input-map")).toHaveAttribute("aria-current", "true");
  });

  it("renders no tab strip and swaps the content region on sidebar navigation", async () => {
    renderWorkspace();
    const user = userEvent.setup();

    // The strip and its empty-state placeholder are both gone for good.
    expect(screen.queryByTestId("tab-bar")).not.toBeInTheDocument();
    expect(screen.queryByTestId("tab-bar-empty")).not.toBeInTheDocument();

    // Input Map is the seeded initial view — assert its OWN content testid,
    // not the generic region wrapper.
    expect(await screen.findByTestId("input-map-tab")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-input-input-map")).toHaveAttribute("aria-current", "true");

    // Clicking another sidebar entry swaps the CONTENT, not just the sidebar
    // highlight. Asserting aria-current alone would pass even if the content
    // region never changed, because the highlight derives straight from
    // activeEntityId (SidebarTree.tsx:104-114) — independently of what renders.
    await user.click(screen.getByTestId("sidebar-input-warehouses"));
    await waitFor(() => expect(screen.queryByTestId("input-map-tab")).not.toBeInTheDocument());
    expect(screen.getByTestId("warehouses-tab-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveAttribute("aria-current", "true");
  });

  // WFX-SEED — a sidebar click made before the scenario resolves is the user's
  // choice for this model entry; the late seed must not override it.
  it("keeps a sidebar choice made while the scenario was still loading (no late seed over it)", async () => {
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useListScenarios>);
    const { rerender } = renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    mockUseGetScenario.mockReturnValue({ data: scenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("warehouses-tab-toolbar")).toBeInTheDocument();
    expect(screen.queryByTestId("input-map-tab")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveAttribute("aria-current", "true");
  });

  it("still seeds the Input Map when the user did nothing before the scenario loaded", async () => {
    mockUseGetScenario.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useListScenarios>);
    const { rerender } = renderWorkspace();
    mockUseGetScenario.mockReturnValue({ data: scenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [scenario, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(await screen.findByTestId("input-map-tab")).toBeInTheDocument();
  });

  it("a choice made in one model does not suppress the seed after switching to another model", async () => {
    const { rerender } = renderWorkspace();
    fireEvent.click(await screen.findByTestId("sidebar-input-warehouses"));
    expect(screen.getByTestId("warehouses-tab-toolbar")).toBeInTheDocument();
    rerender(<Workspace modelId="p-median-brazil" userEmail="student@example.com" />);
    expect(await screen.findByTestId("input-map-tab")).toBeInTheDocument();
  });
});

// The global "Developed by hx1" AppFooter is intentionally NOT mounted on the
// model page (removed per user request) — it stays on AppShell/Landing and the
// auth pages (DeveloperCredit) only.
describe("Workspace — footer", () => {
  it("does not render the global AppFooter on the model page", () => {
    renderWorkspace();
    expect(screen.queryByTestId("app-footer")).not.toBeInTheDocument();
  });
});

// T9 — B4: Solution Summary (cost-summary) immediately follows Output Map.
describe("Workspace — output sidebar tab order (T9, B4)", () => {
  it("Solution Summary is the second Outputs sidebar entry, immediately after Output Map", () => {
    renderWorkspace();
    const sidebarOutputIds = Array.from(document.querySelectorAll('[data-testid^="sidebar-output-"]')).map(el =>
      el.getAttribute("data-testid"),
    );
    expect(sidebarOutputIds[0]).toBe("sidebar-output-output-map");
    expect(sidebarOutputIds[1]).toBe("sidebar-output-cost-summary");
  });
});

// C4.11 — defaultInputsForModel's max-coverage-us branch. This is
// the concrete new-scenario default POSTed by handleCreateConfirm; it must
// match maxCoverageInputsSchema's contract (BOTH mode fields present, high <
// max, no capacity) and must NOT carry `objective` — CH4O-5 makes that field
// server-derived and the write routes 422 a body that sends one, so shipping it
// in the default would make every new Chapter 4 scenario un-creatable.
describe("defaultInputsForModel — max-coverage-us", () => {
  const d = defaultInputsForModel("max-coverage-us");

  it("carries both unconditionally-required mode fields and starts with NO objective selected (CH4OS)", () => {
    expect(d.avgServiceDistCapMi).toBe(650);
    expect(d.coverageFloorDemand).toBe(0);
    expect(Object.prototype.hasOwnProperty.call(d, "objective")).toBe(false);
  });

  it("locks gap:0 / timeLimitSec:120 like every other model's default", () => {
    expect(d.gap).toBe(0);
    expect(d.timeLimitSec).toBe(120);
  });

  // CH4O-8 (§2.1/§2.5) — the exact locked default band array
  // `[450, 900, 1800, 3400]` in MILES (450 == the default highServiceDistMi;
  // 3400 == the default maxDistMi, above the dataset's longest
  // warehouse->customer pair of 3219 mi, so no customer is unassignable).
  // These are round teaching numbers, NOT conversions of the old km seeds.
  // Both service-distance defaults below are asserted TOGETHER and pinned to
  // their exact values so a future "tidy-up" cannot silently make them equal —
  // doing so would tighten the default solve to a different open set.
  it("has high < max thresholds (deliberately NOT coupled) and the locked default distanceBands array", () => {
    expect(d.highServiceDistMi).toBe(450);
    expect(d.maxDistMi).toBe(3400);
    expect(d.avgServiceDistCapMi).toBe(650);
    expect((d.highServiceDistMi as number)).toBeLessThan(d.maxDistMi as number);
    // The guard the comment above describes, asserted rather than only stated:
    // high and the avg-distance cap must never be made equal.
    expect(d.highServiceDistMi).not.toBe(d.avgServiceDistCapMi);
    // And maxDistMi must clear the dataset's longest pair.
    expect(d.maxDistMi as number).toBeGreaterThan(3219);
    expect(d.distanceBands).toEqual([450, 900, 1800, 3400]);
  });

  it("has no capacity concept (capacityMode 'none') and p within the 1..26 max-coverage-us bound", () => {
    expect(d.capacityMode).toBe("none");
    expect(d.p).toBe(3);
    expect(d.p as number).toBeGreaterThanOrEqual(1);
    expect(d.p as number).toBeLessThanOrEqual(26);
  });

  it("starts every scenario-local edit array empty", () => {
    expect(d.warehouseOverrides).toEqual([]);
    expect(d.customerOverrides).toEqual([]);
    expect(d.addedWarehouses).toEqual([]);
    expect(d.addedCustomers).toEqual([]);
    expect(d.distanceOverrides).toEqual([]);
  });
});

// ch9-tc-7 (reassigned from Task 4) — `defaultInputsForModel`'s
// two-echelon-jade-us branch must NOT seed a `transportCosts` key. Absence
// is what `transportCostsFromInputs`/`hasCustomTransportCosts` (lib/
// transportCosts.ts) read as "the textbook values" everywhere — a new
// scenario shipping the four literals would make every brand-new JADE
// scenario read as "custom" from creation, and nothing else in this repo
// would catch that regression.
describe("defaultInputsForModel — two-echelon-jade-us (ch9-tc)", () => {
  it("carries no transportCosts key", () => {
    const d = defaultInputsForModel("two-echelon-jade-us");
    expect(d.transportCosts).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(d, "transportCosts")).toBe(false);
  });
});

// C4.12 — Chen inputs UI wired end-to-end through Workspace: the objective
// mode toggle (which seeds the newly-required field AND clears the previous
// mode's field so only the active field persists), the derived-band resync on
// a threshold edit, and pMax=26 (ch4-mig-8) flowing to BOTH the Optimization
// Parameters tab. Integration tests (not the component-level ones)
// because the atomic seed/clear/resync logic lives in Workspace, and the
// save-payload assertion is what proves "only the active field is persisted".
describe("Workspace — Chen inputs UI (max-coverage-us, C4.12)", () => {
  const maxCoverageCoverageInputs = {
    objective: "coverage",
    p: 3,
    highServiceDistMi: 600,
    maxDistMi: 5000,
    avgServiceDistCapMi: 1000,
    coverageFloorDemand: 0,
    gap: 0,
    timeLimitSec: 120,
    capacityMode: "none",
    distanceBands: [600, 5000],
    warehouseOverrides: [],
    customerOverrides: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };
  const maxCoverageScenario = {
    id: 1,
    name: "Chen coverage",
    modelId: "max-coverage-us",
    inputs: maxCoverageCoverageInputs,
    result: null,
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  function renderChen() {
    mockUseGetScenario.mockReturnValue({ data: maxCoverageScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [maxCoverageScenario] } as unknown as ReturnType<typeof useListScenarios>);
    return render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
  }

  function openParamsTab() {
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
  }

  // CH4OS — `objective` is a student input again, so the save body carries it as-is.
  it("shows the avg-service-cap AND the editable coverage floor, and sends the student's objective in the save payload (CH4OS)", async () => {
    renderChen();
    openParamsTab();

    expect(screen.getByTestId("input-avg-service-cap")).toBeInTheDocument();
    expect(screen.getByTestId("input-coverage-floor")).toBeEnabled();
    expect(screen.queryByTestId("chen-objective-toggle")).not.toBeInTheDocument();
    expect(screen.queryByTestId("chen-objective-min_distance")).not.toBeInTheDocument();
    expect(screen.queryByTestId("chen-objective-coverage")).not.toBeInTheDocument();

    // This field commits on blur (Part D draft contract, canonicalUnit
    // resolved), same as the service-distance thresholds below — a bare
    // `fireEvent.change` only updates the draft text, not `localInputs`.
    const avgCap = screen.getByTestId("input-avg-service-cap");
    fireEvent.change(avgCap, { target: { value: "1200" } });
    fireEvent.blur(avgCap);
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args.scenarioId).toBe(1);
    expect(args.data.inputs).toMatchObject({ avgServiceDistCapMi: 1200, coverageFloorDemand: 0 });
    expect(args.data.inputs).toHaveProperty("objective", "coverage");
  });

  // chen-bands-units — superseded (was "... resyncs distanceBands to
  // [high, max] ... (D13/D19)"): D13/D19's unconditional derivation is
  // gone (amendment table). Chen's bands are now the dedicated LENS
  // (activeBandLens), and `updateChenServiceDistance` no longer touches
  // `distanceBands` at all — only the CONDITIONAL high-link retarget
  // (inside OptimizationParametersTab, on a band that happens to equal the
  // OLD high) still moves a band, and it moves the LENS, not `localInputs`.
  // The fixture's initial `distanceBands: [600, 5000]` contains 600 (the
  // old high), so editing high 600->700 retargets that band; the save
  // payload's `distanceBands` comes from `buildWholeInputPayload()`
  // (`{...localInputs, distanceBands: activeBandLens}`), not from
  // `updateChenServiceDistance` writing it directly. Also exercises the
  // real commit contract once `canonicalUnit` is threaded in: this field is
  // a raw-string draft now, committed on blur (Part D write path), not on
  // every keystroke.
  it("editing a service-distance threshold retargets a band equal to the old high, via the lens (not a localInputs derivation)", async () => {
    renderChen();
    openParamsTab();

    const input = screen.getByTestId("input-high-service-dist");
    fireEvent.change(input, { target: { value: "700" } });
    fireEvent.blur(input);
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    // The changed threshold and the retargeted lens both land in the SAME
    // whole-input save (buildWholeInputPayload's last-write-wins merge).
    const sent = args.data.inputs as Record<string, unknown>;
    expect(sent.highServiceDistMi).toBe(700);
    expect(sent.distanceBands).toEqual([700, 5000]);
  });

  // D27 — Chapter 4's P cap of 26. The Solve dialog's embedded copy is gone
  // (MPR-4a), so the Optimization Parameters tab is the one surface; this is
  // behavioural evidence, not a text match, and must not be weakened.
  it("caps P at 26 on the Optimization Parameters tab (27 unreachable, D27)", () => {
    vi.mocked(useGetDataset).mockImplementation((() => ({ data: { ...dataset, warehouses: manyCandidates(40) } })) as never);
    try {
      renderChen();
      openParamsTab();
      const tabThumb = screen.getByTestId("slider-p-value").querySelector('[role="slider"]');
      expect(tabThumb).toHaveAttribute("aria-valuemax", "26");
    } finally {
      vi.mocked(useGetDataset).mockImplementation((() => ({ data: dataset })) as never);
    }
  });

  // chen-bands-units — superseded (was "hides the distance-band editor ...
  // D13/D19"): Chen's bands are no longer derived/hidden in the tab — Part A
  // re-enabled the free add/remove chip editor there.
  it("shows the free-edit band chip editor for Chen on the tab", () => {
    renderChen();

    openParamsTab();
    expect(screen.getByTestId("button-bands-plus")).toBeInTheDocument();
    expect(screen.getByTestId("button-remove-band-600")).toBeInTheDocument();
    expect(screen.getByTestId("button-remove-band-5000")).toBeInTheDocument();
  });

  // CH4O-2 review finding (Important 1) — positive coverage for the three
  // things deleting the two-step machinery RESTORED. Without this, the
  // suite would be equally green with `timing={undefined}` or the stepper's
  // old `!stepState.isMaxCoverage &&` prefix still in place as a Chapter-4
  // special case.
  it("reads exactly 'Run Optimizer' with no step label (CH4O-2)", () => {
    renderChen();
    expect(screen.getByTestId("button-run-optimizer")).toHaveTextContent("Run Optimizer");
  });

  // CH4O-2 review finding (Important 1), second half — the result-history
  // stepper used to be suppressed for max-coverage-us via
  // `!stepState.isMaxCoverage && resultHistoryState.items.length > 0`;
  // deleting that machinery means Chapter 4 now gets the same stepper every
  // other model has always had. Follows the exact recipe the dirty-nav
  // describe block above already uses for p-median-us
  // (`buildTwoEntryHistoryAtLatest`) — a solve completing appends the first
  // history entry, which is what makes the stepper's render condition
  // (`resultHistoryState.items.length > 0`) true.
  it("shows the result-history stepper once a solve completes (CH4O-2 — no longer excluded)", async () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 9 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 9, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    const view = renderChen();

    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    const solvedScenario = {
      ...maxCoverageScenario,
      result: {
        status: "optimal" as const, objective: 42, runTimeSec: 0.2, quality: "Proven optimal",
        edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      },
      stale: false,
    };
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);

    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();
  });

  // CH4OS — the history entry's own objective goes into the CREATE body unchanged; the server keeps it at any floor (only an absent objective at a positive floor is stored as min_distance).
  it("carries the history entry's objective into the Save-as-scenario CREATE body (CH4OS)", async () => {
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 11 }),
    );
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: { id: 11, status: "succeeded", error: null, resultSummary: null } }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>
    );
    const view = renderChen();

    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    const solvedScenario = {
      ...maxCoverageScenario,
      result: {
        status: "optimal" as const, objective: 42, runTimeSec: 0.2, quality: "Proven optimal",
        edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
      },
      stale: false,
    };
    mockUseGetScenario.mockReturnValue({ data: solvedScenario } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();

    // MPR-4b — Save is only offered on an older run: solve a second time, then step back.
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: { ...solvedScenario, result: { ...solvedScenario.result, objective: 43 } } } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    fireEvent.click(await screen.findByTestId("button-result-back"));

    const created = { ...solvedScenario, id: 99, name: "Chen coverage (saved run)", result: null };
    mockCreateScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (s: typeof created) => void }) => {
      opts.onSuccess(created);
    });

    fireEvent.click(screen.getByTestId("button-save-as-scenario"));

    expect(mockCreateScenario.mutate).toHaveBeenCalledTimes(1);
    const [args] = mockCreateScenario.mutate.mock.calls[0];
    expect(args.data.modelId).toBe("max-coverage-us");
    // The fixture's own inputs carry `objective: "coverage"` (asserted here
    // so a future fixture edit can't silently make this test vacuous), and
    // the CREATE body must not.
    expect(maxCoverageCoverageInputs).toHaveProperty("objective", "coverage");
    expect(args.data.inputs).toMatchObject({ coverageFloorDemand: 0, avgServiceDistCapMi: 1000 });
    expect(args.data.inputs).toHaveProperty("objective", "coverage");
  });

  // CH4O-P1 (whole-branch review, Important 1) — `handleSolve`'s
  // save-before-solve branch used to store the REQUEST payload as the
  // last-saved snapshot. For max-coverage-us that payload has had `objective`
  // stripped (`withoutServerOwnedInputs`) while `localInputs` still carries
  // the server-derived value, so `isDirty` (a JSON.stringify comparison) went
  // permanently true: the toolbar showed "Unsaved changes" with Save enabled
  // for the rest of the session with nothing actually unsaved, and the
  // dirty-nav prompt then blocked result-history browsing on a lie (choosing
  // Discard there would have dropped `objective` out of the draft).
  //
  // The three pre-existing strip tests cannot catch this: they assert the
  // PATCH/CREATE *body* and never drive `onSuccess` at all. This one drives
  // `onSuccess` with a response shaped like the real row — the body without
  // `objective`, the response WITH it, which is exactly the asymmetry that
  // produced the bug — and asserts the user-visible dirty state, not the ref.
  it("solving a dirty Chapter 4 draft leaves it CLEAN afterwards — the response row is adopted, not the stripped request body (CH4O-P1)", async () => {
    // The server derives and persists `objective` FROM the coverage floor, so the row it responds with carries a
    // key the body could not legally contain. Faithfully asymmetric on purpose.
    mockPatchScenario.mockImplementation(async (_id, body) => ({
      ...maxCoverageScenario,
      inputs: { ...(body.inputs as Record<string, unknown>), objective: "coverage" },
    }) as never);
    mockSolveScenario.mutate.mockImplementation((_vars: unknown, opts: { onSuccess: (r: { jobId: number }) => void }) =>
      opts.onSuccess({ jobId: 12 }),
    );
    // MPR-4b — the chip swaps the autosave indicator for "Solving…" while a job runs, so let this one finish.
    mockUseGetSolveJob.mockImplementation((_s: number, jobId: number) =>
      (jobId ? { data: { id: 12, status: "succeeded", error: null, resultSummary: null } } : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>);
    renderChen();
    openParamsTab();

    const avgCap = screen.getByTestId("input-avg-service-cap");
    fireEvent.change(avgCap, { target: { value: "1200" } });
    fireEvent.blur(avgCap);

    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    // The flush ran (objective sent as-is), and the solve was enqueued only after it resolved.
    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
    const solveSaveBody = mockPatchScenario.mock.calls[0][1];
    expect(solveSaveBody.inputs).toMatchObject({ avgServiceDistCapMi: 1200 });

    // The fix itself: adopting the response row (with `objective`) leaves nothing to write, so no second PATCH
    // follows and the indicator settles on Saved, not on a draft that disagrees with the server forever.
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));
    await new Promise(r => setTimeout(r, 30));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
  });
  // ── CH4OS (spec §6.1) — Solve is gated on the LOCAL draft ─────────────────
  const OBJECTIVE_HINT = "Choose an objective — Max coverage or Min distance — before solving.";

  it("floor 0 with no stored objective: nothing selected, Run Optimizer disabled with the hint; choosing re-enables it with no save", () => {
    const { objective: _o, ...noObjective } = maxCoverageCoverageInputs;
    void _o;
    const unselected = { ...maxCoverageScenario, inputs: noObjective };
    mockUseGetScenario.mockReturnValue({ data: unselected } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [unselected] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    openParamsTab();

    expect(screen.getByTestId("objective-coverage")).not.toBeChecked();
    expect(screen.getByTestId("objective-min-distance")).not.toBeChecked();
    const run = screen.getByTestId("button-run-optimizer");
    expect(run).toBeDisabled();
    expect(run).toHaveAttribute("title", OBJECTIVE_HINT);

    fireEvent.click(screen.getByTestId("objective-coverage"));
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();
  });

  it("the objective selector stays visible and keeps its choice at any floor", () => {
    renderChen();   // stored objective "coverage", floor 0
    openParamsTab();
    expect(screen.getByTestId("objective-coverage")).toBeChecked();

    fireEvent.change(screen.getByTestId("input-coverage-floor"), { target: { value: "5" } });
    expect(screen.getByTestId("objective-coverage")).toBeChecked();
    expect(screen.getByTestId("derived-model-line")).toHaveTextContent("coverage floor not applied");
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();

    fireEvent.click(screen.getByTestId("objective-min-distance"));
    expect(screen.getByTestId("objective-min-distance")).toBeChecked();
    expect(screen.getByTestId("derived-model-line")).toHaveTextContent("Model 1, then Model 2");

    fireEvent.change(screen.getByTestId("input-coverage-floor"), { target: { value: "0" } });
    expect(screen.getByTestId("objective-min-distance")).toBeChecked();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();
  });

  it("Run optimizer disables from the same local draft, with the hint as its title, and re-enables on a choice", () => {
    // A positive stored floor with no objective is solvable (Model 1, then
    // Model 2); editing the floor to 0 on the tab leaves no objective and blocks Run.
    const { objective: _o, ...noObjective } = maxCoverageCoverageInputs;
    void _o;
    const unselected = { ...maxCoverageScenario, inputs: { ...noObjective, coverageFloorDemand: 5 } };
    mockUseGetScenario.mockReturnValue({ data: unselected } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [unselected] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    openParamsTab();
    fireEvent.change(screen.getByTestId("input-coverage-floor"), { target: { value: "0" } });

    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("title", OBJECTIVE_HINT);

    fireEvent.click(screen.getByTestId("objective-min-distance"));
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();
  });
  it("QFX-3: Run optimizer shows the same objective hint and is disabled; choosing re-enables it", () => {
    const { objective: _o, ...noObjective } = maxCoverageCoverageInputs;
    void _o;
    const unselected = { ...maxCoverageScenario, inputs: noObjective };
    mockUseGetScenario.mockReturnValue({ data: unselected } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [unselected] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    openParamsTab();
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("title", OBJECTIVE_HINT);
    expect(screen.getByTestId("button-run-optimizer")).toHaveAttribute("aria-describedby", "run-optimizer-reason");
    expect(screen.getByTestId("run-optimizer-reason")).toHaveTextContent(OBJECTIVE_HINT);
    fireEvent.click(screen.getByTestId("objective-coverage"));
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(screen.queryByTestId("run-optimizer-reason")).not.toBeInTheDocument();
    expect(screen.getByTestId("button-run-optimizer")).not.toHaveAttribute("aria-describedby");
  });

  it("QFX-3: the parameters tab renders a single instance and no Solve button", () => {
    renderChen();
    openParamsTab();
    expect(screen.getAllByTestId("optimization-parameters-tab")).toHaveLength(1);
    expect(screen.queryByTestId("button-tab-solve")).not.toBeInTheDocument();
  });
});

// ch4-mig-8 — the p cap is declared in the manifest, the Zod schema, and
// Workspace.tsx; this asserts the UI site reads the same value the
// manifest/schema cap at, because changing some-but-not-all of them leaves a
// surface where p=26 is rejected with no server involvement and no error
// naming the real cause.
it("caps p at 26 in the single pMax declaration for max-coverage-us (MIG-8)", () => {
  const src = readFileSync(
    path.resolve(__dirname, "../pages/Workspace.tsx"), "utf8",
  );
  const caps = [...src.matchAll(/modelId === "max-coverage-us" \? (\d+)/g)].map(m => m[1]);
  // CH4UX-6 — ONE pMax declaration now: the hoisted base prop object. The
  // dialog arm was deleted as dead (CH4UX-6) and the dialog itself in MPR-4a.
  // NOTE: this regex needs `modelId === "max-coverage-us" ? <n>` unbroken on
  // ONE line — reformatting the ternary across lines silently drops a match.
  // CH4UX-6 review (Finding 6) — the symmetric trap, cross-referenced here
  // because its primary warning lives at the `Workspace.tsx` call site and
  // the pair should be findable from either end: this reads the file as
  // SOURCE TEXT, so a COMMENT that quotes the ternary counts as a match too.
  // Explaining why an arm was deleted by quoting it verbatim re-breaks this
  // test, for a comment. Describe the deleted arm; never quote it.
  // The REAL cap guard is the D27 test's DOM assertion (tab thumb
  // aria-valuemax=26), which is behavioural evidence rather than a source grep.
  expect(caps).toEqual(["26"]);
});

// C4.13 — Chen (max-coverage-us) full Input-Map parity: it's single-echelon
// warehouse→customer like p-median, so every Workspace GATE that lists the
// p-median models must also list Chen, or a tab silently renders nothing / has
// no Save. This block asserts each enumerated gate renders real content for a
// Chen scenario (a stale allowlist on any one of them fails here — the whole
// point of the gate sweep), plus the move→purge→Save→server-refill loop that
// makes C4.7's added-entity estimator correct. This is the exact recurring
// bug class ("shared component's per-model gate updated for one model, forgotten
// for a sibling") the repo has hit 6+ times, so every gate gets its own assertion.
describe("Workspace — Chen Input-Map parity + all gates (C4.13)", () => {
  const maxCoverageCoverageInputs = {
    objective: "coverage",
    p: 3,
    highServiceDistMi: 600,
    maxDistMi: 5000,
    avgServiceDistCapMi: 1000,
    coverageFloorDemand: 0,
    gap: 0,
    timeLimitSec: 120,
    capacityMode: "none",
    distanceBands: [600, 5000],
    warehouseOverrides: [],
    customerOverrides: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };
  const maxCoverageScenario = {
    id: 1,
    name: "Chen coverage",
    modelId: "max-coverage-us",
    inputs: maxCoverageCoverageInputs,
    result: null,
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  function renderChen(inputsOverride?: Record<string, unknown>) {
    const s = inputsOverride ? { ...maxCoverageScenario, inputs: { ...maxCoverageCoverageInputs, ...inputsOverride } } : maxCoverageScenario;
    mockUseGetScenario.mockReturnValue({ data: s } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [s] } as unknown as ReturnType<typeof useListScenarios>);
    return render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
  }

  // GATE: isEditableInputTab (input-map branch) + the InputMapTab
  // "pmedian"-mode render branch (Chen uses the fallback, no separate mode).
  // SCU-1.5 (spec B1.2) — inverts COSM-2: Chen's Save is back INLINE in the
  // Layers row (`showInlineSave` is deleted; `saveInLayersRow` lists
  // max-coverage-us), so the shared toolbar row does not render on this view.
  it("input-map gate: renders the pmedian-mode Input Map with no Save and no shared toolbar row, for a Chen scenario", () => {
    renderChen();

    // Input Map is one-shot seeded active on mount (didSeedTabRef).
    expect(screen.getByTestId("input-map-tab")).toBeInTheDocument();
    expect(screen.getByTestId("pmedian-map-toolbar")).toBeInTheDocument();

    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
    expect(screen.queryByTestId("workspace-toolbar-row")).not.toBeInTheDocument();
  });

  // GATE: isEditableInputTab (warehouses branch) + the Warehouses render branch.
  it("warehouses gate: renders the real WarehousesTab, with no Save, for a Chen scenario", () => {
    renderChen();
    fireEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(screen.getByText("CHI")).toBeInTheDocument();
    expect(screen.getByText("Chicago, IL")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });

  // GATE: isEditableInputTab (customers branch) + the Customers render branch.
  it("customers gate: renders the real CustomersTab, with no Save, for a Chen scenario", () => {
    renderChen();
    fireEvent.click(screen.getByTestId("sidebar-input-customers"));
    expect(screen.getByText("C1")).toBeInTheDocument();
    expect(screen.getByText("New York, NY")).toBeInTheDocument();
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });

  // GATE: isEditableInputTab (distances branch) + the DistancesTab render
  // branch. Chen's manifest declares supportsReferenceDistances (raw-mile base
  // matrix, C4.4), so the reference section renders (proves referenceCapable is
  // wired, not just that the tab shows).
  it("distances gate: renders DistancesTab with the base-reference section (supportsReferenceDistances), with no Save, for a Chen scenario", () => {
    renderChen();
    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.queryByTestId("tab-content-placeholder")).not.toBeInTheDocument();
    expect(screen.getByTestId("distances-reference-section")).toBeInTheDocument();
    expect(screen.queryByTestId("button-save")).not.toBeInTheDocument();
  });

  // Step 1b — the move→purge→Save→server-refill loop, end-to-end through
  // Workspace's real wiring: an added warehouse's owned distanceOverrides are
  // purged client-side on move, and the Save response's freshly-estimated rows
  // (what C4.7's fillEstimatedMaxCoverageDistances refills server-side) are adopted
  // and shown as an Estimated chip on the Distances tab. `km` unit is implicit
  // in the row (Chen's manifest distanceUnit) — this is the input-side
  // distanceOverrides grid, not a unit-labelled output export.
  it("move-then-autosave refill: moving an added warehouse purges its distance row, and the response's fresh estimated row is adopted + shown on Distances", async () => {
    renderChen({
      addedWarehouses: [{ id: "aw-cn-1", displayCode: "WH-CN-01", city: "Shenzhen", state: "", lat: 22.54, lng: 114.06, capacity: null, status: "active" }],
      distanceOverrides: [{ fromId: "aw-cn-1", toId: "C1", distance: 500, estimated: true }],
    });
    // Server response: C4.7's estimator refilled the purged pair with a fresh estimate for the moved warehouse.
    mockPatchScenario.mockImplementationOnce(async (_id, body) => ({
      ...maxCoverageScenario,
      inputs: { ...(body.inputs as Record<string, unknown>), distanceOverrides: [{ fromId: "aw-cn-1", toId: "C1", distance: 333.3, estimated: true }] },
    }) as never);

    // Input Map is seeded active. Marker order = [...warehouses, ...added, ...customers]
    // = [CHI, FILL0..8 (the shared fixture's padding), aw-cn-1, C1]; right-click the added warehouse.
    const markers = document.querySelectorAll(".leaflet-marker-icon");
    fireEvent.contextMenu(markers[dataset.warehouses.length]);
    fireEvent.click(screen.getByTestId("map-action-move"));
    const mapEl = document.querySelector(".leaflet-container") as HTMLElement;
    fireEvent.click(mapEl, { clientX: 15, clientY: 15 });
    fireEvent.click(screen.getByTestId("move-confirm-confirm"));

    // The autosaved inputs have the moved warehouse's own distance row purged.
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const [, saveBody] = mockPatchScenario.mock.calls[0];
    expect((saveBody.inputs as typeof maxCoverageCoverageInputs).distanceOverrides).toEqual([]);
    await waitFor(() => expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved"));

    fireEvent.click(screen.getByTestId("sidebar-input-distances"));
    expect(screen.getByTestId("row-distance-aw-cn-1-C1")).toHaveTextContent("Estimated");
  });
});

// SSC-T1 — non-JADE ServiceStats live coverage: Workspace now wires the live
// `presentationBands` lens (= the dedicated band lens, the same value already
// fed to the Output Map) into ServiceStatsTab for EVERY distance-band model,
// not just JADE. CH4O-P1 — "EXCEPT max-coverage-us … stays frozen" used to
// stand here and is wrong: chen-bands-units (Part A/D, decision 1d) removed
// that carve-out, the call site passes `presentationBands` unconditionally,
// and the second test below asserts Chen's LIVE recompute. Verified end-to-end through the real
// Workspace render (not just ServiceStatsTab's own component-level tests),
// proving the wiring at the actual call site, not just the component's
// internal gate.
describe("Workspace — SSC-T1 non-JADE ServiceStats live coverage wiring", () => {
  const solvedPmedianInputs = {
    ...pmedianInputs,
    // Deliberately different from the frozen result's own bandCoverage
    // boundary/percent below — a passing "live" assertion proves this edited
    // value (not the frozen one) drove the rendered bars.
    distanceBands: [999],
  };
  const solvedPmedianScenario = {
    id: 1,
    name: "Solved p-median",
    modelId: "p-median-us",
    inputs: solvedPmedianInputs,
    result: {
      status: "optimal" as const,
      objective: 100,
      runTimeSec: 0.1,
      quality: "Proven optimal",
      edges: [{ fromId: "CHI", toId: "C1", flow: 100, distance: 42.1 }],
      metrics: { bandCoverage: [{ band: 50, percent: 10 }] },
      details: {},
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  it("passes presentationBands to ServiceStats for a non-JADE distance-band model (p-median-us) — bars recompute from the live edited bands, not the frozen ones", () => {
    mockUseGetScenario.mockReturnValue({ data: solvedPmedianScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedPmedianScenario] } as unknown as ReturnType<typeof useListScenarios>);
    renderWorkspace();

    fireEvent.click(screen.getByTestId("sidebar-output-service-stats"));

    // Live band (999, 100% — the only edge is well within it), not the
    // frozen 50/10%.
    expect(screen.getByTestId("service-stats-band-999")).toHaveTextContent("100%");
    expect(screen.queryByTestId("service-stats-band-50")).not.toBeInTheDocument();
  });

  const maxCoverageCoverageInputsForBands = {
    objective: "coverage",
    p: 3,
    highServiceDistMi: 600,
    maxDistMi: 5000,
    avgServiceDistCapMi: 1000,
    coverageFloorDemand: 0,
    gap: 0,
    timeLimitSec: 120,
    capacityMode: "none",
    // CH4O-P1 — deliberately different from the frozen result's own
    // bandCoverage boundary below (600/66%) so the test it feeds is
    // discriminating: Chen's bars ARE live, so this value is what must drive
    // the rendered bars. If a future change re-froze them on
    // result.metrics.bandCoverage, 600/66% would render instead and the test
    // below would catch it. (The earlier comment here claimed the reverse —
    // that a live recompute was the failure mode.)
    distanceBands: [111],
    warehouseOverrides: [],
    customerOverrides: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };
  const solvedMaxCoverageScenario = {
    id: 1,
    name: "Solved Chen coverage",
    modelId: "max-coverage-us",
    inputs: maxCoverageCoverageInputsForBands,
    result: {
      status: "optimal" as const,
      objective: 66.6667,
      runTimeSec: 0.3,
      quality: "optimal",
      edges: [{ fromId: "wh-40", toId: "cs-1", flow: 100, distance: 300 }],
      metrics: { weightedAvgDistance: 300, bandCoverage: [{ band: 600, percent: 66 }] },
      details: { objective: "coverage", coveragePct: 66.6667, coveredDemand: 100, uncoveredPct: 33.3333 },
      solverUsed: "CBC",
      infeasibilityReason: null,
    },
    stale: false,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };

  // chen-bands-units, Part A/D (decision 1d), Task 14 Step C — superseded
  // (was "does NOT pass presentationBands ... bars stay frozen"): the
  // deliberate Chen carve-out is REMOVED. Chen now computes LIVE like its
  // five siblings, from the SAME dedicated band lens (seeded from this
  // scenario's `distanceBands: [111]`), not the frozen
  // `result.metrics.bandCoverage` (600/66%). The one edge (distance 300)
  // exceeds the single 111 boundary, so it falls entirely into the
  // overflow bucket.
  it("Chen computes LIVE band coverage from the dedicated lens, like its five siblings (bars no longer frozen)", () => {
    mockUseGetScenario.mockReturnValue({ data: solvedMaxCoverageScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedMaxCoverageScenario] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);

    fireEvent.click(screen.getByTestId("sidebar-output-service-stats"));

    // Live band (111, 0% — the only edge at distance 300 exceeds it) plus
    // an overflow row (100%) — NOT the frozen 600/66% from
    // result.metrics.bandCoverage.
    expect(screen.getByTestId("service-stats-band-111")).toHaveTextContent("0%");
    expect(screen.getByTestId("service-stats-band--1")).toHaveTextContent("100%");
    expect(screen.queryByTestId("service-stats-band-600")).not.toBeInTheDocument();
  });
});

describe("CH4OS — the student's objective is sent as-is", () => {
  const minDistanceInputs = {
    objective: "min_distance",
    p: 3, highServiceDistMi: 600, maxDistMi: 5000, avgServiceDistCapMi: 1000,
    coverageFloorDemand: 0, gap: 0, timeLimitSec: 120, capacityMode: "none",
    distanceBands: [600, 5000], warehouseOverrides: [], customerOverrides: [],
    addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
  };
  const seededScenario = {
    id: 1, name: "Chen min distance", modelId: "max-coverage-us", inputs: minDistanceInputs,
    result: null, stale: false, createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
  };

  it("a PATCH carries the chosen min_distance objective and the floor", async () => {
    mockUseGetScenario.mockReturnValue({ data: seededScenario } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [seededScenario] } as unknown as ReturnType<typeof useListScenarios>);
    render(<Workspace modelId="max-coverage-us" userEmail="student@example.com" />);
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    const avgCap = screen.getByTestId("input-avg-service-cap");
    fireEvent.change(avgCap, { target: { value: "1200" } });
    fireEvent.blur(avgCap);
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    const args = await autosavedArgs();
    expect(args.data.inputs).toMatchObject({ objective: "min_distance", coverageFloorDemand: 0, avgServiceDistCapMi: 1200 });
  });
});

// CH4O-2 — CH4UX-1 ("Chapter 4 outputs are locked until Step 1 solves") and
// COSM-2 ("Chapter 4's step toggle renders in the toolbar row") both tested
// the now-deleted two-step workflow (the server-derived `steps` projection,
// the step toggle, and the early Step-1-only output unlock). Chapter 4 now
// behaves exactly like every other model: outputs are gated by
// `hasFreshSolvedRun` alone (already covered by this file's many other
// models' tests), and there is no step toggle to render anywhere.

// ── CH4UX-6 — the solve overlay owns running + failed ────────────────────────
describe("CH4UX-6 — the solve overlay owns the running and failed phases", () => {
  // Enqueue succeeds and hands back a job id.
  function enqueueSucceeds(jobId = 77) {
    mockSolveScenario.mutate.mockImplementation(
      (_vars: unknown, opts: { onSuccess?: (r: { jobId: number }) => void }) => opts?.onSuccess?.({ jobId }),
    );
  }
  // Deviation from the brief's draft, deliberate: the poll mock is gated on
  // `jobId` (this file's established pattern), NOT an unconditional
  // `mockReturnValue`. An unconditional one returns a terminal job on the
  // very FIRST render — before any click — so the poll effect would set
  // phase "failed" at mount, the header Run button would already be
  // disabled, and `openAndSolve()` could never open the dialog. Gating on
  // `jobId` means `data` is undefined until `pollingJobId` is set by the
  // enqueue's onSuccess, which is what makes these assertions about the
  // click rather than about mount.
  function jobSnapshot(over: Record<string, unknown>) {
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? {
            data: {
              id: 77,
              queuedAt: "2026-01-01T00:00:00Z",
              startedAt: "2026-01-01T00:00:01Z",
              finishedAt: "2026-01-01T00:00:04Z",
              ...over,
            },
          }
        : { data: undefined }) as unknown as ReturnType<typeof useGetSolveJob>,
    );
  }
  function openAndSolve() {
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
  }

  it("shows the overlay the moment Run optimizer is pressed, and never a solve dialog", () => {
    enqueueSucceeds();
    renderWorkspace();
    openAndSolve();
    expect(document.querySelector('[data-testid^="solve-dialog-"]')).toBeNull();
    expect(screen.getByTestId("solve-progress-overlay")).toBeInTheDocument();
  });

  it("disables the header Run button while a solve is in flight", () => {
    enqueueSucceeds();
    renderWorkspace();
    openAndSolve();
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
  });

  it("surfaces an async job failure on the overlay's error card", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "failed", errorMessage: "Solver ran out of time.", errorCode: "TIMEOUT" });
    renderWorkspace();
    openAndSolve();
    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Solver ran out of time.");
  });

  // A5's contract: the permanent `errorMessage` wins over the DEPRECATED
  // `error` alias. This assertion moves here from the old dialog tests.
  it("prefers errorMessage over the deprecated error alias", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "failed", errorMessage: "Permanent message.", error: "legacy alias" });
    renderWorkspace();
    openAndSolve();
    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Permanent message.");
  });

  // Both known codes still produce a truthful safe message; NEITHER controls
  // which actions render any more (Adjust/Close are unconditional).
  it.each(["SOLVE_FAILED", "TIMEOUT"] as const)(
    "shows the same Adjust/Close contract for errorCode %s",
    code => {
      enqueueSucceeds();
      jobSnapshot({ status: "failed", errorMessage: `failed: ${code}`, errorCode: code });
      renderWorkspace();
      openAndSolve();
      expect(screen.getByTestId("solve-progress-error")).toHaveTextContent(`failed: ${code}`);
      expect(screen.getByTestId("solve-progress-adjust")).toBeInTheDocument();
      expect(screen.getByTestId("solve-progress-close")).toBeInTheDocument();
    },
  );

  it("surfaces a save rejection on the same overlay error card", async () => {
    let failWrite: () => void = () => undefined;
    mockPatchScenario.mockImplementationOnce(
      () => new Promise((_resolve, reject) => { failWrite = () => reject(Object.assign(new Error("HTTP 422"), { status: 422, data: { error: "P must be at least 1." } })); }),
    );
    renderWorkspace();
    // Make the draft dirty so handleSolve flushes the autosave first (this file's existing dirty-edit moves).
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    openAndSolve();
    await waitFor(() => expect(mockPatchScenario).toHaveBeenCalledTimes(1));
    await act(async () => { failWrite(); });
    expect(await screen.findByTestId("solve-progress-error")).toHaveTextContent("P must be at least 1.");
    expect(mockSolveScenario.mutate).not.toHaveBeenCalled();
  });

  it("Adjust & re-solve opens Optimization Parameters and clears the failed job's clock", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "failed", errorMessage: "Solver ran out of time.", errorCode: "TIMEOUT" });
    renderWorkspace();
    openAndSolve();
    expect(screen.getByTestId("solve-progress-elapsed")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("solve-progress-adjust"));
    expect(screen.getByTestId("optimization-parameters-tab")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    // NOTE (honesty about what this last line proves): the overlay is
    // unmounted at phase "idle", so this passes for that reason alone — it
    // does NOT by itself prove the retained job snapshot was cleared. The
    // next test is the one that discriminates that.
    expect(screen.queryByTestId("solve-progress-elapsed")).toBeNull();
  });

  // The actual reason `resetSolveState()` clears `lastJobSnapshot`: without
  // it, the NEXT run's overlay opens showing the PREVIOUS job's frozen
  // total until the first poll lands. Verified discriminating — dropping
  // `setLastJobSnapshot(null)` from the helper fails this and nothing else.
  it("a re-solve after a failure starts with a clean clock, not the previous job's frozen total", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "failed", errorMessage: "Solver ran out of time.", errorCode: "TIMEOUT" });
    renderWorkspace();
    openAndSolve();
    expect(screen.getByTestId("solve-progress-elapsed")).toHaveTextContent("Queued 1s · Solving 3s");

    fireEvent.click(screen.getByTestId("solve-progress-adjust"));
    // Second run, poll not yet returned: nothing timing-related is known.
    mockUseGetSolveJob.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetSolveJob>);
    fireEvent.click(screen.getByTestId("button-run-optimizer"));

    expect(screen.getByTestId("solve-progress-overlay")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-elapsed")).toBeNull();
  });

  it("Close dismisses the overlay without navigating to Optimization Parameters", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "failed", errorMessage: "Solver ran out of time.", errorCode: "TIMEOUT" });
    renderWorkspace();
    openAndSolve();
    fireEvent.click(screen.getByTestId("solve-progress-close"));
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    expect(screen.queryByTestId("optimization-parameters-tab")).toBeNull();
    // CH4UX-6 review (Finding 5) — Close and Adjust call the SAME
    // `resetSolveState()`, but only Adjust's release was covered (by the
    // clean-clock test). Without this line, Close's wiring to the lock
    // release is unasserted, and a Close that dismissed the overlay while
    // leaving `solveInFlightRef` raised would pass: Solve would then be
    // permanently inert with nothing on screen to explain it.
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    // Honesty about the line above: it is IMPLIED by the overlay being gone
    // — the button's `disabled` and the overlay's `open` both derive from
    // `solvePhase === "idle"` — so it documents the contract rather than
    // adding coverage, and no mutation fails it alone. This next part is the
    // discriminating half, and it is the one that matters: `solveInFlightRef`
    // is a REF, so a stuck `true` renders nothing differently — the button
    // would look perfectly enabled while `handleSolve` silently returned
    // early on every click, with no visible cause.
    mockSolveScenario.mutate.mockClear();
    openAndSolve();
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
  });

  // CH4UX-6 review (Finding 3) — the dialog→overlay handoff is a
  // `react-remove-scroll` / body-`pointer-events` transition. Radix's
  // DismissableLayer writes `document.body.style.pointerEvents = "none"` in
  // jsdom too, so both halves are checkable here rather than only in a
  // browser.
  //
  // This one caught a REAL defect rather than confirming an assumption.
  // Before `SolveProgressOverlay` grew its `onOpenAutoFocus` handler,
  // `document.activeElement` was <body> at this point and STAYED there
  // across a macrotask and an animation frame (all three measured): the
  // Dialog restores focus to `button-run-optimizer`, which `solvePhase !==
  // "idle"` has just disabled, and the running branch has no focusable child
  // to catch the fallback. A keyboard user was stranded outside a modal that
  // had already inerted the page.
  it("moves focus into the overlay when Solve is pressed, and inerts the page behind it", () => {
    enqueueSucceeds();
    renderWorkspace();
    openAndSolve();

    const overlay = screen.getByTestId("solve-progress-overlay");
    expect(overlay).toContainElement(document.activeElement as HTMLElement);
    // MEASURED deviation from the review's drafted `not.toBe("none")` for
    // this moment: with the overlay OPEN the body is legitimately "none" —
    // that is the modality working, not a stuck body. Asserting the
    // opposite here would assert the modal is broken. The `not.toBe("none")`
    // check is the meaningful one after close; see the next test.
    expect(document.body.style.pointerEvents).toBe("none");
  });

  it("releases the page's pointer events once the overlay is closed", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "failed", errorMessage: "Solver ran out of time.", errorCode: "TIMEOUT" });
    renderWorkspace();
    openAndSolve();
    expect(document.body.style.pointerEvents).toBe("none");

    fireEvent.click(screen.getByTestId("solve-progress-close"));
    // Asserted BEFORE the unmount check deliberately, so this line is the
    // one a "body never got restored" mutation fails — behind the unmount
    // check it would be unreachable and its failability unprovable.
    // A stuck "none" here is the classic two-modals-handing-off failure: the
    // page stays permanently uninteractive with nothing on screen to explain
    // why. Every other test in this block drives the overlay with
    // `fireEvent`, which bypasses pointer-events entirely and would never
    // notice.
    expect(document.body.style.pointerEvents).not.toBe("none");
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
  });

  // CH4UX-6 review (Finding 1) — the poll's own error state. `refetchInterval`
  // returns false whenever `query.state.data?.status` is undefined, so a
  // failed or 404'd poll stops polling SILENTLY. Without the `isError`
  // branch the phase stays "solving" behind a modal that has no Close and
  // prevents Escape — page reload only. This asserts the way OUT exists.
  it("turns a failed poll into a dismissible error rather than an unrecoverable modal lock", () => {
    enqueueSucceeds();
    mockUseGetSolveJob.mockImplementation((_scenarioId: number, jobId: number) =>
      (jobId
        ? { data: undefined, isError: true }
        : { data: undefined, isError: false }) as unknown as ReturnType<typeof useGetSolveJob>,
    );
    renderWorkspace();
    openAndSolve();

    expect(screen.getByTestId("solve-progress-error")).toHaveTextContent("Lost contact with the solve job.");
    expect(screen.getByTestId("solve-progress-close")).toBeInTheDocument();
    // MPF-1 (F9): a lost poll is a connectivity failure — Try again, not Adjust.
    expect(screen.getByTestId("solve-progress-try-again")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-adjust")).toBeNull();

    // And the escape actually works — including releasing the in-flight lock.
    fireEvent.click(screen.getByTestId("solve-progress-close"));
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
  });

  it("removes the overlay and opens Output Map on success", () => {
    enqueueSucceeds();
    jobSnapshot({ status: "succeeded" });
    renderWorkspace();
    openAndSolve();
    // COSM-1 — same content-surface assertion as the successful-poll case
    // above: sidebar aria-current plus the content region having swapped off
    // Input Map (this fixture's `result` is null, so the Output Map view
    // renders its own not-yet-solved StaleOutputBanner branch).
    expect(screen.getByTestId("sidebar-output-output-map")).toHaveAttribute("aria-current", "true");
    expect(screen.queryByTestId("input-map-tab")).not.toBeInTheDocument();
    expect(screen.getByTestId("no-results-notice")).toBeInTheDocument();
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
  });

  // CH4UX-6 review (Finding 2) — "Save as scenario" is the SECOND enqueue
  // path. It used to call `solveScenario.mutate` + `setPollingJobId`
  // directly, touching neither the phase nor the in-flight lock: the solve
  // ran with no overlay, the header Run button stayed live beside it, and a
  // failure of THAT job still raised the modal error card — whose "Adjust &
  // re-solve" would open Optimization Parameters for a scenario the student had
  // never opened. Both callers now share `enqueueSolve`.
  it("shows the same overlay lifecycle when the solve is enqueued by Save as scenario", async () => {
    const resultA = {
      status: "optimal" as const, objective: 111, runTimeSec: 0.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
    const scenarioWithA = { ...scenario, inputs: { ...pmedianInputs, p: 3 }, result: resultA, stale: false };

    enqueueSucceeds();
    jobSnapshot({ status: "succeeded" });
    const view = renderWorkspace();

    // Build one history entry so the Save-as-scenario button exists.
    openAndSolve();
    mockUseGetScenario.mockReturnValue({ data: scenarioWithA } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    // one run: no pager (DU-2.4); the enabled Output Map entry is the "history loaded" signal (Save is only offered on an older run, MPR-4b)
    expect(await screen.findByTestId("sidebar-output-output-map")).toBeEnabled();
    expect(screen.queryByTestId("text-result-history-position")).not.toBeInTheDocument();
    // The first solve finished, so nothing is in flight at this point.
    expect(screen.queryByTestId("solve-progress-overlay")).toBeNull();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();

    // MPR-4b — Save is only offered on an older run: solve a second time, then step back.
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    mockUseGetScenario.mockReturnValue({ data: { ...scenarioWithA, result: { ...resultA, objective: 222 } } } as unknown as ReturnType<typeof useGetScenario>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    fireEvent.click(await screen.findByTestId("button-result-back"));

    // Now the clone's solve — with its poll deliberately not yet returning,
    // so the in-flight state is observable.
    mockUseGetSolveJob.mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useGetSolveJob>);
    mockCreateScenario.mutate.mockImplementation(
      (_vars: unknown, opts: { onSuccess: (s: unknown) => void }) =>
        opts.onSuccess({ ...scenarioWithA, id: 42, name: "3 Warehouses (saved run)", result: null }),
    );
    fireEvent.click(screen.getByTestId("button-save-as-scenario"));

    expect(mockSolveScenario.mutate).toHaveBeenCalledWith({ scenarioId: 42 }, expect.anything());
    expect(screen.getByTestId("solve-progress-overlay")).toBeInTheDocument();
    expect(screen.getByTestId("solve-progress-phase")).toHaveTextContent("Solving…");
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
  });

  // The ref-lock regression. A double-CLICK test cannot cover this: the button
  // unmounts after the first event, so the second click never lands. Invoke the
  // dialog's own onSolve twice inside one synchronous tick instead — inside
  // `act()` React queues the first click's state updates rather than
  // committing them, so the second call runs through the SAME render closure
  // and observes `solvePhase === "idle"`. Only `solveInFlightRef` can stop it.
  it("two synchronous solve invocations enqueue exactly one job", () => {
    enqueueSucceeds();
    renderWorkspace();
    const solveBtn = screen.getByTestId("button-run-optimizer");
    act(() => {
      solveBtn.click();
      solveBtn.click(); // same tick — phase state has not committed yet
    });
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
  });
});

// SCU-1.6 (spec B1.5) — Workspace owns the sidebar's collapsed state:
// expanded on every model-page mount, hamburger still toggles, nothing persisted.
// MPR-4a (F19): Run Optimizer no longer collapses it.
describe("Workspace — sidebar auto open/close (SCU-1.6)", () => {
  it("loads with the sidebar EXPANDED and never touches the retired localStorage key", () => {
    const getItem = vi.spyOn(Storage.prototype, "getItem");
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    renderWorkspace();
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
    expect(getItem.mock.calls.some(([key]) => key === "nos:sidebar-collapsed")).toBe(false);
    expect(setItem.mock.calls.some(([key]) => key === "nos:sidebar-collapsed")).toBe(false);
    getItem.mockRestore();
    setItem.mockRestore();
  });

  it("leaves the sidebar expanded when Run Optimizer starts a solve (F19)", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
  });

  it("the hamburger still toggles both ways", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-toggle-sidebar"));
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "true");
    fireEvent.click(screen.getByTestId("button-toggle-sidebar"));
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
  });

  it("a fresh mount (model-page load / model switch) starts expanded again after the hamburger collapsed it", () => {
    const view = renderWorkspace();
    fireEvent.click(screen.getByTestId("button-toggle-sidebar"));
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "true");
    view.unmount();
    renderWorkspace();
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
  });
});

// MPR-4a — Run optimizer (header) is the only solve control; it is disabled on
// exactly runOptimizer's early-return conditions.
describe("Workspace — Run optimizer from the parameters tab (QFX-3 → MPR-4a)", () => {
  it("a clean draft: Run optimizer enqueues the solve directly", () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockUpdateScenario.mutate).not.toHaveBeenCalled();
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
    expect(mockSolveScenario.mutate.mock.calls[0][0]).toEqual({ scenarioId: 1 });
  });

  it("a dirty draft is flushed first (runOptimizer's flushAutosave), then solved", async () => {
    renderWorkspace();
    fireEvent.click(screen.getByTestId("sidebar-input-optimization-parameters"));
    fireEvent.click(screen.getByTestId("button-p-quick-5"));
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    await waitFor(() => expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1));
    expect(mockPatchScenario).toHaveBeenCalledTimes(1);
    expect(mockPatchScenario.mock.calls[0][1].inputs).toMatchObject({ p: 5 });
  });

  it("is disabled while a solve is in flight, so a second click cannot enqueue twice", () => {
    // mutate never calls back: the phase stays "solving".
    renderWorkspace();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
    fireEvent.click(screen.getByTestId("button-run-optimizer"));
    expect(mockSolveScenario.mutate).toHaveBeenCalledTimes(1);
  });

  it("is disabled while browsing an older result", async () => {
    const resultA = {
      status: "optimal" as const, objective: 111, runTimeSec: 0.1, quality: "Proven optimal",
      edges: [], metrics: {}, details: {}, solverUsed: "CBC", infeasibilityReason: null,
    };
    const solvedA = { ...scenario, inputs: { ...pmedianInputs }, result: resultA, stale: false };
    mockUseGetScenario.mockReturnValue({ data: solvedA } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [solvedA, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    const view = renderWorkspace();
    const next = { ...solvedA, result: { ...resultA } };   // new result reference: history appends
    mockUseGetScenario.mockReturnValue({ data: next } as unknown as ReturnType<typeof useGetScenario>);
    mockUseListScenarios.mockReturnValue({ data: [next, scenario2] } as unknown as ReturnType<typeof useListScenarios>);
    view.rerender(<Workspace modelId="p-median-us" userEmail="student@example.com" />);
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    fireEvent.click(await screen.findByTestId("button-result-back"));
    expect(screen.getByTestId("button-run-optimizer")).toBeDisabled();
  });

  it("no super readiness block for a chapter model, even when its precheck has errors", () => {
    mockUsePrecheckScenario.mockReturnValue({ data: { ok: false, errors: [{ code: "x", message: "Something" }] } } as unknown as ReturnType<typeof usePrecheckScenario>);
    renderWorkspace();
    expect(screen.getByTestId("button-run-optimizer")).toBeEnabled();
    expect(screen.queryByTestId("run-optimizer-reason")).not.toBeInTheDocument();
  });
});
