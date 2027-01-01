import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const decide = vi.fn();
let data: unknown;
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetAdminInstructorRequests: () => ({ data, isError: false, refetch: vi.fn() }),
  useDecideInstructorRequest: () => ({ mutate: decide, isPending: false }),
  getGetAdminInstructorRequestsQueryKey: () => ["req"],
}));
import { InstructorRequestsTab } from "@/pages/admin/InstructorRequestsTab";
const row = (o: object) => ({ id: 1, email: "ada@example.edu", firstName: "Ada", lastName: "Example", facultyUrl: "https://faculty.example.edu/ada", checkResult: "pass", flagReason: null, status: "waiting", decidedBy: null, decidedAt: null, createdAt: "2027-01-02T00:00:00.000Z", ...o });
beforeEach(() => { vi.clearAllMocks(); data = { waiting: [row({}), row({ id: 2, email: "xyz123@example.edu", checkResult: "flag", flagReason: "Short letters plus digits." })], approved: [row({ id: 3, status: "approved", decidedBy: "admin@example.edu" })], declined: [row({ id: 4, status: "declined" })] }; });

describe("InstructorRequestsTab", () => {
  it("groups the requests and shows the flag reason only on a flagged row", () => {
    render(<InstructorRequestsTab />);
    expect(screen.getByTestId("requests-waiting")).toHaveTextContent("ada@example.edu");
    expect(within(screen.getByTestId("request-2")).getByText(/short letters plus digits/i)).toBeInTheDocument();
    expect(within(screen.getByTestId("request-1")).queryByText(/short letters/i)).toBeNull();
    expect(screen.getByTestId("requests-approved")).toBeInTheDocument();
    expect(screen.getByTestId("requests-declined")).toBeInTheDocument();
  });
  it("Approve, Decline and Undo send the matching decision", async () => {
    render(<InstructorRequestsTab />);
    await userEvent.click(within(screen.getByTestId("request-1")).getByRole("button", { name: /^Approve / }));
    expect(decide).toHaveBeenLastCalledWith({ id: 1, data: { decision: "approve" } }, expect.anything());
    await userEvent.click(within(screen.getByTestId("request-2")).getByRole("button", { name: /^Decline / }));
    expect(decide).toHaveBeenLastCalledWith({ id: 2, data: { decision: "decline" } }, expect.anything());
    await userEvent.click(within(screen.getByTestId("request-3")).getByRole("button", { name: /^Undo / }));
    expect(decide).toHaveBeenLastCalledWith({ id: 3, data: { decision: "undo" } }, expect.anything());
  });
  it("a refused undo shows the reason in plain words (has_cohorts)", async () => {
    decide.mockImplementation((_v, { onError }) => onError({ status: 409, data: { error: "has_cohorts" } }));
    render(<InstructorRequestsTab />);
    await userEvent.click(within(screen.getByTestId("request-3")).getByRole("button", { name: /^Undo / }));
    expect(screen.getByRole("alert")).toHaveTextContent("This instructor still has cohorts. Ask them to delete their cohorts first.");
  });
});
describe("InstructorRequestsTab: IPD1.15", () => {
  it("every decision button names the requester's email", () => {
    render(<InstructorRequestsTab />);
    expect(within(screen.getByTestId("request-1")).getByRole("button", { name: "Approve ada@example.edu" })).toBeInTheDocument();
    expect(within(screen.getByTestId("request-2")).getByRole("button", { name: "Decline xyz123@example.edu" })).toBeInTheDocument();
    expect(within(screen.getByTestId("request-3")).getByRole("button", { name: "Undo ada@example.edu" })).toBeInTheDocument();
  });
  it("has_cohorts shows the sentence, never the code", async () => {
    decide.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 409"), { status: 409, data: { error: "has_cohorts" } })));
    render(<InstructorRequestsTab />);
    await userEvent.click(within(screen.getByTestId("request-3")).getByRole("button", { name: "Undo ada@example.edu" }));
    expect(screen.getAllByRole("alert").map((a) => a.textContent).join("")).toMatch(/still has cohorts/);
  });
});
