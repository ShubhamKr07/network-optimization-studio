// MPR-8b — real solve -> real assignments / flows / serviceStats exports for
// super-model (the three grids its manifest now lists). Real app, Postgres and
// solve.py; envelopes validated against the generated api-zod schema, pinned to
// the version constants, rows populated by the production builders.
import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { db, usersTable, scenariosTable, solveJobsTable } from "@workspace/db";
import { ExportScenarioResponse } from "@workspace/api-zod";
import app from "../app.js";
import { SUPER_DEFAULT_INPUTS } from "../validation/inputs/superInputs.js";
import { JADE_EXPORT_TEMPLATE_VERSION, SERVICE_STATS_TEMPLATE_VERSION } from "../services/templates.js";
import { registerAccount } from "./fixtures/registerAccount.js";

// distanceOverrides omitted for the same reasons as superCostSummaryExport.test.ts.
const { distanceOverrides: _omit, ...sample } = JSON.parse(
  readFileSync(new URL("../../../studio/public/samples/super-model-sample.json", import.meta.url), "utf8"),
);
const userIds: string[] = [];
const scenarioIds: number[] = [];

afterAll(async () => {
  for (const id of scenarioIds) await db.delete(solveJobsTable).where(eq(solveJobsTable.scenarioId, id));
  for (const id of scenarioIds) await db.delete(scenariosTable).where(eq(scenariosTable.id, id));
  for (const id of userIds) await db.delete(usersTable).where(eq(usersTable.id, id));
});

describe("super-model assignments / flows / serviceStats exports (real solve)", () => {
  it("returns populated rows matching the result the Super tabs read", async () => {
    const email = `mpr-8b-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
    const reg = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
    expect(reg.status).toBe(201);
    userIds.push(reg.body.user.id);
    const cookie = (reg.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;

    const created = await request(app).post("/api/scenarios").set("Cookie", cookie)
      .send({ name: "mpr-8b export", modelId: "super-model", inputs: { ...SUPER_DEFAULT_INPUTS, ...sample } });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const id = created.body.id as number;
    scenarioIds.push(id);

    const solve = await request(app).post(`/api/scenarios/${id}/solve`).set("Cookie", cookie);
    expect(solve.status).toBe(202);
    const jobId = solve.body.jobId as number;
    const deadline = Date.now() + 150_000;
    let status = "";
    while (Date.now() < deadline) {
      const r = await request(app).get(`/api/scenarios/${id}/solve-jobs/${jobId}`).set("Cookie", cookie);
      status = r.body.status;
      if (status === "succeeded" || status === "failed") break;
      await new Promise((r) => setTimeout(r, 300));
    }
    expect(status).toBe("succeeded");

    const result = (await request(app).get(`/api/scenarios/${id}`).set("Cookie", cookie)).body.result as {
      edges: Array<{ leg: string; fromId: string; toId: string }>;
      details: { assignments: Array<{ flow: number; distanceMi: number }> };
    };
    const get = (entity: string, format = "json") =>
      request(app).get(`/api/scenarios/${id}/export?entity=${entity}&format=${format}`).set("Cookie", cookie);

    // assignments: one row per (customer, product) — product-level like the tab, not the 100 edges.
    const a = await get("assignments");
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.templateVersion).toBe(JADE_EXPORT_TEMPLATE_VERSION);
    expect(a.body.rows).toHaveLength(result.details.assignments.length);
    expect(a.body.rows.length).toBeGreaterThan(100);
    expect(typeof a.body.rows[0].productId).toBe("string");
    expect(a.body.rows.map((r: { flow: number }) => r.flow)).toEqual(result.details.assignments.map(x => x.flow));
    const aParsed = ExportScenarioResponse.safeParse(a.body);
    expect(aParsed.success, JSON.stringify(aParsed.error?.issues)).toBe(true);

    // flows: both legs; plant->warehouse per product, warehouse->customer one per edge.
    const f = await get("flows");
    expect(f.status).toBe(200);
    expect(f.body.templateVersion).toBe(JADE_EXPORT_TEMPLATE_VERSION);
    const inbound = result.edges.filter(e => e.leg === "plant_to_warehouse").length;
    const outbound = result.edges.filter(e => e.leg === "warehouse_to_customer").length;
    const rows = f.body.rows as Array<{ leg: string; productId: string | null }>;
    expect(rows.filter(r => r.leg === "plant_to_warehouse").every(r => typeof r.productId === "string")).toBe(true);
    expect(rows.filter(r => r.leg === "plant_to_warehouse")).toHaveLength(inbound);
    expect(rows.filter(r => r.leg === "warehouse_to_customer")).toHaveLength(outbound);
    const fParsed = ExportScenarioResponse.safeParse(f.body);
    expect(fParsed.success, JSON.stringify(fParsed.error?.issues)).toBe(true);

    // serviceStats: fixed 200/400/800/1600 mi lens (overflow row only when a customer lies beyond), not an empty set.
    const s = await get("serviceStats");
    expect(s.status).toBe(200);
    expect(s.body.templateVersion).toBe(SERVICE_STATS_TEMPLATE_VERSION);
    const outboundRows = (s.body.rows as Array<{ section: string; band: number; percent: number }>).filter(r => r.section === "outbound");
    expect(outboundRows.map(r => r.band).slice(0, 4)).toEqual([200, 400, 800, 1600]);
    const total = result.details.assignments.reduce((t, x) => t + x.flow, 0);
    const within400 = (result.details.assignments.filter(x => x.distanceMi <= 400).reduce((t, x) => t + x.flow, 0) / total) * 100;
    expect(Math.abs(outboundRows[1]!.percent - within400)).toBeLessThanOrEqual(1); // tab rounds, server residual-rounds
    expect(outboundRows.at(-1)!.percent).toBe(100); // cumulative: the last band reaches every customer
    const sParsed = ExportScenarioResponse.safeParse(s.body);
    expect(sParsed.success, JSON.stringify(sParsed.error?.issues)).toBe(true);

    // CSV path works too.
    expect((await get("assignments", "csv")).text.split("\n")[0]).toContain("product");
  }, 170_000);
});
