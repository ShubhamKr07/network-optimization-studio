import { describe, it, expect, afterAll, beforeAll, beforeEach } from "vitest";
import request from "supertest";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";
import { resetLoginRateLimiterForTests } from "../routes/auth.js";
import { invalidateSettingsCache } from "../services/settings.js";
import { snapshotSettings } from "./fixtures/settingsSnapshot.js";
import { markProjectCapReached, projectCapFlagged, resetWatBotLimitsForTests } from "../watbot/limits.js";

const ids: string[] = [];
async function as(role: "student" | "instructor" | "admin") {
  const res = await registerAccount({ email: `ipd14-${role}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`, password: "correct horse battery", acceptTerms: true });
  ids.push(res.body.user.id);
  if (role !== "student") await db.update(usersTable).set({ role }).where(eq(usersTable.id, res.body.user.id));
  return (res.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
}
let restoreSettings: () => Promise<void>;
beforeAll(async () => { restoreSettings = await snapshotSettings(["watbot.studentDailyLimit", "watbot.monthlyCapUsd"]); });
beforeEach(() => { resetLoginRateLimiterForTests(); resetWatBotLimitsForTests(); invalidateSettingsCache(); });
afterAll(async () => {
  await restoreSettings();
  for (const id of ids) await db.delete(usersTable).where(eq(usersTable.id, id));
});

describe("/api/admin/settings", () => {
  it("signed out, student and instructor all get the admin 404", async () => {
    for (const cookie of [null, await as("student"), await as("instructor")]) {
      for (const [m, p] of [["get", "/api/admin/settings"], ["put", "/api/admin/settings/watbot.monthlyCapUsd"], ["delete", "/api/admin/settings/watbot.monthlyCapUsd"]] as const) {
        const r = (request(app) as unknown as Record<string, (u: string) => request.Test>)[m]!(p);
        const res = await (cookie ? r.set("Cookie", cookie).send({ value: 1 }) : r.send({ value: 1 }));
        expect(res.status, `${m} ${p}`).toBe(404);
        expect(res.body).toEqual({ error: "Not found" });
      }
    }
  });

  it("an admin lists all five keys, edits one, sees the source and editor, and resets it", async () => {
    const cookie = await as("admin");
    const list = await request(app).get("/api/admin/settings").set("Cookie", cookie);
    expect(list.status).toBe(200);
    expect(list.body.items.map((i: { key: string }) => i.key)).toEqual(["watbot.monthlyCapUsd", "watbot.studentDailyLimit", "emailCheck.universityDomains", "emailCheck.personalDomains", "emailCheck.studentHosts"]);
    const put = await request(app).put("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie).send({ value: 12 });
    expect(put.status).toBe(200);
    expect(put.body).toMatchObject({ key: "watbot.studentDailyLimit", value: 12, source: "db", default: 50 });
    expect(put.body.updatedBy).toMatch(/^ipd14-admin-.*@example\.test$/);
    const reset = await request(app).delete("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie);
    expect(reset.body).toMatchObject({ value: 50, source: "default", updatedBy: null });
  });

  it("422 with one plain sentence for out-of-bounds, 404 for an unknown key, and nothing is written", async () => {
    const cookie = await as("admin");
    const bad = await request(app).put("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie).send({ value: 0 });
    expect(bad.status).toBe(422);
    expect(bad.body).toEqual({ error: "Student daily limit must be a whole number from 1 to 500." });
    const unknown = await request(app).put("/api/admin/settings/nightly.monthlyCapUsd").set("Cookie", cookie).send({ value: 5 });
    expect(unknown.status).toBe(404);
    const after = await request(app).get("/api/admin/settings").set("Cookie", cookie);
    expect(after.body.items.find((i: { key: string }) => i.key === "watbot.studentDailyLimit").source).toBe("default");
  });

  it("writing the cap clears the WatBot cap-reached flag; writing another key does not", async () => {
    const cookie = await as("admin");
    markProjectCapReached();
    await request(app).put("/api/admin/settings/watbot.studentDailyLimit").set("Cookie", cookie).send({ value: 20 }).expect(200);
    expect(projectCapFlagged()).toBe(true);
    await request(app).put("/api/admin/settings/watbot.monthlyCapUsd").set("Cookie", cookie).send({ value: 30 }).expect(200);
    expect(projectCapFlagged()).toBe(false);
  });
});
