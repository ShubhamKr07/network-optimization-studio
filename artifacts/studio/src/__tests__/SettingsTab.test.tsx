import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

const mockPut = vi.fn();
const mockReset = vi.fn();
let listState: { data?: { items: unknown[] }; isError?: boolean; isLoading?: boolean } = {};
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({ invalidateQueries: vi.fn() }) }));
vi.mock("@workspace/api-client-react", () => ({
  useGetAdminSettings: () => ({ refetch: vi.fn(), ...listState }),
  usePutAdminSetting: () => ({ mutate: mockPut, isPending: false }),
  useResetAdminSetting: () => ({ mutate: mockReset, isPending: false }),
  getGetAdminSettingsQueryKey: () => ["adminSettings"],
}));

import { SettingsTab } from "@/pages/admin/SettingsTab";

const items = [
  { key: "watbot.monthlyCapUsd", label: "WatBot monthly cap (USD)", description: "d", kind: "number", value: 10, source: "default", default: 10, bounds: { min: 0, max: 500 }, updatedBy: null, updatedAt: null },
  { key: "watbot.studentDailyLimit", label: "Student daily limit", description: "d", kind: "number", value: 20, source: "db", default: 50, bounds: { min: 1, max: 500 }, updatedBy: "admin@example.edu", updatedAt: "2027-01-01T12:00:00.000Z" },
  { key: "emailCheck.universityDomains", label: "University domains", description: "d", kind: "domains", value: ["example.edu", "ucl.ac.uk"], source: "default", default: ["example.edu"], bounds: { min: 0, max: 5000 }, updatedBy: null, updatedAt: null },
];
beforeEach(() => { vi.clearAllMocks(); listState = { data: { items } }; });

describe("SettingsTab", () => {
  it("shows every row with its source, and the last change for a database value", () => {
    render(<SettingsTab />);
    expect(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).toHaveTextContent("Default");
    const db = screen.getByTestId("setting-row-watbot.studentDailyLimit");
    expect(db).toHaveTextContent("Set here");
    expect(db).toHaveTextContent("admin@example.edu");
  });
  it("Reset appears only for a database value and calls the reset mutation", async () => {
    render(<SettingsTab />);
    expect(within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).queryByRole("button", { name: /reset/i })).toBeNull();
    await userEvent.click(within(screen.getByTestId("setting-row-watbot.studentDailyLimit")).getByRole("button", { name: /reset/i }));
    expect(mockReset).toHaveBeenCalledWith({ key: "watbot.studentDailyLimit" }, expect.anything());
  });
  it("Save sends the number, and a domain list as one domain per line", async () => {
    render(<SettingsTab />);
    const num = within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).getByRole("spinbutton");
    await userEvent.clear(num); await userEvent.type(num, "25");
    await userEvent.click(within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).getByRole("button", { name: /save/i }));
    expect(mockPut).toHaveBeenCalledWith({ key: "watbot.monthlyCapUsd", data: { value: 25 } }, expect.anything());
    const box = within(screen.getByTestId("setting-row-emailCheck.universityDomains")).getByRole("textbox");
    expect(box).toHaveValue("example.edu\nucl.ac.uk");
    await userEvent.clear(box); await userEvent.type(box, "a.edu{enter}b.edu");
    await userEvent.click(within(screen.getByTestId("setting-row-emailCheck.universityDomains")).getByRole("button", { name: /save/i }));
    expect(mockPut).toHaveBeenLastCalledWith({ key: "emailCheck.universityDomains", data: { value: ["a.edu", "b.edu"] } }, expect.anything());
  });
  it("re-syncs the field when the server value changes (after Reset)", () => {
    const db = { ...items[1], value: 33 };
    listState = { data: { items: [db] } };
    const { rerender } = render(<SettingsTab />);
    const spin = () => within(screen.getByTestId("setting-row-watbot.studentDailyLimit")).getByRole("spinbutton");
    expect(spin()).toHaveValue(33);
    listState = { data: { items: [{ ...db, value: 50, source: "default", updatedBy: null, updatedAt: null }] } };
    rerender(<SettingsTab />);
    expect(spin()).toHaveValue(50);
  });
  it("shows a retry when the list fails to load", () => {
    listState = { isError: true };
    render(<SettingsTab />);
    expect(screen.getByRole("button", { name: /retry/i })).toBeInTheDocument();
  });
});

describe("SettingsTab: IPD1.15", () => {
  it("clearing a number field disables Save, so an empty box never goes out as 0", async () => {
    render(<SettingsTab />);
    const input = screen.getByLabelText("WatBot monthly cap (USD)");
    await userEvent.clear(input);
    const save = within(screen.getByTestId("setting-row-watbot.monthlyCapUsd")).getByRole("button", { name: "Save" });
    expect(save).toBeDisabled();
    await userEvent.click(save);
    expect(mockPut).not.toHaveBeenCalled();
  });
});
