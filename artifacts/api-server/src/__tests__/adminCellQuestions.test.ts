// QFB-1 — real HTTP app against real Postgres (no db mock). Requires DATABASE_URL.
// Seed lives on 2026-01-18 / 17 (before WatBot existed), so no real row shares the range.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { eq, inArray } from "drizzle-orm";
import { db, usersTable, watbotConversationsTable, watbotMessagesTable, watbotFeedbackTable } from "@workspace/db";
import app from "../app.js";
import { registerAccount } from "./fixtures/registerAccount.js";

const SECRET = "adm-cell-secret";
const userIds: string[] = [];
const seeded = { users: [] as string[], convs: [] as number[], msgs: [] as number[] };
let adminCookie = "", studentCookie = "";

async function user(role: string) {
  const [u] = await db.insert(usersTable).values({ email: `${SECRET}-${role}-${Math.random().toString(36).slice(2)}@test.com`, role }).returning();
  userIds.push(u!.id); seeded.users.push(u!.id);
  return u!.id;
}
async function conv(userId: string, modelId = "p-median-us") {
  const [c] = await db.insert(watbotConversationsTable).values({ userId, modelId, title: "adm-qfb1-marker" }).returning();
  seeded.convs.push(c!.id);
  return c!.id;
}
type Extra = Partial<typeof watbotMessagesTable.$inferInsert>;
async function msg(conversationId: number, userId: string, role: "student" | "tutor", text: string, at: string, extra: Extra = {}) {
  const [m] = await db.insert(watbotMessagesTable).values({ conversationId, userId, role, blocks: [{ text, citations: [] }], createdAt: new Date(at), ...extra }).returning();
  seeded.msgs.push(m!.id);
  return m!.id;
}
const get = (qs = "from=2026-01-18&to=2026-01-18&modelId=p-median-us&messageType=concept_question") =>
  request(app).get(`/api/admin/watbot/questions?${qs}`).set("Cookie", adminCookie);
const texts = (r: { body: { items: { question: string }[] } }) => r.body.items.map(i => i.question);

async function register(role?: string) {
  const reg = await registerAccount({ email: `${SECRET}-caller-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`, password: "correct horse battery", acceptTerms: true });
  userIds.push(reg.body.user.id);
  if (role) await db.update(usersTable).set({ role }).where(eq(usersTable.id, reg.body.user.id));
  return (reg.headers["set-cookie"] as unknown as string[])[0]!.split(";")[0]!;
}

beforeAll(async () => {
  adminCookie = await register("admin");
  studentCookie = await register();
  const S1 = await user("student"), S2 = await user("instructor"), A1 = await user("admin");
  const c1 = await conv(S1), c2 = await conv(S2), cX = await conv(S1, "max-coverage-us"), cA = await conv(A1);
  const cited = [{ text: "Answer one.", citations: [{ passageId: 1, label: "Ch 3 · p.71", citedText: "BOOK TEXT" }] }];

  // interleaved across conversations 1 and 2, in time order
  await msg(c1, S1, "student", "Q1 first", "2026-01-18T15:00:00Z", { messageType: "concept_question", status: "answered" });
  await msg(c2, S2, "student", "Q2 only", "2026-01-18T15:00:01Z", { messageType: "concept_question", status: "answered" });
  const t1 = await msg(c1, S1, "tutor", "x", "2026-01-18T15:01:00Z", { blocks: cited });
  const t2 = await msg(c2, S2, "tutor", "Answer two.", "2026-01-18T15:02:00Z");
  await msg(c1, S1, "student", "Q1 second, no reply", "2026-01-18T16:00:00Z", { messageType: "concept_question", status: "answered" });
  // "before the next student row": c3's first question has no reply; its second does. The first must not borrow it.
  const c3 = await conv(S1);
  await msg(c3, S1, "student", "NoReply first", "2026-01-18T14:00:00Z", { messageType: "concept_question", status: "answered" });
  await msg(c3, S1, "student", "HasReply second", "2026-01-18T14:01:00Z", { messageType: "concept_question", status: "answered" });
  await msg(c3, S1, "tutor", "Reply to second.", "2026-01-18T14:02:00Z");
  // not in the cell: cancelled, other type, unrecorded, other model, admin
  await msg(c1, S1, "student", "cancelled q", "2026-01-18T17:00:00Z", { messageType: "concept_question", status: "cancelled" });
  await msg(c2, S2, "student", "other type", "2026-01-18T17:01:00Z", { messageType: "off_topic", status: "answered" });
  await msg(c2, S2, "student", "unrecorded q", "2026-01-18T17:02:00Z", { status: "answered" });
  await msg(cX, S1, "student", "other model", "2026-01-18T17:03:00Z", { messageType: "concept_question", status: "answered" });
  await msg(cA, A1, "student", "admin q", "2026-01-18T18:00:00Z", { messageType: "concept_question", status: "answered" });
  await msg(cA, A1, "tutor", "Admin answer.", "2026-01-18T18:00:05Z");

  await db.insert(watbotFeedbackTable).values([
    { userId: S1, conversationId: c1, messageId: t1, helped: false, reason: "other", note: "meh" },
    { userId: S2, conversationId: c2, messageId: t2, helped: true },
  ]);

  // 101 answered questions in one cell, for the cap
  const cB = await conv(S1, "p-median-brazil");
  await db.insert(watbotMessagesTable).values(Array.from({ length: 101 }, (_, i) => ({
    conversationId: cB, userId: S1, role: "student" as const, blocks: [{ text: `cap ${i}`, citations: [] }], messageType: "concept_question" as const, status: "answered" as const,
    createdAt: new Date(Date.UTC(2026, 0, 17, 12, 0, i)),
  })));
});

afterAll(async () => { if (userIds.length) await db.delete(usersTable).where(inArray(usersTable.id, userIds)); });

describe("GET /api/admin/watbot/questions", () => {
  it("404s a student", async () => {
    const res = await request(app).get("/api/admin/watbot/questions?from=2026-01-18&to=2026-01-18&modelId=p-median-us&messageType=concept_question").set("Cookie", studentCookie);
    expect(res.status).toBe(404);
  });

  it("422s a bad range, a missing or unknown model, and a missing or unknown type", async () => {
    for (const qs of [
      "from=2026-01-18&to=2026-01-17&modelId=p-median-us&messageType=concept_question",
      "from=2026-01-18&to=2026-01-18&messageType=concept_question",
      "from=2026-01-18&to=2026-01-18&modelId=nope&messageType=concept_question",
      "from=2026-01-18&to=2026-01-18&modelId=p-median-us",
      "from=2026-01-18&to=2026-01-18&modelId=p-median-us&messageType=bogus",
    ]) expect((await get(qs)).status).toBe(422);
  });

  it("lists the cell's answered questions newest first, with the reply and rating on the right row", async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(texts(res)).toEqual(["Q1 second, no reply", "Q2 only", "Q1 first", "HasReply second", "NoReply first"]);
    const [late, q2, q1, has, no] = res.body.items;
    expect(has.answer).toEqual({ text: "Reply to second.", citations: [] });
    expect(no.answer).toBeNull();
    expect(late.answer).toBeNull();
    expect(late.rating).toBeNull();
    expect(q2.answer).toEqual({ text: "Answer two.", citations: [] });
    expect(q2.rating).toEqual({ helped: true, reason: null, note: null });
    expect(q1.answer).toEqual({ text: "Answer one.", citations: ["Ch 3 · p.71"] });
    expect(q1.rating).toEqual({ helped: false, reason: "other", note: "meh" });
    expect(res.body).toMatchObject({ total: 5, truncated: false });
  });

  it("total equals the metrics matrix count for that cell", async () => {
    const m = await request(app).get("/api/admin/watbot/metrics?from=2026-01-18&to=2026-01-18&modelId=p-median-us").set("Cookie", adminCookie);
    const cell = m.body.matrix.find((c: { messageType: string | null }) => c.messageType === "concept_question");
    expect((await get()).body.total).toBe(cell.answered);
    const un = m.body.matrix.find((c: { messageType: string | null }) => c.messageType === null);
    const res = await get("from=2026-01-18&to=2026-01-18&modelId=p-median-us&messageType=unrecorded");
    expect(texts(res)).toEqual(["unrecorded q"]);
    expect(res.body.total).toBe(un.answered);
  });

  it("every item has exactly the contract keys, and no identity or source text leaks", async () => {
    const res = await get();
    expect(Object.keys(res.body).sort()).toEqual(["items", "total", "truncated"]);
    for (const i of res.body.items) expect(Object.keys(i).sort()).toEqual(["answer", "at", "question", "rating"]);
    const json = JSON.stringify(res.body);
    expect(json).not.toContain(SECRET);
    expect(json).not.toContain("BOOK TEXT");
    for (const u of seeded.users) expect(json).not.toContain(u);
    for (const n of [...seeded.convs, ...seeded.msgs]) {
      expect(json).not.toMatch(new RegExp(`:${n}[,}\\]]`));
      expect(json).not.toContain(`"${n}"`);
    }
  });

  it("includeAdmins adds admin questions only for the literal true", async () => {
    const qs = "from=2026-01-18&to=2026-01-18&modelId=p-median-us&messageType=concept_question";
    expect(texts(await get(`${qs}&includeAdmins=true`))).toContain("admin q");
    for (const v of ["", "&includeAdmins=false", "&includeAdmins=1", "&includeAdmins=yes"]) expect(texts(await get(qs + v))).not.toContain("admin q");
  });

  it("caps at 100 and keeps the full total", async () => {
    const res = await get("from=2026-01-17&to=2026-01-17&modelId=p-median-brazil&messageType=concept_question");
    expect(res.body.items).toHaveLength(100);
    expect(res.body).toMatchObject({ total: 101, truncated: true });
  }, 60_000);
});
