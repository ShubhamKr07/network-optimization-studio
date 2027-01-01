import { describe, it, expect } from "vitest";
import { memberStatus } from "../services/cohortJoin.js";

const now = new Date("2027-02-01T12:00:00Z");
const d = (s: string) => new Date(s);
describe("memberStatus (spec §2.1: derived, never stored)", () => {
  it.each([
    [{ leftAt: d("2027-01-30T00:00:00Z"), joinedAt: d("2027-01-10T00:00:00Z"), inviteEndsAt: null, inviteSentAt: null }, "left"],
    [{ leftAt: null, joinedAt: d("2027-01-10T00:00:00Z"), inviteEndsAt: d("2027-01-01T00:00:00Z"), inviteSentAt: d("2026-12-20T00:00:00Z") }, "joined"],
    [{ leftAt: null, joinedAt: null, inviteEndsAt: d("2027-01-31T00:00:00Z"), inviteSentAt: d("2027-01-17T00:00:00Z") }, "link_ended"],
    [{ leftAt: null, joinedAt: null, inviteEndsAt: d("2027-02-10T00:00:00Z"), inviteSentAt: d("2027-01-27T00:00:00Z") }, "invited"],
    [{ leftAt: null, joinedAt: null, inviteEndsAt: null, inviteSentAt: null }, "not_sent"],
  ])("%j is %s", (row, want) => expect(memberStatus(row, now)).toBe(want));
  it("left beats joined, and joined beats an ended link", () => {
    expect(memberStatus({ leftAt: d("2027-01-01T00:00:00Z"), joinedAt: d("2026-12-01T00:00:00Z"), inviteEndsAt: null, inviteSentAt: null }, now)).toBe("left");
  });
});
