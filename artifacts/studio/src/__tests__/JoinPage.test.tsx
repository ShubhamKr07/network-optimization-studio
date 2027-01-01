import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockNavigate = vi.fn(); const invalidate = vi.fn(); const joinMutate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/", mockNavigate],
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate }) }));
vi.mock("@/components/auth/CoverShell", () => ({ CoverShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, NewTabMark: () => null }));
let info: { data?: unknown; error?: unknown; isError?: boolean; isLoading?: boolean };
let me: { data?: { user: unknown } };
vi.mock("@workspace/api-client-react", () => ({
  useGetJoinLinkInfo: () => info,
  getGetJoinLinkInfoQueryKey: (code: string) => ["getJoinLinkInfo", code],
  useGetCurrentAuthUser: () => me,
  useJoinCohortByLink: () => ({ mutate: joinMutate, isPending: false }),
  getGetCurrentAuthUserQueryKey: () => ["getCurrentAuthUser"],
}));
import { JoinPage } from "@/pages/auth/JoinPage";

const INFO = { cohortName: "Logistics 101", instructorName: "Ada Example", domainRequired: true };
beforeEach(() => { vi.clearAllMocks(); info = { data: INFO }; me = { data: { user: { id: "u1", email: "s@example.edu", role: "student" } } }; });

describe("JoinPage", () => {
  it("an unknown or switched-off link is the inactive state, not an error toast", () => {
    info = { isError: true, error: { status: 404, data: { error: "Not found" } } };
    render(<JoinPage code="nope" />);
    expect(screen.getByTestId("join-inactive")).toHaveTextContent("This class link is not active.");
    expect(screen.queryByTestId("button-join-class")).toBeNull();
  });
  it("shows a loading line while the link is looked up", () => {
    info = { isLoading: true };
    render(<JoinPage code="abc" />);
    expect(screen.getByText("Loading…")).toBeInTheDocument();
  });
  it("a signed-in student sees the class, the instructor and the notice, and Join posts the code", async () => {
    render(<JoinPage code="abc" />);
    expect(screen.getByTestId("text-join-class")).toHaveTextContent("Logistics 101");
    expect(screen.getByTestId("text-join-instructor")).toHaveTextContent("Ada Example");
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-join-class"));
    expect(joinMutate).toHaveBeenCalledWith({ code: "abc" }, expect.anything());
  });
  it("on success it refreshes the auth user (labsOff and cohort change) and goes home", async () => {
    joinMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ cohort: { id: 1, name: "Logistics 101" } }));
    render(<JoinPage code="abc" />);
    await userEvent.click(screen.getByTestId("button-join-class"));
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["getCurrentAuthUser"] });
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });
  it.each([
    ["domain", 403, "This class link is only for school email addresses. Use the one your school gave you."],
    ["needs_invite", 409, "You left this class earlier. Ask your instructor to invite you again."],
    ["not_student", 403, "Only student accounts can join a class."],
  ])("maps the server code %s to one plain sentence in alert-join-error", async (code, status, sentence) => {
    joinMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error(`HTTP ${status}`), { status, data: { error: code } })));
    render(<JoinPage code="abc" />);
    await userEvent.click(screen.getByTestId("button-join-class"));
    const alert = screen.getByTestId("alert-join-error");
    expect(alert).toHaveTextContent(sentence);
    expect(alert.textContent).not.toMatch(/HTTP|needs_invite|not_student/);
  });
  it("signed out: offers log in (back to this page) and sign up (carrying the code), and no join button", () => {
    me = { data: { user: null } };
    render(<JoinPage code="abc" />);
    expect(screen.getByTestId("link-join-login")).toHaveAttribute("href", "/login?next=/join/abc");
    expect(screen.getByTestId("link-join-register")).toHaveAttribute("href", "/register?join=abc");
    expect(screen.queryByTestId("button-join-class")).toBeNull();
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
  });
  it("says a domain is required when the class has one", () => {
    render(<JoinPage code="abc" />);
    expect(screen.getByTestId("text-join-domain")).toHaveTextContent(/school email/i);
  });
  it("says nothing about a domain when the class has none", () => {
    info = { data: { ...INFO, domainRequired: false } };
    render(<JoinPage code="abc" />);
    expect(screen.queryByTestId("text-join-domain")).toBeNull();
  });
});

describe("JoinPage: IPD1.15", () => {
  it("a 500 or a dropped request is a retry sentence, not 'not active'", () => {
    info = { isError: true, error: { status: 500 } };
    render(<JoinPage code="abc" />);
    const el = screen.getByTestId("join-retry");
    expect(el).toHaveTextContent(/try again/i);
    expect(screen.queryByTestId("join-inactive")).toBeNull();
  });
  it("a Not found on join reads as a sentence, not the code", async () => {
    joinMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 404"), { status: 404, data: { error: "Not found" } })));
    render(<JoinPage code="abc" />);
    await userEvent.click(screen.getByTestId("button-join-class"));
    expect(screen.getByTestId("alert-join-error").textContent).not.toMatch(/Not found/);
  });
});
