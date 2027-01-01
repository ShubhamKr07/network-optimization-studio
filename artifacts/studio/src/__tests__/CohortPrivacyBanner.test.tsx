import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

let me: { data?: { user: unknown } };
vi.mock("@workspace/api-client-react", () => ({ useGetCurrentAuthUser: () => me }));
import { CohortPrivacyBanner } from "@/components/workspace/watbot/CohortPrivacyBanner";
import { COHORT_PRIVACY_NOTICE } from "@/components/PrivacyNoticeNote";

const member = (cohortId: number) => ({ data: { user: { id: "u1", email: "s@example.edu", role: "student", labsOff: [], cohort: { id: cohortId, name: "Logistics 101" } } } });
beforeEach(() => { localStorage.clear(); me = member(4); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("CohortPrivacyBanner", () => {
  it("renders nothing for a user with no cohort, and for a signed-out visitor", () => {
    me = { data: { user: { id: "u1", email: "s@example.edu", role: "student", labsOff: [], cohort: null } } };
    const { unmount } = render(<CohortPrivacyBanner />);
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    unmount();
    me = { data: { user: null } };
    render(<CohortPrivacyBanner />);
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
  });
  it("shows the notice to a class member on first open", () => {
    render(<CohortPrivacyBanner />);
    expect(screen.getByTestId("cohort-privacy-banner")).toHaveTextContent(COHORT_PRIVACY_NOTICE);
  });
  it("Dismiss hides it and remembers it for THIS cohort only", async () => {
    const { unmount } = render(<CohortPrivacyBanner />);
    await userEvent.click(screen.getByTestId("button-dismiss-cohort-notice"));
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    expect(localStorage.getItem("nos_cohort_notice_4")).not.toBeNull();
    unmount();
    const reopened = render(<CohortPrivacyBanner />);                 // reopened: remembered
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    reopened.unmount();
    me = member(5);                                                   // a different cohort: shown again
    render(<CohortPrivacyBanner />);
    expect(screen.getByTestId("cohort-privacy-banner")).toBeInTheDocument();
  });
  it("with storage that throws it shows every time, never throws, and still hides after Dismiss in this session", async () => {
    // Stub the global itself: on this Node the suite's localStorage is setup.ts's plain polyfill, which a Storage.prototype spy never reaches.
    const denied = () => { throw new Error("denied"); };
    vi.stubGlobal("localStorage", { getItem: denied, setItem: denied, removeItem: denied, clear: denied });
    const { unmount } = render(<CohortPrivacyBanner />);
    expect(screen.getByTestId("cohort-privacy-banner")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("button-dismiss-cohort-notice"));
    expect(screen.queryByTestId("cohort-privacy-banner")).toBeNull();
    unmount();
    render(<CohortPrivacyBanner />);                                  // a new open: shown again (it never fails closed)
    expect(screen.getByTestId("cohort-privacy-banner")).toBeInTheDocument();
  });
});
