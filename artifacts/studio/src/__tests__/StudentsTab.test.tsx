import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invalidate = vi.fn();
const addMutate = vi.fn(); const sendMutate = vi.fn(); const cancelMutate = vi.fn(); const removeMutate = vi.fn();
let list: { data?: unknown; isError?: boolean; refetch?: () => void };
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@workspace/api-client-react", () => ({
  useListCohortMembers: () => ({ refetch: vi.fn(), ...list }),
  useAddCohortInvites: () => ({ mutate: addMutate, isPending: false }),
  useSendCohortInvite: () => ({ mutate: sendMutate, isPending: false }),
  useCancelCohortMember: () => ({ mutate: cancelMutate, isPending: false }),
  useRemoveCohortMember: () => ({ mutate: removeMutate, isPending: false }),
  getListCohortMembersQueryKey: (id: number) => ["members", id],
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { StudentsTab } from "@/pages/instructor/StudentsTab";

const cohort = { id: 7, name: "Logistics 101" } as never;
const m = (id: number, status: string) => ({ id, email: `s${id}@example.edu`, status, inviteSentAt: null, inviteEndsAt: null, joinedAt: null, leftAt: null });
beforeEach(() => {
  vi.clearAllMocks();
  list = { data: { items: [m(1, "joined"), m(2, "invited"), m(3, "not_sent"), m(4, "link_ended"), m(5, "left")], counts: { joined: 1, invited: 1, not_sent: 1, link_ended: 1, left: 1 } } };
});

describe("StudentsTab: the roster", () => {
  it("one row per member, each with a status chip in plain words", () => {
    render(<StudentsTab cohort={cohort} />);
    for (const [id, label] of [[1, "Joined"], [2, "Invited"], [3, "Not sent"], [4, "Link ended"], [5, "Left"]] as const) {
      const row = screen.getByTestId(`member-row-${id}`);
      expect(row).toHaveTextContent(`s${id}@example.edu`);
      expect(screen.getByTestId(`member-status-${id}`)).toHaveTextContent(label);
      expect(within(row).getByText(`s${id}@example.edu`)).toBeInTheDocument();
    }
  });
  it("actions follow the status: Remove only for joined, Cancel and Resend only for not-joined rows, nothing for left", () => {
    render(<StudentsTab cohort={cohort} />);
    const has = (kind: string, id: number) => screen.queryByTestId(`button-${kind}-${id}`) !== null;
    expect([has("remove", 1), has("cancel", 1), has("resend", 1)]).toEqual([true, false, false]);
    for (const id of [2, 3, 4]) expect([has("remove", id), has("cancel", id), has("resend", id)], `row ${id}`).toEqual([false, true, true]);
    expect([has("remove", 5), has("cancel", 5), has("resend", 5)]).toEqual([false, false, false]);
  });
  it("Resend, Cancel and Remove call the matching mutation with the cohort id and the member id", async () => {
    render(<StudentsTab cohort={cohort} />);
    await userEvent.click(screen.getByTestId("button-resend-2"));
    expect(sendMutate).toHaveBeenCalledWith({ id: 7, memberId: 2 }, expect.anything());
    await userEvent.click(screen.getByTestId("button-cancel-3"));
    expect(cancelMutate).toHaveBeenCalledWith({ id: 7, memberId: 3 }, expect.anything());
    await userEvent.click(screen.getByTestId("button-remove-1"));
    expect(removeMutate).toHaveBeenCalledWith({ id: 7, memberId: 1 }, expect.anything());
  });
  it("a successful action refreshes the roster", async () => {
    removeMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ status: "removed" }));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.click(screen.getByTestId("button-remove-1"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["members", 7] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["cohorts"] }); // joinedCount on the panel
  });
  it("action buttons name the student, so a screen reader can tell the rows apart", () => {
    render(<StudentsTab cohort={cohort} />);
    expect(screen.getByRole("button", { name: "Remove s1@example.edu" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resend invitation to s2@example.edu" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancel invitation for s2@example.edu" })).toBeInTheDocument();
  });
  it("a failed load shows a retry; an empty class says so", () => {
    list = { isError: true };
    const { unmount } = render(<StudentsTab cohort={cohort} />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
    unmount();
    list = { data: { items: [], counts: { joined: 0, invited: 0, not_sent: 0, link_ended: 0, left: 0 } } };
    render(<StudentsTab cohort={cohort} />);
    expect(screen.getByTestId("text-no-members")).toBeInTheDocument();
  });
});

describe("StudentsTab: adding students", () => {
  it("Send is disabled with no text; the emails are split on commas, spaces and newlines", async () => {
    render(<StudentsTab cohort={cohort} />);
    expect(screen.getByTestId("button-send-invites")).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu, b@example.edu{enter}c@example.edu   d@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    expect(addMutate).toHaveBeenCalledWith({ id: 7, data: { emails: ["a@example.edu", "b@example.edu", "c@example.edu", "d@example.edu"] } }, expect.anything());
  });
  it("shows the summary sentence the server's counts produce, and clears the box", async () => {
    addMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ added: 3, invalid: ["nope"], alreadyInClass: 1, sent: 3, failed: 0, limited: false }));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu b@example.edu c@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    expect(screen.getByTestId("text-invite-summary")).toHaveTextContent("3 added, 3 sent, 1 already in the class, 1 not valid: nope");
    expect(screen.getByTestId("input-invite-emails")).toHaveValue("");
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["members", 7] });
  });
  it("names failures, and says what the daily limit did when it was reached", async () => {
    addMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ added: 5, invalid: [], alreadyInClass: 0, sent: 2, failed: 1, limited: true }));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    const summary = screen.getByTestId("text-invite-summary");
    expect(summary).toHaveTextContent("5 added, 2 sent, 1 could not be sent");
    expect(summary).toHaveTextContent("Daily invitation limit reached. The rest are saved as Not sent.");
  });
  it("more than 200 addresses is refused in the page with the server's own sentence, without a call", async () => {
    render(<StudentsTab cohort={cohort} />);
    const many = Array.from({ length: 201 }, (_, i) => `s${i}@example.edu`).join(" ");
    await userEvent.click(screen.getByTestId("input-invite-emails"));
    await userEvent.paste(many);
    await userEvent.click(screen.getByTestId("button-send-invites"));
    expect(addMutate).not.toHaveBeenCalled();
    expect(screen.getByTestId("alert-students-error")).toHaveTextContent("At most 200 addresses at a time.");
  });
  it("a server error shows its sentence in alert-students-error, never a raw message", async () => {
    addMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 500 Internal Server Error"), { status: 500, data: { error: "Could not add the invitations." } })));
    render(<StudentsTab cohort={cohort} />);
    await userEvent.type(screen.getByTestId("input-invite-emails"), "a@example.edu");
    await userEvent.click(screen.getByTestId("button-send-invites"));
    const alert = screen.getByTestId("alert-students-error");
    expect(alert).toHaveTextContent("Could not add the invitations.");
    expect(alert.textContent).not.toMatch(/HTTP/);
  });
});
