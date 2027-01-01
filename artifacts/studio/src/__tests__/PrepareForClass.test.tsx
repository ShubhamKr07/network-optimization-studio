import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const invalidate = vi.fn(); const setQueryData = vi.fn(); const setLink = vi.fn(); const replaceLink = vi.fn();
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: invalidate, setQueryData }) }));
vi.mock("@workspace/api-client-react", () => ({
  useSetCohortLink: () => ({ mutate: setLink, isPending: false }),
  useReplaceCohortLink: () => ({ mutate: replaceLink, isPending: false }),
  getListCohortsQueryKey: () => ["cohorts"],
}));
import { PrepareForClass } from "@/pages/instructor/PrepareForClass";

const URL1 = "https://app.example.test/join/AbCdEfGhIjKlMnOpQrStUv";
const cohort = (o: object = {}) => ({ id: 7, name: "Logistics 101", linkUrl: URL1, linkOn: true, ...o }) as never;
beforeEach(() => vi.clearAllMocks());

describe("PrepareForClass", () => {
  it("lists the four preparation steps in order", () => {
    render(<PrepareForClass cohort={cohort()} />);
    const items = screen.getByTestId("prepare-steps").querySelectorAll("li");
    expect([...items].map((li) => li.textContent)).toEqual([
      "Create your cohort",
      "Share the class link or send invitations",
      "Check the Students tab",
      "Turn off the labs you are not teaching",
    ]);
  });
  it("shows the class link in a read-only field", () => {
    render(<PrepareForClass cohort={cohort()} />);
    const input = screen.getByTestId("input-class-link");
    expect(input).toHaveValue(URL1);
    expect(input).toHaveAttribute("readonly");
  });
  it("Copy writes the link to the clipboard and says so", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(navigator.clipboard, "writeText");
    render(<PrepareForClass cohort={cohort()} />);
    await user.click(screen.getByTestId("button-copy-link"));
    expect(spy).toHaveBeenCalledWith(URL1);
    expect(screen.getByTestId("text-copied")).toHaveTextContent("Copied");
  });
  it("Replace asks first, says the old link stops working, and only then replaces", async () => {
    render(<PrepareForClass cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("button-replace-link"));
    expect(screen.getByTestId("text-replace-warning")).toHaveTextContent("The old link stops working immediately.");
    expect(replaceLink).not.toHaveBeenCalled();
    await userEvent.click(screen.getByTestId("button-cancel-replace-link"));
    expect(replaceLink).not.toHaveBeenCalled();
    expect(screen.queryByTestId("text-replace-warning")).toBeNull();
    await userEvent.click(screen.getByTestId("button-replace-link"));
    await userEvent.click(screen.getByTestId("button-confirm-replace-link"));
    expect(replaceLink).toHaveBeenCalledWith({ id: 7 }, expect.anything());
  });
  it("the On/Off switch reflects linkOn and sends the opposite", async () => {
    render(<PrepareForClass cohort={cohort()} />);
    const sw = screen.getByTestId("switch-link-on");
    expect(sw).toHaveAttribute("role", "switch");
    expect(sw).toHaveAttribute("aria-checked", "true");
    await userEvent.click(sw);
    expect(setLink).toHaveBeenCalledWith({ id: 7, data: { on: false } }, expect.anything());
  });
  it("when the link is off it says students cannot join with it", () => {
    render(<PrepareForClass cohort={cohort({ linkOn: false })} />);
    expect(screen.getByTestId("switch-link-on")).toHaveAttribute("aria-checked", "false");
    expect(screen.getByTestId("text-link-off")).toHaveTextContent("The class link is off. Students cannot join with it.");
  });
  it("a successful change refreshes the cohort list; a failure shows its sentence", async () => {
    setLink.mockImplementationOnce((_v, { onSuccess }) => onSuccess({}));
    render(<PrepareForClass cohort={cohort()} />);
    await userEvent.click(screen.getByTestId("switch-link-on"));
    expect(setQueryData).toHaveBeenCalledWith(["cohorts"], expect.any(Function));
    setLink.mockImplementationOnce((_v, { onError }) => onError(Object.assign(new Error("x"), { status: 500, data: { error: "Could not save the link." } })));
    await userEvent.click(screen.getByTestId("switch-link-on"));
    expect(screen.getByTestId("alert-link-error")).toHaveTextContent("Could not save the link.");
  });
});

describe("PrepareForClass: IPD1.15", () => {
  it("a refused clipboard write says to select the link instead, and shows no Copied", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));
    render(<PrepareForClass cohort={cohort()} />);
    await user.click(screen.getByTestId("button-copy-link"));
    await waitFor(() => expect(screen.getByTestId("alert-link-error")).toHaveTextContent("Select the link to copy it."));
    expect(screen.queryByTestId("text-copied")).toBeNull();
  });
  it("Copied goes away after a few seconds", async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue(undefined);
    render(<PrepareForClass cohort={cohort()} />);
    await user.click(screen.getByTestId("button-copy-link"));
    expect(screen.getByTestId("text-copied")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByTestId("text-copied")).toBeNull(), { timeout: 5000 });
  });
});
