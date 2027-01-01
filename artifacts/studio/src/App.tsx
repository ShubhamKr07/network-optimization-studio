import type { ReactNode } from "react";
import { useEffect } from "react";
import { Switch, Route, Redirect, Router as WouterRouter, useLocation } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useGetCurrentAuthUser } from "@workspace/api-client-react";
import NotFound from "@/pages/not-found";
import { Landing } from "@/pages/Landing";
import { Workspace } from "@/pages/Workspace";
import { AdminDashboard } from "@/pages/admin/AdminDashboard";
import { InstructorPanel } from "@/pages/instructor/InstructorPanel";
import { LegalPage } from "@/pages/legal/LegalPage";
import { TERMS_OF_SERVICE, PRIVACY_NOTICE } from "@/pages/legal/legalText";
import { SignIn } from "@/pages/auth/SignIn";
import { ForgotPassword } from "@/pages/auth/ForgotPassword";
import { JoinPage } from "@/pages/auth/JoinPage";
import { InvitePage } from "@/pages/auth/InvitePage";
import { ResetPassword } from "@/pages/auth/ResetPassword";
import { AppShell } from "@/components/AppShell";
import { CHAPTERS } from "@/lib/chapters";
import { isChapterLocked } from "@/lib/chapterLock";
import { identifyUser, track } from "@/lib/analytics";
import { setErrorUser } from "@/lib/errorTracking";

const queryClient = new QueryClient();

// Deliberately ONE <Switch> with a fixed route set, not swapped between an
// "authed" and "unauthed" tree keyed on auth state. Route/Switch subscribe
// to the current location independently of their parent (Gate) — swapping
// which tree is mounted left a real window where the OLD tree's Switch
// reacted to a brand-new location (e.g. right after login/register/logout
// navigates) before Gate itself re-rendered with fresh auth data, matched
// against a route set that didn't have it, and hit that tree's own
// catch-all — landing on the wrong page (a hard 404 in the worst case).
// Every path is always a real Route here; only the per-route CONTENT
// branches on auth state, so any transitional render still resolves to a
// Redirect rather than a dead end.
export function Gate() {
  const { data, isLoading } = useGetCurrentAuthUser();
  const [location] = useLocation();
  const user = data?.user;

  // Both effects are declared unconditionally, before the isLoading early
  // return below — hooks must run in the same order on every render of this
  // component, and an early return placed before a hook call would make
  // these effects "appear" only once loading finishes, tripping React's
  // rules-of-hooks invariant.
  useEffect(() => {
    if (user?.id) { identifyUser(user.id); setErrorUser(user.id); }
  }, [user?.id]);

  useEffect(() => {
    track("$pageview");
  }, [location]);

  if (isLoading) {
    return <div className="min-h-screen flex items-center justify-center text-muted-foreground">Loading…</div>;
  }

  function authedOnly(children: ReactNode, heroTitle?: string, hero?: boolean) {
    return user ? <AppShell userEmail={user.email} isAdmin={user.role === "admin"} isStudent={user.role === "student"} isInstructor={user.role === "instructor"} heroTitle={heroTitle} hero={hero}>{children}</AppShell> : <Redirect to="/login" />;
  }

  return (
    <Switch>
      <Route path="/login">{user ? <Redirect to="/" /> : <SignIn initialMode="login" />}</Route>
      <Route path="/register">{user ? <Redirect to="/" /> : <SignIn initialMode="register" />}</Route>
      <Route path="/forgot-password">{user ? <Redirect to="/" /> : <ForgotPassword />}</Route>
      <Route path="/reset-password"><ResetPassword /></Route>
      {/* IPD1.10 — the class link and the emailed invitation are reachable signed in AND signed out: the page owns the signed-out branch. */}
      <Route path="/join/:code">{(params) => <JoinPage code={params.code} />}</Route>
      <Route path="/invite"><InvitePage /></Route>
      {/* WQF-B1 — public for every visitor, signed in or not, so the consent
          links work from the log-in form and from the home footer alike. */}
      <Route path="/terms"><LegalPage doc={TERMS_OF_SERVICE} /></Route>
      <Route path="/privacy"><LegalPage doc={PRIVACY_NOTICE} /></Route>
      {/* Signed-out "/" is the public cover sign-in page (CSI-1), not a redirect. */}
      <Route path="/">{user ? authedOnly(<Landing labsOff={user.labsOff ?? []} />, "Network Design Labs", true) : <SignIn initialMode="login" />}</Route>
      {CHAPTERS.map((c) => (
        <Route key={c.path} path={c.path}>
          {/* ch4-lock — a locked chapter's route STAYS registered (this file's
              own hard-won rule: every path must always resolve to a real
              Route, or a transitional render lands on the catch-all NotFound
              instead of a valid redirect). Only its CONTENT branches: an
              authed visitor is sent back to Landing, where the greyed
              "Locked" card is the explanation; an unauthed one still goes to
              /login first, so the lock never leaks that the route exists to
              a logged-out stranger. */}
          {isChapterLocked(c, user?.labsOff ?? [])
            ? user ? <Redirect to="/" /> : <Redirect to="/login" />
            : // Every chapter renders Workspace (Studio was retired in DU-1.1).
              // Workspace renders its own full header, so it is NOT wrapped
              // in AppShell (that would stack two headers).
              user
              ? <Workspace modelId={c.modelId} userEmail={user.email} />
              : <Redirect to="/login" />}
        </Route>
      ))}
      <Route path="/admin">{authedOnly(user?.role === "admin" ? <AdminDashboard /> : <NotFound />)}</Route>
      <Route path="/instructor">{authedOnly(user?.role === "instructor" ? <InstructorPanel /> : <NotFound />)}</Route>
      <Route>{authedOnly(<NotFound />)}</Route>
    </Switch>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
          <Gate />
        </WouterRouter>
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
