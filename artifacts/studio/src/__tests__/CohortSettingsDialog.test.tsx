import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const updateMutate = vi.fn(); const deleteMutate = vi.fn(); const invalidate = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@workspace/api-client-react", () => ({
  useUpdateCohort: () => ({ mutate: updateMutate, isPending: false, reset: vi.fn() }),
  useDeleteCohort: () => ({ mutate: deleteMutate, isPending: false, reset: vi.fn() }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { CohortSettingsDialog } from "@/pages/instructor/CohortSettingsDialog";

const cohort = { id: 1, name: "Logistics 101", term: "Spring 2027", studentDomain: "example.edu", joinedCount: 3, createdAt: "2027-01-02T00:00:00.000Z" };
const onOpenChange = vi.fn(); const onDeleted = vi.fn();
const open = () => render(<CohortSettingsDialog cohort={cohort as never} open onOpenChange={onOpenChange} onDeleted={onDeleted} />);
beforeEach(() => vi.clearAllMocks());

describe("CohortSettingsDialog: edit", () => {
  it("prefills name, term and domain, and Save is disabled until something changes", async () => {
    open();
    expect(screen.getByTestId("input-settings-name")).toHaveValue("Logistics 101");
    expect(screen.getByTestId("input-settings-term")).toHaveValue("Spring 2027");
    expect(screen.getByTestId("input-settings-domain")).toHaveValue("example.edu");
    expect(screen.getByTestId("button-save-cohort")).toBeDisabled();
  });
  it("saving sends ONLY the changed fields", async () => {
    open();
    await userEvent.clear(screen.getByTestId("input-settings-name"));
    await userEvent.type(screen.getByTestId("input-settings-name"), "Renamed");
    await userEvent.click(screen.getByTestId("button-save-cohort"));
    expect(updateMutate).toHaveBeenCalledTimes(1);
    expect(updateMutate).toHaveBeenCalledWith({ id: 1, data: { name: "Renamed" } }, expect.anything());
  });
  it("clearing the term sends term: null (not an empty string)", async () => {
    open();
    await userEvent.clear(screen.getByTestId("input-settings-term"));
    await userEvent.click(screen.getByTestId("button-save-cohort"));
    expect(updateMutate).toHaveBeenCalledWith({ id: 1, data: { term: null } }, expect.anything());
  });
  it("a server sentence (422) shows in alert-cohort-error, never a raw HTTP message", async () => {
    updateMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 422 Unprocessable Entity"), { status: 422, data: { error: "The student email domain looks like example.edu." } })));
    open();
    await userEvent.clear(screen.getByTestId("input-settings-domain"));
    await userEvent.type(screen.getByTestId("input-settings-domain"), "not a domain");
    await userEvent.click(screen.getByTestId("button-save-cohort"));
    const alert = screen.getByTestId("alert-cohort-error");
    expect(alert).toHaveTextContent("The student email domain looks like example.edu.");
    expect(alert.textContent).not.toMatch(/HTTP/);
  });
});

describe("CohortSettingsDialog: delete needs the exact name", () => {
  it("the delete button is disabled until the typed text equals the name after trimming (case-sensitive)", async () => {
    open();
    const del = screen.getByTestId("button-confirm-delete-cohort");
    expect(del).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "logistics 101");
    expect(del).toBeDisabled();
    await userEvent.clear(screen.getByTestId("input-confirm-cohort-name"));
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "  Logistics 101 ");
    expect(del).toBeEnabled();
  });
  it("sends the trimmed name, then closes and tells the panel", async () => {
    deleteMutate.mockImplementation((_v, { onSuccess }) => onSuccess());
    open();
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "  Logistics 101 ");
    await userEvent.click(screen.getByTestId("button-confirm-delete-cohort"));
    expect(deleteMutate).toHaveBeenCalledWith({ id: 1, data: { confirmName: "Logistics 101" } }, expect.anything());
    expect(onDeleted).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(invalidate).toHaveBeenCalled();
  });
  it("a failed delete keeps the dialog open and shows the sentence", async () => {
    deleteMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("x"), { status: 500, data: { error: "Could not delete the cohort." } })));
    open();
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "Logistics 101");
    await userEvent.click(screen.getByTestId("button-confirm-delete-cohort"));
    expect(screen.getByTestId("alert-cohort-error")).toHaveTextContent("Could not delete the cohort.");
    expect(onDeleted).not.toHaveBeenCalled();
  });
});

describe("CohortSettingsDialog: IPD1.15", () => {
  it("an abandoned edit is gone when the dialog is reopened", async () => {
    const { rerender } = render(<CohortSettingsDialog cohort={cohort as never} open onOpenChange={onOpenChange} onDeleted={onDeleted} />);
    await userEvent.clear(screen.getByTestId("input-settings-name"));
    await userEvent.type(screen.getByTestId("input-settings-name"), "Half typed");
    rerender(<CohortSettingsDialog cohort={cohort as never} open={false} onOpenChange={onOpenChange} onDeleted={onDeleted} />);
    rerender(<CohortSettingsDialog cohort={cohort as never} open onOpenChange={onOpenChange} onDeleted={onDeleted} />);
    expect(screen.getByTestId("input-settings-name")).toHaveValue("Logistics 101");
  });
});
