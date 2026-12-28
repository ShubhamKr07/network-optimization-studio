import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { LocationSearchField } from "@/components/workspace/map/LocationSearchField";

vi.mock("@/lib/zipIndex", async (orig) => ({
  ...(await orig<typeof import("@/lib/zipIndex")>()),
  loadZipIndex: () => Promise.reject(new Error("chunk load failed")),
}));

describe("LocationSearchField when the ZIP index fails to load", () => {
  it("shows a short message instead of an unhandled rejection", async () => {
    render(<LocationSearchField enabled onSelect={() => {}} />);
    fireEvent.focus(screen.getByTestId("location-search-input"));
    await waitFor(() => expect(screen.getByTestId("location-search-zip-failed")).toHaveTextContent("use Pick on Map"));
  });
});
