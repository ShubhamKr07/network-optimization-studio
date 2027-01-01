import { describe, it, expect, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { memoryLocation } from "wouter/memory-location";
import * as analytics from "@/lib/analytics";

// Real wouter, real react-query — this bug (a real production 404 after
// login/register/logout) was a routing/timing issue that a fully-mocked
// router could never reproduce or guard against. Page components are
// stubbed so this test is purely about routing, not their internals.
vi.mock("@/pages/auth/SignIn", () => ({ SignIn: ({ initialMode }: { initialMode: string }) => <div>SignInPage:{initialMode}</div> }));
vi.mock("@/pages/auth/ResetPassword", () => ({ ResetPassword: () => <div>ResetPasswordPage</div> }));
vi.mock("@/pages/auth/ForgotPassword", () => ({ ForgotPassword: () => <div>ForgotPasswordPage</div> }));
vi.mock("@/pages/legal/LegalPage", () => ({ LegalPage: ({ doc }: { doc: { slug: string } }) => <div>LegalPage:{doc.slug}</div> }));
vi.mock("@/pages/auth/JoinPage", () => ({ JoinPage: ({ code }: { code: string }) => <div>JoinPage:{code}</div> }));
vi.mock("@/pages/auth/InvitePage", () => ({ InvitePage: () => <div>InvitePage</div> }));
vi.mock("@/pages/Landing", () => ({ Landing: ({ labsOff }: { labsOff?: string[] }) => <div data-testid="landing-stub" data-labs-off={(labsOff ?? []).join(",")}>LandingPage</div> }));
vi.mock("@/pages/instructor/InstructorPanel", () => ({ InstructorPanel: () => <div>InstructorPanelPage</div> }));
vi.mock("@/pages/Workspace", () => ({ Workspace: () => <div>WorkspacePage</div> }));
vi.mock("@/components/AppShell", () => ({
  AppShell: ({ children, heroTitle, isInstructor, isStudent }: { children: React.ReactNode; heroTitle?: string; isInstructor?: boolean; isStudent?: boolean }) => (
    <div data-testid="app-shell" data-instructor={String(!!isInstructor)} data-student={String(!!isStudent)}>
      {heroTitle ? <div>{heroTitle}</div> : <div>fallback-wordmark</div>}
      {children}
    </div>
  ),
}));

const mockUseGetCurrentAuthUser = vi.fn();
vi.mock("@workspace/api-client-react", () => ({
  useGetCurrentAuthUser: () => mockUseGetCurrentAuthUser(),
}));

import { Gate } from "@/App";

function renderAt(path: string, user: { email: string; id?: string; role?: string; labsOff?: string[] } | null) {
  mockUseGetCurrentAuthUser.mockReturnValue({ data: { user }, isLoading: false });
  const { hook, history } = memoryLocation({ path, record: true });
  const queryClient = new QueryClient();
  return {
    history,
    ...render(
      <QueryClientProvider client={queryClient}>
        <Router hook={hook}>
          <Gate />
        </Router>
      </QueryClientProvider>,
    ),
  };
}

describe("Gate routing — a fixed route set (no swapped auth/unauth trees)", () => {
  // This is the actual production bug: AuthedRouter/UnauthedRouter used to
  // be two separate <Switch> trees swapped based on auth state. Each one's
  // own catch-all fired independently the instant location changed, even
  // before Gate itself re-rendered with fresh auth data — landing on a
  // route the OTHER tree owned, which fell through to a hard NotFound.
  it("renders the cover sign-in page at / while unauthenticated, in log-in mode, with no redirect (CSI-1)", () => {
    const { history } = renderAt("/", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
    expect(screen.queryByText("LandingPage")).not.toBeInTheDocument();
    expect(history).toEqual(["/"]);
  });

  it("never shows NotFound at /login while authenticated (redirects to / instead)", () => {
    renderAt("/login", { email: "student@example.com" });
    expect(screen.getByText("LandingPage")).toBeInTheDocument();
    expect(screen.queryByText("SignInPage:login")).not.toBeInTheDocument();
  });

  it("never shows NotFound at /register while authenticated (redirects to / instead)", () => {
    renderAt("/register", { email: "student@example.com" });
    expect(screen.getByText("LandingPage")).toBeInTheDocument();
    expect(screen.queryByText("SignInPage:register")).not.toBeInTheDocument();
  });

  it("lets a logged-in visitor reach /reset-password (live session must not waste the emailed token)", () => {
    renderAt("/reset-password", { email: "student@example.com" });
    expect(screen.getByText("ResetPasswordPage")).toBeInTheDocument();
  });

  it("still redirects a logged-in visitor away from /forgot-password", () => {
    renderAt("/forgot-password", { email: "student@example.com" });
    expect(screen.getByText("LandingPage")).toBeInTheDocument();
    expect(screen.queryByText("ForgotPasswordPage")).not.toBeInTheDocument();
  });

  it("shows the log-in mode at /login when unauthenticated", () => {
    renderAt("/login", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
  });

  it("shows the create-account mode at /register when unauthenticated", () => {
    renderAt("/register", null);
    expect(screen.getByText("SignInPage:register")).toBeInTheDocument();
  });

  it("shows Landing at / when authenticated, inside AppShell", () => {
    renderAt("/", { email: "student@example.com" });
    expect(screen.getByTestId("app-shell")).toBeInTheDocument();
    expect(screen.getByText("LandingPage")).toBeInTheDocument();
  });

  it("redirects an unknown path to /login when unauthenticated (not a bare 404)", () => {
    renderAt("/some-unknown-path", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
  });
});

describe("Gate routing — A0.2 pilot flip: /chapter-3 renders Workspace, not Studio", () => {
  it("shows Workspace (not Studio) at /chapter-3 when authenticated", () => {
    renderAt("/chapter-3", { email: "student@example.com" });
    expect(screen.getByText("WorkspacePage")).toBeInTheDocument();
  });

  it("does NOT wrap Workspace in AppShell (Workspace renders its own self-contained header — avoids the double-header risk flagged by A0.1's review)", () => {
    renderAt("/chapter-3", { email: "student@example.com" });
    expect(screen.queryByTestId("app-shell")).not.toBeInTheDocument();
  });

  it("redirects to /login at /chapter-3 when unauthenticated, same as every other chapter route", () => {
    renderAt("/chapter-3", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
    expect(screen.queryByText("WorkspacePage")).not.toBeInTheDocument();
  });

  // DU-1.1: Studio.tsx is deleted; every chapter route renders Workspace.
});

describe("Gate routing — band hero title", () => {
  it("passes heroTitle=\"Network Design Labs\" to AppShell at /", () => {
    renderAt("/", { email: "student@example.com" });
    expect(screen.getByText("Network Design Labs")).toBeInTheDocument();
    expect(screen.queryByText("fallback-wordmark")).not.toBeInTheDocument();
  });

  it("renders the small wordmark fallback, not the large green hero title, at an unknown authenticated path (NotFound)", () => {
    renderAt("/some-unknown-path", { email: "student@example.com" });
    expect(screen.getByText("fallback-wordmark")).toBeInTheDocument();
    expect(screen.queryByText("Network Design Labs")).not.toBeInTheDocument();
  });
});

describe("Gate routing — A5.1/A5.2/A5.3 fast-follow flips: every chapter route renders Workspace, not Studio", () => {
  it.each(["/chapter-5/transport", "/chapter-5/brazil", "/chapter-10/gold-refinery"])(
    "shows Workspace (not Studio) at %s when authenticated",
    (path) => {
      renderAt(path, { email: "student@example.com" });
      expect(screen.getByText("WorkspacePage")).toBeInTheDocument();
    },
  );

  it.each(["/chapter-5/transport", "/chapter-5/brazil", "/chapter-10/gold-refinery"])(
    "does NOT wrap Workspace in AppShell at %s",
    (path) => {
      renderAt(path, { email: "student@example.com" });
      expect(screen.queryByTestId("app-shell")).not.toBeInTheDocument();
    },
  );

  it.each(["/chapter-5/transport", "/chapter-5/brazil", "/chapter-10/gold-refinery"])(
    "redirects to /login at %s when unauthenticated",
    (path) => {
      renderAt(path, null);
      expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
      expect(screen.queryByText("WorkspacePage")).not.toBeInTheDocument();
    },
  );
});

describe("Gate — analytics (POSTHOG-4): identify on auth, $pageview on nav", () => {
  it("identifies the user by id when authenticated", async () => {
    vi.spyOn(analytics, "identifyUser");
    renderAt("/", { email: "student@example.com", id: "u1" });
    await waitFor(() => expect(analytics.identifyUser).toHaveBeenCalledWith("u1"));
  });

  it("does not identify when unauthenticated (no user id)", async () => {
    const identifySpy = vi.spyOn(analytics, "identifyUser");
    renderAt("/login", null);
    expect(identifySpy).not.toHaveBeenCalled();
  });

  it("fires a $pageview on every render (including navigation)", async () => {
    const trackSpy = vi.spyOn(analytics, "track");
    renderAt("/", { email: "student@example.com", id: "u1" });
    await waitFor(() => expect(trackSpy).toHaveBeenCalledWith("$pageview"));
  });
});

describe("DU-1.1 — Studio page is gone", () => {
  it("no studio source file imports pages/Studio or uses Arcadia/studio-lab/scn-theme styling", async () => {
    const { readFileSync, readdirSync, statSync, existsSync } = await import("node:fs");
    const { resolve, join } = await import("node:path");
    const root = resolve(__dirname, "..");
    expect(existsSync(resolve(root, "pages/Studio.tsx"))).toBe(false);
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const e of readdirSync(dir)) {
        if (e === "__tests__") continue;
        const full = join(dir, e);
        if (statSync(full).isDirectory()) walk(full);
        else if (/\.(tsx?|css)$/.test(e)) {
          const src = readFileSync(full, "utf8");
          if (/pages\/Studio|--arc-|\.arc-|studio-lab|scn-theme/.test(src)) hits.push(full);
        }
      }
    };
    walk(root);
    expect(hits).toEqual([]);
  });
});

describe("Gate routing — WQF-B public legal pages", () => {
  for (const [path, slug] of [["/terms", "terms"], ["/privacy", "privacy"]] as const) {
    it(`shows ${path} when unauthenticated`, () => {
      renderAt(path, null);
      expect(screen.getByText(`LegalPage:${slug}`)).toBeInTheDocument();
    });
    it(`shows ${path} when authenticated (no redirect away)`, () => {
      renderAt(path, { id: "u1", email: "s@example.test" });
      expect(screen.getByText(`LegalPage:${slug}`)).toBeInTheDocument();
    });
  }
});

describe("Gate routing: /instructor (IPD1.9)", () => {
  it("renders the panel for an instructor, inside AppShell", () => {
    renderAt("/instructor", { email: "teacher@example.edu", role: "instructor" });
    expect(screen.getByText("InstructorPanelPage")).toBeInTheDocument();
    expect(screen.getByTestId("app-shell")).toBeInTheDocument();
  });
  it.each(["student", "admin"])("a %s gets NotFound, never the panel (admins do not get it)", (role) => {
    renderAt("/instructor", { email: "x@example.edu", role });
    expect(screen.queryByText("InstructorPanelPage")).not.toBeInTheDocument();
    expect(screen.getByText("fallback-wordmark")).toBeInTheDocument();           // NotFound renders under the small wordmark, as in the existing unknown-path case
  });
  it("a signed-out visitor is redirected to /login", () => {
    const { history } = renderAt("/instructor", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
    expect(screen.queryByText("InstructorPanelPage")).not.toBeInTheDocument();
    expect(history.at(-1)).toBe("/login");
  });
});

describe("Gate wiring: AppShell role props (IPD1.9)", () => {
  it("passes isInstructor for an instructor and isStudent for a student", () => {
    const a = renderAt("/", { email: "t@example.edu", role: "instructor" });
    expect(screen.getByTestId("app-shell")).toHaveAttribute("data-instructor", "true");
    a.unmount();
    renderAt("/", { email: "s@example.edu", role: "student" });
    expect(screen.getByTestId("app-shell")).toHaveAttribute("data-student", "true");
    expect(screen.getByTestId("app-shell")).toHaveAttribute("data-instructor", "false");
  });
});

describe("Gate routing: /join/:code and /invite are reachable signed in AND signed out (IPD1.10)", () => {
  it.each([[null], [{ email: "s@example.edu", role: "student" }]])("/join/abc renders the join page with its code, with no redirect (user %j)", (user) => {
    const { history } = renderAt("/join/abc", user);
    expect(screen.getByText("JoinPage:abc")).toBeInTheDocument();
    expect(screen.queryByText("SignInPage:login")).not.toBeInTheDocument();
    expect(history).not.toContain("/login");
  });
  it.each([[null], [{ email: "s@example.edu", role: "student" }]])("/invite renders the invite page with no redirect (user %j)", (user) => {
    const { history } = renderAt("/invite", user);
    expect(screen.getByText("InvitePage")).toBeInTheDocument();
    expect(history).not.toContain("/login");
  });
});

describe("Gate routing: a lab the instructor turned off (IPD1.11)", () => {
  it("sends a student home from the chapter route, like a site-locked chapter", () => {
    const { history } = renderAt("/chapter-3", { email: "s@example.edu", role: "student", labsOff: ["p-median-us"] });
    expect(screen.getByText("LandingPage")).toBeInTheDocument();
    expect(screen.queryByText("WorkspacePage")).not.toBeInTheDocument();
    expect(history.at(-1)).toBe("/");
  });
  it("another lab in labsOff does not affect this chapter", () => {
    renderAt("/chapter-3", { email: "s@example.edu", role: "student", labsOff: ["max-coverage-us"] });
    expect(screen.getByText("WorkspacePage")).toBeInTheDocument();
  });
  it("a user with no labsOff field at all (an older payload) still reaches the chapter", () => {
    renderAt("/chapter-3", { email: "s@example.edu", role: "student" });
    expect(screen.getByText("WorkspacePage")).toBeInTheDocument();
  });
  it("a signed-out visitor still goes to /login first (the lock never reveals that the route exists)", () => {
    renderAt("/chapter-3", null);
    expect(screen.getByText("SignInPage:login")).toBeInTheDocument();
  });
});

describe("Gate passes labsOff to Landing (IPD1.11)", () => {
  it("hands the user's labsOff to the Landing page", () => {
    renderAt("/", { email: "s@example.edu", role: "student", labsOff: ["p-median-us"] });
    expect(screen.getByTestId("landing-stub")).toHaveAttribute("data-labs-off", "p-median-us");
  });
});
