import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockNavigate = vi.fn(); const setQueryData = vi.fn(); const invalidate = vi.fn();
const previewMutate = vi.fn(); const acceptMutate = vi.fn(); const registerMutate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/invite", mockNavigate],
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ setQueryData, invalidateQueries: invalidate }) }));
vi.mock("@/components/auth/CoverShell", () => ({ CoverShell: ({ children }: { children: React.ReactNode }) => <div>{children}</div>, NewTabMark: () => null }));
let me: { data?: { user: unknown } };
vi.mock("@workspace/api-client-react", () => ({
  useGetCurrentAuthUser: () => me,
  usePreviewInvite: () => ({ mutate: previewMutate, isPending: false }),
  useAcceptInvite: () => ({ mutate: acceptMutate, isPending: false }),
  useRegisterWithInvite: () => ({ mutate: registerMutate, isPending: false }),
  getGetCurrentAuthUserQueryKey: () => ["getCurrentAuthUser"],
}));
import { InvitePage } from "@/pages/auth/InvitePage";

const PREVIEW = { email: "ada.s@example.edu", cohortName: "Logistics 101", instructorName: "Ada Example" };
const TOKEN = "t".repeat(43);
const valid = () => previewMutate.mockImplementation((_v, { onSuccess }) => onSuccess(PREVIEW));
beforeEach(() => {
  vi.clearAllMocks(); sessionStorage.clear();
  window.history.replaceState(null, "", `/invite#token=${TOKEN}`);
  me = { data: { user: null } };
});

describe("InvitePage: the token", () => {
  it("reads the fragment token, strips it from the address bar, and previews it", () => {
    valid();
    render(<InvitePage />);
    expect(previewMutate).toHaveBeenCalledWith({ data: { token: TOKEN } }, expect.anything());
    expect(window.location.hash).toBe("");
    expect(window.location.pathname).toBe("/invite");
  });
  it("after a login detour (no fragment) it reads the token back from sessionStorage", () => {
    window.history.replaceState(null, "", "/invite");
    sessionStorage.setItem("nos_invite_token", TOKEN);
    valid();
    render(<InvitePage />);
    expect(previewMutate).toHaveBeenCalledWith({ data: { token: TOKEN } }, expect.anything());
  });
  it("no token at all (nothing in the fragment or in sessionStorage) is the inactive state, with no preview call", () => {
    window.history.replaceState(null, "", "/invite");
    render(<InvitePage />);
    expect(screen.getByTestId("invite-inactive")).toBeInTheDocument();
    expect(previewMutate).not.toHaveBeenCalled();
  });
  it("a rejected token (expired, cancelled, used) is the inactive state with a way to ask again", () => {
    previewMutate.mockImplementation((_v, { onError }) => onError({ status: 404, data: { error: "Not found" } }));
    render(<InvitePage />);
    expect(screen.getByTestId("invite-inactive")).toHaveTextContent(/no longer valid|ask your instructor/i);
  });
});

describe("InvitePage: signed in", () => {
  it("as the invited address (case-insensitive) it offers Accept, and accepting refreshes the user and goes home", async () => {
    valid(); me = { data: { user: { id: "u1", email: "Ada.S@Example.edu", role: "student" } } };
    acceptMutate.mockImplementation((_v, { onSuccess }) => onSuccess({ joined: true }));
    render(<InvitePage />);
    expect(screen.getByTestId("text-invite-class")).toHaveTextContent("Logistics 101");
    await userEvent.click(screen.getByTestId("button-accept-invite"));
    expect(acceptMutate).toHaveBeenCalledWith({ data: { token: TOKEN } }, expect.anything());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["getCurrentAuthUser"] });
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    expect(sessionStorage.getItem("nos_invite_token")).toBeNull();
  });
  it("as another address it says so and offers no accept button", () => {
    valid(); me = { data: { user: { id: "u2", email: "someone.else@example.edu", role: "student" } } };
    render(<InvitePage />);
    expect(screen.getByTestId("invite-wrong-email")).toHaveTextContent("ada.s@example.edu");
    expect(screen.queryByTestId("button-accept-invite")).toBeNull();
  });
});

describe("InvitePage: signed out", () => {
  it("shows the invited address locked, a password, the terms box and the notice; Create is disabled until both are valid", async () => {
    valid();
    render(<InvitePage />);
    expect(screen.getByTestId("input-invite-email")).toHaveValue("ada.s@example.edu");
    expect(screen.getByTestId("input-invite-email")).toBeDisabled();
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
    const create = screen.getByTestId("button-create-invite-account");
    expect(create).toBeDisabled();
    await userEvent.type(screen.getByTestId("input-invite-password"), "short");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    expect(create).toBeDisabled();                       // under 8 characters
    await userEvent.clear(screen.getByTestId("input-invite-password"));
    await userEvent.type(screen.getByTestId("input-invite-password"), "correcthorse");
    expect(create).toBeEnabled();
  });
  it("Create posts token, password and acceptTerms, writes the auth cache and goes home", async () => {
    valid();
    const envelope = { user: { id: "u9", email: "ada.s@example.edu", role: "student" } };
    registerMutate.mockImplementation((_v, { onSuccess }) => onSuccess(envelope));
    render(<InvitePage />);
    await userEvent.type(screen.getByTestId("input-invite-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-create-invite-account"));
    expect(registerMutate).toHaveBeenCalledWith({ data: { token: TOKEN, password: "correcthorse", acceptTerms: true } }, expect.anything());
    expect(setQueryData).toHaveBeenCalledWith(["getCurrentAuthUser"], envelope);
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
    expect(sessionStorage.getItem("nos_invite_token")).toBeNull();
  });
  it("an account that already exists is told to log in, and the log-in link keeps the token for the detour", async () => {
    valid();
    registerMutate.mockImplementation((_v, { onError }) => onError(Object.assign(new Error("HTTP 409"), { status: 409, data: { error: "An account with this email already exists" } })));
    render(<InvitePage />);
    await userEvent.type(screen.getByTestId("input-invite-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-create-invite-account"));
    expect(screen.getByTestId("alert-invite-error")).toHaveTextContent(/already exists/i);
    const login = screen.getByTestId("link-invite-login");
    expect(login).toHaveAttribute("href", "/login?next=/invite");
    await userEvent.click(login);
    expect(sessionStorage.getItem("nos_invite_token")).toBe(TOKEN);
  });
});
