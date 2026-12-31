import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AdminRoadUsage } from "@workspace/api-client-react";

const roadHook = vi.fn();
const idle = { data: undefined, isError: false, isPlaceholderData: false, refetch: vi.fn() };
const P = { answered: 0, activeStudents: 0, studentsByModel: [], sessions: 0, sessionMedianMinutes: 0, sessionMedianQuestions: 0, ratings: 0, helped: 0, notHelpedByReason: [], reanswered: 0, reportsByReason: [], costUsd: 0, tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, gapTopics: [] };
const watbot = { ...idle, data: { days: [], matrix: [], period: P, prior: P, sessionsByWeek: [], monthToDate: { spendUsd: 0, capUsd: 50, month: "2026-11" } } };
vi.mock("@workspace/api-client-react", async (orig) => ({
  ...(await orig<typeof import("@workspace/api-client-react")>()),
  useGetAdminRoadUsage: (...a: unknown[]) => roadHook(...a),
  useGetAdminWatBotMetrics: () => watbot,
  useGetAdminWatBotFlagged: () => idle,
  useGetAdminFeedback: () => idle,
  useListModels: () => ({ data: [] }),
}));

import { RoadQuotaTab } from "@/components/admin/RoadQuotaTab";
import { AdminDashboard } from "@/pages/admin/AdminDashboard";

const z = { fetches: 0, pairs: 0, unroutable: 0, quota: 0, failed: 0, cooldown: 0, busy: 0 };
// Deliberately the PRE-RRT-3 shape (no Directions fields): doubles as the old-API tolerance fixture.
const usage = (o: Partial<AdminRoadUsage> = {}): AdminRoadUsage => ({
  dailyLimit: 500, reviewThreshold: 250,
  days: [{ date: "2026-11-09", requests: 30, ...z, fetches: 2, pairs: 80 }, { date: "2026-11-10", requests: 260, ...z, fetches: 3, pairs: 9, unroutable: 4, quota: 1 }],
  totals: { requests: 290, fetches: 5, pairs: 89, unroutable: 4, quota: 1, failed: 0, cooldown: 0, busy: 0, peakDayRequests: 260 },
  topStudents: [{ label: "Student 1", fetches: 3, requests: 200, pairs: 9, unroutable: 4 }, { label: "Student 2", fetches: 2, requests: 90, pairs: 80, unroutable: 0 }],
  ...o,
} as unknown as AdminRoadUsage);
const ok = (data: unknown) => ({ data, isError: false, isPlaceholderData: false, refetch: vi.fn() });
const wrap = (ui: React.ReactNode) => render(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);
const tab = () => wrap(<RoadQuotaTab from="2026-11-09" to="2026-11-10" includeAdmins={false} />);

beforeEach(() => { roadHook.mockReset(); roadHook.mockReturnValue(ok(usage())); });

describe("Road quota tab (ROAD-5)", () => {
  it("shows tiles from the response, the day table, top students, and attention entries for a 250+ day and a quota outcome", () => {
    tab();
    expect(screen.getByText("260 of 500")).toBeTruthy();
    expect(screen.getByText("review marker at 250")).toBeTruthy();
    const tiles = screen.getAllByText("260");
    expect(tiles.length).toBeGreaterThan(0); // peak day tile
    expect(screen.getByText("Quota 429s").nextElementSibling?.textContent).toBe("1");
    expect(screen.getByText("Unroutable pairs found").nextElementSibling?.textContent).toBe("4");
    const attention = screen.getByRole("group", { name: "Needs attention" });
    expect(within(attention).getByText(/1 day at 250\+ requests/)).toBeTruthy();
    expect(within(attention).getByText(/1 quota refusal from ORS/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Days" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "Cooldown" })).toBeTruthy();
    fireEvent.click(within(screen.getByTestId("card-rd3")).getByRole("button", { name: "Table" }));
    expect(screen.getByText("Student 1")).toBeTruthy();
    expect(screen.queryByText(/@|user/i)).toBeNull();
  });

  it("an empty range shows zeros and normal entries, not an error", () => {
    roadHook.mockReturnValue(ok(usage({
      days: [{ date: "2026-11-10", requests: 0, ...z }] as AdminRoadUsage["days"],
      totals: { requests: 0, fetches: 0, pairs: 0, unroutable: 0, quota: 0, failed: 0, cooldown: 0, busy: 0, peakDayRequests: 0 } as AdminRoadUsage["totals"], topStudents: [],
    })));
    tab();
    expect(screen.getByText("0 of 500")).toBeTruthy();
    expect(screen.getByText(/No day reached 250 requests/)).toBeTruthy();
    expect(screen.getByText(/No quota refusals/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("captions the unverified reset hour and Chicago days; shows a retry on error", () => {
    tab();
    expect(screen.getByText(/US Central calendar days \(approximate: ORS may reset its daily quota at a different hour\)/)).toBeTruthy();
    roadHook.mockReturnValue({ ...ok(undefined), isError: true });
    tab();
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  it("ROAD-6b: the Road quota tab hides the student-voice pane", () => {
    wrap(<AdminDashboard />);
    expect(screen.getByRole("complementary", { name: "What students said" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Road quota" }));
    expect(screen.queryByRole("complementary", { name: "What students said" })).toBeNull();
  });

  it("the dashboard issues no road query until the Road quota tab is selected, then passes the range and the admin switch", () => {
    wrap(<AdminDashboard />);
    expect(roadHook).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("checkbox", { name: /Include admin accounts/ }));
    expect(roadHook).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("tab", { name: "Road quota" }));
    expect(roadHook).toHaveBeenCalled();
    expect(roadHook.mock.calls[0]![0]).toMatchObject({ includeAdmins: true });
    expect(screen.getByRole("tab", { name: "Road quota" }).getAttribute("aria-selected")).toBe("true");
  });
});

describe("Road quota tab: Directions, route cache and worker (RRT-3)", () => {
  const dz = { directionsRequests: 0, directionsOk: 0, directionsNoRoute: 0, directionsQuota: 0, directionsFailed: 0 };
  const rrt = (o: Partial<AdminRoadUsage> = {}): AdminRoadUsage => {
    const b = usage();
    return {
      ...b, directionsDailyLimit: 2000,
      days: [{ ...b.days[0]!, ...dz }, { ...b.days[1]!, ...dz, directionsRequests: 1000, directionsOk: 990, directionsNoRoute: 6, directionsQuota: 3, directionsFailed: 1 }],
      totals: { ...b.totals, ...dz, directionsRequests: 1000, directionsOk: 990, directionsNoRoute: 6, directionsQuota: 3, directionsFailed: 1, peakDayDirectionsRequests: 1000 },
      routeCache: { rows: 4200, bytes: 900 * 1_048_576, budgetBytes: 1_073_741_824 }, queue: { pending: 12, parked: 2 },
      worker: { mode: "on", haltReason: null, nextAttemptAt: null }, ...o,
    };
  };

  it("shows the Directions tiles, outcomes, cache size, queue counts, and attention at 1,000 requests / quota / 80% of budget", () => {
    roadHook.mockReturnValue(ok(rrt()));
    tab();
    expect(screen.getByText("1,000 of 2,000")).toBeTruthy();
    expect(screen.getByText("Directions peak day").nextElementSibling?.textContent).toBe("1,000");
    expect(screen.getByText("Road shapes stored").nextElementSibling?.textContent).toBe("4,200");
    expect(screen.getByText("900 MB of 1 GB")).toBeTruthy();
    expect(screen.getByText("Lanes waiting").nextElementSibling?.textContent).toBe("12");
    expect(screen.getByText("2 parked after 5 tries")).toBeTruthy();
    expect(screen.getByTestId("card-rd4")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Directions outcomes" })).toBeTruthy();
    const attention = screen.getByRole("group", { name: "Needs attention" });
    expect(within(attention).getByText(/1 day at 1,000\+ Directions requests/)).toBeTruthy();
    expect(within(attention).getByText(/Road shapes at 88% of the storage budget/)).toBeTruthy();
    expect(within(attention).getByTestId("road-worker-line").textContent).toBe("Route worker: on");
  });

  it("a quota-only Directions range and a paused auth halt are surfaced", () => {
    const r = rrt();
    roadHook.mockReturnValue(ok(rrt({
      days: r.days.map((d) => ({ ...d, directionsRequests: 5 })), routeCache: { rows: 1, bytes: 1024, budgetBytes: 1_073_741_824 },
      worker: { mode: "verify", haltReason: "auth", nextAttemptAt: "2026-11-10T20:00:00.000Z" },
    })));
    tab();
    const attention = screen.getByRole("group", { name: "Needs attention" });
    expect(within(attention).getByText(/3 Directions quota refusals/)).toBeTruthy();
    expect(within(attention).queryByText(/storage budget/)).toBeNull();
    expect(within(attention).getByTestId("road-worker-line").textContent).toMatch(/verify.*halted: ORS rejected the API key, next attempt/);
  });

  it("an old API response without the new fields renders zeros, not NaN", () => {
    roadHook.mockReturnValue(ok(usage()));
    tab();
    expect(screen.getByText("0 of 0")).toBeTruthy();
    expect(screen.getByText("Road shapes stored").nextElementSibling?.textContent).toBe("0");
    expect(screen.getByTestId("road-worker-line").textContent).toBe("Route worker: no data");
    expect(document.body.textContent).not.toMatch(/NaN|undefined/);
  });
});
