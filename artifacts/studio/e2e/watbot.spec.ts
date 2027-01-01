/**
 * WatBot panel e2e journey (WATBOT-9). The WatBot API is fully stubbed with
 * page.route: the SSE answer stream and the JSON endpoints return seeded
 * responses, so no live model call happens and no spend is possible.
 *
 * Event shapes mirror artifacts/api-server/src/routes/watbot.ts:
 *   queued {position} | searching {query} | block {text, citations}
 *   notice {kind} | done {messageId} | error {code}
 *
 * Target: E2E_BASE_URL (local two-server recipe in e2e/CLAUDE.md).
 */
import { test, expect, type Page, type Locator } from "./fixtures";
import { registerAccount } from "./helpers/registerAccount";
import { SOLVED_MODEL_INPUTS } from "./helpers/solvedModelInputs";

const T = 10_000;

async function registerFreshAccount(page: Page, tag: string) {
  const email = `e2e-watbot-${tag}-${Date.now()}-${Math.random().toString(36).slice(2)}@test.com`;
  const res = await registerAccount(page.request, { data: { email, password: "correcthorse1", acceptTerms: true } });
  expect(res.status()).toBe(201);
}

const sseEvent = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const ANSWER_SSE = [
  sseEvent("searching", { query: "Chapter 3" }),
  sseEvent("block", {
    text: "The objective weights each distance by demand",
    citations: [{ passageId: 11, label: "Ch 3 · p.38", citedText: "Minimize demand-weighted distance." }],
  }),
  sseEvent("done", { messageId: 901 }),
].join("");

const CONVERSATIONS_LIST = /\/api\/watbot\/conversations(\?.*)?$/;

const FIXED_Q = "What decision is this model making, and what is it trying to minimize?";

const STATUS_OK = { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false };

// Made-up page text that contains ANSWER_SSE's cited text (WQF-A5 highlights it inside the page).
const PAGE_38 = "Page 38 opens here.\n\nMinimize demand-weighted distance.\n\nPage 38 ends here.";

async function stubWatBot(page: Page, opts: { messagesBody?: string } = {}) {
  await page.route("**/api/watbot/status", (r) => r.fulfill({ json: STATUS_OK }));
  // List/create path only (plus its query string); sub-paths get their own exact routes.
  await page.route(CONVERSATIONS_LIST, (r) =>
    r.request().method() === "POST"
      ? r.fulfill({ status: 201, json: { id: 77, modelId: "p-median-us", title: "New conversation", updatedAt: new Date().toISOString() } })
      : r.fulfill({ json: [] }),
  );
  await page.route("**/api/watbot/conversations/77/messages", (r) =>
    r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: opts.messagesBody ?? ANSWER_SSE }),
  );
  await page.route("**/api/watbot/passages/11", (r) =>
    r.fulfill({ json: { id: 11, label: "Ch 3 · p.38", body: PAGE_38 } }),
  );
}

// MUX-3 (D-6): the launcher lives on the Input Map and Output Map, so the page needs a scenario (a fresh account lands on first-run).
async function gotoMap(page: Page) {
  const res = await page.request.post("/api/scenarios", { data: { name: `E2E watbot ${Date.now()}`, modelId: "p-median-us", inputs: SOLVED_MODEL_INPUTS["p-median-us"] } });
  expect(res.status(), await res.text()).toBe(201);
  await page.goto(`/chapter-3?scenario=${(await res.json()).id}`);
}
const MAP_CONTEXT = { tab: expect.any(String), scenarioId: expect.any(Number) };

async function openPanel(page: Page) {
  await gotoMap(page);
  await page.getByTestId("button-watbot").click({ timeout: T });
  const panel = page.getByTestId("watbot-panel");
  await expect(panel).toBeVisible({ timeout: T });
  return panel;
}

test("WatBot: open from toolbar, ask a fixed question, read a citation, report", async ({ page }) => {
  test.setTimeout(90_000);
  await registerFreshAccount(page, "journey");
  await stubWatBot(page);
  const askRequests: unknown[] = [];
  await page.route("**/api/watbot/conversations/77/messages", async (r) => {
    askRequests.push(r.request().postDataJSON());
    await r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: ANSWER_SSE });
  });
  const reportRequests: unknown[] = [];
  await page.route("**/api/watbot/reports", async (r) => {
    reportRequests.push(r.request().postDataJSON());
    await r.fulfill({ status: 201, body: "" });
  });

  const panel = await openPanel(page);
  await expect(page.getByRole("complementary", { name: "WatBot" })).toBeVisible();
  await expect(page.getByTestId("button-watbot")).toHaveAttribute("aria-pressed", "true");

  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  const messages = panel.getByTestId("watbot-messages");
  await expect(messages.locator('[data-role="student"]')).toContainText("What decision is this model making", { timeout: T });
  await expect(messages.locator('[data-role="tutor"]')).toContainText("The objective weights each distance by demand", { timeout: T });
  // The context chip is on (a scenario is open), so the client sends the view and scenario.
  expect(askRequests).toEqual([{ question: FIXED_Q, context: MAP_CONTEXT }]);

  await panel.getByRole("button", { name: "Source: Ch 3 · p.38" }).click({ timeout: T });
  await expect(page.getByRole("dialog", { name: "Source Ch 3 · p.38" })).toContainText("Minimize demand-weighted distance.", { timeout: T });

  await panel.getByRole("button", { name: "Report This Answer" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-report-form")).toBeVisible({ timeout: T });
  await panel.getByRole("button", { name: "Send Report" }).click({ timeout: T });
  await expect(panel.getByText("Thanks — reported. Your conversation continues.")).toBeVisible({ timeout: T });
  expect(reportRequests).toHaveLength(1);
  expect(reportRequests[0]).toMatchObject({ messageId: 901, reason: "wrong_or_misleading" });
});

// WQF-A5: a saved answer's chip opens straight to its formatted page, with the cited text
// highlighted inside it once. (Replaces the WATBOT-8b "Open full source" check: the button is gone.)
test("WatBot: a citation opens to its page with the cited text highlighted once", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "srcpage");
  await stubWatBot(page);
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await panel.getByRole("button", { name: "Source: Ch 3 · p.38" }).click({ timeout: T });
  // The popover is portaled out of the panel, so query the page.
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  const source = popover.getByTestId("watbot-source");
  await expect(source).toContainText("Page 38 opens here.", { timeout: T });
  await expect(popover.locator("mark")).toHaveText(["Minimize demand-weighted distance."]);
  expect((await popover.innerText()).split("Minimize demand-weighted distance.")).toHaveLength(2);
  await expect(page.getByRole("button", { name: "Open full source" })).toHaveCount(0);
  // CSS only a browser applies: the page keeps its paragraphs, and the highlight is painted.
  await expect(source).toHaveCSS("white-space", "pre-wrap");
  expect(await popover.locator("mark").evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
  await popover.screenshot({ path: test.info().outputPath("citation-page.png") });
});

test("WatBot: unavailable state shows the toolbar dot", async ({ page }) => {
  await registerFreshAccount(page, "down");
  await stubWatBot(page);
  const unavailable = { ...STATUS_OK, available: false };
  await page.route("**/api/watbot/status", (r) => r.fulfill({ json: unavailable }));
  await gotoMap(page);
  await expect(page.getByTestId("button-watbot").getByLabel("unavailable")).toBeVisible({ timeout: T });
  await expect(page.getByTestId("button-watbot")).toBeDisabled();
});

// MUX-3: the launcher is an icon-only 32 px button with the single-colour glyph centred (16 px); the panel header glyph is 14 px.
// Real browser only: jsdom lays nothing out.
test("WatBot: the glyph renders centred in the launcher and in the panel header", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "icon");
  await stubWatBot(page);
  await gotoMap(page);
  const button = page.getByTestId("button-watbot");
  await expect(button).toHaveAccessibleName("WatBot", { timeout: T });
  const bb = (await button.boundingBox())!;
  expect([Math.round(bb.width), Math.round(bb.height)]).toEqual([44, 44]);
  const glyph = button.getByTestId("watbot-glyph");
  const gb = (await glyph.boundingBox())!;
  expect([Math.round(gb.width), Math.round(gb.height)]).toEqual([20, 20]);
  expect(Math.abs(gb.x + gb.width / 2 - (bb.x + bb.width / 2))).toBeLessThanOrEqual(1);
  expect(Math.abs(gb.y + gb.height / 2 - (bb.y + bb.height / 2))).toBeLessThanOrEqual(1);
  expect(await glyph.evaluate((el) => getComputedStyle(el).maskImage + getComputedStyle(el).webkitMaskImage)).toContain("svg");
  await button.click({ timeout: T });
  const hb = (await page.getByTestId("watbot-panel").locator('header [data-testid="watbot-glyph"]').boundingBox())!;
  expect([Math.round(hb.width), Math.round(hb.height)]).toEqual([14, 14]);
  await page.getByTestId("watbot-panel").locator("header").screenshot({ path: test.info().outputPath("watbot-icon-header.png") });
});

test("WatBot: Stop ends an in-flight answer with an 'Answer stopped' notice", async ({ page }) => {
  test.setTimeout(90_000);
  await registerFreshAccount(page, "stop");
  await stubWatBot(page);
  // The stream never completes until the client aborts.
  await page.route("**/api/watbot/conversations/77/messages", () => new Promise<void>(() => { /* hang */ }));

  const panel = await openPanel(page);
  await panel.getByRole("textbox", { name: "Ask WatBot" }).fill("Why is p fixed?");
  await panel.getByRole("button", { name: "Send question" }).click({ timeout: T });
  await panel.getByRole("button", { name: "Stop generating" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-messages").locator('[data-role="notice"]')).toHaveText("Answer stopped", { timeout: T });
  await expect(panel.getByTestId("watbot-stop")).toHaveCount(0);
});

test("WatBot: a server error event surfaces the watbot-error alert", async ({ page }) => {
  test.setTimeout(90_000);
  await registerFreshAccount(page, "err");
  await stubWatBot(page, { messagesBody: sseEvent("error", { code: "watbot_failed" }) });

  const panel = await openPanel(page);
  await panel.getByRole("textbox", { name: "Ask WatBot" }).fill("Anything?");
  await panel.getByRole("button", { name: "Send question" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-error")).toHaveText("Something went wrong. Try again.", { timeout: T });
});

test("WatBot: history lists past conversations for the chapter and loads one", async ({ page }) => {
  test.setTimeout(90_000);
  await registerFreshAccount(page, "hist");
  await stubWatBot(page);
  const listModelIds: (string | null)[] = [];
  const now = new Date().toISOString();
  await page.route(CONVERSATIONS_LIST, (r) => {
    if (r.request().method() === "POST") {
      return r.fulfill({ status: 201, json: { id: 77, modelId: "p-median-us", title: "New conversation", updatedAt: now } });
    }
    listModelIds.push(new URL(r.request().url()).searchParams.get("modelId"));
    return r.fulfill({ json: [{ id: 5, modelId: "p-median-us", title: "Earlier question about p", updatedAt: now }] });
  });
  await page.route("**/api/watbot/conversations/5", (r) =>
    r.fulfill({
      json: {
        id: 5, modelId: "p-median-us", title: "Earlier question about p", updatedAt: now,
        messages: [
          { id: 41, role: "student", blocks: [{ text: "Why is p fixed?", citations: [] }], createdAt: now },
          {
            id: 42, role: "tutor", createdAt: now,
            blocks: [{ text: "Because p is the number of warehouses you open", citations: [{ passageId: 11, label: "Ch 3 · p.38", citedText: "Minimize demand-weighted distance." }] }],
          },
        ],
      },
    }),
  );
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: "Conversation history" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-history")).toContainText("Earlier question about p", { timeout: T });
  expect(listModelIds.length).toBeGreaterThan(0);
  expect(listModelIds.every((m) => m === "p-median-us")).toBe(true);

  await panel.getByTestId("watbot-history").getByRole("button", { name: /Earlier question about p/ }).click({ timeout: T });
  const messages = panel.getByTestId("watbot-messages");
  await expect(messages.locator('[data-role="student"]')).toHaveText("Why is p fixed?", { timeout: T });
  await expect(messages.locator('[data-role="tutor"]')).toContainText("Because p is the number of warehouses you open", { timeout: T });
  // The report affordance needs the tutor row id, so it proves the id survived the load mapping.
  await expect(panel.getByRole("button", { name: "Report This Answer" })).toBeVisible({ timeout: T });
});

test("WatBot: at narrow tablet width the model tree defaults to the rail, expands as an overlay, and collapses when the panel opens", async ({ page }) => {
  test.setTimeout(90_000);
  // MPR-10a (O14): the rail is the default only below 1024 px (the panel is still a sheet up to 1180 px); the tree starts collapsed there and expanding overlays the content.
  await page.setViewportSize({ width: 900, height: 900 });
  await registerFreshAccount(page, "narrow");
  await stubWatBot(page);
  await gotoMap(page);
  await expect(page.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "true", { timeout: T });
  await page.getByTestId("button-toggle-sidebar").click({ timeout: T });
  await expect(page.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false", { timeout: T });
  await page.getByTestId("button-watbot").click({ timeout: T });
  await expect(page.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "true", { timeout: T });
  // MPR-7 (D13, F1): at tablet width the panel is a sheet whose close button stays in view.
  await expect(page.getByTestId("watbot-panel")).toHaveAttribute("data-layout", "sheet");
  await expect(page.getByRole("button", { name: "Close WatBot panel" })).toBeInViewport();
});

test("WatBot: on desktop the panel docks as a 380 px column beside the content", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await registerFreshAccount(page, "dock");
  await stubWatBot(page);
  await gotoMap(page);
  await page.getByTestId("button-watbot").click({ timeout: T });
  const panel = page.getByTestId("watbot-panel");
  await expect(panel).toHaveAttribute("data-layout", "dock", { timeout: T });
  expect(Math.round((await panel.boundingBox())!.width)).toBe(380);
  await expect(panel.getByRole("textbox", { name: "Ask WatBot" })).toHaveAttribute("placeholder", "Ask about this chapter…");
});

// ---- WATBOT-FB-7: answer feedback and re-answer (still fully stubbed, no spend) ----

const REPAIR_SSE = [
  sseEvent("block", { text: "Here is a plainer explanation of the objective", citations: [] }),
  sseEvent("done", { messageId: 902 }),
].join("");
// Real strings from REPAIR_LABELS in artifacts/api-server/src/watbot/prompt.ts (hard-coded on purpose: a drifted label must fail here).
const REASON_CASES = [
  { radio: "It kept asking me questions instead of explaining", reason: "too_many_questions", label: "↻ Explain with fewer questions" },
  { radio: "The explanation was hard to follow", reason: "hard_to_follow", label: "↻ Explain it step by step" },
  { radio: "It didn't answer what I asked", reason: "not_what_i_asked", label: "↻ That's not what I asked" },
] as const;
const RATING_Q = "Did this help you understand the topic?";

/** Stubs the messages route with a per-call body list and records each POST body. */
async function stubMessagesSequence(page: Page, bodies: string[]) {
  const posts: unknown[] = [];
  await page.route("**/api/watbot/conversations/77/messages", async (r) => {
    posts.push(r.request().postDataJSON());
    const body = bodies[Math.min(posts.length - 1, bodies.length - 1)]!;
    await r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body });
  });
  return posts;
}

async function stubFeedback(page: Page, reply: { id: number; repairLabel: string | null }) {
  const posts: unknown[] = [];
  await page.route("**/api/watbot/conversations/77/feedback", async (r) => {
    posts.push(r.request().postDataJSON());
    await r.fulfill({ status: 201, json: reply }); // routes/watbot.ts answers feedback with 201
  });
  return posts;
}

async function askFixed(panel: ReturnType<Page["getByTestId"]>) {
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-messages").locator('[data-role="tutor"]')).toContainText("The objective weights", { timeout: T });
  await expect(panel.getByTestId("watbot-feedback")).toBeVisible({ timeout: T });
}

test("WatBot feedback: ✓ stores helped and thanks the student", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-yes");
  await stubWatBot(page);
  const fbPosts = await stubFeedback(page, { id: 1, repairLabel: null });
  const msgPosts = await stubMessagesSequence(page, [ANSWER_SSE]);
  const panel = await openPanel(page);
  await askFixed(panel);
  await expect(panel.getByText(RATING_Q)).toBeVisible({ timeout: T });
  await panel.getByRole("button", { name: "Yes, this helped" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-messages").getByText("Thanks for the feedback.")).toBeVisible({ timeout: T });
  expect(fbPosts).toEqual([{ messageId: 901, helped: true }]);
  expect(msgPosts).toHaveLength(1);
  await expect(panel.getByTestId("watbot-feedback")).toHaveCount(0);
});

/** The rating line must be in its initial state: ✗ collapsed, no radios rendered. */
async function expectFreshRatingLine(panel: ReturnType<Page["getByTestId"]>) {
  const line = panel.getByTestId("watbot-feedback");
  await expect(line.getByRole("button", { name: "No, this didn't help" })).toHaveAttribute("aria-expanded", "false", { timeout: T });
  await expect(line.getByRole("radio")).toHaveCount(0);
}

for (const { radio, reason, label } of REASON_CASES) {
  test(`WatBot feedback: ✗ + "${radio}" posts ${reason}, then a repairOf re-answer with a fresh rating line`, async ({ page }) => {
    test.setTimeout(60_000);
    await registerFreshAccount(page, `fb-repair-${reason}`);
    await stubWatBot(page);
    const fbPosts = await stubFeedback(page, { id: 31, repairLabel: label });
    const msgPosts = await stubMessagesSequence(page, [ANSWER_SSE, REPAIR_SSE]);
    const panel = await openPanel(page);
    await askFixed(panel);
    await expectFreshRatingLine(panel);
    await panel.getByRole("button", { name: "No, this didn't help" }).click({ timeout: T });
    await panel.getByRole("radio", { name: radio, exact: true }).check({ timeout: T });
    await panel.getByRole("button", { name: "Send", exact: true }).click({ timeout: T });

    const messages = panel.getByTestId("watbot-messages");
    await expect(messages.locator('[data-role="student"]').last()).toHaveText(label, { timeout: T });
    await expect(messages.locator('[data-role="tutor"]').last()).toContainText("plainer explanation", { timeout: T });
    expect(fbPosts).toEqual([{ messageId: 901, helped: false, reason }]);
    expect(msgPosts).toHaveLength(2);
    expect(msgPosts[1]).toEqual({ question: label, context: null, repairOf: 31 });
    // A fresh rating line sits under the NEW answer (exactly one, and it is after the last tutor row).
    await expect(panel.getByTestId("watbot-feedback")).toHaveCount(1, { timeout: T });
    await expectFreshRatingLine(panel);
    const order = await messages.evaluate((el) => {
      const kids = Array.from(el.children);
      const fb = kids.findIndex((k) => k.getAttribute("data-testid") === "watbot-feedback");
      const lastTutor = kids.map((k) => k.getAttribute("data-role")).lastIndexOf("tutor");
      return { fb, lastTutor };
    });
    expect(order.fb).toBe(order.lastTutor + 1);
  });
}

test("WatBot feedback: Other with a note shows the rephrase notice and runs no re-answer", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-other");
  await stubWatBot(page);
  const fbPosts = await stubFeedback(page, { id: 32, repairLabel: null });
  const msgPosts = await stubMessagesSequence(page, [ANSWER_SSE]);
  const panel = await openPanel(page);
  await askFixed(panel);
  await expectFreshRatingLine(panel);
  const studentRows = await panel.getByTestId("watbot-messages").locator('[data-role="student"]').count();
  await panel.getByRole("button", { name: "No, this didn't help" }).click({ timeout: T });
  await panel.getByRole("radio", { name: "Other", exact: true }).check({ timeout: T });
  await panel.getByRole("textbox", { name: /What's still unclear/ }).fill("I don't get step 2");
  await panel.getByRole("button", { name: "Send", exact: true }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-messages").getByText("Try asking again in your own words, and say which step you're stuck on.")).toBeVisible({ timeout: T });
  expect(fbPosts).toEqual([{ messageId: 901, helped: false, reason: "other", note: "I don't get step 2" }]);
  // DOM-side negatives first (a re-answer would show Stop / a new student row); the POST count alone is timing-dependent.
  await expect(panel.getByTestId("watbot-stop")).toHaveCount(0);
  await expect(panel.getByTestId("watbot-messages").locator('[data-role="student"]')).toHaveCount(studentRows);
  expect(msgPosts).toHaveLength(1);
});

test("WatBot feedback: reason 4 (still stuck) shows the rephrase notice and runs no re-answer", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-stuck");
  await stubWatBot(page);
  const fbPosts = await stubFeedback(page, { id: 33, repairLabel: null });
  const msgPosts = await stubMessagesSequence(page, [ANSWER_SSE]);
  const panel = await openPanel(page);
  await askFixed(panel);
  const studentRows = await panel.getByTestId("watbot-messages").locator('[data-role="student"]').count();
  await panel.getByRole("button", { name: "No, this didn't help" }).click({ timeout: T });
  await panel.getByRole("radio", { name: "I still don't know how to do the exercise" }).check({ timeout: T });
  await panel.getByRole("button", { name: "Send", exact: true }).click({ timeout: T });
  await expect(panel.getByText("Try asking again in your own words")).toBeVisible({ timeout: T });
  expect(fbPosts).toEqual([{ messageId: 901, helped: false, reason: "still_stuck" }]);
  await expect(panel.getByTestId("watbot-stop")).toHaveCount(0);
  await expect(panel.getByTestId("watbot-messages").locator('[data-role="student"]')).toHaveCount(studentRows);
  expect(msgPosts).toHaveLength(1);
});

test("WatBot feedback: usable by keyboard alone (arrow keys through the radios, Enter on Send)", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-kbd");
  await stubWatBot(page);
  const fbPosts = await stubFeedback(page, { id: 34, repairLabel: null });
  await stubMessagesSequence(page, [ANSWER_SSE]);
  const panel = await openPanel(page);
  await askFixed(panel);
  // Reach the ✗ button with the keyboard, not a click.
  const no = panel.getByRole("button", { name: "No, this didn't help" });
  await no.focus();
  await expect(no).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(no).toHaveAttribute("aria-expanded", "true", { timeout: T });
  // Tab into the radio group (checked radio is the tab stop), then arrow to reason 2 then 3.
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("radio", { name: "It kept asking me questions instead of explaining" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(panel.getByRole("radio", { name: "The explanation was hard to follow" })).toBeChecked();
  // Skip to reason 4 (still stuck): its rephrase path needs no re-answer stub.
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(panel.getByRole("radio", { name: "I still don't know how to do the exercise" })).toBeChecked();
  await page.keyboard.press("Tab");
  await expect(panel.getByRole("button", { name: "Send", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel.getByText("Try asking again in your own words")).toBeVisible({ timeout: T });
  expect(fbPosts).toEqual([{ messageId: 901, helped: false, reason: "still_stuck" }]);
});

// While Stop is visible the last item is the new student row, so the line is hidden by structure alone; this test
// does NOT cover the `!pending` guard itself (WatBotMessages.test.tsx does). It proves a new question hides the
// line and that it returns under the new answer.
test("WatBot feedback: a new question hides the line and it returns under the new answer", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-stream");
  await stubWatBot(page);
  await stubFeedback(page, { id: 35, repairLabel: null });
  // First ask completes; the second never finishes until released.
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = res; });
  let n = 0;
  await page.route("**/api/watbot/conversations/77/messages", async (r) => {
    n++;
    if (n === 1) { await r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: ANSWER_SSE }); return; }
    await gate;
    await r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: REPAIR_SSE });
  });
  const panel = await openPanel(page);
  await askFixed(panel);
  await panel.getByRole("textbox", { name: "Ask WatBot" }).fill("Another question?");
  await panel.getByRole("button", { name: "Send question" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-stop")).toBeVisible({ timeout: T });
  await expect(panel.getByTestId("watbot-feedback")).toHaveCount(0);
  release();
  await expect(panel.getByTestId("watbot-stop")).toHaveCount(0, { timeout: T });
  await expect(panel.getByTestId("watbot-feedback")).toHaveCount(1, { timeout: T });
});

// Commit 57eb268d: the line belongs to the latest answer only and never falls back to an earlier one.
test("WatBot feedback: a stopped second answer leaves no rating line (never falls back to the earlier answer)", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-stopped");
  await stubWatBot(page);
  await stubFeedback(page, { id: 36, repairLabel: null });
  let n = 0;
  await page.route("**/api/watbot/conversations/77/messages", async (r) => {
    n++;
    if (n === 1) { await r.fulfill({ status: 200, headers: { "Content-Type": "text/event-stream" }, body: ANSWER_SSE }); return; }
    await new Promise<void>(() => { /* hang until the client aborts */ });
  });
  const panel = await openPanel(page);
  await askFixed(panel);
  await panel.getByRole("textbox", { name: "Ask WatBot" }).fill("Another question?");
  await panel.getByRole("button", { name: "Send question" }).click({ timeout: T });
  await panel.getByRole("button", { name: "Stop generating" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-messages").locator('[data-role="notice"]')).toHaveText("Answer stopped", { timeout: T });
  await expect(panel.getByTestId("watbot-stop")).toHaveCount(0);
  await expect(panel.getByTestId("watbot-feedback")).toHaveCount(0);
});

test("WatBot feedback: a second answer that errors with no blocks leaves no rating line", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "fb-errored");
  await stubWatBot(page);
  await stubFeedback(page, { id: 37, repairLabel: null });
  await stubMessagesSequence(page, [ANSWER_SSE, sseEvent("error", { code: "watbot_failed" })]);
  const panel = await openPanel(page);
  await askFixed(panel);
  await panel.getByRole("textbox", { name: "Ask WatBot" }).fill("Another question?");
  await panel.getByRole("button", { name: "Send question" }).click({ timeout: T });
  await expect(panel.getByTestId("watbot-error")).toBeVisible({ timeout: T });
  await expect(panel.getByTestId("watbot-stop")).toHaveCount(0);
  await expect(panel.getByTestId("watbot-feedback")).toHaveCount(0);
});

// WATBOT-POPOVER-KATEX + WQF-A5: the page's formulas ($$…$$ LaTeX) render as math, with KaTeX's
// CSS applied and its font loaded (jsdom cannot see either); a formula inside the cited span is
// not highlighted, only the text around it.
test("WatBot: citation popover renders $$ LaTeX as math, unhighlighted inside the cited span", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "katex");
  const cited = "The objective is $$\\sum_{i} \\sum_{j} c_{ij} x_{ij}$$ for all pairs.";
  const mathSse = [
    sseEvent("block", { text: "The objective sums cost over every assignment", citations: [{ passageId: 11, label: "Ch 3 · p.38", citedText: cited }] }),
    sseEvent("done", { messageId: 902 }),
  ].join("");
  await stubWatBot(page, { messagesBody: mathSse });
  await page.route("**/api/watbot/passages/11", (r) =>
    r.fulfill({ json: { id: 11, label: "Ch 3 · p.38", body: `Page text $$\\frac{a}{b} \\le 1$$ continues.\n\n${cited}\n\nPage ends.` } }),
  );
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await panel.getByRole("button", { name: "Source: Ch 3 · p.38" }).click({ timeout: T });
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  await expect(popover.getByTestId("watbot-source")).toContainText("continues.", { timeout: T });
  await expect(popover.locator(".katex-html")).toHaveCount(2, { timeout: T });
  await expect(popover.locator(".katex-html").first()).toBeVisible();
  expect(await popover.innerText()).not.toContain("$$");
  await expect(popover.locator("mark")).toHaveText(["The objective is", "for all pairs."]);
  await expect(popover.locator("mark .katex")).toHaveCount(0);
  // Both are false without katex.min.css: its rule positions .katex-mathml absolutely, and its
  // @font-face rules are the only source of a KaTeX_Main face. (document.fonts.check() is true
  // for any unknown family, so it cannot fail.)
  await expect(popover.locator(".katex-mathml").first()).toHaveCSS("position", "absolute");
  // A short page must not make the height-capped box scroll (KaTeX struts can add a pixel).
  expect(await popover.getByTestId("watbot-source").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  await expect.poll(() => page.evaluate(() => [...document.fonts].some((f) => f.family.replace(/"/g, "") === "KaTeX_Main" && f.status === "loaded")), { timeout: T }).toBe(true);
  await popover.screenshot({ path: test.info().outputPath("katex-popover.png") });
});

// WATBOT-POPOVER-INLINE-MATH + WQF-A5: a whole-page passage scrolls inside its 12rem box
// (max-h-48 = 192px at the 16px root) and the popover stays on screen; $\forall$ renders.
test("WatBot: a long citation popover stays inside the viewport and renders $\\cmd$ inline math", async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1280, height: 600 });
  await registerFreshAccount(page, "longcite");
  const longQuote = `For $\\forall$ j $\\in$ J the sum is one. ${"Every customer must be served by one site. ".repeat(60)}`;
  await stubWatBot(page, { messagesBody: [
    sseEvent("block", { text: "Each customer is served once", citations: [{ passageId: 11, label: "Ch 3 · p.38", citedText: longQuote }] }),
    sseEvent("done", { messageId: 903 }),
  ].join("") });
  await page.route("**/api/watbot/passages/11", (r) =>
    r.fulfill({ json: { id: 11, label: "Ch 3 · p.38", body: `Page 38 opens here.\n\n${longQuote}\n\nPage 38 ends here.` } }),
  );
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await panel.getByRole("button", { name: "Source: Ch 3 · p.38" }).click({ timeout: T });
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  const source = popover.getByTestId("watbot-source");
  await expect(source).toContainText("Page 38 ends here.", { timeout: T });
  await expect(popover.locator(".katex-html")).toHaveCount(2, { timeout: T });
  expect(await source.innerText()).not.toContain("$\\forall$");
  await expect(popover.locator("mark").last()).toContainText("Every customer must be served by one site.");
  await expect(source).toHaveCSS("max-height", "192px");
  expect(await source.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  const box = (await popover.boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height).toBeLessThanOrEqual(600);
  await popover.screenshot({ path: test.info().outputPath("long-citation.png") });
});

// ---- WQF-A8: real-browser QA for the citation popover and icon (stubbed; no model call) ----

const CHIP = { name: "Source: Ch 3 · p.38" };
const LONG_PAGE = `Page 38 opens here.\n\nMinimize demand-weighted distance.\n\n${"Filler line of made-up page text.\n".repeat(80)}Page 38 ends here.`;

for (const theme of ["dark", "light"] as const) test(`WatBot A8: ${theme} theme: the highlight is perceivable and its text readable (WCAG contrast)${theme === "dark" ? ", glyphs render" : ""}`, async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ colorScheme: theme });
  await registerFreshAccount(page, theme);
  await stubWatBot(page);
  const panel = await openPanel(page);
  await expect(page.locator("html")).toHaveClass(theme === "dark" ? /dark/ : /^(?!.*dark)/, { timeout: T });
  if (theme === "dark") {
    await expect(page.getByTestId("button-watbot").getByTestId("watbot-glyph")).toBeVisible({ timeout: T });
    await expect(panel.locator('header [data-testid="watbot-glyph"]')).toBeVisible({ timeout: T });
  }
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await panel.getByRole("button", CHIP).click({ timeout: T });
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  const mark = popover.locator("mark");
  await expect(mark).toHaveText(["Minimize demand-weighted distance."], { timeout: T });
  // WCAG contrast computed from computed styles, in the page (alpha composited over the nearest opaque ancestors).
  const m = await mark.evaluate((el) => {
    // Canvas normalises any CSS colour syntax (computed values can be oklab/color-mix, not rgb()).
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const parse = (c: string) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = "#000"; ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); const d = ctx.getImageData(0, 0, 1, 1).data; return { r: d[0], g: d[1], b: d[2], a: d[3] / 255 }; };
    const behind = (start: Element | null) => { // composite the chain of backgrounds starting at `start`
      const layers: ReturnType<typeof parse>[] = [];
      for (let n = start; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c.a > 0) layers.push(c); if (c.a === 1) break; }
      let out = { r: 255, g: 255, b: 255 };
      for (const l of layers.reverse()) out = { r: l.r * l.a + out.r * (1 - l.a), g: l.g * l.a + out.g * (1 - l.a), b: l.b * l.a + out.b * (1 - l.a) };
      return out;
    };
    const lum = (c: { r: number; g: number; b: number }) => { const f = (x: number) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
    const ratio = (x: { r: number; g: number; b: number }, y: { r: number; g: number; b: number }) => { const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p); return (hi + 0.05) / (lo + 0.05); };
    const cs = getComputedStyle(el);
    const boxBg = behind(el.parentElement);
    const markBg = behind(el);
    const text = parse(cs.color);
    return { markColor: cs.color, markBgCss: cs.backgroundColor, markBg, boxBg, highlightVsBox: ratio(markBg, boxBg), textVsMark: ratio(text, markBg) };
  });
  console.log(`A8 contrast (${await page.evaluate(() => document.documentElement.className)}): ${JSON.stringify(m)}`);
  expect(m.highlightVsBox).toBeGreaterThanOrEqual(1.3); // the highlight is perceivable against the box
  expect(m.textVsMark).toBeGreaterThanOrEqual(4.5); // the marked text is readable
});

test("WatBot A8: keyboard opens the page, reaches the source box, scrolls it, and Escape returns focus to the chip", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "kbd");
  await stubWatBot(page);
  await page.route("**/api/watbot/passages/11", (r) => r.fulfill({ json: { id: 11, label: "Ch 3 · p.38", body: LONG_PAGE } }));
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  const chip = panel.getByRole("button", CHIP);
  await expect(chip).toBeVisible({ timeout: T });
  await chip.focus();
  await expect(chip).toBeFocused({ timeout: T });
  await page.keyboard.press("Enter");
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  const source = popover.getByTestId("watbot-source");
  await expect(source).toContainText("Page 38 ends here.", { timeout: T });
  // Focus is at the popover; Tab(s) must reach the source box.
  for (let i = 0; i < 4; i++) {
    if (await source.evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(source).toBeFocused({ timeout: T });
  expect(await source.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press("PageDown");
  await expect.poll(() => source.evaluate((el) => el.scrollTop), { timeout: T }).toBeGreaterThan(0);
  await page.keyboard.press("Escape");
  await expect(popover).toHaveCount(0, { timeout: T });
  await expect(chip).toBeFocused({ timeout: T });
});

test("WatBot A8: while the page loads the cited text shows unmarked, then the page shows with the mark", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "loading");
  await stubWatBot(page);
  let release!: () => void;
  const held = new Promise<void>((res) => { release = res; });
  await page.route("**/api/watbot/passages/11", async (r) => {
    await held;
    await r.fulfill({ json: { id: 11, label: "Ch 3 · p.38", body: PAGE_38 } });
  });
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await panel.getByRole("button", CHIP).click({ timeout: T });
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  const source = popover.getByTestId("watbot-source");
  await expect(source).toHaveText("Minimize demand-weighted distance.", { timeout: T });
  await expect(popover.locator("mark")).toHaveCount(0);
  await expect(source).not.toContainText("Page 38 opens here.");
  release();
  await expect(source).toContainText("Page 38 opens here.", { timeout: T });
  await expect(popover.locator("mark")).toHaveText(["Minimize demand-weighted distance."], { timeout: T });
});

test("WatBot A8: a failed page load keeps the cited text visible above 'Source unavailable'", async ({ page }) => {
  test.setTimeout(60_000);
  await registerFreshAccount(page, "failload");
  await stubWatBot(page);
  await page.route("**/api/watbot/passages/11", (r) => r.fulfill({ status: 500, json: { error: "boom" } }));
  const panel = await openPanel(page);
  await panel.getByRole("button", { name: /What decision is this model making/ }).click({ timeout: T });
  await panel.getByRole("button", CHIP).click({ timeout: T });
  const popover = page.getByRole("dialog", { name: "Source Ch 3 · p.38" });
  const alert = popover.getByRole("alert");
  await expect(alert).toHaveText("Source unavailable", { timeout: 20_000 });
  expect((await alert.boundingBox())!.height).toBeGreaterThan(0);
  await expect(alert).toHaveCSS("opacity", "1");
  const source = popover.getByTestId("watbot-source");
  await expect(source).toHaveText("Minimize demand-weighted distance.", { timeout: T });
  await expect(popover.locator("mark")).toHaveCount(0);
  const s = (await source.boundingBox())!;
  const a = (await alert.boundingBox())!;
  expect(s.y + s.height).toBeLessThanOrEqual(a.y + 1);
});
