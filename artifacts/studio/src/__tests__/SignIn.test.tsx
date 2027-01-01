import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockNavigate = vi.fn();
vi.mock("wouter", () => ({
  useLocation: () => ["/login", mockNavigate],
  // Forward props: the forgot-password test asserts on data-testid and href.
  Link: ({ children, href, ...rest }: { children: React.ReactNode; href?: string } & Record<string, unknown>) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const mockSetQueryData = vi.fn();
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ setQueryData: mockSetQueryData }),
}));

type MutationState = { isPending: boolean; isError: boolean; error?: unknown };
const mockLoginMutate = vi.fn();
const mockRegisterMutate = vi.fn();
const mockConfirmMutate = vi.fn();
const mockCheckMutate = vi.fn();
const mockConfirmReset = vi.fn();
const mockLoginReset = vi.fn();
const mockRegisterReset = vi.fn();
let loginState: MutationState = { isPending: false, isError: false };
let registerState: MutationState = { isPending: false, isError: false };
let confirmState: MutationState = { isPending: false, isError: false };
vi.mock("@workspace/api-client-react", () => ({
  useLoginUser: () => ({ mutate: mockLoginMutate, reset: mockLoginReset, ...loginState }),
  useRegisterUser: () => ({ mutate: mockRegisterMutate, reset: mockRegisterReset, ...registerState }),
  useConfirmRegistration: () => ({ mutate: mockConfirmMutate, reset: mockConfirmReset, ...confirmState }),
  useCheckInstructorEmail: () => ({ mutate: mockCheckMutate, reset: vi.fn(), isPending: false, isError: false }),
  getGetCurrentAuthUserQueryKey: () => ["getCurrentAuthUser"],
}));

import { SignIn } from "@/pages/auth/SignIn";

beforeEach(() => {
  vi.clearAllMocks();
  loginState = { isPending: false, isError: false };
  registerState = { isPending: false, isError: false };
  confirmState = { isPending: false, isError: false };
  window.history.replaceState(null, "", "/");
});

describe("SignIn, log-in mode", () => {
  it("offers a forgot-password link pointing at /forgot-password", () => {
    render(<SignIn initialMode="login" />);
    const link = screen.getByTestId("link-forgot-password");
    expect(link).toHaveAttribute("href", "/forgot-password");
  });

  it("starts with the terms box unticked and the button disabled", async () => {
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("checkbox-accept-terms")).not.toBeChecked();
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    expect(screen.getByTestId("button-login")).toBeDisabled();
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockLoginMutate).not.toHaveBeenCalled();
  });

  it("enables the button once the box is ticked, and disables it again when unticked", async () => {
    render(<SignIn initialMode="login" />);
    const box = screen.getByTestId("checkbox-accept-terms");
    await userEvent.click(box);
    expect(screen.getByTestId("button-login")).toBeEnabled();
    await userEvent.click(box);
    expect(screen.getByTestId("button-login")).toBeDisabled();
  });

  it("submits email, password and acceptTerms: true", async () => {
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockLoginMutate).toHaveBeenCalledWith(
      { data: { email: "student@example.com", password: "correcthorse", acceptTerms: true } },
      expect.anything(),
    );
    expect(mockRegisterMutate).not.toHaveBeenCalled();
  });

  it("labels the box with the exact consent sentence and links both documents in a new tab", () => {
    render(<SignIn initialMode="login" />);
    expect(document.querySelector("label[for='accept-terms']")).toHaveTextContent(
      "I agree to the Terms of Service (opens in a new tab) and the Privacy Notice (opens in a new tab) (FERPA, GDPR)",
    );
    for (const [id, path] of [["link-consent-terms", "/terms"], ["link-consent-privacy", "/privacy"]] as const) {
      const a = screen.getByTestId(id);
      expect(a).toHaveAttribute("href", path);
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("writes the auth-user cache synchronously and navigates home on success", async () => {
    const authEnvelope = { user: { id: "u1", email: "student@example.com", role: "student" } };
    mockLoginMutate.mockImplementation((_body, { onSuccess }) => onSuccess(authEnvelope));
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));

    // Writing the cache directly (not invalidate + refetch) is the fix for a real
    // production 404: navigating to "/" immediately used to race Gate()'s auth-gated
    // render against an async refetch (see artifacts/studio/CLAUDE.md).
    expect(mockSetQueryData).toHaveBeenCalledWith(["getCurrentAuthUser"], authEnvelope);
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });

  it("shows an error message when login fails", () => {
    loginState = { isPending: false, isError: true, error: { status: 401, data: { error: "Invalid email or password" } } };
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("alert-login-error")).toHaveTextContent(/invalid email or password/i);
  });

  // A dropped request must not read as a wrong password.
  it("says the server could not be reached when the request never arrived", () => {
    loginState = { isPending: false, isError: true, error: Object.assign(new Error("Failed to fetch"), { name: "NetworkError" }) };
    render(<SignIn initialMode="login" />);
    const alert = screen.getByTestId("alert-login-error");
    expect(alert).toHaveTextContent(/couldn't reach the server/i);
    expect(alert.textContent).not.toMatch(/invalid email or password/i);
  });

  // A gateway or proxy answering with no usable body must not leak "HTTP 502 …".
  it("falls back to a plain sentence when the failure carries no usable body", () => {
    loginState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 502 Bad Gateway: <html>"), { status: 502, data: "<html>bad gateway</html>" }) };
    render(<SignIn initialMode="login" />);
    const alert = screen.getByTestId("alert-login-error");
    expect(alert).toHaveTextContent("Could not log in. Please try again.");
    expect(alert.textContent).not.toMatch(/HTTP 502/);
  });

  it("shows the rate-limit sentence on 429, not a wrong-password message", () => {
    loginState = { isPending: false, isError: true, error: { status: 429, data: { error: "Too many login attempts, try again shortly" } } };
    render(<SignIn initialMode="login" />);
    const alert = screen.getByTestId("alert-login-error");
    expect(alert).toHaveTextContent("Too many login attempts, try again shortly");
    expect(alert.textContent).not.toMatch(/invalid email or password/i);
  });

  it("disables the submit button while pending", () => {
    loginState = { isPending: true, isError: false };
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("button-login")).toBeDisabled();
    expect(screen.getByTestId("button-login")).toHaveTextContent("Logging in…");
  });

  it("does not mount the global app footer", () => {
    render(<SignIn initialMode="login" />);
    expect(screen.queryByTestId("app-footer")).not.toBeInTheDocument();
  });

  it("tells the student their password changed when arriving from a reset", () => {
    window.history.replaceState(null, "", "/login?reset=done");
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("alert-password-changed")).toHaveTextContent("Your password was changed. Log in to continue.");
    window.history.replaceState(null, "", "/login");
  });

  it("shows no password notice on a plain visit", () => {
    window.history.replaceState(null, "", "/login");
    render(<SignIn initialMode="login" />);
    expect(screen.queryByTestId("alert-password-changed")).toBeNull();
  });
});

describe("SignIn, create-account mode", () => {
  it("starts in create mode for initialMode=register (/register)", () => {
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("mode-register")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("button-register")).toHaveTextContent("Create Account");
    expect(screen.queryByTestId("button-login")).toBeNull();
  });

  it("starts with the terms box unticked and the button disabled", async () => {
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("checkbox-accept-terms")).not.toBeChecked();
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    expect(screen.getByTestId("button-register")).toBeDisabled();
    await userEvent.click(screen.getByTestId("button-register"));
    expect(mockRegisterMutate).not.toHaveBeenCalled();
  });

  it("enables the button once the box is ticked, and disables it again when unticked", async () => {
    render(<SignIn initialMode="register" />);
    const box = screen.getByTestId("checkbox-accept-terms");
    await userEvent.click(box);
    expect(screen.getByTestId("button-register")).toBeEnabled();
    await userEvent.click(box);
    expect(screen.getByTestId("button-register")).toBeDisabled();
  });

  it("submits email, password and acceptTerms: true", async () => {
    render(<SignIn initialMode="register" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
    expect(mockRegisterMutate).toHaveBeenCalledWith(
      { data: { email: "student@example.com", password: "correcthorse", acceptTerms: true } },
      expect.anything(),
    );
    expect(mockLoginMutate).not.toHaveBeenCalled();
  });

  it("labels the box with the exact consent sentence and links both documents in a new tab", () => {
    render(<SignIn initialMode="register" />);
    expect(document.querySelector("label[for='accept-terms']")).toHaveTextContent(
      "I agree to the Terms of Service (opens in a new tab) and the Privacy Notice (opens in a new tab) (FERPA, GDPR)",
    );
    for (const [id, path] of [["link-consent-terms", "/terms"], ["link-consent-privacy", "/privacy"]] as const) {
      const a = screen.getByTestId(id);
      expect(a).toHaveAttribute("href", path);
      expect(a).toHaveAttribute("target", "_blank");
      expect(a).toHaveAttribute("rel", "noopener noreferrer");
    }
  });

  it("after register answers pending it shows the code step, and confirming writes the auth-user cache and goes home", async () => {
    mockRegisterMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    const authEnvelope = { user: { id: "u1", email: "student@example.com", role: "student" } };
    mockConfirmMutate.mockImplementation((_b, { onSuccess }) => onSuccess(authEnvelope));
    render(<SignIn initialMode="register" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
    expect(screen.getByTestId("code-step")).toBeInTheDocument();
    expect(mockSetQueryData).not.toHaveBeenCalled(); // no session until the code is confirmed
    await userEvent.type(screen.getByTestId("input-code"), "123456");
    await userEvent.click(screen.getByTestId("button-confirm-code"));
    expect(mockConfirmMutate).toHaveBeenCalledWith({ data: { email: "student@example.com", code: "123456" } }, expect.anything());
    expect(mockSetQueryData).toHaveBeenCalledWith(["getCurrentAuthUser"], authEnvelope);
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });

  it("a 503 email_unavailable from register stays on the form and shows a retry sentence, never a code step or a raw message", async () => {
    registerState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 503 Service Unavailable"), { status: 503, data: { error: "email_unavailable" } }) };
    render(<SignIn initialMode="register" />);
    expect(screen.queryByTestId("code-step")).toBeNull();
    const alert = screen.getByTestId("alert-register-error");
    expect(alert).toHaveTextContent("We could not send the code email right now. Please try again in a few minutes.");
    expect(alert.textContent).not.toMatch(/HTTP|503/);
  });

  it("choosing Instructor shows the name and faculty-page fields, runs the server check on the email, and blocks a stop with the server's sentence and a way back", async () => {
    mockCheckMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ result: "stop", message: "This is a personal address. Use the one your university gave you." }));
    render(<SignIn initialMode="register" />);
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    await userEvent.type(screen.getByTestId("input-email"), "sample.person@gmail.com");
    await userEvent.tab();
    expect(mockCheckMutate).toHaveBeenCalledWith({ data: { email: "sample.person@gmail.com" } }, expect.anything());
    expect(screen.getByTestId("alert-email-stop")).toHaveTextContent("This is a personal address. Use the one your university gave you.");
    expect(screen.getByTestId("button-register")).toBeDisabled();
    await userEvent.click(screen.getByTestId("button-continue-as-student"));
    expect(screen.queryByTestId("input-faculty-url")).toBeNull();
    expect(screen.getByTestId("signup-role-student")).toBeChecked();
  });

  it("an instructor sign-up sends wantsInstructor, names and the faculty URL", async () => {
    mockCheckMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ result: "pass" }));
    render(<SignIn initialMode="register" />);
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    await userEvent.type(screen.getByTestId("input-first-name"), "Ada");
    await userEvent.type(screen.getByTestId("input-last-name"), "Example");
    await userEvent.type(screen.getByTestId("input-email"), "ada@example.edu");
    await userEvent.tab();
    await userEvent.type(screen.getByTestId("input-faculty-url"), "https://faculty.example.edu/ada");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
    expect(mockRegisterMutate).toHaveBeenCalledWith(
      { data: { email: "ada@example.edu", password: "correcthorse", acceptTerms: true, wantsInstructor: true, firstName: "Ada", lastName: "Example", facultyUrl: "https://faculty.example.edu/ada" } },
      expect.anything());
  });

  it("shows an inline hint and blocks submit when password is under 8 characters", async () => {
    render(<SignIn initialMode="register" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "short");
    expect(screen.getByTestId("text-password-hint")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
    expect(mockRegisterMutate).not.toHaveBeenCalled();
  });

  it("shows a duplicate-email message on 409 without mentioning password match", () => {
    registerState = { isPending: false, isError: true, error: { status: 409, data: { error: "An account with this email already exists" } } };
    render(<SignIn initialMode="register" />);
    const alert = screen.getByTestId("alert-register-error");
    expect(alert).toHaveTextContent(/already exists/i);
    expect(alert.textContent).not.toMatch(/password/i);
  });

  it("shows a generic message for non-409 errors", () => {
    registerState = { isPending: false, isError: true, error: { status: 500 } };
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("alert-register-error")).toHaveTextContent(/could not create the account/i);
  });

  // 2026-11-02: a corporate gateway dropped the signup POST and the student was
  // told to "check your details" — which were fine.
  it("says the server could not be reached when the request never arrived", () => {
    registerState = { isPending: false, isError: true, error: Object.assign(new Error("Failed to fetch"), { name: "NetworkError" }) };
    render(<SignIn initialMode="register" />);
    const alert = screen.getByTestId("alert-register-error");
    expect(alert).toHaveTextContent(/couldn't reach the server/i);
    expect(alert.textContent).not.toMatch(/check your details/i);
  });

  it("shows the server's own sentence for a rejected request", () => {
    registerState = { isPending: false, isError: true, error: { status: 400, data: { error: "email and password (8-128 chars) are required" } } };
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("alert-register-error")).toHaveTextContent("email and password (8-128 chars) are required");
  });

  it("labels the pending button Creating account…", () => {
    registerState = { isPending: true, isError: false };
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("button-register")).toBeDisabled();
    expect(screen.getByTestId("button-register")).toHaveTextContent("Creating account…");
  });

  it("shows no reset notice in create mode", () => {
    window.history.replaceState(null, "", "/register?reset=done");
    render(<SignIn initialMode="register" />);
    expect(screen.queryByTestId("alert-password-changed")).toBeNull();
    window.history.replaceState(null, "", "/login");
  });
});

describe("SignIn, mode toggle and cover content", () => {
  it("names the toggle group for screen readers", () => {
    render(<SignIn initialMode="login" />);
    expect(screen.getByRole("group", { name: "Log in or create an account" })).toContainElement(screen.getByTestId("mode-login"));
  });

  it("locks both modes and both submits while either request is in flight", () => {
    registerState = { isPending: true, isError: false };
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("mode-login")).toBeDisabled();
    expect(screen.getByTestId("mode-register")).toBeDisabled();
    expect(screen.getByTestId("button-register")).toBeDisabled();
  });

  it("clears both requests' errors when the mode changes", async () => {
    loginState = { isPending: false, isError: true, error: { status: 401, data: { error: "Invalid email or password" } } };
    render(<SignIn initialMode="login" />);
    await userEvent.click(screen.getByTestId("mode-register"));
    expect(mockLoginReset).toHaveBeenCalledTimes(1);
    expect(mockRegisterReset).toHaveBeenCalledTimes(1);
  });

  it("toggles between log in and create account without a URL change, and back", async () => {
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("mode-login")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("mode-register")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByText(/New here\?/)).toBeInTheDocument();

    await userEvent.click(screen.getByTestId("mode-register"));
    expect(screen.getByTestId("mode-register")).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("mode-login")).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("button-register")).toHaveTextContent("Create Account");
    expect(screen.queryByTestId("link-forgot-password")).toBeNull();
    expect(screen.getByText(/Free for students and instructors using the book; any email works, no invite code needed\./)).toBeInTheDocument();
    expect(screen.getByTestId("input-password")).toHaveAttribute("autocomplete", "new-password");
    expect(mockNavigate).not.toHaveBeenCalled();

    await userEvent.click(screen.getByTestId("mode-login"));
    expect(screen.getByTestId("button-login")).toHaveTextContent("Log in");
    expect(screen.getByTestId("link-forgot-password")).toBeInTheDocument();
    expect(screen.getByTestId("input-password")).toHaveAttribute("autocomplete", "current-password");
  });

  it("keeps the typed email and ticked consent across a toggle", async () => {
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("mode-register"));
    expect(screen.getByTestId("input-email")).toHaveValue("student@example.com");
    expect(screen.getByTestId("button-register")).toBeEnabled();
  });

  it("renders one product name as the h1 and the strip as a labelled region", () => {
    render(<SignIn initialMode="login" />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Network Design Labs");
    expect(screen.getByTestId("cover-strip")).toHaveAttribute("aria-label", "Sign in or create an account");
    expect(screen.queryByText(/Optimization Studio/)).toBeNull();
    expect(screen.queryByText(/By Prof/)).toBeNull();
    expect(screen.queryByText(/Chapter \d/)).toBeNull();
  });

  it("opens the book, LinkedIn, Terms and Privacy links in a new tab and announces it", () => {
    render(<SignIn initialMode="login" />);
    const book = screen.getByTestId("link-book");
    expect(book).toHaveAttribute("href", "https://www.amazon.com/dp/B078PNRZJB");
    const linkedin = screen.getByTestId("link-linkedin");
    expect(linkedin).toHaveAttribute("href", "https://www.linkedin.com/in/michael-watson-07600a1/");
    expect(linkedin).toHaveAttribute("aria-label", "Michael Watson on LinkedIn (opens in a new tab)");
    for (const a of [book, linkedin, screen.getByTestId("link-consent-terms"), screen.getByTestId("link-consent-privacy")]) {
      expect(a).toHaveAttribute("target", "_blank");
      expect(a.getAttribute("rel")).toContain("noopener");
    }
    for (const a of [book, screen.getByTestId("link-consent-terms"), screen.getByTestId("link-consent-privacy")]) {
      expect(within(a).getByText("(opens in a new tab)")).toBeInTheDocument();
    }
    expect(screen.getByTestId("link-watson-email")).toHaveAttribute("href", "mailto:michael.watson@northwestern.edu");
  });

  it("offers Michael Watson's contact above the footer and the developer contact in it", () => {
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("cover-offered-by")).toHaveTextContent("Offered byMichael Watson");
    const help = screen.getByTestId("cover-help");
    expect(help).toHaveTextContent("Trouble signing in? Contact the developer");
    expect(within(help).getByRole("link")).toHaveAttribute("href", "mailto:shubham.shubham4995@gmail.com");
  });

  // L6: light only. jsdom loads no stylesheet, so the structural guarantee is what
  // we can assert here (the computed colours are covered in the real-browser spec):
  // nothing inside the shell uses a theme-token class or a shadcn control.
  it("stays light-only: no theme-token classes or shadcn controls inside the shell, even under html.dark", () => {
    document.documentElement.classList.add("dark");
    try {
      render(<SignIn initialMode="register" />);
      const shell = screen.getByTestId("cover-shell");
      const themed = /\b(?:bg|text|border|ring)-(?:background|foreground|card|primary|secondary|muted|destructive|input|ring|accent)\b/;
      const offenders = [shell, ...Array.from(shell.querySelectorAll("*"))].filter((el) => themed.test(el.getAttribute("class") ?? ""));
      expect(offenders).toEqual([]);
      expect(shell.querySelector("[role='checkbox'], [data-state]")).toBeNull();
    } finally {
      document.documentElement.classList.remove("dark");
    }
  });
});

describe("SignIn: class link and invite hand-offs (IPD1.10)", () => {
  async function fillAndRegister() {
    await userEvent.type(screen.getByTestId("input-email"), "student@example.edu");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
  }
  it("with ?join=abc the register body carries joinLinkCode and the cohort notice is shown", async () => {
    window.history.replaceState(null, "", "/register?join=abc");
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("privacy-notice-cohort")).toBeInTheDocument();
    await fillAndRegister();
    expect(mockRegisterMutate).toHaveBeenCalledWith({ data: { email: "student@example.edu", password: "correcthorse", acceptTerms: true, joinLinkCode: "abc" } }, expect.anything());
  });
  it("without ?join the body has no joinLinkCode and there is no cohort notice", async () => {
    render(<SignIn initialMode="register" />);
    expect(screen.queryByTestId("privacy-notice-cohort")).toBeNull();
    await fillAndRegister();
    const body = mockRegisterMutate.mock.calls[0]![0].data;
    expect(body).toEqual({ email: "student@example.edu", password: "correcthorse", acceptTerms: true });
    expect("joinLinkCode" in body).toBe(false);
  });
  it.each(["/join/abc", "/invite"])("a successful LOGIN with ?next=%s navigates there", async (next) => {
    window.history.replaceState(null, "", `/login?next=${next}`);
    mockLoginMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ user: { id: "u1", email: "s@example.edu", role: "student" } }));
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "s@example.edu");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockNavigate).toHaveBeenCalledWith(next, { replace: true });
  });
  it.each(["https://evil.example", "//evil.example", "/admin", "/join/a/../../admin", "/join/", "/invite/extra", "javascript:alert(1)"])("a ?next=%s is ignored: login goes to /", async (next) => {
    window.history.replaceState(null, "", `/login?next=${encodeURIComponent(next)}`);
    mockLoginMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ user: { id: "u1", email: "s@example.edu", role: "student" } }));
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "s@example.edu");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockNavigate).toHaveBeenCalledWith("/", { replace: true });
  });
  it("a confirm answered 409 join_unavailable says the link is gone and that no account was made", async () => {
    window.history.replaceState(null, "", "/register?join=abc");
    mockRegisterMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ pending: true }));
    confirmState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 409"), { status: 409, data: { error: "join_unavailable" } }) };
    render(<SignIn initialMode="register" />);
    await fillAndRegister();
    const alert = await screen.findByTestId("alert-code-error");
    expect(alert).toHaveTextContent("This class link is no longer available, so your account was not created. Ask your instructor for a new link.");
    expect(alert.textContent).not.toMatch(/join_unavailable|HTTP/);
  });
});

describe("SignIn: IPD1.15 review fixes", () => {
  async function toCodeStep() {
    mockRegisterMutate.mockImplementationOnce((_b, { onSuccess }) => onSuccess({ pending: true }));
    render(<SignIn initialMode="register" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-register"));
  }

  it("register from a class link that is no longer active (404) says so instead of 'Not found'", () => {
    window.history.replaceState(null, "", "/register?join=abc");
    registerState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 404"), { status: 404, data: { error: "Not found" } }) };
    render(<SignIn initialMode="register" />);
    expect(screen.getByTestId("alert-register-error")).toHaveTextContent("This class link is not active.");
  });

  it("a terms_required 403 at login shows a sentence, never the code", () => {
    loginState = { isPending: false, isError: true, error: Object.assign(new Error("HTTP 403"), { status: 403, data: { error: "terms_required" } }) };
    render(<SignIn initialMode="login" />);
    expect(screen.getByTestId("alert-login-error").textContent).not.toMatch(/terms_required/);
  });

  it("after login from /register?join=<code> it goes to /join/<code>", async () => {
    window.history.replaceState(null, "", "/register?join=abc");
    mockLoginMutate.mockImplementation((_b, { onSuccess }) => onSuccess({ user: { id: "u1" } }));
    render(<SignIn initialMode="login" />);
    await userEvent.type(screen.getByTestId("input-email"), "student@example.com");
    await userEvent.type(screen.getByTestId("input-password"), "correcthorse");
    await userEvent.click(screen.getByTestId("checkbox-accept-terms"));
    await userEvent.click(screen.getByTestId("button-login"));
    expect(mockNavigate).toHaveBeenCalledWith("/join/abc", { replace: true });
  });

  it("the resend wait clears itself: the button comes back and the wait text goes", async () => {
    await toCodeStep();
    mockRegisterMutate.mockImplementationOnce((_b, { onError }) => onError({ status: 429, data: { error: "Too many", retryAfterSec: 1 } }));
    await userEvent.click(screen.getByTestId("button-resend-code"));
    expect(screen.getByTestId("button-resend-code")).toBeDisabled();
    expect(screen.getByTestId("text-resend-wait")).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId("button-resend-code")).toBeEnabled(), { timeout: 3000 });
    expect(screen.queryByTestId("text-resend-wait")).toBeNull();
  });

  it("a failed resend with no retryAfter shows an error line", async () => {
    await toCodeStep();
    mockRegisterMutate.mockImplementationOnce((_b, { onError }) => onError({ status: 503, data: { error: "email_unavailable" } }));
    await userEvent.click(screen.getByTestId("button-resend-code"));
    const line = screen.getByTestId("alert-resend-error");
    expect(line).toHaveTextContent("We could not send the code email right now");
    expect(line.textContent).not.toMatch(/email_unavailable/);
  });

  it("a successful resend shows a status line and clears the old confirm error", async () => {
    await toCodeStep();
    mockRegisterMutate.mockImplementationOnce((_b, { onSuccess }) => onSuccess({ pending: true }));
    await userEvent.click(screen.getByTestId("button-resend-code"));
    expect(screen.getByTestId("text-resend-sent")).toBeInTheDocument();
    expect(mockConfirmReset).toHaveBeenCalled();
  });

  it("the code box has focus, and Use a Different Email goes back to the form", async () => {
    await toCodeStep();
    expect(screen.getByTestId("input-code")).toHaveFocus();
    await userEvent.click(screen.getByTestId("button-use-different-email"));
    expect(screen.getByTestId("input-email")).toBeInTheDocument();
    expect(screen.queryByTestId("code-step")).toBeNull();
  });

  it("an email-check failure fails open: no stop, no message", async () => {
    mockCheckMutate.mockImplementation((_b, { onError }) => onError(new Error("boom")));
    render(<SignIn initialMode="register" />);
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    await userEvent.type(screen.getByTestId("input-email"), "ada@example.edu");
    await userEvent.tab();
    expect(mockCheckMutate).toHaveBeenCalled();
    expect(screen.queryByTestId("alert-email-stop")).toBeNull();
  });

  it("a check reply for an address that is no longer in the field is ignored", async () => {
    let reply: ((v: { result: string; message: string }) => void) | undefined;
    mockCheckMutate.mockImplementation((_b, { onSuccess }) => { reply = onSuccess; });
    render(<SignIn initialMode="register" />);
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    await userEvent.type(screen.getByTestId("input-email"), "old@gmail.com");
    await userEvent.tab();
    await userEvent.type(screen.getByTestId("input-email"), "x");
    act(() => reply?.({ result: "stop", message: "Personal address." }));
    expect(screen.queryByTestId("alert-email-stop")).toBeNull();
  });

  it("choosing Instructor after the email is typed runs the check", async () => {
    render(<SignIn initialMode="register" />);
    await userEvent.type(screen.getByTestId("input-email"), "sample.person@gmail.com");
    expect(mockCheckMutate).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("signup-role-instructor"));
    expect(mockCheckMutate).toHaveBeenCalledWith({ data: { email: "sample.person@gmail.com" } }, expect.anything());
  });
});
