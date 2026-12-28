import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "fs";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import { enumeratePairs, resolveOverlay, buildDistanceTable } from "../services/distanceMethod.js";
import { haversineMiles } from "../services/autoDistance.js";
import { getReferenceDistances } from "../data/referenceDistances.js";
import { resolveSolveInput } from "../services/solveInputResolver.js";
import { buildPayload } from "../solver/pmedian.js";
import { computeInputsHash, computeInputsHashV2 } from "../solver/jobRunner.js";
import { MODEL_IDS } from "@workspace/dataset-schema";
import { listModels } from "../registry/modelRegistry.js";
import { DISTANCE_MODEL_IDS, distanceModelInputs } from "./fixtures/distanceMethodInputs.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const golden = JSON.parse(readFileSync(path.join(here, "fixtures", "textbookPayloads.golden.json"), "utf8"));

// The six models whose distance matrix the method can replace, with the pair counts
// measured from each solvers/<model>/dataset file (spec 7.2).
const BASE_PAIRS: Record<string, number> = {
  "p-median-us": 5200, "max-coverage-us": 5200, "p-median-brazil": 625,
  "two-echelon-gold-au": 22, "two-echelon-jade-us": 2600, "transport-coal": 60,
};
const key = (p: { fromId: string; toId: string }) => p.fromId + "|" + p.toId;

describe("MUX-9 (a) Textbook payloads are byte-identical to the pre-change golden", () => {
  it.each(DISTANCE_MODEL_IDS)("%s: no distanceMethod, and an explicit 'textbook', build the pre-change payload", async (modelId) => {
    for (const extra of [{}, { distanceMethod: "textbook" }]) {
      const inputs = distanceModelInputs(modelId, extra);
      const resolved = await resolveSolveInput({ modelId, inputs });
      expect(resolved.resolved).toBeNull();
      expect(JSON.parse(JSON.stringify(buildPayload(resolved)))).toEqual(golden[modelId]);
    }
  });
});

describe("MUX-9 (b) the enumerator covers exactly the textbook matrix", () => {
  it.each(Object.keys(BASE_PAIRS))("%s: base pairs equal the dataset's own key set", (modelId) => {
    const reference = getReferenceDistances(modelId)!;
    expect(reference.pairs).toHaveLength(BASE_PAIRS[modelId]); // the expected set itself is non-empty and the measured size
    const expected = new Set(reference.pairs.map(key));
    const enumerated = new Set(enumeratePairs(modelId, {}).map(key));
    expect(enumerated).toEqual(expected);
  });

  it("adds every pair an added entity needs", () => {
    const inputs = distanceModelInputs("p-median-us");
    // 27 warehouses x 201 customers (one added of each), base 26 x 200 plus the new row/column
    expect(enumeratePairs("p-median-us", inputs)).toHaveLength(27 * 201);
    const jade = enumeratePairs("two-echelon-jade-us", distanceModelInputs("two-echelon-jade-us"));
    expect(jade.filter((p) => p.leg === "plant_to_warehouse")).toHaveLength(5 * 26);
    expect(jade.filter((p) => p.leg === "warehouse_to_customer")).toHaveLength(26 * 101);
  });
});

describe("MUX-9 (c) Haversine", () => {
  it("every resolved pair is the plain great-circle distance of the two coordinates", async () => {
    const inputs = distanceModelInputs("p-median-us", { distanceMethod: "haversine" });
    const { method, pairs, digest } = resolveOverlay("p-median-us", inputs);
    expect(method).toBe("haversine");
    expect(pairs).toHaveLength(27 * 201);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    const { WAREHOUSES, CUSTOMERS } = await import("../data/dataset.js");
    const w = new Map([...WAREHOUSES, ...(inputs.addedWarehouses as []) ].map((e: { id: string; lat: number; lng: number }) => [e.id, e]));
    const c = new Map([...CUSTOMERS, ...(inputs.addedCustomers as [])].map((e: { id: string; lat: number; lng: number }) => [e.id, e]));
    for (const p of pairs) expect(p.distance).toBe(haversineMiles(w.get(p.fromId)!, c.get(p.toId)!));
    // the added entity contributes its own pairs
    expect(pairs.some((p) => p.fromId === "XW1" && p.toId === "XC1")).toBe(true);
  });

  it("a saved override wins; an estimated stand-in is replaced by the Haversine value", async () => {
    const inputs = distanceModelInputs("p-median-us", {
      distanceMethod: "haversine",
      distanceOverrides: [{ fromId: "ALN", toId: "C1", distance: 123.4 }],
    });
    // the Textbook normalizer left an estimated row for the added pair
    const estimated = (inputs.distanceOverrides as { fromId: string; toId: string; distance: number; estimated?: boolean }[])
      .find((o) => o.fromId === "XW1" && o.toId === "XC1" && o.estimated)!;
    expect(estimated).toBeDefined();
    const resolved = await resolveSolveInput({ modelId: "p-median-us", inputs });
    const rows = buildPayload(resolved).distanceOverrides as { fromId: string; toId: string; distance: number }[];
    const at = (f: string, t: string) => rows.filter((r) => r.fromId === f && r.toId === t);
    expect(at("ALN", "C1")).toEqual([{ fromId: "ALN", toId: "C1", distance: 123.4 }]);
    const [added] = at("XW1", "XC1");
    expect(at("XW1", "XC1")).toHaveLength(1);
    expect(added.distance).not.toBe(estimated.distance);
    expect(added.distance).toBe(resolved.resolved!.pairs.find((p) => p.fromId === "XW1" && p.toId === "XC1")!.distance);
  });
});

describe("MUX-9 (d) the payload carries the overlay through each model's existing channel", () => {
  it.each(DISTANCE_MODEL_IDS)("%s", async (modelId) => {
    const resolved = await resolveSolveInput({ modelId, inputs: distanceModelInputs(modelId, { distanceMethod: "haversine" }) });
    const payload = buildPayload(resolved);
    const channel = (modelId === "transport-coal" ? payload.laneCostOverrides : payload.distanceOverrides) as Record<string, unknown>[];
    expect(channel).toHaveLength(resolved.resolved!.pairs.length); // every estimated row replaced, no saved rows
    const value = modelId === "transport-coal" ? "cost" : "distance";
    expect(channel.every((r) => typeof r[value] === "number")).toBe(true);
    expect(channel.some((r) => "leg" in r)).toBe(modelId === "two-echelon-jade-us"); // gold infers its leg from ids
    expect(JSON.stringify(payload)).not.toContain("distanceMethod"); // solve.py needs no new key
  });
});

describe("MUX-9 (e) the hash covers the overlay", () => {
  it("equal inputs with a different digest hash differently; Textbook adds nothing", async () => {
    const inputs = distanceModelInputs("p-median-brazil", { distanceMethod: "haversine" });
    const a = await resolveSolveInput({ modelId: "p-median-brazil", inputs });
    const b = { ...a, resolved: { ...a.resolved!, digest: "0".repeat(64) } };
    for (const f of [computeInputsHash, computeInputsHashV2]) expect(f(a)).not.toBe(f(b));
    const noMethod = distanceModelInputs("p-median-brazil");
    const t = await resolveSolveInput({ modelId: "p-median-brazil", inputs: noMethod });
    const tex = await resolveSolveInput({ modelId: "p-median-brazil", inputs: { ...noMethod, distanceMethod: "textbook" } });
    expect(computeInputsHash(a)).not.toBe(computeInputsHash(t)); // differ by distanceMethod
    expect(computeInputsHash(tex)).not.toBe(computeInputsHash(t));
    expect(t.resolved).toBeNull();
  });
});

describe("MUX-9 (i) data compatibility", () => {
  it("distanceMethod is in no manifest required[] and is a documented property of the six models", () => {
    for (const m of listModels()) {
      const schema = m.inputsSchema as { required?: string[]; properties?: Record<string, unknown> };
      // super-model keeps its own, long-standing REQUIRED `distanceMethod` (S-1); it is not ours.
      if (m.id !== "super-model") expect(schema.required ?? []).not.toContain("distanceMethod");
      expect("distanceMethod" in (schema.properties ?? {}) && m.id !== "super-model").toBe(m.id in BASE_PAIRS);
    }
  });

  it("only the six models offer methods; delivery and super do not (S-6, S-7)", () => {
    const offering = listModels().filter((m) => m.capabilities.distanceMethods).map((m) => m.id).sort();
    expect(offering).toEqual(Object.keys(BASE_PAIRS).sort());
    expect(MODEL_IDS.length).toBe(8);
    for (const id of offering) expect(listModels().find((m) => m.id === id)!.capabilities.distanceMethods).toEqual(["textbook", "haversine"]);
  });

  it("a scenario without the key resolves as Textbook", async () => {
    const r = await resolveSolveInput({ modelId: "transport-coal", inputs: distanceModelInputs("transport-coal") });
    expect(r.resolved).toBeNull();
  });

  it("delivery and super never resolve an overlay even if their inputs carry a method", async () => {
    const sup = await resolveSolveInput({ modelId: "super-model", inputs: { distanceMethod: "haversine" } });
    expect(sup.resolved).toBeNull();
    const del = await resolveSolveInput({ modelId: "delivery-teaching-us", inputs: { distanceMethod: "haversine" } });
    expect(del.resolved).toBeNull();
  });
});

describe("MUX-9 distance table", () => {
  it("Haversine fills every pair; Textbook marks an added pair estimated, and a saved override wins", () => {
    const plain = distanceModelInputs("p-median-us", { distanceOverrides: [{ fromId: "ALN", toId: "C1", distance: 7 }] });
    const text = buildDistanceTable("p-median-us", plain, "textbook");
    expect(text.missing).toBe(0);
    const by = (t: typeof text, f: string, to: string) => t.pairs.find((p) => p.fromId === f && p.toId === to)!;
    expect(by(text, "ALN", "C1")).toMatchObject({ distance: 7, source: "override" });
    expect(by(text, "ALN", "C2").source).toBe("textbook");
    expect(by(text, "XW1", "XC1").source).toBe("estimated");
    const hav = buildDistanceTable("p-median-us", plain, "haversine");
    expect(hav.missing).toBe(0);
    expect(by(hav, "ALN", "C1")).toMatchObject({ distance: 7, source: "override" });
    expect(by(hav, "XW1", "XC1").source).toBe("haversine");
  });
});

describe("MUX-9 (m) the contract identities do not move", () => {
  // SOLVER_/RECOVERY_CONTRACT_IDENTITY hash exactly these four files plus the dataset
  // packages and the local PuLP/CBC build. The identity itself is machine-derived, so
  // the portable pin is the four file digests, captured before MUX-9 (the identities
  // measured on the author's machine before and after were b3c62ccb... and 8a28380e...).
  const SOLVER_DIR = path.join(here, "..", "solver");
  const PINNED: Record<string, string> = {
    "solve.py": "a9d51729a607b013eccd668b4a2a05c94ed9f3bcbd7a64893d70fca8ebdbec83",
    "cbc_termination.py": "2b44b9ad5aab4e00eafe4ca7aee25e69a4aeea687c3f597c42e87cf7b6d963b2",
    "resultEnvelope.ts": "0358932054154e71e433a895bfc63a803edafea5872ce41f1eac330edbcab115",
    "solverProcessMessage.ts": "5c014bd539e940f05f05a850b36f4564dcfac6a913c6d68b64e7e2f3406a127b",
  };
  it.each(Object.entries(PINNED))("%s is unchanged", (file, sha) => {
    expect(crypto.createHash("sha256").update(readFileSync(path.join(SOLVER_DIR, file))).digest("hex")).toBe(sha);
  });
});

describe("MUX-9 (CX-1) only the resolver resolves", () => {
  const SRC = path.join(here, "..");
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((n) => {
      const p = path.join(d, n);
      return statSync(p).isDirectory() ? (n === "__tests__" || n === "node_modules" ? [] : walk(p)) : p.endsWith(".ts") ? [p] : [];
    });
  const files = walk(SRC);

  it("no module but solveInputResolver.ts (and its own file) mentions resolveOverlay", () => {
    expect(files.length).toBeGreaterThan(50); // the walk is not vacuous
    const hits = files.filter((f) => readFileSync(f, "utf8").includes("resolveOverlay")).map((f) => path.relative(SRC, f)).sort();
    expect(hits).toEqual(["services/distanceMethod.ts", "services/solveInputResolver.ts"]);
  });

  it("jobRunner and pmedian import only TYPES from distanceMethod and take a ResolvedSolveInput", () => {
    for (const f of ["solver/jobRunner.ts", "solver/pmedian.ts"]) {
      const src = readFileSync(path.join(SRC, f), "utf8");
      expect(src).not.toMatch(/^import (?!type)[^;]*distanceMethod\.js/m);
    }
    const jr = readFileSync(path.join(SRC, "solver/jobRunner.ts"), "utf8");
    for (const sig of ["computeInputsHash(input: ResolvedSolveInput)", "computeInputsHashV2(input: ResolvedSolveInput)", "buildValidatedInputSnapshot(input: ResolvedSolveInput)"]) {
      expect(jr).toContain(sig);
    }
    expect(readFileSync(path.join(SRC, "solver/pmedian.ts"), "utf8")).toContain("buildPayload(input: ResolvedSolveInput)");
  });
});
