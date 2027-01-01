import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

vi.mock("@workspace/api-client-react", () => ({ useGetCurrentAuthUser: () => ({ data: { user: null } }) })); // CohortPrivacyBanner reads the signed-in user

const status: { data: import("@workspace/api-client-react").WatBotStatus } = { data: { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false } as never };
import { WatBotPanel } from "@/components/workspace/watbot/WatBotPanel";

const tutor = { readingList: [{ kind: "book", chapter: 3 }], fixedQuestions: [
  { id: "q1", text: "What decision is this model making?", tab: "optimization-parameters" },
  { id: "q3", text: "How do I read this Output Map?", tab: "output-map" },
] };
const view = { id: "o", kind: "output", entity: "output-map", label: "Output Map" } as never;

function panel(onAsk = vi.fn(), onClose = vi.fn(), extra: { busy?: boolean; view?: never; name?: string; sheet?: boolean; hasMessages?: boolean; modelId?: string; tutor?: unknown } = {}) {
  return <WatBotPanel status={status.data} busy={extra.busy} sheet={extra.sheet} hasMessages={extra.hasMessages} onOpenHistory={vi.fn()} modelId={extra.modelId ?? "p-median-us"} chapter="Chapter 3" tutor={(extra.tutor ?? tutor) as never} view={extra.view ?? view} scenario={{ name: extra.name ?? "Baseline", inputs: { p: 4 } }} onAsk={onAsk} onClose={onClose} />;
}
function renderPanel(onAsk = vi.fn(), onClose = vi.fn()) {
  render(panel(onAsk, onClose));
  return { onAsk, onClose };
}

describe("WatBotPanel", () => {
  beforeEach(() => { status.data = { available: true, studentRemaining: 50, studentResetAt: null, projectCapReached: false }; });

  it("labels itself as a WatBot region and shows what it is looking at", () => {
    renderPanel();
    expect(screen.getByRole("complementary", { name: "WatBot" })).toBeInTheDocument();
    expect(screen.getByText("Output Map · Baseline · p = 4")).toBeInTheDocument();
  });

  it("docks as a 380px column on desktop and is a full-height sheet with the close button in its header on tablet (D13, F1)", () => {
    const { unmount } = render(panel(vi.fn(), vi.fn()));
    const dock = screen.getByTestId("watbot-panel");
    expect(dock).toHaveAttribute("data-layout", "dock");
    expect(dock.className).toContain("w-[380px]");
    unmount();
    render(panel(vi.fn(), vi.fn(), { sheet: true }));
    const sheet = screen.getByTestId("watbot-panel");
    expect(sheet).toHaveAttribute("data-layout", "sheet");
    expect(sheet.className).toContain("fixed inset-y-0 right-0");
    expect(sheet.querySelector("header")).toContainElement(screen.getByRole("button", { name: "Close WatBot panel" }));
  });

  it("placeholder: chapter wording, model wording for the Super Model, follow-up after a message (F37, F41)", () => {
    const { unmount } = render(panel());
    const input = screen.getByRole("textbox", { name: "Ask WatBot" });
    expect(input).toHaveAttribute("placeholder", "Ask about this chapter…");
    expect(input.className).toContain("placeholder:text-muted-foreground");
    unmount();
    const b = render(panel(vi.fn(), vi.fn(), { modelId: "super-model" }));
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toHaveAttribute("placeholder", "Ask about this model…");
    b.unmount();
    render(panel(vi.fn(), vi.fn(), { hasMessages: true }));
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toHaveAttribute("placeholder", "Ask a follow-up…");
  });

  it("the context chip is one truncated line with the full text in its title (F38)", () => {
    renderPanel();
    const label = screen.getByText("Output Map · Baseline · p = 4");
    expect(label).toHaveClass("truncate");
    expect(label.parentElement).toHaveAttribute("title", "Output Map · Baseline · p = 4");
  });

  it("starters tagged for the active tab come first, at most two (F11)", () => {
    const t = { readingList: [], fixedQuestions: [
      { id: "a", text: "Alpha", tab: "optimization-parameters" },
      { id: "b", text: "Bravo", tab: "output-map" },
      { id: "c", text: "Charlie", tab: "output-map" },
      { id: "d", text: "Delta", tab: "output-map" },
    ] };
    render(panel(vi.fn(), vi.fn(), { tutor: t }));
    const order = screen.getAllByRole("button", { name: /^Q\d/ }).map((b) => b.textContent);
    expect(order.map((x) => x?.replace(/^Q\d/, "").replace("For this view", "").replace("For another view", ""))).toEqual(["Bravo", "Charlie", "Delta", "Alpha"]);
    expect(screen.getAllByText("For this view")).toHaveLength(2);
  });

  it("shows the single-colour WatBot glyph beside the name, decorative, at 14 px (MUX-3)", () => {
    renderPanel();
    const icon = screen.getByRole("complementary", { name: "WatBot" }).querySelector('header [data-testid="watbot-glyph"]')!;
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon).toHaveClass("size-3.5");
    expect(icon.nextElementSibling).toHaveTextContent("WatBot");
  });

  it("marks the fixed question for the active tab and sends it with context", () => {
    const { onAsk } = renderPanel();
    expect(screen.getByText("For this view").closest("button")).toHaveTextContent("How do I read this Output Map?");
    fireEvent.click(screen.getByRole("button", { name: /What decision is this model making/ }));
    expect(onAsk).toHaveBeenCalledWith("What decision is this model making?", { tab: "output-map", includeContext: true });
  });

  it("a generic per-view starter leads, and clicking it sends the view-generic marker; an authored starter does not (MPF-5, D-2)", () => {
    const dv = { id: "d", kind: "input", entity: "distances", label: "Distances" } as never;
    const { onAsk } = { onAsk: vi.fn() };
    render(panel(onAsk, vi.fn(), { view: dv }));
    const first = screen.getAllByRole("button", { name: /^Q\d/ })[0]!;
    expect(first).toHaveTextContent("Explain what Distances shows and how I should read it.");
    expect(first).toHaveTextContent("For this view");
    fireEvent.click(first);
    expect(onAsk).toHaveBeenLastCalledWith("Explain what Distances shows and how I should read it.", { tab: "distances", includeContext: true, starter: "view-generic" });
    fireEvent.click(screen.getByRole("button", { name: /What decision is this model making/ }));
    expect(onAsk).toHaveBeenLastCalledWith("What decision is this model making?", { tab: "distances", includeContext: true });
    expect(screen.getAllByText("For another view").length).toBeGreaterThan(0);
  });

  it("removing the context chip sends questions without context", () => {
    const { onAsk } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Remove context" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Ask WatBot" }), { target: { value: "Why?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send question" }));
    expect(onAsk).toHaveBeenCalledWith("Why?", { tab: "output-map", includeContext: false });
  });

  it("disables input and fixed questions when unavailable", () => {
    status.data = { ...status.data, available: false } as never;
    renderPanel();
    expect(screen.getByText("WatBot is unavailable right now")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /What decision/ })).toBeDisabled();
  });

  it("shows the student limit with its reset time", () => {
    status.data = { ...status.data, studentRemaining: 0, studentResetAt: "2026-11-21T09:00:00Z" } as never;
    renderPanel();
    expect(screen.getByText(/You've asked 50 questions in the last 24 hours/)).toBeInTheDocument();
  });

  it("moves focus to the question input on open", () => {
    renderPanel();
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toHaveFocus();
  });

  it("focuses the panel region when the input is disabled", () => {
    status.data = { ...status.data, available: false } as never;
    renderPanel();
    expect(screen.getByRole("complementary", { name: "WatBot" })).toHaveFocus();
  });

  it("enforces the 2,000-character cap in the input", () => {
    renderPanel();
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toHaveAttribute("maxLength", "2000");
  });

  it("closes from the header", () => {
    const { onClose } = renderPanel();
    fireEvent.click(screen.getByRole("button", { name: "Close WatBot panel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("brings a removed context chip back when the scenario (chip label) changes", () => {
    const { rerender } = render(panel());
    fireEvent.click(screen.getByRole("button", { name: "Remove context" }));
    expect(screen.queryByText("Output Map · Baseline · p = 4")).toBeNull();
    rerender(panel(vi.fn(), vi.fn(), { name: "Other" }));
    expect(screen.getByText("Output Map · Other · p = 4")).toBeInTheDocument();
  });

  it("refocuses the question input when the answer finishes", () => {
    const { rerender } = render(panel(vi.fn(), vi.fn(), { busy: true }));
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toBeDisabled();
    (document.activeElement as HTMLElement).blur(); // a browser drops focus to body when the focused input disables
    rerender(panel(vi.fn(), vi.fn(), { busy: false }));
    expect(screen.getByRole("textbox", { name: "Ask WatBot" })).toHaveFocus();
  });

  it("does not steal focus from another control when the answer finishes", () => {
    const other = document.createElement("button"); document.body.appendChild(other);
    const { rerender } = render(panel(vi.fn(), vi.fn(), { busy: true }));
    other.focus();
    rerender(panel(vi.fn(), vi.fn(), { busy: false }));
    expect(other).toHaveFocus();
    other.remove();
  });

  it("disables the history button while an answer streams", () => {
    render(panel(vi.fn(), vi.fn(), { busy: true }));
    expect(screen.getByRole("button", { name: "Conversation history" })).toBeDisabled();
  });
});

describe("WatBotPanel — Escape (F2)", () => {
  it("Escape inside the panel calls onClose; a handled Escape does not", () => {
    const onClose = vi.fn();
    render(panel(vi.fn(), onClose));
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Ask WatBot" }), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Ask WatBot" }), { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();
  });
});
