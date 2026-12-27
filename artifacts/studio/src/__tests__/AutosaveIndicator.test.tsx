import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { AutosaveIndicator } from "@/components/workspace/AutosaveIndicator";

// DU-6.2 (D13, OQ5) — the header indicator: nothing until the first edit, then Saving… / Saved / the writer's own
// sentence with Retry. Never err.message.
describe("AutosaveIndicator", () => {
  const idle = { status: "idle" as const, error: null, canUndo: false };

  it("renders nothing while idle (OQ5)", () => {
    const { container } = render(<AutosaveIndicator state={idle} onRetry={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("saving is a polite status reading 'Saving…'", () => {
    render(<AutosaveIndicator state={{ ...idle, status: "saving" }} onRetry={vi.fn()} />);
    const el = screen.getByTestId("autosave-status");
    expect(el).toHaveAttribute("role", "status");
    expect(el).toHaveAttribute("data-status", "saving");
    expect(el).toHaveTextContent("Saving…");
  });

  it("saved reads 'Saved'", () => {
    render(<AutosaveIndicator state={{ ...idle, status: "saved" }} onRetry={vi.fn()} />);
    expect(screen.getByTestId("autosave-status")).toHaveTextContent("Saved");
    expect(screen.getByTestId("autosave-status")).toHaveAttribute("data-status", "saved");
  });

  it("error is a compact Not saved chip (MPF-9, N1): the describeWriteError sentence is its tooltip only, never err.message, and Retry calls onRetry", () => {
    const onRetry = vi.fn();
    const err = Object.assign(new Error("HTTP 422 Unprocessable Content: raw body"), { status: 422, data: { error: "Demand must be positive." } });
    render(<AutosaveIndicator state={{ status: "error", error: err, canUndo: false }} onRetry={onRetry} />);
    const el = screen.getByTestId("autosave-status");
    expect(el).toHaveAttribute("role", "alert");
    expect(el).toHaveAttribute("data-status", "error");
    expect(el).toHaveTextContent("Not saved");
    expect(el).not.toHaveTextContent("Demand must be positive.");
    expect(el).toHaveAttribute("title", "Demand must be positive.");
    expect(el).not.toHaveTextContent("HTTP 422");
    fireEvent.click(screen.getByTestId("button-autosave-retry"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
