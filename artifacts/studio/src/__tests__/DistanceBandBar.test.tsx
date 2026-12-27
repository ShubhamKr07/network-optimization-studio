import { describe, it, expect, vi } from "vitest";
import { render, fireEvent, within } from "@testing-library/react";
import { UnitProvider } from "@/contexts/UnitContext";
import { DistanceBandBar, bandKey } from "@/components/workspace/map/DistanceBandBar";
import { getBandColor } from "@/lib/bandPalette";

const wrap = (ui: React.ReactElement) => render(<UnitProvider>{ui}</UnitProvider>);

describe("DistanceBandBar (MUX-5)", () => {
  it("renders one named toggle per band plus the overflow, labelled by range, coloured by getBandColor", () => {
    const { getByTestId, getByRole } = wrap(
      <DistanceBandBar bands={[200, 400]} distanceUnit="mi" hidden={new Set()} onToggle={() => {}} />,
    );
    for (const name of ["Distance bands: ≤ 200 mi", "Distance bands: 200–400 mi", "Distance bands: > 400 mi"]) {
      expect(getByRole("button", { name })).toBeInTheDocument();
    }
    expect(getByTestId("legend-band-1").getAttribute("style")).toContain(getBandColor(1));
    expect(getByTestId("legend-overflow-band")).toBeInTheDocument();
  });

  it("aria-pressed is true while a band is shown and false once its key is hidden; click reports the key", () => {
    const onToggle = vi.fn();
    const { getByRole } = wrap(
      <DistanceBandBar bands={[200, 400]} distanceUnit="mi" hidden={new Set(["out:1"])} onToggle={onToggle} />,
    );
    expect(getByRole("button", { name: /≤ 200/ })).toHaveAttribute("aria-pressed", "true");
    const off = getByRole("button", { name: /200–400/ });
    expect(off).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(off);
    expect(onToggle).toHaveBeenCalledWith("out:1");
    fireEvent.click(getByRole("button", { name: /> 400/ }));
    expect(onToggle).toHaveBeenCalledWith("out:overflow");
  });

  it("two-echelon: a labelled second row whose toggles use the 'in:' keys", () => {
    const onToggle = vi.fn();
    const { getByRole } = wrap(
      <DistanceBandBar bands={[200, 400]} inboundBands={[500, 1500, 3000]} distanceUnit="mi" hidden={new Set()} onToggle={onToggle} />,
    );
    const inbound = getByRole("group", { name: "Inbound lanes" });
    expect(within(inbound).getAllByRole("button")).toHaveLength(4);
    expect(getByRole("group", { name: "Customer-facing lanes" })).toBeInTheDocument();
    fireEvent.click(within(inbound).getByRole("button", { name: /≤ 500/ }));
    expect(onToggle).toHaveBeenCalledWith("in:0");
  });

  it("with no resolved distanceUnit every label is the placeholder, never 'mi'", () => {
    const { container } = wrap(<DistanceBandBar bands={[200, 400]} distanceUnit={null} hidden={new Set()} onToggle={() => {}} />);
    expect(container.textContent).not.toMatch(/\bmi\b|km/);
    expect(container.textContent?.match(/—/g)).toHaveLength(3);
  });

  it("targets and text meet N11/N12: min 24 px, no text-2xs, native buttons (keyboard)", () => {
    const { container, getAllByRole } = wrap(<DistanceBandBar bands={[200]} distanceUnit="mi" hidden={new Set()} onToggle={() => {}} />);
    expect(container.innerHTML).not.toContain("text-2xs");
    for (const b of getAllByRole("button")) {
      expect(b.tagName).toBe("BUTTON");
      expect(b.className).toContain("min-h-6");
    }
  });

  it("bandKey: overflow sentinel maps to 'overflow'", () => {
    expect(bandKey(false, -1)).toBe("out:overflow");
    expect(bandKey(true, 2)).toBe("in:2");
  });
});
