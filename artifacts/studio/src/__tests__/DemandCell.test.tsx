import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DemandCell } from "@/components/data-table/entityCells";

// MPR-10c F3 — a rejected keystroke or an emptied cell is explained, never silent.
// B2.9 (owner decision): no aria-label on these cells; the message is linked by aria-describedby.
const setup = (props: Partial<Parameters<typeof DemandCell>[0]> = {}) => {
  const onCommit = vi.fn();
  render(<DemandCell value={100} onCommit={onCommit} clearCommits disabled={false} testId="d" {...props} />);
  return { onCommit, input: screen.getByTestId("d") as HTMLInputElement };
};

describe("DemandCell invalid input (MPR-10c F3)", () => {
  it.each(["-5", "abc", "1e3"])("%s is rejected with an inline message and aria-invalid", async raw => {
    const { input, onCommit } = setup({ value: null });
    await userEvent.type(input, raw);
    expect(input).toHaveAttribute("aria-invalid", "true");
    const msg = screen.getByRole("alert");
    expect(msg).toHaveTextContent(/numbers only/i);
    expect(input.getAttribute("aria-describedby")).toBe(msg.id);
    expect(input).not.toHaveAttribute("aria-label");
    expect(onCommit).not.toHaveBeenCalledWith(-5);
  });

  it("keeps the message while typing on (so '1e3' -> '13' is explained) and clears it on blur", async () => {
    const { input } = setup({ value: null });
    await userEvent.type(input, "x7");
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.blur(input);
    expect(screen.queryByRole("alert")).toBeNull();
    expect(input).not.toHaveAttribute("aria-invalid");
  });

  it("integer cells explain a decimal point; decimal cells accept it", async () => {
    const a = setup({ value: null, integer: true });
    await userEvent.type(a.input, "12.5");
    expect(screen.getByRole("alert")).toHaveTextContent(/whole numbers only/i);
  });

  it("decimal cells accept 12.5 with no message", async () => {
    const { input } = setup({ value: null });
    await userEvent.type(input, "12.5");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("emptying announces what happens (base row clears the override; added row keeps the last value)", async () => {
    const base = setup();
    await userEvent.clear(base.input);
    expect(screen.getByRole("status")).toHaveTextContent(/base demand/i);
    expect(base.input).not.toHaveAttribute("aria-invalid");
  });

  it("emptying an added row says the last value is kept", async () => {
    const { input } = setup({ clearCommits: false });
    await userEvent.clear(input);
    expect(screen.getByRole("status")).toHaveTextContent(/last value/i);
  });

  // MPF-9 (F3): the message outlives the blur, so the revert is never silent.
  it("after blur, an emptied base cell says it was cleared and the base demand will be used", async () => {
    const { input } = setup();
    await userEvent.clear(input);
    fireEvent.blur(input);
    expect(screen.getByRole("status")).toHaveTextContent("Cleared, the base demand will be used");
  });

  it("after blur, an emptied added cell says the last value was kept", async () => {
    const { input } = setup({ clearCommits: false });
    await userEvent.clear(input);
    fireEvent.blur(input);
    expect(screen.getByRole("status")).toHaveTextContent("Kept the last value");
  });
});
