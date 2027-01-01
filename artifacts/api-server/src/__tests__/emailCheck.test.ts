import { describe, it, expect } from "vitest";
import { checkEmail, domainAllowed, DEFAULT_EMAIL_CHECK_LISTS as L } from "../services/emailCheck.js";

// Ported verbatim from the trimmed prototype's #selftest (proto.html lines 1097-1105). SAMPLES.slice(0, 5) are the first five samples.
const SAMPLE_STOPS = ["sample.person@gmail.com", "sample.person@example.com", "sample.student@u.northwestern.edu", "samplename2029@example.edu", "u1234567@anu.edu.au"];
const EXPECT = {
  stop: [...SAMPLE_STOPS, "jane.doe.2027@dartmouth.edu", "jane.lee2027@example.edu", "smithj2029@example.edu", "name@student.ubc.ca", "name@alumni.example.edu", "a.b@notgmail.com"],
  flag: ["sample.name.27@example.edu", "xyz123@example.edu", "ab2027@example.edu", "flast01@ccac.edu", "smith.25@osu.edu", "smith.2027@osu.edu", "abcd12@mail.ubc.ca", "ab1234@columbia.edu"],
  pass: ["sample.person@example.edu", "jsmith2@example.edu", "first.last@ubc.ca", "name@stu.edu", "sample.person+x@example.edu", "SAMPLE.PERSON@EXAMPLE.EDU", "x@gmail.com.example.edu"],
} as const;

describe("checkEmail: the prototype's 26 cases", () => {
  for (const [want, list] of Object.entries(EXPECT)) {
    it.each(list)(`${want}: %s`, (email) => {
      expect(checkEmail(email, L).result).toBe(want);
    });
  }
  it("ports every checkEmail case in the prototype's self-test (11 stop + 8 flag + 7 pass = 26)", () => {
    expect([EXPECT.stop.length, EXPECT.flag.length, EXPECT.pass.length]).toEqual([11, 8, 7]);
  });
  it("the three classes are all exercised (non-vacuity)", () => {
    const seen = new Set(Object.values(EXPECT).flat().map((e) => checkEmail(e, L).result));
    expect([...seen].sort()).toEqual(["flag", "pass", "stop"]);
  });
  it("a.b@notgmail.com stops for the right reason: not a university, not a personal address", () => {
    expect(checkEmail("a.b@notgmail.com", L).rule).toBe("not a university");
  });
});

describe("checkEmail: shape of the answer", () => {
  it("invalid input is `invalid`", () => {
    for (const bad of ["", "a.b", "a@@example.edu", "a b@example.edu", "<i>@example.edu"]) expect(checkEmail(bad, L).result).toBe("invalid");
  });
  it("every stop and flag carries a reason sentence; pass carries none", () => {
    expect(checkEmail("sample.person@gmail.com", L)).toMatchObject({ result: "stop", rule: "personal address", reason: "This is a personal address. Use the one your university gave you." });
    expect(checkEmail("smith.2027@osu.edu", L)).toMatchObject({ result: "flag", rule: "name plus a year-like number" });
    expect(checkEmail("sample.person@example.edu", L)).toMatchObject({ result: "pass", reason: "" });
  });
  it("the lists are inputs: a domain added to the university list passes, one removed stops", () => {
    expect(checkEmail("a.b@newschool.test", L).result).toBe("stop");
    expect(checkEmail("a.b@newschool.test", { ...L, universityDomains: [...L.universityDomains, "newschool.test"] }).result).toBe("pass");
    expect(checkEmail("a.b@ucl.ac.uk", { ...L, universityDomains: [] }).result).toBe("pass"); // .ac.uk still passes the ending rule
    expect(checkEmail("a.b@example.edu", { ...L, studentHosts: [...L.studentHosts, "example.edu"] }).result).toBe("stop");
    expect(checkEmail("a.b@fastmail.example", { ...L, personalDomains: [...L.personalDomains, "fastmail.example"] }).rule).toBe("personal address");
  });
});

describe("domainAllowed (the prototype's linkEmail, for the class-link domain rule)", () => {
  const D = "example.edu";
  const OK = ["a.b@example.edu", "ab2027@student.example.edu", "  A.B@EXAMPLE.EDU  "];
  const OUTSIDE = ["a@notexample.edu", "a@example.edu.evil.com", "a@example.com"];
  const INVALID = ["", "a.b", "a@@example.edu", "a b@example.edu", "<i>@example.edu"];
  it("ports every linkEmail case in the prototype's self-test (3 ok + 3 outside + 5 invalid = 11)", () => {
    expect([OK.length, OUTSIDE.length, INVALID.length]).toEqual([3, 3, 5]);
  });
  it.each(OK)("ok: %s", (e) => expect(domainAllowed(e, D)).toBe("ok"));
  it.each(OUTSIDE)("outside: %s", (e) => expect(domainAllowed(e, D)).toBe("outside"));
  it.each(INVALID)("invalid: %j", (e) => expect(domainAllowed(e, D)).toBe("invalid"));
});
