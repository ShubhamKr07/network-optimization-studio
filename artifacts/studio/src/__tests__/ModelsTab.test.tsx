import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { Chapter } from "@/lib/chapters";

const { CH } = vi.hoisted(() => ({
  CH: [
    { path: "/c-a", modelId: "fixture-a", chapter: "Chapter 90", title: "Lab A" },
    { path: "/c-b", modelId: "fixture-b", chapter: "Chapter 91", title: "Lab B" },
    { path: "/c-h", modelId: "fixture-hidden", chapter: "Chapter 92", title: "Hidden Lab", hiddenFromLanding: true },
    { path: "/c-s", modelId: "fixture-site", chapter: "Chapter 93", title: "Site Locked Lab", locked: true },
  ] as unknown as Chapter[],
}));
vi.mock("@/lib/chapters", () => ({ CHAPTERS: CH }));
const invalidate = vi.fn(); const setModels = vi.fn(); const setQueryData = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate, setQueryData }) }));
vi.mock("@workspace/api-client-react", () => ({
  useSetCohortModels: () => ({ mutate: setModels, isPending: false }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { ModelsTab } from "@/pages/instructor/ModelsTab";

const cohort = (modelsOff: string[] = []) => ({ id: 7, name: "Logistics 101", modelsOff }) as never;
beforeEach(() => vi.clearAllMocks());

describe("ModelsTab", () => {
  it("one switch per lab the instructor can control: hidden and site-locked chapters are not offered", () => {
    render(<ModelsTab cohort={cohort()} />);
    expect(screen.getByTestId("lab-switch-fixture-a")).toBeInTheDocument();
    expect(screen.getByTestId("lab-switch-fixture-b")).toBeInTheDocument();
    expect(screen.queryByTestId("lab-switch-fixture-hidden")).toBeNull();
    expect(screen.queryByTestId("lab-switch-fixture-site")).toBeNull();
  });
  it("a lab is ON (checked) unless it is in modelsOff, so a new lab starts on", () => {
    render(<ModelsTab cohort={cohort(["fixture-b"])} />);
    expect(screen.getByTestId("lab-switch-fixture-a")).toHaveAttribute("aria-checked", "true");
    expect(screen.getByTestId("lab-switch-fixture-b")).toHaveAttribute("aria-checked", "false");
  });
  it("turning a lab off sends the FULL new array", async () => {
    render(<ModelsTab cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(setModels).toHaveBeenCalledWith({ id: 7, data: { modelsOff: ["fixture-a"] } }, expect.anything());
  });
  it("turning a second lab off keeps the first; turning one back on removes only it", async () => {
    const { unmount } = render(<ModelsTab cohort={cohort(["fixture-b"])} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(setModels).toHaveBeenLastCalledWith({ id: 7, data: { modelsOff: ["fixture-b", "fixture-a"] } }, expect.anything());
    unmount();
    render(<ModelsTab cohort={cohort(["fixture-b", "fixture-a"])} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-b"));
    expect(setModels).toHaveBeenLastCalledWith({ id: 7, data: { modelsOff: ["fixture-a"] } }, expect.anything());
  });
  it("says saved scenarios are untouched and new labs start on", () => {
    render(<ModelsTab cohort={cohort()} />);
    expect(screen.getByTestId("text-models-note")).toHaveTextContent("Saved scenarios are untouched. New labs start on.");
  });
  it("a successful save refreshes the cohort list; a failure shows its sentence, never a raw message", async () => {
    setModels.mockImplementationOnce((_v, { onSuccess }) => onSuccess({}));
    render(<ModelsTab cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(setQueryData).toHaveBeenCalledWith(["cohorts"], expect.any(Function));
    setModels.mockImplementationOnce((_v, { onError }) => onError(Object.assign(new Error("HTTP 422 Unprocessable Entity"), { status: 422, data: { error: "Unknown lab: fixture-a." } })));
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    const alert = screen.getByTestId("alert-models-error");
    expect(alert).toHaveTextContent("Unknown lab: fixture-a.");
    expect(alert.textContent).not.toMatch(/HTTP/);
  });
});

describe("ModelsTab: IPD1.15", () => {
  it("a save writes the returned cohort into the list cache, so the switch cannot flicker back", async () => {
    const returned = { id: 7, name: "Logistics 101", modelsOff: ["fixture-a"] };
    setModels.mockImplementationOnce((_v, { onSuccess }) => onSuccess(returned));
    render(<ModelsTab cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("lab-switch-fixture-a"));
    expect(setQueryData).toHaveBeenCalledWith(["cohorts"], expect.any(Function));
    const updater = setQueryData.mock.calls[0]![1] as (old: unknown) => unknown;
    expect(updater({ items: [{ id: 6, modelsOff: [] }, { id: 7, modelsOff: [] }] })).toEqual({ items: [{ id: 6, modelsOff: [] }, returned] });
    expect(updater(undefined)).toBeUndefined();
  });
});
