import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
const keep = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({ useKeepCohort: () => ({ mutate: keep, isPending: false }), getListCohortsQueryKey: () => ["cohorts"] }));
import { ExpiryBanner } from "@/pages/instructor/ExpiryBanner";
beforeEach(() => { vi.clearAllMocks(); keep.mockReset(); });
describe("ExpiryBanner", () => {
  it("renders nothing without a deletion date", () => {
    render(<ExpiryBanner cohortId={4} deletesOn={null} />);
    expect(screen.queryByTestId("expiry-banner")).toBeNull();
  });
  it("a failed Keep shows a plain sentence, never the raw error", async () => {
    keep.mockImplementation((_v: unknown, o: { onError: (e: unknown) => void }) => o.onError(Object.assign(new Error("boom: raw"), { status: 500, data: {} })));
    render(<ExpiryBanner cohortId={4} deletesOn="2027-03-03T12:00:00.000Z" />);
    await userEvent.click(screen.getByTestId("button-keep-cohort"));
    expect(screen.getByRole("alert")).toHaveTextContent("Could not keep the cohort.");
    expect(screen.getByRole("alert")).not.toHaveTextContent("boom");
  });
  it("names the date and the reason, and Keep calls the mutation", async () => {
    render(<ExpiryBanner cohortId={4} deletesOn="2027-03-03T12:00:00.000Z" />);
    expect(screen.getByTestId("expiry-banner")).toHaveTextContent("This cohort will be deleted on March 3, 2027 because it has had no activity for 90 days");
    await userEvent.click(screen.getByTestId("button-keep-cohort"));
    expect(keep).toHaveBeenCalledWith({ id: 4 }, expect.anything());
  });
});
