import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SidebarTree } from "@/components/workspace/SidebarTree";

function baseProps() {
  return {
    scenarios: [
      { id: 1, name: "Baseline" },
      { id: 2, name: "Best 3-4 DCs" },
    ],
    activeScenarioId: 1 as number | null,
    onSelectScenario: vi.fn(),
    onCreateScenario: vi.fn(),
    inputs: [
      { id: "warehouses", label: "Warehouses" },
      { id: "customers", label: "Customers" },
    ],
    outputs: [
      { id: "open-warehouses", label: "Open Warehouses" },
      { id: "flows", label: "Flows" },
    ],
    hasAnyRun: false,
    // SCU-1.6 — controlled. `true` keeps every pre-existing test on the
    // collapsed rail it rendered before (the old no-preference default).
    collapsed: true,
    onCollapsedChange: vi.fn(),
    activeEntityId: null as string | null,
    onOpenInput: vi.fn(),
    onOpenOutput: vi.fn(),
    onRenameScenario: vi.fn(),
    onCloneScenario: vi.fn(),
    onDeleteScenario: vi.fn(),
  };
}

// MPR-5 — a row's Rename / Duplicate / Delete live in its "⋯" menu.
async function rowAction(action: "rename" | "clone" | "delete", id: number) {
  await userEvent.click(screen.getByTestId(`button-scenario-menu-${id}`));
  await userEvent.click(screen.getByTestId(`button-${action}-scenario-${id}`));
}

describe("SidebarTree", () => {
  it("renders the Scenarios, Inputs, and Results sections", () => {
    render(<SidebarTree {...baseProps()} />);
    expect(screen.getByTestId("sidebar-section-scenarios")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-section-inputs")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-section-outputs")).toBeInTheDocument();
  });

  it("lists every scenario and marks the active one", () => {
    render(<SidebarTree {...baseProps()} />);
    expect(screen.getByTestId("sidebar-scenario-1")).toHaveTextContent("Baseline");
    expect(screen.getByTestId("sidebar-scenario-2")).toHaveTextContent("Best 3-4 DCs");
    expect(screen.getByTestId("sidebar-scenario-1")).toHaveAttribute("aria-current", "true");
    expect(screen.getByTestId("sidebar-scenario-2")).toHaveAttribute("aria-current", "false");
  });

  it("clicking the + button calls onCreateScenario", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await userEvent.click(screen.getByTestId("button-create-scenario"));
    expect(props.onCreateScenario).toHaveBeenCalled();
  });

  it("clicking a scenario calls onSelectScenario with its id", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await userEvent.click(screen.getByTestId("sidebar-scenario-2"));
    expect(props.onSelectScenario).toHaveBeenCalledWith(2);
  });

  it("lists every input entry and opens it on click", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveTextContent("Warehouses");
    expect(screen.getByTestId("sidebar-input-customers")).toHaveTextContent("Customers");
    await userEvent.click(screen.getByTestId("sidebar-input-warehouses"));
    expect(props.onOpenInput).toHaveBeenCalledWith(props.inputs[0]);
  });

  it("styles the active input row with the book-cover selected-surface/green-rule treatment", () => {
    render(<SidebarTree {...baseProps()} activeEntityId="customers" />);
    const active = screen.getByTestId("sidebar-input-customers");
    expect(active.className).toContain("var(--surface-selected)");
    expect(active.className).toContain("var(--primary-hover)");
    expect(active.className).toContain("var(--focus-ring)");
    const inactive = screen.getByTestId("sidebar-input-warehouses");
    expect(inactive.className).not.toContain("var(--surface-selected)");
  });

  it("enables outputs and opens them on click once a solved run exists", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} hasAnyRun={true} />);
    const output = screen.getByTestId("sidebar-output-flows");
    expect(output).not.toBeDisabled();
    await userEvent.click(output);
    expect(props.onOpenOutput).toHaveBeenCalledWith(props.outputs[1]);
  });

  it("shows a placeholder when there are no scenarios yet", () => {
    render(<SidebarTree {...baseProps()} scenarios={[]} activeScenarioId={null} />);
    expect(screen.getByText(/no scenarios yet/i)).toBeInTheDocument();
  });

  // CH4O-P1 — the `keepOutputsClickable` test that stood here is REMOVED
  // along with the prop. It was Chapter 4's two-step opt-out (CH4-18), this
  // branch removed the two-step workflow, and `Workspace.tsx` stopped passing
  // it for any model — so the prop was live-looking dead API and the test
  // covered nothing that shipped. Outputs are now gated on `hasAnyRun`
  // alone, which the two tests above cover in both directions.
});

// A4.1 — scenario row operations: rename, clone, delete.
describe("SidebarTree — scenario row operations", () => {
  it("clicking Rename turns the row into an editable input pre-filled with the current name", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("rename", 1);
    const input = screen.getByTestId("input-rename-scenario-1");
    expect(input).toHaveValue("Baseline");
  });

  it("pressing Enter in the rename input commits via onRenameScenario with the trimmed new name", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("rename", 1);
    const input = screen.getByTestId("input-rename-scenario-1");
    await userEvent.clear(input);
    await userEvent.type(input, "  Renamed Baseline  {Enter}");
    expect(props.onRenameScenario).toHaveBeenCalledWith(1, "Renamed Baseline");
    // the row exits edit mode
    expect(screen.queryByTestId("input-rename-scenario-1")).not.toBeInTheDocument();
  });

  it("pressing Escape in the rename input cancels without calling onRenameScenario", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("rename", 1);
    const input = screen.getByTestId("input-rename-scenario-1");
    await userEvent.type(input, " edit{Escape}");
    expect(props.onRenameScenario).not.toHaveBeenCalled();
    expect(screen.queryByTestId("input-rename-scenario-1")).not.toBeInTheDocument();
  });

  it("renaming to a blank name does not call onRenameScenario", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("rename", 1);
    const input = screen.getByTestId("input-rename-scenario-1");
    await userEvent.clear(input);
    await userEvent.type(input, "   {Enter}");
    expect(props.onRenameScenario).not.toHaveBeenCalled();
  });

  it("clicking Clone calls onCloneScenario immediately, with no confirm step", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("clone", 2);
    expect(props.onCloneScenario).toHaveBeenCalledWith(2);
  });

  it("clicking Delete requires an explicit confirm before onDeleteScenario fires", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("delete", 2);
    expect(props.onDeleteScenario).not.toHaveBeenCalled();
    expect(screen.getByTestId("button-confirm-delete-2")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-confirm-delete-2"));
    expect(props.onDeleteScenario).toHaveBeenCalledWith(2);
  });

  it("cancelling the delete confirm does not call onDeleteScenario", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    await rowAction("delete", 2);
    await userEvent.click(screen.getByTestId("button-cancel-delete-2"));
    expect(props.onDeleteScenario).not.toHaveBeenCalled();
    expect(screen.queryByTestId("button-confirm-delete-2")).not.toBeInTheDocument();
  });
});

// SBR-2 — collapse state, persistence, rail parity.
describe("SidebarTree — collapsed rail", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  // SCU-1.6 (spec B1.5) — collapsed state is CONTROLLED by the parent; the
  // in-component triggers only request a change, and nothing persists.
  it("renders whatever the controlled collapsed prop says", () => {
    const view = render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "true");
    expect(screen.getByTestId("button-toggle-sidebar")).toHaveAttribute("aria-expanded", "false");
    view.rerender(<SidebarTree {...baseProps()} collapsed={false} />);
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
    expect(screen.getByTestId("button-toggle-sidebar")).toHaveAttribute("aria-expanded", "true");
  });

  it("MPR-10b: the rail's Inputs/Results list is a vertical scroller holding every entry; the flyout and pills stay outside its clipping", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    const scroller = screen.getByTestId("sidebar-entries-scroll");
    expect(scroller).toHaveClass("overflow-y-auto");
    for (const id of ["sidebar-input-warehouses", "sidebar-output-flows"]) expect(scroller).toContainElement(screen.getByTestId(id));
    // the scenarios flyout is NOT inside the scroller (overflow-y:auto would clip its left-full panel)
    expect(scroller).not.toContainElement(screen.getByTestId("sidebar-scenarios-flyout"));
    // label pills are fixed-positioned (unclipped by the scroller) and placed on hover
    const pill = screen.getByTestId("sidebar-input-warehouses").querySelector("span")!;
    expect(pill).toHaveClass("fixed");
    fireEvent.pointerEnter(screen.getByTestId("sidebar-input-warehouses").closest("li")!);
    expect(pill.style.top).not.toBe("");
    expect(pill.style.left).not.toBe("");
  });

  it("the hamburger requests expansion from the rail via onCollapsedChange, without changing state itself", async () => {
    const onCollapsedChange = vi.fn();
    render(<SidebarTree {...baseProps()} collapsed={true} onCollapsedChange={onCollapsedChange} />);
    await userEvent.click(screen.getByTestId("button-toggle-sidebar"));
    expect(onCollapsedChange).toHaveBeenCalledWith(false);
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "true");
  });

  it("the hamburger requests collapse from the expanded panel", async () => {
    const onCollapsedChange = vi.fn();
    render(<SidebarTree {...baseProps()} collapsed={false} onCollapsedChange={onCollapsedChange} />);
    await userEvent.click(screen.getByTestId("button-toggle-sidebar"));
    expect(onCollapsedChange).toHaveBeenCalledWith(true);
  });

  it("never reads or writes the retired nos:sidebar-collapsed preference", async () => {
    window.localStorage.setItem("nos:sidebar-collapsed", "true");
    render(<SidebarTree {...baseProps()} collapsed={false} />);
    // A stored "true" no longer wins over (or even reaches) the prop...
    expect(screen.getByTestId("sidebar-tree")).toHaveAttribute("data-collapsed", "false");
    await userEvent.click(screen.getByTestId("button-toggle-sidebar"));
    // ...and a toggle no longer writes it.
    expect(window.localStorage.getItem("nos:sidebar-collapsed")).toBe("true");
  });

  it("exposes the identical entry testids collapsed and expanded, each exactly once", () => {
    const ids = [
      "sidebar-input-warehouses",
      "sidebar-input-customers",
      "sidebar-output-open-warehouses",
      "sidebar-output-flows",
    ];

    const collapsed = render(<SidebarTree {...baseProps()} collapsed={true} />);
    for (const id of ids) expect(collapsed.container.querySelectorAll(`[data-testid="${id}"]`)).toHaveLength(1);
    collapsed.unmount();

    const expanded = render(<SidebarTree {...baseProps()} collapsed={false} />);
    for (const id of ids) expect(expanded.container.querySelectorAll(`[data-testid="${id}"]`)).toHaveLength(1);
  });

  it("keeps all three section wrappers in the collapsed rail", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.getByTestId("sidebar-section-scenarios")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-section-inputs")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-section-outputs")).toBeInTheDocument();
  });

  it("keeps each entry label in the DOM inside its own button while collapsed", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    // toHaveTextContent reads the button's OWN subtree — this is what the four
    // pre-existing assertions in this file and Workspace.test.tsx depend on.
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveTextContent("Warehouses");
    expect(screen.getByTestId("sidebar-output-flows")).toHaveTextContent("Flows");
  });

  it("renders an icon in every entry row in both states", () => {
    const collapsed = render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.getByTestId("sidebar-input-warehouses").querySelector("svg")).not.toBeNull();
    collapsed.unmount();

    render(<SidebarTree {...baseProps()} collapsed={false} />);
    expect(screen.getByTestId("sidebar-input-warehouses").querySelector("svg")).not.toBeNull();
  });

  it("keeps the reason on unsolved outputs in the collapsed rail without aria-disabled", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} hasAnyRun={false} />);
    const output = screen.getByTestId("sidebar-output-flows");
    expect(output).not.toBeDisabled();
    expect(output).not.toHaveAttribute("aria-disabled");
    expect(output).toHaveAttribute("aria-describedby", "sidebar-reason-output-flows");
  });

  it("never applies truncate to a collapsed entry button (it would clip the label pill)", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.getByTestId("sidebar-input-warehouses").className).not.toContain("truncate");
  });

  it("stacks the nav above the map, which carries an explicit z-index", () => {
    // .leaflet-container has z-index:0 (index.css:16-18) and the nav precedes the
    // content column in DOM order, so without this the pills paint under the map.
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    const nav = screen.getByTestId("sidebar-tree");
    expect(nav.className).toContain("relative");
    expect(nav.className).toContain("z-50");
  });

  it("hides the collapsed label pill with opacity, never with visibility", () => {
    // Playwright's visibility check ignores opacity, and
    // e2e/empty-first-run-workspace.spec.ts:53 calls .toBeVisible() on sidebar
    // content; `invisible`/`hidden` would break it. pointer-events-none is what
    // actually stops a click landing on a non-hovered pill.
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    const pill = screen.getByTestId("sidebar-input-warehouses").querySelector("span");
    expect(pill?.className).toContain("opacity-0");
    expect(pill?.className).toContain("pointer-events-none");
    expect(pill?.className).not.toContain("invisible");
  });

  it("drops the scroll container when collapsed and restores it when expanded", () => {
    const collapsed = render(<SidebarTree {...baseProps()} collapsed={true} />);
    // An overflow-y-auto ancestor also clips horizontally, which would eat the
    // left-full label pill — see the spec's §4.5 constraint 3.
    expect(screen.getByTestId("sidebar-tree").className).not.toContain("overflow-y-auto");
    collapsed.unmount();

    render(<SidebarTree {...baseProps()} collapsed={false} />);
    expect(screen.getByTestId("sidebar-tree").className).toContain("overflow-y-auto");
  });
});

// SBR-4 — the Scenarios rail icon, its flyout, and the rename/confirm latch.
describe("SidebarTree — collapsed Scenarios flyout", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("has ONE expand control on the rail (the hamburger); the duplicate Scenarios-icon button is gone (O14)", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.queryByTestId("button-open-scenarios-flyout")).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: /expand sidebar/i })).toHaveLength(1);
  });

  it("mounts every scenario row exactly once while collapsed", () => {
    const { container } = render(<SidebarTree {...baseProps()} collapsed={true} />);
    for (const id of ["sidebar-scenario-1", "sidebar-scenario-2", "button-scenario-menu-1"]) {
      expect(container.querySelectorAll(`[data-testid="${id}"]`), id).toHaveLength(1);
    }
  });

  it("keeps the create button and the empty row inside the scenarios section while collapsed", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} scenarios={[]} activeScenarioId={null} />);
    const section = screen.getByTestId("sidebar-section-scenarios");
    expect(section).toContainElement(screen.getByTestId("button-create-scenario"));
    // e2e/empty-first-run-workspace.spec.ts:53,95 scope this string to the
    // section, because the first-run CTA duplicates it.
    expect(section).toContainElement(screen.getByText(/no scenarios yet/i));
  });

  it("scenario rows are still interactive inside the collapsed flyout", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} collapsed={true} />);
    await rowAction("clone", 2);
    expect(props.onCloneScenario).toHaveBeenCalledWith(2);
  });

  it("latches the flyout open while a row is renaming, and releases it on commit (D6)", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} collapsed={true} />);
    const flyout = screen.getByTestId("sidebar-scenarios-flyout");

    expect(flyout).toHaveAttribute("data-pinned", "false");
    await rowAction("rename", 1);
    expect(flyout).toHaveAttribute("data-pinned", "true");

    await userEvent.type(screen.getByTestId("input-rename-scenario-1"), "{Enter}");
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
  });

  it("pins the flyout while a delete-confirm is pending, and Cancel releases it (SBR-6, restored in MPR-9a)", async () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    await rowAction("delete", 2);
    expect(screen.getByTestId("button-confirm-delete-2")).toBeInTheDocument();
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "true");

    await userEvent.click(screen.getByTestId("button-cancel-delete-2"));
    expect(screen.queryByTestId("button-confirm-delete-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
  });

  it("Confirm releases the pin and deletes", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} collapsed={true} />);
    await rowAction("delete", 2);
    await userEvent.click(screen.getByTestId("button-confirm-delete-2"));
    expect(props.onDeleteScenario).toHaveBeenCalledWith(2);
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
  });

  it("Escape releases a pending delete-confirm and its pin without deleting", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} collapsed={true} />);
    await rowAction("delete", 2);
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "true");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByTestId("button-confirm-delete-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
    expect(props.onDeleteScenario).not.toHaveBeenCalled();
  });

  it("a pointer-down outside the confirm releases it, but one on the confirm bar does not", async () => {
    const props = baseProps();
    render(
      <div>
        <button data-testid="outside">outside</button>
        <SidebarTree {...props} collapsed={true} />
      </div>,
    );
    await rowAction("delete", 2);
    await userEvent.pointer({ keys: "[MouseLeft>]", target: screen.getByTestId("sidebar-scenario-confirm-delete-2") });
    expect(screen.getByTestId("button-confirm-delete-2")).toBeInTheDocument();
    await userEvent.pointer({ keys: "[/MouseLeft]" });

    await userEvent.click(screen.getByTestId("outside"));
    expect(screen.queryByTestId("button-confirm-delete-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
    expect(props.onDeleteScenario).not.toHaveBeenCalled();
  });

  it("latches the flyout open while a row's menu is open, and releases it when the menu closes", async () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    await userEvent.click(screen.getByTestId("button-scenario-menu-2"));
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "true");
    await userEvent.keyboard("{Escape}");
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
  });

  it("releases the latch when a row unmounts mid-rename (a list refetch dropping it)", async () => {
    const props = baseProps();
    const view = render(<SidebarTree {...props} collapsed={true} />);
    await rowAction("rename", 1);
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "true");

    // Scenario 1 disappears from the list while its rename is open.
    view.rerender(<SidebarTree {...props} collapsed={true} scenarios={[{ id: 2, name: "Best 3-4 DCs" }]} />);
    expect(screen.getByTestId("sidebar-scenarios-flyout")).toHaveAttribute("data-pinned", "false");
  });

  it("cancels a pending delete-confirm when the pointer leaves the flyout (review finding 1)", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} collapsed={true} />);
    await rowAction("delete", 2);
    await userEvent.unhover(screen.getByTestId("sidebar-section-scenarios"));
    expect(screen.queryByTestId("button-confirm-delete-2")).not.toBeInTheDocument();
    expect(props.onDeleteScenario).not.toHaveBeenCalled();
  });

  it("leaving the flyout does NOT cancel an in-progress rename", async () => {
    // Renames are deliberately exempt: blur already commits them, and clearing
    // one on mouse-leave could discard what the user typed.
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    await rowAction("rename", 1);
    await userEvent.unhover(screen.getByTestId("sidebar-section-scenarios"));
    expect(screen.getByTestId("input-rename-scenario-1")).toBeInTheDocument();
  });

  it("gives the flyout its own scroll box so a long list cannot clip", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    const scroller = screen.getByTestId("sidebar-scenarios-flyout-scroll");
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.className).toContain("max-h-");
  });
});

// MPR-5 — keyboard, tags, results label, rail initials, tablet overlay.
describe("SidebarTree — MPR-5 state and navigation", () => {
  const expanded = () => ({ ...baseProps(), collapsed: false });

  it("moves between scenarios with arrow keys (roving tabindex) and opens the menu with Shift+F10 (F24)", async () => {
    render(<SidebarTree {...expanded()} />);
    const a = screen.getByTestId("sidebar-scenario-1");
    const b = screen.getByTestId("sidebar-scenario-2");
    expect(a).toHaveAttribute("tabindex", "0");
    expect(b).toHaveAttribute("tabindex", "-1");
    act(() => a.focus());
    await userEvent.keyboard("{ArrowDown}");
    expect(b).toHaveFocus();
    expect(b).toHaveAttribute("tabindex", "0");
    expect(a).toHaveAttribute("tabindex", "-1");
    await userEvent.keyboard("{ArrowUp}");
    expect(a).toHaveFocus();
    await userEvent.keyboard("{Shift>}{F10}{/Shift}");
    expect(screen.getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
  });

  it("Enter on a focused row selects it", async () => {
    const props = expanded();
    render(<SidebarTree {...props} />);
    act(() => screen.getByTestId("sidebar-scenario-2").focus());
    await userEvent.keyboard("{Enter}");
    expect(props.onSelectScenario).toHaveBeenCalledWith(2);
  });

  it("shows a P tag and the full name as title on each scenario row (F8)", () => {
    const props = expanded();
    props.scenarios = [{ id: 1, name: "Baseline", p: 3 } as never, { id: 2, name: "Best 3-4 DCs" } as never];
    render(<SidebarTree {...props} />);
    expect(screen.getByTestId("sidebar-scenario-p-1")).toHaveTextContent("P 3");
    expect(screen.queryByTestId("sidebar-scenario-p-2")).not.toBeInTheDocument();
    expect(screen.getByTestId("sidebar-scenario-2")).toHaveAttribute("title", "Best 3-4 DCs");
  });

  it("tags the Results heading when the result is stale, and keeps entries enabled", () => {
    render(<SidebarTree {...expanded()} hasAnyRun stale />);
    expect(screen.getByTestId("sidebar-results-stale-tag")).toHaveTextContent("inputs changed");
    expect(screen.getByTestId("sidebar-output-flows")).not.toBeDisabled();
    expect(screen.getByTestId("sidebar-section-outputs")).toHaveTextContent("Results");
  });

  it("shows each scenario's initials on the rail, titled with its name (F35)", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} />);
    const rail = screen.getByTestId("sidebar-rail-scenario-2");
    expect(rail).toHaveTextContent("B3");
    expect(rail).toHaveAttribute("title", "Best 3-4 DCs");
    await userEvent.click(rail);
    expect(props.onSelectScenario).toHaveBeenCalledWith(2);
  });

  it("overlays the content when expanded in overlay (tablet) mode, holding the rail's width", () => {
    render(<SidebarTree {...expanded()} overlay />);
    expect(screen.getByTestId("sidebar-tree").className).toContain("absolute");
    expect(screen.getByTestId("sidebar-tree").parentElement!.className).toContain("w-12");
  });
});

// MPR-10a (F22, F5) — one tab stop across the whole sidebar, arrows between entries, 44px targets.
describe("SidebarTree — single tab stop with roving focus (F22)", () => {
  const expandedProps = () => ({ ...baseProps(), collapsed: false, hasAnyRun: true });

  it("only one scenario/view entry is tabbable, and it is the active scenario", () => {
    render(<SidebarTree {...expandedProps()} />);
    const entries = Array.from(document.querySelectorAll<HTMLElement>("[data-roving]"));
    expect(entries.length).toBe(6); // 2 scenarios + 2 inputs + 2 results
    expect(entries.filter(e => e.tabIndex === 0)).toEqual([screen.getByTestId("sidebar-scenario-1")]);
  });

  it("F14: the scenario menu button is always visible and is a tab stop only on the roving row", () => {
    render(<SidebarTree {...baseProps()} collapsed={false} activeScenarioId={1} />);
    const kebab1 = screen.getByTestId("button-scenario-menu-1");
    const kebab2 = screen.getByTestId("button-scenario-menu-2");
    expect(kebab1.className).not.toMatch(/opacity-0/);
    expect(kebab2.className).not.toMatch(/opacity-0/);
    expect(kebab1).toHaveAttribute("tabindex", "0");
    expect(kebab2).toHaveAttribute("tabindex", "-1");
  });

  it("F14: the nav and every section list are named", () => {
    render(<SidebarTree {...baseProps()} collapsed={false} />);
    expect(screen.getByRole("navigation", { name: "Scenarios, inputs and results" })).toBeInTheDocument();
    for (const name of ["Scenarios", "Inputs", "Results"]) expect(screen.getByRole("list", { name })).toBeInTheDocument();
  });

  it("F7/D-4: a Results entry before the first run is not aria-disabled, is clickable, and carries its reason (title + describedby)", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} hasAnyRun={false} />);
    const output = screen.getByTestId("sidebar-output-open-warehouses");
    expect(output).not.toHaveAttribute("aria-disabled");
    expect(document.getElementById(output.getAttribute("aria-describedby")!)).toHaveTextContent("No results yet");
    expect(output).not.toBeDisabled(); // native disabled swallowed the click, so NoResultsNotice was unreachable
    expect(output).toHaveAttribute("title", expect.stringContaining("No results yet"));
    expect(output.className).not.toMatch(/muted-foreground\/40/);
    await userEvent.click(output);
    expect(props.onOpenOutput).toHaveBeenCalledTimes(1);
  });

  it("ArrowDown walks from scenarios into Inputs and Results; focus moves the tab stop; pre-run results are reachable", async () => {
    const { rerender } = render(<SidebarTree {...expandedProps()} hasAnyRun={false} />);
    screen.getByTestId("sidebar-scenario-1").focus();
    await userEvent.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveFocus();
    expect(screen.getByTestId("sidebar-input-warehouses")).toHaveAttribute("tabindex", "0");
    expect(screen.getByTestId("sidebar-scenario-1")).toHaveAttribute("tabindex", "-1");
    await userEvent.keyboard("{ArrowDown}"); // customers
    expect(screen.getByTestId("sidebar-input-customers")).toHaveFocus();
    await userEvent.keyboard("{ArrowDown}"); // F7: pre-run Results entries stay in the walk
    expect(screen.getByTestId("sidebar-output-open-warehouses")).toHaveFocus();
    rerender(<SidebarTree {...expandedProps()} />);
    await userEvent.keyboard("{ArrowUp}{ArrowDown}");
    expect(screen.getByTestId("sidebar-output-open-warehouses")).toHaveFocus();
  });

  it("tabbing through the sidebar costs the hamburger, New scenario, ONE roving stop and its menu button", async () => {
    render(<SidebarTree {...expandedProps()} />);
    const stops: string[] = [];
    for (let i = 0; i < 6; i++) {
      await userEvent.tab();
      const t = document.activeElement?.getAttribute("data-testid");
      if (!t || !screen.getByTestId("sidebar-tree").contains(document.activeElement)) break;
      stops.push(t);
    }
    expect(stops).toEqual(["button-toggle-sidebar", "button-create-scenario", "sidebar-scenario-1", "button-scenario-menu-1"]);
  });

  it("the rail keeps one tab stop too, and its scenario buttons are the roving group", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} hasAnyRun />);
    const tabbable = Array.from(screen.getByTestId("sidebar-tree").querySelectorAll<HTMLElement>("button")).filter(b => b.tabIndex === 0);
    expect(tabbable.map(b => b.dataset.testid)).toEqual(["button-toggle-sidebar", "button-create-scenario", "sidebar-rail-scenario-1"]);
  });

  it("O14: rail and entry targets are at least 44px (min-h-11 / h-11 w-11) and New scenario is a labelled button", () => {
    const { unmount } = render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.getByTestId("sidebar-rail-scenario-1").className).toContain("h-11 w-11");
    expect(screen.getByTestId("button-toggle-sidebar").className).toContain("h-11 w-11");
    expect(screen.getByTestId("sidebar-input-warehouses").className).toContain("min-h-11");
    unmount();
    render(<SidebarTree {...baseProps()} collapsed={false} />);
    expect(screen.getByTestId("button-create-scenario")).toHaveTextContent("New scenario");
    expect(screen.getByTestId("button-create-scenario").className).toContain("min-h-11");
    expect(screen.getByTestId("sidebar-input-warehouses").className).toContain("min-h-11");
  });
});

describe("SidebarTree scenario list cap (MPR-10c F6)", () => {
  const many = Array.from({ length: 13 }, (_, i) => ({ id: i + 1, name: `Scenario ${i + 1}` }));
  // jsdom has no layout/CSS, so this pins the contract (a bounded scroller + keep-active-in-view);
  // the real position of Inputs/Results is asserted in e2e/sidebar-scenario-cap.spec.ts.
  it("the expanded list sits in its own bounded scroller, with Inputs and Results outside it", () => {
    render(<SidebarTree {...baseProps()} scenarios={many} collapsed={false} />);
    const scroller = screen.getByTestId("sidebar-scenarios-scroll");
    expect(scroller.className).toMatch(/max-h-/);
    expect(scroller.className).toMatch(/overflow-y-auto/);
    expect(scroller).toContainElement(screen.getByTestId("sidebar-scenario-13"));
    expect(scroller).not.toContainElement(screen.getByTestId("sidebar-section-inputs"));
    expect(scroller).not.toContainElement(screen.getByTestId("sidebar-section-outputs"));
  });

  it("scrolls the active scenario into view", () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    render(<SidebarTree {...baseProps()} scenarios={many} activeScenarioId={11} collapsed={false} />);
    expect(spy).toHaveBeenCalled();
    expect((spy.mock.contexts[0] as HTMLElement).getAttribute("data-testid")).toBe("sidebar-scenario-11");
  });
});

describe("SidebarTree: output reasons (MUX-2)", () => {
  it("a reasoned output is muted, described, keyboard-reachable, not aria-disabled, and still opens", async () => {
    const props = baseProps();
    render(<SidebarTree {...props} hasAnyRun={true} outputReasons={{ flows: "Needs two." }} />);
    const el = screen.getByTestId("sidebar-output-flows");
    expect(el).toHaveAttribute("title", "Needs two.");
    expect(el).not.toHaveAttribute("aria-disabled");
    expect(el).not.toBeDisabled();
    const id = el.getAttribute("aria-describedby")!;
    expect(document.getElementById(id)).toHaveClass("sr-only");
    expect(document.getElementById(id)).toHaveTextContent("Needs two.");
    expect(screen.getByTestId("sidebar-output-open-warehouses")).not.toHaveAttribute("title");
    await userEvent.click(el);
    expect(props.onOpenOutput).toHaveBeenCalledWith(props.outputs[1]);
  });

  it("is reachable by arrow keys", async () => {
    render(<SidebarTree {...baseProps()} hasAnyRun={true} outputReasons={{ flows: "Needs two." }} />);
    screen.getByTestId("sidebar-output-open-warehouses").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByTestId("sidebar-output-flows")).toHaveFocus();
  });

  it("joins the pre-run reason with the entry reason", () => {
    render(<SidebarTree {...baseProps()} hasAnyRun={false} outputReasons={{ flows: "Needs two." }} />);
    expect(screen.getByTestId("sidebar-output-flows").getAttribute("title")).toMatch(/^No results yet\..* Needs two\.$/);
  });
});

// MUX-16 (N8, D-13) — the icon-only rail keeps O14 but every icon is named, tooltipped and the list says when it scrolls.
describe("SidebarTree — MUX-16 rail names, tooltips, scroll cue", () => {
  it("every rail scenario row has an accessible name and a tooltip pill placed on hover and on focus", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    for (const s of baseProps().scenarios) {
      const btn = screen.getByTestId(`sidebar-rail-scenario-${s.id}`);
      expect(btn).toHaveAccessibleName(s.name);
      const row = btn.parentElement!;
      const pill = row.querySelector('[role="tooltip"]') as HTMLElement;
      expect(pill).toHaveTextContent(s.name);
      expect(pill.style.top).toBe("");
      fireEvent.pointerEnter(row);
      expect(pill.style.top).not.toBe("");
    }
    cleanup();
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    const btn = screen.getByTestId("sidebar-rail-scenario-2");
    const pill = btn.parentElement!.querySelector('[role="tooltip"]') as HTMLElement;
    expect(pill.style.left).toBe("");
    fireEvent.focus(btn);
    expect(pill.style.left).not.toBe("");
  });

  it("every rail Inputs/Results entry has an accessible name equal to its label and a tooltip", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    for (const label of ["Warehouses", "Customers", "Open Warehouses", "Flows"]) {
      const btn = screen.getByRole("button", { name: new RegExp(`^${label}`) });
      expect(btn.querySelector('[role="tooltip"]')).toHaveTextContent(label);
    }
  });

  function stubOverflow(scrollHeight: number, clientHeight: number) {
    const sh = vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(scrollHeight);
    const ch = vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(clientHeight);
    return () => { sh.mockRestore(); ch.mockRestore(); };
  }

  it("shows a 'More below' cue when the rail list overflows and hides it at the end of the scroll", () => {
    const restore = stubOverflow(600, 300);
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.getByTestId("sidebar-rail-more-below")).toBeInTheDocument();
    const scroller = screen.getByTestId("sidebar-entries-scroll");
    scroller.scrollTop = 300;
    fireEvent.scroll(scroller);
    expect(screen.queryByTestId("sidebar-rail-more-below")).not.toBeInTheDocument();
    restore();
  });

  it("shows no cue when the rail list fits, or when expanded", () => {
    render(<SidebarTree {...baseProps()} collapsed={true} />);
    expect(screen.queryByTestId("sidebar-rail-more-below")).not.toBeInTheDocument();
    cleanup();
    const restore = stubOverflow(600, 300);
    render(<SidebarTree {...baseProps()} collapsed={false} />);
    expect(screen.queryByTestId("sidebar-rail-more-below")).not.toBeInTheDocument();
    restore();
  });

  it("the first Results entry is reachable by keyboard from the last Inputs entry", async () => {
    render(<SidebarTree {...baseProps()} collapsed={true} hasAnyRun />);
    screen.getByTestId("sidebar-input-customers").focus();
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByTestId("sidebar-output-open-warehouses")).toHaveFocus();
  });
});
