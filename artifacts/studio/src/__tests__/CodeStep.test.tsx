import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { CodeStep } from "@/components/auth/CodeStep";

const onConfirm = vi.fn(); const onResend = vi.fn(); const onBack = vi.fn();
beforeEach(() => vi.clearAllMocks());
const base = { email: "student@example.edu", onConfirm, onResend, onBack, confirming: false, resending: false, error: null as string | null, retryAfterSec: null as number | null };

describe("CodeStep", () => {
  it("says where the code went and takes six digits only", async () => {
    render(<CodeStep {...base} />);
    expect(screen.getByTestId("code-step")).toHaveTextContent("student@example.edu");
    const input = screen.getByTestId("input-code");
    await userEvent.type(input, "12ab34567");
    expect(input).toHaveValue("123456");
    expect(input).toHaveAttribute("inputmode", "numeric");
    expect(input).toHaveAttribute("autocomplete", "one-time-code");
  });
  it("Confirm is disabled until six digits, then sends them", async () => {
    render(<CodeStep {...base} />);
    expect(screen.getByTestId("button-confirm-code")).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-code"), "123456");
    await userEvent.click(screen.getByTestId("button-confirm-code"));
    expect(onConfirm).toHaveBeenCalledWith("123456");
  });
  it("shows the error sentence in an alert, and a resend control that names the wait when limited", async () => {
    render(<CodeStep {...base} error="That code is not right, or it has expired." retryAfterSec={90} />);
    expect(screen.getByRole("alert")).toHaveTextContent("That code is not right, or it has expired.");
    expect(screen.getByTestId("button-resend-code")).toBeDisabled();
    expect(screen.getByTestId("text-resend-wait")).toHaveTextContent("2 minutes");
  });
  it("Send a new code calls onResend", async () => {
    render(<CodeStep {...base} />);
    await userEvent.click(screen.getByTestId("button-resend-code"));
    expect(onResend).toHaveBeenCalled();
  });
});
