// MPF-6 (F20) — a horizontally overflowing table shows an edge cue and is keyboard-scrollable; a fitting table adds no tab stop.
import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DataTable } from "@/components/data-table/DataTable";
import type { ColumnDef } from "@/components/data-table/types";

interface R { id: string }
const columns: ColumnDef<R>[] = ["a", "b", "c", "d", "e"].map(k => ({
  id: k, header: k.toUpperCase(), kind: "text" as const, value: (r: R) => r.id, cell: (r: R) => r.id,
}));
const rows: R[] = [{ id: "1" }, { id: "2" }];

function setup(scrollWidth: number, clientWidth: number) {
  render(<DataTable<R> rows={rows} rowKey={r => r.id} columns={columns} countNoun="rows" testIds={{ scroll: "data-table-scroll" }} />);
  const el = screen.getByTestId("data-table-scroll");
  Object.defineProperty(el, "scrollWidth", { configurable: true, value: scrollWidth });
  Object.defineProperty(el, "clientWidth", { configurable: true, value: clientWidth });
  Object.defineProperty(el, "scrollLeft", { configurable: true, writable: true, value: 0 });
  act(() => { fireEvent.scroll(el); });
  return el;
}

describe("DataTable scroll cue (MPF-6 F20)", () => {
  it("overflowing: cue, focusable named region; cue gone at the far edge", () => {
    const el = setup(800, 400);
    expect(el.parentElement).toHaveAttribute("data-scroll-more", "right");
    expect(screen.getByTestId("data-table-scroll-cue")).toBeInTheDocument();
    // MPF-9 (F20): a visible words-and-arrow hint, not only a faint edge gradient.
    expect(screen.getByTestId("data-table-scroll-hint")).toHaveTextContent("Scroll →");
    expect(el).toHaveAttribute("role", "region");
    expect(el).toHaveAttribute("tabindex", "0");
    expect(el.getAttribute("aria-label")).toMatch(/scrolls sideways/);
    (el as HTMLElement).scrollLeft = 400;
    act(() => { fireEvent.scroll(el); });
    expect(screen.queryByTestId("data-table-scroll-cue")).toBeNull();
    expect(screen.queryByTestId("data-table-scroll-hint")).toBeNull();
    expect(el.parentElement).toHaveAttribute("data-scroll-more", "left");
  });
  it("fitting: no cue, no region, no tab stop", () => {
    const el = setup(400, 400);
    expect(el.parentElement).toHaveAttribute("data-scroll-more", "none");
    expect(screen.queryByTestId("data-table-scroll-cue")).toBeNull();
    expect(el).not.toHaveAttribute("role");
    expect(el).not.toHaveAttribute("tabindex");
  });
});
