import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const startMutate = vi.fn(); const confirmMutate = vi.fn();
vi.mock("@workspace/api-client-react", () => ({
  useStartInstructorRequest: () => ({ mutate: startMutate, isPending: false, reset: vi.fn() }),
  useConfirmInstructorRequest: () => ({ mutate: confirmMutate, isPending: false, reset: vi.fn() }),
}));
import { InstructorAccessDialog } from "@/components/InstructorAccessDialog";
beforeEach(() => vi.clearAllMocks());

describe("InstructorAccessDialog", () => {
  it("step 1 asks for the faculty page and starts the request", async () => {
    startMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    render(<InstructorAccessDialog open onOpenChange={() => {}} email="ada@example.edu" />);
    expect(screen.getByTestId("button-send-request-code")).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-request-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.click(screen.getByTestId("button-send-request-code"));
    expect(startMutate).toHaveBeenCalledWith({ data: { facultyUrl: "https://faculty.example.edu/ada" } }, expect.anything());
    expect(screen.getByTestId("input-request-code")).toBeInTheDocument();
  });
  it("shows the server's sentence for a stop address and stays on step 1", async () => {
    startMutate.mockImplementation((_b, { onError }) => onError({ status: 422, data: { error: "This is a personal address. Use the one your university gave you." } }));
    render(<InstructorAccessDialog open onOpenChange={() => {}} email="ada@gmail.com" />);
    await userEvent.type(screen.getByTestId("input-request-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.click(screen.getByTestId("button-send-request-code"));
    expect(screen.getByTestId("alert-request-error")).toHaveTextContent("This is a personal address.");
    expect(screen.queryByTestId("input-request-code")).toBeNull();
  });
  it("step 2 confirms the code and then says the request is waiting", async () => {
    startMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    confirmMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ status: "waiting" }));
    render(<InstructorAccessDialog open onOpenChange={() => {}} email="ada@example.edu" />);
    await userEvent.type(screen.getByTestId("input-request-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.click(screen.getByTestId("button-send-request-code"));
    await userEvent.type(screen.getByTestId("input-request-code"), "123456");
    await userEvent.click(screen.getByTestId("button-confirm-request"));
    expect(confirmMutate).toHaveBeenCalledWith({ data: { code: "123456" } }, expect.anything());
    expect(screen.getByTestId("text-request-waiting")).toHaveTextContent(/waiting/i);
  });
});
