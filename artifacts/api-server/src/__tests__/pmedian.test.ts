import { describe, it, expect } from "vitest";
import { buildPayload } from "../solver/pmedian.js";
import type { SolveInput } from "../solver/pmedian.js";
import { noOverlay } from "./fixtures/noOverlay.js";

// Phase 3.5 (G3.1): buildPayload is a pure translation function now (the
// async spawn + job lifecycle lives in jobRunner.ts, tested separately in
// jobRunner.test.ts) — no more child_process mocking needed to test the
// translation logic itself. Phase 4 retired envelopeToLegacy() entirely —
// jobRunner now stores solve.py's envelope as-is; nothing translates it
// back to a flat shape anymore (see resultEnvelope.test.ts for the
// envelope's own shape validation).

const baseInput: SolveInput = {
  modelId: "p-median-us",
  inputs: {
    p: 3,
    distanceBands: [200, 400, 800, 1600],
    capacityMode: "none",
    uniformCapacity: null,
    warehouseOverrides: [],
    customerOverrides: [],
    gap: 0,
    timeLimitSec: 120,
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  },
};

const transportInput: SolveInput = {
  modelId: "transport-coal",
  inputs: {
    distanceBands: [200, 400, 800, 1600],
    gap: 0,
    timeLimitSec: 120,
    capacityFactor: 1.1,
    singleSource: true,
    capacityInactive: false,
    mineCapacities: {},
    stationDemands: {},
    addedMines: [],
    addedStations: [],
    laneCostOverrides: [],
  },
};

describe("buildPayload()", () => {
  it("sends modelType=p_median for modelId p-median-us", () => {
    expect(buildPayload(noOverlay(baseInput)).modelType).toBe("p_median");
  });

  it("sends modelType=capacitated_pmedian, warehouseCapacity, pValue, singleSource for modelId p-median-brazil", () => {
    const input: SolveInput = {
      modelId: "p-median-brazil",
      inputs: {
        p: 5,
        distanceBands: [500, 1000, 2000, 4000],
        capacityMode: "uniform",
        uniformCapacity: 20000000,
        warehouseOverrides: [],
        customerOverrides: [],
        gap: 0,
        timeLimitSec: 120,
        singleSource: true,
        addedWarehouses: [],
        addedCustomers: [],
        distanceOverrides: [],
      },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.modelType).toBe("capacitated_pmedian");
    expect(payload.warehouseCapacity).toBe(20000000);
    expect(payload.pValue).toBe(5);
    expect(payload.singleSource).toBe(true);
  });

  it("forwards mineCapacities/stationDemands for transport-coal", () => {
    const input: SolveInput = {
      modelId: "transport-coal",
      inputs: {
        distanceBands: [500, 1000, 1500, 2000],
        gap: 0,
        timeLimitSec: 120,
        capacityFactor: 1.1,
        singleSource: true,
        capacityInactive: false,
        mineCapacities: { KY: 1000000 },
        stationDemands: { CHI: 12000000 },
        addedMines: [],
        addedStations: [],
        laneCostOverrides: [],
      },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.mineCapacities).toEqual({ KY: 1000000 });
    expect(payload.stationDemands).toEqual({ CHI: 12000000 });
  });

  it("forwards addedMines/addedStations/laneCostOverrides for transport-coal (B6.1)", () => {
    const input: SolveInput = {
      modelId: "transport-coal",
      inputs: {
        distanceBands: [500, 1000, 1500, 2000],
        gap: 0,
        timeLimitSec: 120,
        capacityFactor: 1.0,
        singleSource: false,
        capacityInactive: false,
        mineCapacities: {},
        stationDemands: {},
        addedMines: [{ id: "MN-NEW-1", city: "Bristol", state: "VA", lat: 36.6, lng: -82.19, capacity: 5_000_000 }],
        addedStations: [{ id: "ST-NEW-1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81, demand: 1_500_000 }],
        laneCostOverrides: [{ fromId: "KY", toId: "LAX", cost: 123.4 }],
      },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.addedMines).toEqual(input.inputs.addedMines);
    expect(payload.addedStations).toEqual(input.inputs.addedStations);
    expect(payload.laneCostOverrides).toEqual(input.inputs.laneCostOverrides);
  });

  it("sends modelType=transport and all transport fields for modelId transport-coal", () => {
    const payload = buildPayload(noOverlay(transportInput));
    expect(payload.modelType).toBe("transport");
    expect(payload.capacityFactor).toBe(1.1);
    expect(payload.singleSource).toBe(true);
    expect(payload.capacityInactive).toBe(false);
  });

  it("translates p-median inputs (pValue, capacity, warehouseOverrides) onto the wire payload", () => {
    const input: SolveInput = {
      modelId: "p-median-us",
      inputs: {
        p: 5,
        distanceBands: [100, 500, 1000],
        capacityMode: "uniform",
        uniformCapacity: 50000000,
        warehouseOverrides: [{ id: "CHI", status: "forced_open" }],
        customerOverrides: [],
        gap: 0.01,
        timeLimitSec: 60,
        addedWarehouses: [],
        addedCustomers: [],
        distanceOverrides: [],
      },
    };

    const payload = buildPayload(noOverlay(input));
    expect(payload.pValue).toBe(5);
    expect(payload.distanceBands).toEqual([100, 500, 1000]);
    expect(payload.uniformCapacity).toBe(50000000);
    expect(payload.warehouseStatuses).toEqual([{ warehouseId: "CHI", status: "forced_open" }]);
    expect(payload.gap).toBe(0.01);
    expect(payload.timeLimitSec).toBe(60);
  });

  it("capacityMode 'none' sends null capacity regardless of a stale uniformCapacity value", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: { ...baseInput.inputs, capacityMode: "none", uniformCapacity: 999 },
    };
    expect(buildPayload(noOverlay(input)).uniformCapacity).toBeNull();
  });

  it("excludes only non-active warehouseOverrides from warehouseStatuses", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        warehouseOverrides: [
          { id: "CHI", status: "active" },
          { id: "LA", status: "inactive" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).warehouseStatuses).toEqual([{ warehouseId: "LA", status: "inactive" }]);
  });

  it("translates excluded customerOverrides into excludedCustomerIds", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        customerOverrides: [
          { id: "C1", status: "excluded" },
          { id: "C2", status: "active" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual(["C1"]);
  });

  it("translates per-warehouse capacity overrides into warehouseCapacities, omitting entries with no capacity", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        // capacityMode "per_wh" (not baseInput's default "none") — this
        // test is about the override-translation mechanic itself, which
        // only makes sense outside "none" mode (see the task-27 tests
        // below for the "none" interaction).
        capacityMode: "per_wh",
        warehouseOverrides: [
          { id: "CHI", status: "active", capacity: 500000 },
          { id: "LA", status: "forced_open" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).warehouseCapacities).toEqual({ CHI: 500000 });
  });

  // Task 27: code review found the prior task-24 fix (capacityMode "none"
  // nulls an added warehouse's own capacity) left a matching asymmetry
  // unfixed — base warehouses' per-warehouse capacity overrides
  // (warehouseCapacities, built from i.warehouseOverrides[].capacity) are
  // the closer structural analog to an added warehouse's own capacity
  // field, and were still binding under "none". "none" must mean no
  // per-warehouse capacity constraint reaches solve.py from ANY source:
  // uniform (effectiveCapacity, pre-existing), per-warehouse override
  // (warehouseCapacities, this fix), or added-warehouse's own record
  // (addedWarehouses[].capacity, task 24).
  it("capacityMode 'none' also nulls out per-warehouse capacity overrides (warehouseCapacities empty, not silently binding)", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        capacityMode: "none",
        warehouseOverrides: [
          { id: "CHI", status: "active", capacity: 500000 },
          { id: "LA", status: "forced_open" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).warehouseCapacities).toEqual({});
  });

  it("capacityMode 'uniform' still forwards per-warehouse capacity overrides as-authored (no regression)", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        capacityMode: "uniform",
        uniformCapacity: 1000000,
        warehouseOverrides: [{ id: "CHI", status: "active", capacity: 500000 }],
      },
    };
    expect(buildPayload(noOverlay(input)).warehouseCapacities).toEqual({ CHI: 500000 });
  });

  it("capacityMode 'per_wh' still forwards per-warehouse capacity overrides as-authored (no regression)", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        capacityMode: "per_wh",
        warehouseOverrides: [{ id: "CHI", status: "active", capacity: 500000 }],
      },
    };
    expect(buildPayload(noOverlay(input)).warehouseCapacities).toEqual({ CHI: 500000 });
  });

  it("translates per-customer demand overrides into customerDemands, omitting entries with no demand", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        customerOverrides: [
          { id: "C1", status: "active", demand: 42 },
          { id: "C2", status: "excluded" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).customerDemands).toEqual({ C1: 42 });
  });

  // Task 24: wire addedWarehouses/addedCustomers/distanceOverrides through to
  // solve.py — merge_inputs.py already reads these by B1.1's exact schema
  // names off `inp.get(..., [])`, so absent/empty is byte-identical to
  // today's behavior; this pins the exact payload shape so a future change
  // can't silently regress the empty/absent case (DD-8's rollback-safety
  // story depends on this staying true).
  it("byte-identical no-regression: full payload for baseInput (empty added*/distanceOverrides) matches the pre-existing shape exactly", () => {
    expect(buildPayload(noOverlay(baseInput))).toEqual({
      modelType: "p_median",
      pValue: 3,
      distanceBands: [200, 400, 800, 1600],
      uniformCapacity: null,
      warehouseCapacity: undefined,
      warehouseCapacities: {},
      customerDemands: {},
      warehouseStatuses: [],
      excludedCustomerIds: [],
      gap: 0,
      timeLimitSec: 120,
      singleSource: undefined,
      addedWarehouses: [],
      addedCustomers: [],
      distanceOverrides: [],
    });
  });

  it("forwards populated addedWarehouses/addedCustomers/distanceOverrides through unchanged (same array contents, same field names)", () => {
    const addedWarehouses = [
      { id: "NEW1", city: "Reno", state: "NV", lat: 39.5, lng: -119.8, capacity: 100000, status: "active" as const },
    ];
    const addedCustomers = [
      { id: "NEWC1", city: "Boise", state: "ID", lat: 43.6, lng: -116.2, demand: 5000, status: "active" as const },
    ];
    const distanceOverrides = [{ fromId: "CHI", toId: "C1", distance: 123.4 }];
    const input: SolveInput = {
      ...baseInput,
      // capacityMode "per_wh" (not baseInput's default "none") so this test
      // exercises plain passthrough, independent of the capacityMode/
      // added-warehouse-capacity interaction covered by its own dedicated
      // tests below.
      inputs: {
        ...baseInput.inputs,
        capacityMode: "per_wh",
        addedWarehouses,
        addedCustomers,
        distanceOverrides,
      },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.addedWarehouses).toEqual(addedWarehouses);
    expect(payload.addedCustomers).toEqual(addedCustomers);
    expect(payload.distanceOverrides).toEqual(distanceOverrides);
  });

  it("also forwards addedWarehouses/addedCustomers/distanceOverrides for p-median-brazil (harmless today, ready for B6.3)", () => {
    const addedCustomers = [
      { id: "NEWC1", city: "Boise", state: "ID", lat: 43.6, lng: -116.2, demand: 5000, status: "active" as const },
    ];
    const input: SolveInput = {
      modelId: "p-median-brazil",
      inputs: {
        p: 5,
        distanceBands: [500, 1000, 2000, 4000],
        capacityMode: "uniform",
        uniformCapacity: 20000000,
        warehouseOverrides: [],
        customerOverrides: [],
        gap: 0,
        timeLimitSec: 120,
        singleSource: true,
        addedWarehouses: [],
        addedCustomers,
        distanceOverrides: [],
      },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.addedCustomers).toEqual(addedCustomers);
  });

  // Product decision (this task): capacityMode is a scenario-wide toggle —
  // "none" strips capacity from BASE warehouses already (see the
  // "capacityMode 'none' sends null capacity..." test above). An added
  // warehouse's own `capacity` field binding regardless of that toggle
  // would make "none" mean "no capacity constraints, except the ones a
  // student just added" — silently inconsistent with the mental model the
  // toggle sells. buildPayload strips added-warehouse capacity to null
  // under capacityMode "none" so the toggle is a real, uniform switch
  // across base AND added warehouses; capacityMode "uniform"/"per_wh" leave
  // it exactly as the student authored it (a warehouse-level fact, not
  // something implied by the global mode).
  it("capacityMode 'none' strips capacity from addedWarehouses before forwarding (consistent with base-warehouse behavior)", () => {
    const addedWarehouses = [
      { id: "NEW1", city: "Reno", state: "NV", lat: 39.5, lng: -119.8, capacity: 100000, status: "active" as const },
    ];
    const input: SolveInput = {
      ...baseInput,
      inputs: { ...baseInput.inputs, capacityMode: "none", addedWarehouses },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.addedWarehouses).toEqual([{ ...addedWarehouses[0], capacity: null }]);
  });

  it("capacityMode 'per_wh' forwards addedWarehouses capacity as-authored", () => {
    const addedWarehouses = [
      { id: "NEW1", city: "Reno", state: "NV", lat: 39.5, lng: -119.8, capacity: 100000, status: "active" as const },
    ];
    const input: SolveInput = {
      ...baseInput,
      inputs: { ...baseInput.inputs, capacityMode: "per_wh", addedWarehouses },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.addedWarehouses).toEqual(addedWarehouses);
  });

  it("buildPayload forwards two-echelon-gold-au inputs to the solver payload", () => {
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-gold-au",
      inputs: {
        bomRatio: 1.5,
        refineryOverrides: [{ id: "daggar-hills", status: "inactive" }],
        customerOverrides: [{ id: "sydney", demand: 3000000, status: "active" }],
        distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120,
        addedRefineries: [], addedCustomers: [], distanceOverrides: [],
      },
    }));
    expect(payload.modelType).toBe("two_echelon");
    expect(payload.bomRatio).toBe(1.5);
    expect(payload.refineryStatuses).toEqual([{ refineryId: "daggar-hills", status: "inactive" }]);
    expect(payload.customerDemands).toEqual({ sydney: 3000000 });
  });

  // Bundle 2.2 (B2.2-T1, A3 backend) — an added customer's own `status` is
  // capability-gated on the model manifest's `supportsAddedCustomerExclusion`
  // (real manifests via the model registry, not mocked — p-median-us/
  // two-echelon-gold-au true, p-median-brazil false). See registry/
  // modelRegistry.ts's getManifest.
  it("p-median-us: an added customer with status:'excluded' lands in excludedCustomerIds", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        addedCustomers: [
          { id: "NEWC1", city: "Boise", state: "ID", lat: 43.6, lng: -116.2, demand: 5000, status: "excluded" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual(["NEWC1"]);
  });

  it("p-median-us: an added customer with status:'active' (or default) is absent from excludedCustomerIds", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        addedCustomers: [
          { id: "NEWC1", city: "Boise", state: "ID", lat: 43.6, lng: -116.2, demand: 5000, status: "active" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual([]);
  });

  it("p-median-us: excludedCustomerIds combines excluded base customerOverrides and excluded added customers", () => {
    const input: SolveInput = {
      ...baseInput,
      inputs: {
        ...baseInput.inputs,
        customerOverrides: [{ id: "C1", status: "excluded" }],
        addedCustomers: [
          { id: "NEWC1", city: "Boise", state: "ID", lat: 43.6, lng: -116.2, demand: 5000, status: "excluded" },
        ],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual(["C1", "NEWC1"]);
  });

  // Brazil-negative (review-mandated): p-median-brazil shares this exact
  // buildPayload block with p-median-us, but its manifest sets
  // supportsAddedCustomerExclusion:false — an added customer marked
  // "excluded" must still be served by the solver.
  it("p-median-brazil: an added customer with status:'excluded' does NOT land in excludedCustomerIds (capability off)", () => {
    const input: SolveInput = {
      modelId: "p-median-brazil",
      inputs: {
        p: 5,
        distanceBands: [500, 1000, 2000, 4000],
        capacityMode: "uniform",
        uniformCapacity: 20000000,
        warehouseOverrides: [],
        customerOverrides: [],
        gap: 0,
        timeLimitSec: 120,
        singleSource: true,
        addedWarehouses: [],
        addedCustomers: [
          { id: "NEWC1", city: "Boise", state: "ID", lat: 43.6, lng: -116.2, demand: 5000, status: "excluded" },
        ],
        distanceOverrides: [],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual([]);
  });

  it("p-median-brazil: base-customer exclusion via customerOverrides is unaffected by the added-customer capability gate", () => {
    const input: SolveInput = {
      modelId: "p-median-brazil",
      inputs: {
        p: 5,
        distanceBands: [500, 1000, 2000, 4000],
        capacityMode: "uniform",
        uniformCapacity: 20000000,
        warehouseOverrides: [],
        customerOverrides: [{ id: "C1", status: "excluded" }],
        gap: 0,
        timeLimitSec: 120,
        singleSource: true,
        addedWarehouses: [],
        addedCustomers: [],
        distanceOverrides: [],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual(["C1"]);
  });

  it("two-echelon-gold-au: an added customer with status:'excluded' lands in excludedCustomerIds", () => {
    const input: SolveInput = {
      modelId: "two-echelon-gold-au",
      inputs: {
        bomRatio: 1.1,
        refineryOverrides: [],
        customerOverrides: [],
        distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120,
        addedRefineries: [],
        addedCustomers: [
          { id: "perth", city: "Perth", state: "WA", lat: -31.95, lng: 115.86, demand: 250000, status: "excluded" },
        ],
        distanceOverrides: [],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual(["perth"]);
  });

  it("two-echelon-gold-au: an added customer with default status is absent from excludedCustomerIds", () => {
    const input: SolveInput = {
      modelId: "two-echelon-gold-au",
      inputs: {
        bomRatio: 1.1,
        refineryOverrides: [],
        customerOverrides: [],
        distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120,
        addedRefineries: [],
        addedCustomers: [
          { id: "perth", city: "Perth", state: "WA", lat: -31.95, lng: 115.86, demand: 250000, status: "active" },
        ],
        distanceOverrides: [],
      },
    };
    expect(buildPayload(noOverlay(input)).excludedCustomerIds).toEqual([]);
  });

  it("forwards addedRefineries/addedCustomers/distanceOverrides for two-echelon-gold-au (B6.2)", () => {
    const input: SolveInput = {
      modelId: "two-echelon-gold-au",
      inputs: {
        bomRatio: 1.1,
        refineryOverrides: [],
        customerOverrides: [],
        distanceBands: [500, 1000, 1500, 2000, 2600], gap: 0, timeLimitSec: 120,
        addedRefineries: [{ id: "ref-new-1", city: "Kalgoorlie West", state: "WA", lat: -30.8, lng: 121.3, status: "active" }],
        addedCustomers: [{ id: "perth", city: "Perth", state: "WA", lat: -31.95, lng: 115.86, demand: 250000, status: "active" }],
        distanceOverrides: [{ fromId: "kalgoorlie", toId: "ref-new-1", distance: 123.4 }],
      },
    };
    const payload = buildPayload(noOverlay(input));
    expect(payload.addedRefineries).toEqual(input.inputs.addedRefineries);
    expect(payload.addedCustomers).toEqual(input.inputs.addedCustomers);
    expect(payload.distanceOverrides).toEqual(input.inputs.distanceOverrides);
  });

  // jade-T5 — two-echelon-jade-us (Chapter 9, JADE). buildPayload is the
  // payload/merge boundary (plan's Global Constraints): forwards only the
  // validated edit arrays + params, by their exact schema names where the
  // schema name IS the wire name, and translates the two spots where it
  // isn't (customerOverrides.demands -> nested customerDemands map,
  // plantProductCapability -> capabilityOverrides). Never inlines the base
  // dataset; canonical ids only (no sourceId anywhere on the payload).
  const jadeBaseInputs = {
    p: 2,
    distanceBands: [200, 400, 800, 1600],
    gap: 0,
    timeLimitSec: 120,
    warehouseOverrides: [],
    customerOverrides: [],
    plantProductCapability: [],
    addedPlants: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  it("sends modelType=two_echelon_jade and forwards p/distanceBands/gap/timeLimitSec for two-echelon-jade-us", () => {
    const payload = buildPayload(noOverlay({ modelId: "two-echelon-jade-us", inputs: jadeBaseInputs }));
    expect(payload.modelType).toBe("two_echelon_jade");
    expect(payload.p).toBe(2);
    expect(payload.distanceBands).toEqual([200, 400, 800, 1600]);
    expect(payload.gap).toBe(0);
    expect(payload.timeLimitSec).toBe(120);
  });

  it("two-echelon-jade-us: forced_open warehouseOverrides land in warehouseStatuses, active ones are omitted", () => {
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-jade-us",
      inputs: {
        ...jadeBaseInputs,
        warehouseOverrides: [
          { id: "wh-11", status: "forced_open" },
          { id: "wh-14", status: "active" },
          { id: "wh-3", status: "inactive" },
        ],
      },
    }));
    expect(payload.warehouseStatuses).toEqual([
      { warehouseId: "wh-11", status: "forced_open" },
      { warehouseId: "wh-3", status: "inactive" },
    ]);
  });

  it("two-echelon-jade-us: customerOverrides.demands translate to a nested customerDemands map", () => {
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-jade-us",
      inputs: {
        ...jadeBaseInputs,
        customerOverrides: [
          { id: "customer-1", demands: { "product-1": 500 }, status: "active" },
          { id: "customer-2", status: "active" }, // no demands -> omitted from the map
        ],
      },
    }));
    expect(payload.customerDemands).toEqual({ "customer-1": { "product-1": 500 } });
  });

  it("two-echelon-jade-us: excludedCustomerIds combines excluded base customerOverrides and excluded added customers", () => {
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-jade-us",
      inputs: {
        ...jadeBaseInputs,
        customerOverrides: [{ id: "customer-1", status: "excluded" }],
        addedCustomers: [
          {
            id: "customer-new-1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81,
            demands: { "product-1": 1, "product-2": 2, "product-3": 3, "product-4": 4 },
            status: "excluded",
          },
        ],
      },
    }));
    expect(payload.excludedCustomerIds).toEqual(["customer-1", "customer-new-1"]);
  });

  it("two-echelon-jade-us: an added customer with status:'active' (default) is absent from excludedCustomerIds", () => {
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-jade-us",
      inputs: {
        ...jadeBaseInputs,
        addedCustomers: [
          {
            id: "customer-new-1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81,
            demands: { "product-1": 1, "product-2": 2, "product-3": 3, "product-4": 4 },
            status: "active",
          },
        ],
      },
    }));
    expect(payload.excludedCustomerIds).toEqual([]);
  });

  it("two-echelon-jade-us: plantProductCapability translates to capabilityOverrides, including a disabled cell", () => {
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-jade-us",
      inputs: {
        ...jadeBaseInputs,
        plantProductCapability: [
          { plantId: "plant-1", productId: "product-2", enabled: false },
          { plantId: "plant-2", productId: "product-1", enabled: true },
        ],
      },
    }));
    expect(payload.capabilityOverrides).toEqual([
      { plantId: "plant-1", productId: "product-2", enabled: false },
      { plantId: "plant-2", productId: "product-1", enabled: true },
    ]);
  });

  it("two-echelon-jade-us: forwards addedPlants/addedWarehouses/addedCustomers/distanceOverrides through unchanged (canonical ids, no sourceId)", () => {
    const addedPlants = [{ id: "plant-new-1", city: "Reno", state: "NV", lat: 39.53, lng: -119.81 }];
    const addedWarehouses = [
      { id: "wh-new-1", city: "Boise", state: "ID", lat: 43.61, lng: -116.2, status: "active" as const },
    ];
    const addedCustomers = [
      {
        id: "customer-new-1", city: "Fresno", state: "CA", lat: 36.74, lng: -119.77,
        demands: { "product-1": 10, "product-2": 20, "product-3": 30, "product-4": 40 },
        status: "active" as const,
      },
    ];
    const distanceOverrides = [
      { leg: "plant_to_warehouse" as const, fromId: "plant-new-1", toId: "wh-new-1", distance: 123.4 },
    ];
    const payload = buildPayload(noOverlay({
      modelId: "two-echelon-jade-us",
      inputs: { ...jadeBaseInputs, addedPlants, addedWarehouses, addedCustomers, distanceOverrides },
    }));
    expect(payload.addedPlants).toEqual(addedPlants);
    expect(payload.addedWarehouses).toEqual(addedWarehouses);
    expect(payload.addedCustomers).toEqual(addedCustomers);
    expect(payload.distanceOverrides).toEqual(distanceOverrides);
    // No base dataset ever inlined onto the payload.
    expect(payload).not.toHaveProperty("plants");
    expect(payload).not.toHaveProperty("warehouses");
    expect(payload).not.toHaveProperty("customers");
    // Canonical ids only -- no sourceId anywhere in the forwarded arrays.
    for (const arr of [payload.addedPlants, payload.addedWarehouses, payload.addedCustomers] as Array<
      Array<Record<string, unknown>>
    >) {
      for (const row of arr) {
        expect(row).not.toHaveProperty("sourceId");
      }
    }
  });

  // C4.6 — max-coverage-us (Chapter 4). buildPayload emits modelType
  // "max_coverage_us" (D16, MIG-21) + the scalar params + the sparse edit
  // arrays straight through by their exact schema names (merge_inputs.py
  // resolves status/exclusion/demand itself, direct-id DD-2). distanceBands
  // is already normalized to [high, max] by the schema's D19 transform
  // before it ever reaches buildPayload.
  //
  // CH4O-5 — `objective` is server-derived, so a fixture standing in for
  // PERSISTED inputs legitimately carries it; both the cap and the floor are
  // now unconditionally present.
  const maxCoverageBaseInputs = {
    objective: "coverage" as const,
    p: 3,
    highServiceDistMi: 600,
    maxDistMi: 5000,
    avgServiceDistCapMi: 1000,
    coverageFloorDemand: 0,
    gap: 0,
    timeLimitSec: 60,
    capacityMode: "none" as const,
    distanceBands: [600, 5000],
    warehouseOverrides: [],
    customerOverrides: [],
    addedWarehouses: [],
    addedCustomers: [],
    distanceOverrides: [],
  };

  it("sends modelType=max_coverage_us with scalar params for max-coverage-us", () => {
    const payload = buildPayload(noOverlay({ modelId: "max-coverage-us", inputs: maxCoverageBaseInputs }));
    expect(payload.modelType).toBe("max_coverage_us");
    expect(payload.objective).toBe("coverage");
    expect(payload.p).toBe(3);
    expect(payload.highServiceDistMi).toBe(600);
    expect(payload.maxDistMi).toBe(5000);
    expect(payload.avgServiceDistCapMi).toBe(1000);
    // CH4O-5 — both mode fields are passed unconditionally now.
    expect(payload.coverageFloorDemand).toBe(0);
    expect(payload.gap).toBe(0);
    expect(payload.timeLimitSec).toBe(60);
  });

  it("normalizes distanceBands to [highServiceDistMi, maxDistMi] on the payload", () => {
    const payload = buildPayload(noOverlay({ modelId: "max-coverage-us", inputs: maxCoverageBaseInputs }));
    expect(payload.distanceBands).toEqual([600, 5000]);
  });

  it("forwards the sparse edit arrays by their exact schema names for max-coverage-us", () => {
    const inputs = {
      ...maxCoverageBaseInputs,
      warehouseOverrides: [{ id: "wh-40", status: "forced_open" as const }],
      customerOverrides: [{ id: "cs-1", status: "active" as const, demand: 999 }],
      addedWarehouses: [{ id: "wh-new-1", city: "Springfield", state: "IL", lat: 39.8, lng: -89.6, status: "active" as const }],
      addedCustomers: [{ id: "cs-new-1", city: "Reno", state: "NV", lat: 39.5, lng: -119.8, demand: 500, status: "active" as const }],
      distanceOverrides: [{ fromId: "wh-15", toId: "cs-1", distance: 3660 }],
    };
    const payload = buildPayload(noOverlay({ modelId: "max-coverage-us", inputs }));
    expect(payload.warehouseOverrides).toEqual(inputs.warehouseOverrides);
    expect(payload.customerOverrides).toEqual(inputs.customerOverrides);
    expect(payload.addedWarehouses).toEqual(inputs.addedWarehouses);
    expect(payload.addedCustomers).toEqual(inputs.addedCustomers);
    expect(payload.distanceOverrides).toEqual(inputs.distanceOverrides);
    // Direct-id models do NOT reshape into p-median's warehouseStatuses/
    // excludedCustomerIds wire shape — the Python merge does that itself.
    expect(payload).not.toHaveProperty("warehouseStatuses");
    expect(payload).not.toHaveProperty("excludedCustomerIds");
  });
});
