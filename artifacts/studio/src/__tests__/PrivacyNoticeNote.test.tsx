import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { PrivacyNoticeNote, COHORT_PRIVACY_NOTICE } from "@/components/PrivacyNoticeNote";

describe("PrivacyNoticeNote", () => {
  it("renders the notice constant verbatim, and the constant says groups as small as 2 can be identifiable", () => {
    render(<PrivacyNoticeNote />);
    expect(screen.getByTestId("privacy-notice-cohort")).toHaveTextContent(COHORT_PRIVACY_NOTICE);
    expect(COHORT_PRIVACY_NOTICE).toMatch(/groups as small as 2/i);
  });
  it("links the full Privacy Notice in a new tab", () => {
    render(<PrivacyNoticeNote />);
    const a = screen.getByTestId("link-privacy-notice");
    expect(a.getAttribute("href")).toMatch(/\/privacy$/);
    expect(a).toHaveAttribute("target", "_blank");
    expect(a).toHaveAttribute("rel", "noopener noreferrer");
  });
});
