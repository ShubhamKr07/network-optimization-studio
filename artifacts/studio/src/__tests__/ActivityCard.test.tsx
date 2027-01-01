import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

let state: { data?: unknown; isError?: boolean };
vi.mock("@workspace/api-client-react", () => ({ useGetCohortActivity: () => ({ refetch: vi.fn(), ...state }) }));
import { ActivityCard } from "@/pages/instructor/ActivityCard";

describe("ActivityCard", () => {
  it("titles the window, shows one row per lab with its counts, and says counts are students, never names", () => {
    state = { data: { windowDays: 7, joined: 12, labs: [
      { modelId: "p-median-us", active: 5, solved: 3, stuck: 1 },
      { modelId: "transport-coal", active: 0, solved: 0, stuck: 0 },
    ] } };
    render(<ActivityCard cohortId={7} />);
    expect(screen.getByRole("heading", { name: /last 7 days/i })).toBeInTheDocument();
    const row = screen.getByTestId("activity-row-p-median-us");
    expect(within(row).getByText("Chapter 3")).toBeInTheDocument();
    expect(row).toHaveTextContent(/5/); expect(row).toHaveTextContent(/3/); expect(row).toHaveTextContent(/1/);
    expect(screen.getByTestId("activity-note")).toHaveTextContent("Counts are students, never names.");
    expect(screen.getByTestId("activity-note")).toHaveTextContent("of 12");
  });
  it("says nothing has happened yet when every count is zero", () => {
    state = { data: { windowDays: 7, joined: 2, labs: [{ modelId: "p-median-us", active: 0, solved: 0, stuck: 0 }] } };
    render(<ActivityCard cohortId={7} />);
    expect(screen.getByTestId("activity-empty")).toHaveTextContent("No activity in the last 7 days.");
  });
  it("offers a retry when the load fails", () => {
    state = { isError: true };
    render(<ActivityCard cohortId={7} />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});
