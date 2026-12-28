import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createRef } from "react";
import { WatBotLauncher } from "@/components/workspace/watbot/WatBotLauncher";

function setup(over: Partial<React.ComponentProps<typeof WatBotLauncher>> = {}) {
  const onToggle = vi.fn();
  const buttonRef = createRef<HTMLButtonElement>();
  render(<WatBotLauncher open={false} unavailable={false} onToggle={onToggle} buttonRef={buttonRef} {...over} />);
  return { onToggle, buttonRef, btn: screen.getByTestId("button-watbot") };
}

describe("WatBotLauncher (MUX-3)", () => {
  it("is an icon-only, named, decorative-glyph button that toggles", () => {
    const { btn, onToggle, buttonRef } = setup();
    expect(screen.getByRole("button", { name: "WatBot" })).toBe(btn);
    expect(btn).toHaveAttribute("title", "WatBot");
    expect(btn).toHaveTextContent("");
    expect(btn.className).toMatch(/size-11/); // 44 px
    expect(btn.className).toMatch(/rounded-full/);
    expect(btn.className).toMatch(/bg-watbot\b/);
    expect(btn.className).toMatch(/text-watbot-foreground/); // white icon (glyph is currentColor)
    expect(btn.className).toMatch(/shadow/);
    expect(buttonRef.current).toBe(btn);
    fireEvent.click(btn);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("aria-pressed follows open", () => {
    setup({ open: true });
    expect(screen.getByTestId("button-watbot")).toHaveAttribute("aria-pressed", "true");
  });

  it("is disabled with the unavailable dot unless the panel is already open", () => {
    const { btn } = setup({ unavailable: true });
    expect(btn).toBeDisabled();
    expect(screen.getByLabelText("unavailable")).toBeInTheDocument();
  });

  it("stays enabled when unavailable but open (so it can be closed)", () => {
    setup({ unavailable: true, open: true });
    expect(screen.getByTestId("button-watbot")).toBeEnabled();
  });
});

// The launcher mounts ONLY through the maps' `mapCornerSlot` (owner decision D-6): never in the header or any other view.
describe("WatBotLauncher mount sites (source guard)", () => {
  const src = (p: string) => readFileSync(resolve(__dirname, "..", p), "utf8");
  it("Workspace builds it once and hands it to the map tabs; the map tabs render only the slot", () => {
    const ws = src("pages/Workspace.tsx");
    expect(ws.match(/<WatBotLauncher\b/g)).toHaveLength(1);
    expect(ws).not.toMatch(/data-testid="button-watbot"/);
    expect(ws.match(/mapCornerSlot=\{watbotLauncher\}/g)!.length).toBeGreaterThanOrEqual(6); // 5 InputMapTab sites + OutputMapTab
    for (const f of ["components/workspace/tabs/InputMapTab.tsx", "components/workspace/tabs/OutputMapTab.tsx", "components/workspace/super/SuperInputMap.tsx"]) {
      const s = src(f);
      expect(s, f).toContain("mapCornerSlot");
      expect(s, f).not.toContain("WatBotLauncher");
    }
  });
});
