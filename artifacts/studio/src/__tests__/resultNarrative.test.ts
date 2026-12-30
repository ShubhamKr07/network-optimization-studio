// NAR-1 — one case per model/objective, built from REAL local solve envelopes
// (fixtures/narrative/*.json, default inputs; `details.assignments` stripped,
// nothing the narrative reads) with city/state names read from the same
// solvers/<model>/dataset files the API serves.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import type { SolveResult } from "@workspace/api-client-react";
import { buildResultNarrative } from "@/lib/resultNarrative";
import { warehouseFigures } from "@/lib/warehouseFigures";

const fixture = (name: string): SolveResult =>
  JSON.parse(readFileSync(path.join(__dirname, "fixtures/narrative", `${name}.json`), "utf8")).result;
const bandsOf = (name: string): number[] =>
  JSON.parse(readFileSync(path.join(__dirname, "fixtures/narrative", `${name}.json`), "utf8")).inputs.distanceBands;

// id -> "City, ST" from every entity file of the model's dataset. Brazil's
// regions carry only `name`; the live identity map renders them "Acre Region, AC".
function namesFor(solver: string): Record<string, string> {
  const dir = path.join(__dirname, "../../../../solvers", solver, "dataset");
  const out: Record<string, string> = {};
  for (const f of readdirSync(dir)) {
    if (/^(distances|costs|version|products|plant_product_capability)\.json$/.test(f)) continue;
    for (const row of Object.values(JSON.parse(readFileSync(path.join(dir, f), "utf8"))) as Array<Record<string, string>>) {
      if (!row.id) continue;
      out[row.id] = row.city ? (row.state ? `${row.city}, ${row.state}` : row.city) : `${row.name}, ${row.id}`;
    }
  }
  return out;
}

const MI = { toDisplay: (v: number) => v, unit: "mi" };
const KM = { toDisplay: (v: number) => v * 1.609344, unit: "km" };
const run = (model: string, solver: string, name: string, extra: Record<string, unknown> = {}) =>
  buildResultNarrative(model, fixture(name), { bands: bandsOf(name), distance: MI, nameById: namesFor(solver), ...extra })?.text;

describe("buildResultNarrative — approved wording per model/objective (real envelopes)", () => {
  it("Ch 3 p-median-us", () => {
    expect(run("p-median-us", "p-median-us", "p-median-us")).toBe(
      "Open Baltimore, MD, Dallas, TX and Los Angeles, CA. A typical unit ships about 383 miles from the warehouse to the customer, and these three sites give the shortest overall shipping distance of any three. The largest share of your demand, 35%, is 400–800 miles away, and the farthest customer, Seattle, WA, is 1,139 miles away.",
    );
  });

  it("Ch 4 coverage keeps its objective sentence and has no band sentence", () => {
    expect(run("max-coverage-us", "max-coverage-us", "max-coverage-us-coverage")).toBe(
      "Open Dallas, TX, Los Angeles, CA and Pittsburgh, PA. These three sites put 70% of your demand within 450 miles, the most any three sites can cover. A typical unit ships about 395 miles, and the farthest customer, Miami, FL, is 1,197 miles away.",
    );
  });

  it("Ch 4 min-distance uses the Ch 3 template (largest band is the first: 'within')", () => {
    expect(run("max-coverage-us", "max-coverage-us", "max-coverage-us-min_distance")).toBe(
      "Open Baltimore, MD, Dallas, TX and Los Angeles, CA. A typical unit ships about 383 miles from the warehouse to the customer, and these three sites give the shortest overall shipping distance of any three. The largest share of your demand, 67%, is within 450 miles, and the farthest customer, Seattle, WA, is 1,139 miles away.",
    );
  });

  it("Ch 5 transport-coal", () => {
    expect(run("transport-coal", "transport-coal", "transport-coal")).toBe(
      "Coal ships from all four mines, Pikeville, KY, Rock Springs, WY, Clarion, PA and Council Bluffs, IA, each at full capacity, to 15 power stations. A typical ton travels about 562 miles, the fewest total ton-miles that meet every station's demand. The largest share of the coal, 54%, moves within 500 miles, and the longest lane, Council Bluffs, IA to Phoenix, AZ, is 1,304 miles.",
    );
  });

  it("Ch 5 Brazil (feasible variant: Single-source off)", () => {
    expect(run("p-median-brazil", "p-median-brazil", "p-median-brazil-VARIANT-singleSource-false")).toBe(
      "Open seven warehouses: Belém, PA, Betim, MG, Juiz de Fora, MG, Ponta Grossa, PR, Recife, PE, Salvador, BA and Santos, SP. A typical unit ships about 184 miles, the shortest overall shipping distance of any seven. The largest share of your demand, 94%, is within 500 miles, and the farthest region, Acre, is 1,699 miles away.",
    );
  });

  it("Ch 5 Brazil infeasible (default inputs) gives the plain reason, no status code", () => {
    expect(run("p-median-brazil", "p-median-brazil", "p-median-brazil")).toBe(
      "No plan meets these settings: São Paulo needs 29M units, more than any single warehouse can supply (20M). Turn Single-source off so its demand can be split between warehouses.",
    );
  });

  it("Ch 5 delivery: band share at 2 dp", () => {
    expect(run("delivery-teaching-us", "delivery-teaching-us", "delivery-teaching-us")).toBe(
      "Open Los Angeles, CA, New York City, NY and Louisville, KY. A typical delivery travels about 423 miles, and these three sites give the shortest overall delivery distance of any three. The largest share of your demand, 59.38%, is within 400 miles, and the farthest customer, McAllen, TX, is 1,301 miles away.",
    );
  });

  it("Ch 5 delivery cost_adjusted names the cost objective", () => {
    const r = fixture("delivery-teaching-us");
    const adjusted = { ...r, details: { ...r.details, objective: "cost_adjusted" } } as SolveResult;
    const t = buildResultNarrative("delivery-teaching-us", adjusted, { bands: bandsOf("delivery-teaching-us"), distance: MI, nameById: namesFor("delivery-teaching-us") })!.text;
    expect(t).toContain("give the lowest overall delivery cost of any three.");
  });

  it("Ch 9 JADE: outbound leg only, $M costs, per-ton", () => {
    expect(run("two-echelon-jade-us", "two-echelon-jade-us", "two-echelon-jade-us")).toBe(
      "Open Baltimore, MD, Las Vegas, NV and Louisville, KY. The total transportation cost is $181.99M, about $118 per ton, the lowest possible with three warehouses. Roughly $101.47M of that is plant-to-warehouse and $80.52M is warehouse-to-customer. Outbound, customers are 431 miles from their warehouse on average, the largest share (48%) is 200–400 miles away, and the farthest, McAllen, TX, is 1,301 miles away.",
    );
  });

  it("Ch 10 gold-au", () => {
    expect(run("two-echelon-gold-au", "two-echelon-gold-au", "two-echelon-gold-au")).toBe(
      "Refine at Cunnamulla, QLD; Daggar Hills, WA stays closed. Ore travels about 1,465 miles from the Kalgoorlie, WA mine to the refinery, and gold about 688 miles on to customers, the fewest truckload-miles possible. The largest share of your demand, 100%, is 500–1,000 miles away, and the farthest customer, Cairns, QLD, is 909 miles away.",
    );
  });
});

describe("buildResultNarrative — rules", () => {
  const pm = () => fixture("p-median-us");
  const ctx = { bands: bandsOf("p-median-us"), distance: MI, nameById: namesFor("p-median-us") };

  it("km display unit says km and converts every distance and band edge", () => {
    const t = buildResultNarrative("p-median-us", pm(), { ...ctx, distance: KM })!.text;
    expect(t).toContain("about 616 km from the warehouse");
    expect(t).toContain("is 644–1,287 km away");
    expect(t).toContain("is 1,833 km away");
    expect(t).not.toMatch(/miles/);
  });

  it("an unresolved unit yields no narrative for a solved result", () => {
    expect(buildResultNarrative("p-median-us", pm(), { ...ctx, distance: null })).toBeNull();
  });

  it("a tie between bands goes to the lowest band", () => {
    const tied = { ...pm(), edges: [
      { fromId: "BAL", toId: "C1", flow: 100, distance: 300 },
      { fromId: "BAL", toId: "C2", flow: 100, distance: 600 },
    ] } as SolveResult;
    expect(buildResultNarrative("p-median-us", tied, ctx)!.text).toContain("The largest share of your demand, 50%, is 200–400 miles away");
  });

  it("an overflow band that holds the most is phrased 'more than X'", () => {
    const far = { ...pm(), edges: [
      { fromId: "BAL", toId: "C1", flow: 100, distance: 100 },
      { fromId: "BAL", toId: "C2", flow: 300, distance: 2000 },
    ] } as SolveResult;
    expect(buildResultNarrative("p-median-us", far, ctx)!.text).toContain("The largest share of your demand, 75%, is more than 1,600 miles away, and the farthest customer, Albuquerque, NM, is 2,000 miles away");
  });

  it("a no-incumbent time-limit run is plain, with no status code", () => {
    const t = { ...pm(), solutionStatus: "no_solution", status: "no_solution", terminationReason: "time_limit", edges: [], objective: 0 } as unknown as SolveResult;
    expect(buildResultNarrative("p-median-us", t, ctx)!.text).toBe("The solver stopped at its time limit before finding a plan.");
  });

  it("an ambiguous no-incumbent run says no plan was found", () => {
    const t = { ...pm(), solutionStatus: "no_solution", status: "no_solution", terminationReason: "unknown", edges: [], objective: 0 } as unknown as SolveResult;
    expect(buildResultNarrative("p-median-us", t, ctx)!.text).toBe("The solver could not find a plan for these settings.");
  });

  it("a feasible-but-unproven run never claims 'shortest of any'", () => {
    const f = { ...pm(), solutionStatus: "feasible", terminationReason: "time_limit" } as SolveResult;
    const t = buildResultNarrative("p-median-us", f, ctx)!.text;
    expect(t).toContain("this is the best plan found before the time limit.");
    expect(t).not.toContain("shortest overall");
  });

  it("missing open-site ids -> no narrative (never invented)", () => {
    const r = { ...pm(), details: {}, metrics: { ...pm().metrics, openFacilityIds: undefined } } as SolveResult;
    expect(buildResultNarrative("p-median-us", r, ctx)).toBeNull();
  });

  it("an unknown model with a solved result returns null", () => {
    expect(buildResultNarrative("mystery", pm(), ctx)).toBeNull();
  });
});

describe("buildResultNarrative — NAR-1.R review folds", () => {
  const pm = () => fixture("p-median-us");
  const ctx = { bands: bandsOf("p-median-us"), distance: MI, nameById: namesFor("p-median-us") };
  const asR = (o: Record<string, unknown>) => ({ ...pm(), ...o }) as unknown as SolveResult;

  it("a legacy-unverified result does not claim a time limit", () => {
    const t = buildResultNarrative("p-median-us", asR({ solutionStatus: null, status: "optimal", terminationReason: null }), ctx)!.text;
    expect(t).toContain("this is the best plan the solver found.");
    expect(t).not.toContain("time limit");
  });

  it("a gap-limit feasible result does not claim a time limit; a time-limit one does", () => {
    expect(buildResultNarrative("p-median-us", asR({ solutionStatus: "feasible", terminationReason: "gap_limit" }), ctx)!.text).not.toContain("time limit");
    expect(buildResultNarrative("p-median-us", asR({ solutionStatus: "feasible", terminationReason: "time_limit" }), ctx)!.text).toContain("before the time limit");
  });

  it("JADE: sub-$500 delta shows no parenthetical; $999,600 reads $1.00M, never $1000K", () => {
    const j = fixture("two-echelon-jade-us");
    const c = { bands: bandsOf("two-echelon-jade-us"), distance: MI, nameById: namesFor("two-echelon-jade-us") };
    expect(buildResultNarrative("two-echelon-jade-us", j, { ...c, previous: { ...j, objective: j.objective + 400 } as SolveResult })!.text).not.toContain("previous run");
    expect(buildResultNarrative("two-echelon-jade-us", j, { ...c, previous: { ...j, objective: j.objective + 999_600 } as SolveResult })!.text).toContain("($1.00M less than your previous run)");
  });

  it("gold-au says truckload-km under the km toggle", () => {
    const g = fixture("two-echelon-gold-au");
    const t = buildResultNarrative("two-echelon-gold-au", g, { bands: bandsOf("two-echelon-gold-au"), distance: KM, nameById: namesFor("two-echelon-gold-au") })!.text;
    expect(t).toContain("the fewest truckload-km possible");
  });

  it("gold-au closed refinery with no map entry still reads City, ST", () => {
    const g = fixture("two-echelon-gold-au");
    const names = { ...namesFor("two-echelon-gold-au") };
    delete names["daggar-hills"];
    expect(buildResultNarrative("two-echelon-gold-au", g, { bands: bandsOf("two-echelon-gold-au"), distance: MI, nameById: names })!.text).toContain("; Daggar Hills stays closed.");
  });

  it("an empty city name falls back to the raw id", () => {
    expect(buildResultNarrative("p-median-us", pm(), { ...ctx, nameById: { ...ctx.nameById, BAL: "" } })!.text).toMatch(/^Open BAL, /);
  });

  it("Brazil: the farthest region is named by region only (live identity 'Acre Region, AC')", () => {
    const t = run("p-median-brazil", "p-median-brazil", "p-median-brazil-VARIANT-singleSource-false")!;
    expect(namesFor("p-median-brazil").AC).toBe("Acre Region, AC");
    expect(t).toContain("the farthest region, Acre, is 1,699 miles away.");
    expect(t).toContain("Belém, PA");
  });

  it("Brazil: any other infeasibility reason is quoted verbatim", () => {
    const r = { ...fixture("p-median-brazil"), infeasibilityReason: "Something else is wrong." } as SolveResult;
    expect(buildResultNarrative("p-median-brazil", r, ctx)!.text).toBe("No plan meets these settings: Something else is wrong.");
  });

  it("Brazil: several over-capacity regions each get their demand", () => {
    const r = { ...fixture("p-median-brazil"), infeasibilityReason: "Demand regions São Paulo Region (29M), Rio de Janeiro Region (21M) exceed the single-warehouse capacity (20M). Solution: x." } as SolveResult;
    expect(buildResultNarrative("p-median-brazil", r, ctx)!.text).toBe("No plan meets these settings: São Paulo needs 29M units and Rio de Janeiro needs 21M units, more than any single warehouse can supply (20M). Turn Single-source off so their demand can be split between warehouses.");
  });

  it("Ch 4 coverage compare: rounds like the displayed numbers, and needs the same high-service distance", () => {
    const cov = fixture("max-coverage-us-coverage");
    const c = { bands: bandsOf("max-coverage-us-coverage"), distance: MI, nameById: namesFor("max-coverage-us") };
    const cur = { ...cov, details: { ...cov.details, coveragePct: 70.4 } } as SolveResult;
    const prevSame = { ...cov, details: { ...cov.details, coveragePct: 69.6 } } as SolveResult;
    expect(buildResultNarrative("max-coverage-us", cur, { ...c, previous: prevSame })!.text).not.toContain("previous run");
    const prevOtherDist = { ...cov, details: { ...cov.details, coveragePct: 60, highServiceDistMi: 300 } } as SolveResult;
    expect(buildResultNarrative("max-coverage-us", cov, { ...c, previous: prevOtherDist })!.text).not.toContain("previous run");
  });
});

describe("buildResultNarrative — compare to previous run", () => {
  const ctx = { bands: bandsOf("p-median-us"), distance: MI, nameById: namesFor("p-median-us") };
  const withAvg = (avg: number) => ({ ...fixture("p-median-us"), metrics: { ...fixture("p-median-us").metrics, weightedAvgDistance: avg } }) as SolveResult;

  it("p-median: miles shorter", () => {
    const t = buildResultNarrative("p-median-us", fixture("p-median-us"), { ...ctx, previous: withAvg(424.4) })!.text;
    expect(t).toContain("about 383 miles (41 miles shorter than your previous run) from the warehouse");
  });

  it("p-median: longer, and nothing when equal", () => {
    expect(buildResultNarrative("p-median-us", fixture("p-median-us"), { ...ctx, previous: withAvg(300) })!.text).toContain("(83 miles longer than your previous run)");
    expect(buildResultNarrative("p-median-us", fixture("p-median-us"), { ...ctx, previous: withAvg(383) })!.text).not.toContain("previous run");
  });

  it("Ch 4 coverage: points; a different-objective previous run is ignored", () => {
    const cov = fixture("max-coverage-us-coverage");
    const prevCov = { ...cov, details: { ...cov.details, coveragePct: 67.09 } } as SolveResult;
    const c = { bands: bandsOf("max-coverage-us-coverage"), distance: MI, nameById: namesFor("max-coverage-us") };
    expect(buildResultNarrative("max-coverage-us", cov, { ...c, previous: prevCov })!.text).toContain("put 70% (3 points more than your previous run) of your demand within 450 miles");
    expect(buildResultNarrative("max-coverage-us", cov, { ...c, previous: fixture("max-coverage-us-min_distance") })!.text).not.toContain("previous run");
  });

  it("JADE: money delta", () => {
    const j = fixture("two-echelon-jade-us");
    const c = { bands: bandsOf("two-echelon-jade-us"), distance: MI, nameById: namesFor("two-echelon-jade-us") };
    const t = buildResultNarrative("two-echelon-jade-us", j, { ...c, previous: { ...j, objective: j.objective + 6.3e6 } as SolveResult })!.text;
    expect(t).toContain("is $181.99M ($6.30M less than your previous run), about $118 per ton");
  });

  // Real Super envelope (fixtures/superResult.json: 400 assignment rows, 4 products, wh-11 + wh-14 open).
  const superNames = { "wh-11": "Dallas, TX", "wh-14": "Chicago, IL" };
  const superProducts = { "product-1": "Family 1", "product-2": "Family 2", "product-3": "Family 3", "product-4": "Family 4" };
  const superResult = () => JSON.parse(readFileSync(path.join(__dirname, "fixtures/superResult.json"), "utf8")) as SolveResult;
  const flowOf = (r: SolveResult, pid: string, wh?: string) =>
    Math.round((r.details as { assignments: { productId: string; warehouseId: string; flow: number }[] }).assignments
      .filter(a => a.productId === pid && (!wh || a.warehouseId === wh)).reduce((s, a) => s + a.flow, 0)).toLocaleString("en-US");

  it("super-model names the open warehouses and the volume shipped per product (ids never shown)", () => {
    const r = superResult();
    const text = buildResultNarrative("super-model", r, { bands: [], distance: MI, nameById: superNames, productNameById: superProducts, demandUnit: "units" })?.text;
    expect(text).toBe(
      "Open Dallas, TX and Chicago, IL. Total cost $254,060,829; plant\u2192warehouse shipments average 1,229 miles and warehouse\u2192customer deliveries 650 miles. " +
      `Ships ${flowOf(r, "product-1")} units of Family 1, ${flowOf(r, "product-2")} of Family 2, ${flowOf(r, "product-3")} of Family 3 and ${flowOf(r, "product-4")} of Family 4.`,
    );
    expect(text).not.toMatch(/product-\d|wh-\d/);
  });

  it("super-model without per-product rows keeps the cost sentence only", () => {
    const r = superResult();
    const text = buildResultNarrative("super-model", { ...r, details: { ...r.details, assignments: undefined } }, { bands: [], distance: MI, nameById: superNames })?.text;
    expect(text).toBe("Open Dallas, TX and Chicago, IL. Total cost $254,060,829; plant\u2192warehouse shipments average 1,229 miles and warehouse\u2192customer deliveries 650 miles.");
  });

  it("super-model selected warehouse adds that warehouse's product mix", () => {
    const r = superResult();
    const text = buildResultNarrative("super-model", r, { bands: [], distance: MI, nameById: superNames, productNameById: superProducts, demandUnit: "units", selectedWarehouseId: "wh-11", sourceRole: "plant" })?.text;
    expect(text).toContain(`It ships ${flowOf(r, "product-1", "wh-11")} units of Family 1, ${flowOf(r, "product-2", "wh-11")} of Family 2, ${flowOf(r, "product-3", "wh-11")} of Family 3 and ${flowOf(r, "product-4", "wh-11")} of Family 4.`);
    expect(text).not.toContain("Open ");
  });
});

// DU-3.3 — the narrative follows the filtered warehouse. Expected strings are
// derived from the fixture via warehouseFigures, never hardcoded.
describe("buildResultNarrative — selected warehouse (DU-3.3)", () => {
  const n = (v: number) => Math.round(v).toLocaleString("en-US");
  const expected = (r: SolveResult, id: string, names: Record<string, string>, unit: string, role?: string) => {
    const f = warehouseFigures(r, id);
    const nm = (x: string) => names[x] ?? x;
    const fed = role && f.feedingIds.length > 0
      ? ` It is fed from ${role}${f.feedingIds.length === 1 ? "" : "s"} ${f.feedingIds.length === 1 ? nm(f.feedingIds[0]) : `${f.feedingIds.slice(0, -1).map(nm).join(", ")} and ${nm(f.feedingIds[f.feedingIds.length - 1])}`}.`
      : "";
    return `${nm(id)} serves ${f.customers} ${f.customers === 1 ? "customer" : "customers"} \u2014 ${n(f.demandServed)} ${unit} of demand, about ${n(f.avgDistance!)} miles on average; the farthest is ${nm(f.farthest!.customerId)} at ${n(f.farthest!.distance)} miles.${fed}`;
  };

  it("p-median-us: no feeding sentence", () => {
    const r = fixture("p-median-us");
    const names = namesFor("p-median-us");
    const text = run("p-median-us", "p-median-us", "p-median-us", { selectedWarehouseId: "DAL", demandUnit: "units", sourceRole: "plant" });
    expect(text).toBe(expected(r, "DAL", names, "units"));
    expect(text).not.toContain("fed from");
  });

  it("gold: fed from mines", () => {
    const r = fixture("two-echelon-gold-au");
    const text = run("two-echelon-gold-au", "two-echelon-gold-au", "two-echelon-gold-au", { selectedWarehouseId: "cunnamulla", demandUnit: "tons", sourceRole: "mine" });
    expect(text).toBe(expected(r, "cunnamulla", namesFor("two-echelon-gold-au"), "tons", "mine"));
    expect(text).toContain(`It is fed from mine ${namesFor("two-echelon-gold-au").kalgoorlie}.`);
  });

  it("jade: fed from plants", () => {
    const r = fixture("two-echelon-jade-us");
    const text = run("two-echelon-jade-us", "two-echelon-jade-us", "two-echelon-jade-us", { selectedWarehouseId: "wh-16", demandUnit: "tons", sourceRole: "plant" });
    expect(text).toBe(expected(r, "wh-16", namesFor("two-echelon-jade-us"), "tons", "plant"));
  });

  it("super: the selected branch wins over the Super branch", () => {
    const r = JSON.parse(readFileSync(path.join(__dirname, "fixtures/superResult.json"), "utf8")) as SolveResult;
    const text = buildResultNarrative("super-model", r, { bands: [], distance: MI, selectedWarehouseId: "wh-11", demandUnit: "tons", sourceRole: "plant" })?.text;
    expect(text!.startsWith(expected(r, "wh-11", {}, "tons", "plant"))).toBe(true);
    expect(text).not.toContain("Open ");
  });

  it("a warehouse with no outbound flow gets the short sentence", () => {
    const r = fixture("p-median-us");
    const names = namesFor("p-median-us");
    const quiet = { ...r, edges: r.edges.filter(e => e.fromId !== "BAL") };
    const text = buildResultNarrative("p-median-us", quiet, { bands: bandsOf("p-median-us"), distance: MI, nameById: names, selectedWarehouseId: "BAL" })?.text;
    expect(text).toBe(`${names.BAL} serves no customers in this result.`);
  });

  it("states no cost, and an unselected narrative is unchanged", () => {
    const sel = run("two-echelon-jade-us", "two-echelon-jade-us", "two-echelon-jade-us", { selectedWarehouseId: "wh-16", demandUnit: "tons", sourceRole: "plant" })!;
    expect(sel).not.toContain("$");
    const none = run("two-echelon-jade-us", "two-echelon-jade-us", "two-echelon-jade-us", { selectedWarehouseId: null, demandUnit: "tons", sourceRole: "plant" });
    expect(none).toBe(run("two-echelon-jade-us", "two-echelon-jade-us", "two-echelon-jade-us"));
  });

  it("singular/plural copy: 1 customer, 1 source, 2 sources, 3+ sources", () => {
    const edge = (fromId: string, toId: string, leg: string) => ({ fromId, toId, flow: 10, distance: 100, leg });
    const synth = (customers: string[], sources: string[]) => ({
      ...fixture("two-echelon-jade-us"),
      edges: [...sources.map(s => edge(s, "W", "plant_to_warehouse")), ...customers.map(c => edge("W", c, "warehouse_to_customer"))],
    }) as unknown as SolveResult;
    const say = (r: SolveResult) =>
      buildResultNarrative("two-echelon-jade-us", r, { bands: [], distance: MI, selectedWarehouseId: "W", demandUnit: "tons", sourceRole: "plant" })!.text;
    const one = say(synth(["C1"], ["P1"]));
    expect(one).toContain("W serves 1 customer \u2014");
    expect(one).toContain("It is fed from plant P1.");
    expect(say(synth(["C1", "C2"], ["P1", "P2"]))).toMatch(/W serves 2 customers .* It is fed from plants P1 and P2\.$/);
    expect(say(synth(["C1", "C2"], ["P1", "P2", "P3"]))).toMatch(/It is fed from plants P1, P2 and P3\.$/);
  });
});
