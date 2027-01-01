// MUX-14 — REAL app + real Postgres: the suffix is computed by the real write
// path, and the per-user/per-model advisory lock serialises concurrent creates.
import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, usersTable, scenariosTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";

const userIds: string[] = [];
afterAll(async () => {
  for (const id of userIds) {
    await db.delete(scenariosTable).where(eq(scenariosTable.userId, id));
    await db.delete(usersTable).where(eq(usersTable.id, id));
  }
});

async function cookieFor(): Promise<string> {
  const email = `mux-14-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  const res = await registerAccount({ email, password: "correct horse battery", acceptTerms: true });
  expect(res.status).toBe(201);
  userIds.push(res.body.user.id);
  return (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
}

const inputs = {
  p: 3, distanceBands: [1000, 4000, 8000, 16000], capacityMode: "none", uniformCapacity: null,
  warehouseOverrides: [], customerOverrides: [], gap: 0, timeLimitSec: 30,
  addedWarehouses: [], addedCustomers: [], distanceOverrides: [],
};
const create = (cookie: string, name: string, modelId = "p-median-us") =>
  request(app).post("/api/scenarios").set("Cookie", cookie).send({ name, modelId, inputs });

describe("MUX-14 unique scenario names (real Postgres)", () => {
  it("create twice -> Base, Base (2)", async () => {
    const c = await cookieFor();
    expect((await create(c, "Base")).body.name).toBe("Base");
    expect((await create(c, "Base")).body.name).toBe("Base (2)");
  });

  it("a different model or a different user never collides", async () => {
    const a = await cookieFor();
    const b = await cookieFor();
    await create(a, "Base");
    expect((await create(a, "Base", "p-median-brazil")).body.name).toBe("Base");
    expect((await create(b, "Base")).body.name).toBe("Base");
  });

  it("clone of Base -> Base (2)", async () => {
    const c = await cookieFor();
    const base = await create(c, "Base");
    const clone = await request(app).post(`/api/scenarios/${base.body.id}/clone`).set("Cookie", c);
    expect(clone.status).toBe(201);
    expect(clone.body.name).toBe("Base (2)");
  });

  it("rename to a taken name is suffixed; renaming to its own name is a no-op (name-only and with inputs)", async () => {
    const c = await cookieFor();
    const a = await create(c, "A");
    const b = await create(c, "B");
    const r = await request(app).patch(`/api/scenarios/${b.body.id}`).set("Cookie", c).send({ name: "A" });
    expect(r.status).toBe(200);
    expect(r.body.name).toBe("A (2)");
    const same = await request(app).patch(`/api/scenarios/${a.body.id}`).set("Cookie", c).send({ name: "A" });
    expect(same.body.name).toBe("A");
    const withInputs = await request(app).patch(`/api/scenarios/${b.body.id}`).set("Cookie", c)
      .send({ name: "A", inputs: a.body.inputs });
    expect(withInputs.status).toBe(200);
    expect(withInputs.body.name).toBe("A (2)");
  });

  it("5 concurrent creates of Base yield 5 distinct names (advisory lock)", async () => {
    const c = await cookieFor();
    const res = await Promise.all([1, 2, 3, 4, 5].map(() => create(c, "Base")));
    res.forEach((r) => expect(r.status).toBe(201));
    expect(new Set(res.map((r) => r.body.name)).size).toBe(5);
  });
});
