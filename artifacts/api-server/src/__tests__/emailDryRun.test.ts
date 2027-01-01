import { describe, it, expect, afterEach, vi } from "vitest";
import { sendEmail } from "../lib/email.js";

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("sendEmail: EMAIL_DRY_RUN is a local-only switch", () => {
  it("with EMAIL_DRY_RUN=1 outside production it succeeds without a key and without calling Resend", async () => {
    const fetchSpy = vi.fn(); vi.stubGlobal("fetch", fetchSpy);
    vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("EMAIL_DRY_RUN", "1"); vi.stubEnv("NODE_ENV", "development");
    await expect(sendEmail("a@example.edu", "s", "<p>x</p>")).resolves.toBeUndefined();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("IN PRODUCTION the switch is ignored: no key still throws (it can never silence real mail)", async () => {
    vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("EMAIL_DRY_RUN", "1"); vi.stubEnv("NODE_ENV", "production");
    await expect(sendEmail("a@example.edu", "s", "<p>x</p>")).rejects.toThrow("RESEND_API_KEY is not set");
  });
  it("without the switch and without a key it throws, as before", async () => {
    vi.stubEnv("RESEND_API_KEY", ""); vi.stubEnv("EMAIL_DRY_RUN", ""); vi.stubEnv("NODE_ENV", "development");
    await expect(sendEmail("a@example.edu", "s", "<p>x</p>")).rejects.toThrow("RESEND_API_KEY is not set");
  });
});
