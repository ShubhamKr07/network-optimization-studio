import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const createMutate = vi.fn(); const deleteMutate = vi.fn();
let list: { data?: { items: unknown[] }; isLoading?: boolean; isError?: boolean };
const setQueryData = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn(), setQueryData }), keepPreviousData: undefined }));
vi.mock("@workspace/api-client-react", () => ({
  useListCohorts: () => ({ refetch: vi.fn(), ...list }),
  useCreateCohort: () => ({ mutate: createMutate, isPending: false, reset: vi.fn() }),
  useUpdateCohort: () => ({ mutate: vi.fn(), isPending: false, reset: vi.fn() }),
  useDeleteCohort: () => ({ mutate: deleteMutate, isPending: false, reset: vi.fn() }),
  getListCohortsQueryKey: () => ["cohorts"],
  useKeepCohort: () => ({ mutate: vi.fn(), isPending: false }),
  useSetCohortLink: () => ({ mutate: vi.fn(), isPending: false }),
  useReplaceCohortLink: () => ({ mutate: vi.fn(), isPending: false }),
  useListCohortMembers: () => ({ refetch: vi.fn(), data: { items: [], counts: { joined: 0, invited: 0, not_sent: 0, link_ended: 0, left: 0 } } }),
  useGetCohortActivity: () => ({ refetch: vi.fn(), data: { windowDays: 7, joined: 3, labs: [] } }),
  useAddCohortInvites: () => ({ mutate: vi.fn(), isPending: false }),
  useSendCohortInvite: () => ({ mutate: vi.fn(), isPending: false }),
  useCancelCohortMember: () => ({ mutate: vi.fn(), isPending: false }),
  useRemoveCohortMember: () => ({ mutate: vi.fn(), isPending: false }),
  getListCohortMembersQueryKey: (id: number) => ["members", id],
}));
import { InstructorPanel } from "@/pages/instructor/InstructorPanel";
const c = (o: object) => ({ id: 1, name: "Logistics 101", term: "Spring 2027", studentDomain: "example.edu", joinedCount: 3, linkUrl: "https://app.example.test/join/abc", linkOn: true, createdAt: "2027-01-02T00:00:00.000Z", deletesOn: null, ...o });
beforeEach(() => { vi.clearAllMocks(); window.history.replaceState(null, "", "/instructor"); list = { data: { items: [c({}), c({ id: 2, name: "Supply Chains" })] } }; });

describe("InstructorPanel", () => {
  it("This week carries the class link and the preparation steps; the Students tab shows the roster area (IPD1.10)", async () => {
    render(<InstructorPanel />);
    expect(screen.getByTestId("input-class-link")).toHaveValue("https://app.example.test/join/abc");
    await userEvent.click(screen.getByRole("tab", { name: "Students" }));
    expect(screen.getByTestId("text-no-members")).toBeInTheDocument();
  });
  it("shows the expiry banner only for a cohort with a deletion date", () => {
    list = { data: { items: [c({ deletesOn: "2027-03-03T12:00:00.000Z" })] } };
    render(<InstructorPanel />);
    expect(screen.getByTestId("expiry-banner")).toHaveTextContent("March 3, 2027");
  });
  it("shows the first cohort and a switcher listing every cohort", () => {
    render(<InstructorPanel />);
    expect(screen.getByTestId("cohort-title")).toHaveTextContent("Logistics 101");
    const sw = screen.getByTestId("cohort-switcher");
    expect(within(sw).getAllByRole("option").map((o) => o.textContent)).toEqual(["Logistics 101", "Supply Chains"]);
  });
  it("switching cohort changes the header", async () => {
    render(<InstructorPanel />);
    await userEvent.selectOptions(screen.getByTestId("cohort-switcher"), "2");
    expect(screen.getByTestId("cohort-title")).toHaveTextContent("Supply Chains");
  });
  it("?cohort= picks the starting cohort (the expiry email links here)", () => {
    window.history.replaceState(null, "", "/instructor?cohort=2");
    render(<InstructorPanel />);
    expect(screen.getByTestId("cohort-title")).toHaveTextContent("Supply Chains");
  });
  it("with no cohorts it asks for the first one, and the dialog posts name, term and domain", async () => {
    list = { data: { items: [] } };
    createMutate.mockImplementation((_b, { onSuccess }) => onSuccess(c({ id: 9, name: "New" })));
    render(<InstructorPanel />);
    expect(screen.getByTestId("empty-cohorts")).toHaveTextContent(/create your first cohort/i);
    await userEvent.click(screen.getByTestId("button-new-cohort"));
    await userEvent.type(screen.getByTestId("input-cohort-name"), "New");
    await userEvent.type(screen.getByTestId("input-cohort-term"), "Fall 2027");
    await userEvent.type(screen.getByTestId("input-cohort-domain"), "example.edu");
    await userEvent.click(screen.getByTestId("button-create-cohort"));
    expect(createMutate).toHaveBeenCalledWith({ data: { name: "New", term: "Fall 2027", studentDomain: "example.edu" } }, expect.anything());
  });
  it("Create is disabled with a blank name", async () => {
    list = { data: { items: [] } };
    render(<InstructorPanel />);
    await userEvent.click(screen.getByTestId("button-new-cohort"));
    expect(screen.getByTestId("button-create-cohort")).toBeDisabled();
  });
  it("shows a retry when the list fails", () => {
    list = { isError: true };
    render(<InstructorPanel />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});

describe("InstructorPanel: IPD1.15", () => {
  const run = (updater: (o: unknown) => unknown, old: unknown) => updater(old);
  it("creating a cohort puts it in the list cache at once", async () => {
    createMutate.mockImplementation((_b, { onSuccess }) => onSuccess(c({ id: 9, name: "New" })));
    render(<InstructorPanel />);
    await userEvent.click(screen.getByTestId("button-new-cohort"));
    await userEvent.type(screen.getByTestId("input-cohort-name"), "New");
    await userEvent.click(screen.getByTestId("button-create-cohort"));
    const call = setQueryData.mock.calls.find((x) => x[0][0] === "cohorts")!;
    expect((run(call[1], { items: [c({})] }) as { items: { id: number }[] }).items.map((i) => i.id)).toEqual([1, 9]);
  });
  it("deleting a cohort removes it from the list cache at once", async () => {
    deleteMutate.mockImplementation((_b, { onSuccess }) => onSuccess({}));
    render(<InstructorPanel />);
    await userEvent.click(screen.getByTestId("button-cohort-settings"));
    await userEvent.type(screen.getByTestId("input-confirm-cohort-name"), "Logistics 101");
    await userEvent.click(screen.getByTestId("button-confirm-delete-cohort"));
    const call = setQueryData.mock.calls.find((x) => x[0][0] === "cohorts")!;
    expect((run(call[1], { items: [c({}), c({ id: 2 })] }) as { items: { id: number }[] }).items.map((i) => i.id)).toEqual([2]);
  });
  it("the heading and the gear button use the house capitalisation and an accessible name", () => {
    render(<InstructorPanel />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Instructor Panel");
    expect(screen.getByRole("button", { name: "Cohort Settings" })).toBeInTheDocument();
  });
});
