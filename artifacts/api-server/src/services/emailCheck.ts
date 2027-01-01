import { getSetting, UNIVERSITY_DOMAINS, PERSONAL_DOMAINS, STUDENT_HOST_DOMAINS } from "./settings.js";

// IPD1.5 -- spec §3.2. Ported verbatim from the trimmed prototype's checkEmail (proto.html 89-141). The domain lists come
// from admin settings; the PATTERN rules stay in code: the personal-provider names x any ending, the student-host regex,
// the ID shapes and the year-like-number rule. The page calls POST /auth/email-check and never ships a copy of these.

export interface EmailCheckLists {
  universityDomains: readonly string[];
  personalDomains: readonly string[];
  studentHosts: readonly string[];
}
export const DEFAULT_EMAIL_CHECK_LISTS: EmailCheckLists = {
  universityDomains: UNIVERSITY_DOMAINS, personalDomains: PERSONAL_DOMAINS, studentHosts: STUDENT_HOST_DOMAINS,
};
export interface EmailCheckResult { result: "pass" | "flag" | "stop" | "invalid"; rule: string; reason: string }

// The prototype's PERSONAL regex minus its four literal domains (me.com, mac.com, proton.me, mail.com), which are the
// seed of the `emailCheck.personalDomains` setting.
const PERSONAL_PROVIDERS = /^(?:gmail|googlemail|outlook|hotmail|live|msn|yahoo|icloud|aol|protonmail|gmx|zoho|yandex|qq|163|126|rediffmail)\.(?:com|net|com?\.[a-z]{2}|[a-z]{2})$/;
const STUDENT_HOST = /@(?!stu\.(?:edu|ac)(?:\.[a-z]{2})?$)(?:[a-z0-9-]+\.)*(?:students?|stu|estudiantes?|alumnos|alumni|alum|postgrad|smail)(?:\.[a-z0-9-]+){2,}$/;
// Student ID shapes, and the schools known to give each one to students.
const ID_SHAPES: Array<[RegExp, string[]]> = [
  [/^\d{5,}$/, ["nitt.edu"]],
  [/^[a-z]\d{6,9}$/, ["anu.edu.au", "ntu.edu.tw"]],
  [/^[a-z]{2}\d{2}[a-z]\d{3}$/, []],
  [/^\d{2}[a-z]\d{4}$/, ["iitb.ac.in"]],
  [/^f20\d{2}\d{3,4}$/, ["bits-pilani.ac.in"]],
];
const under = (domain: string, u: string) => domain === u || domain.endsWith("." + u);

export function checkEmail(raw: string, lists: EmailCheckLists): EmailCheckResult {
  const out = (result: EmailCheckResult["result"], rule: string, reason: string): EmailCheckResult => ({ result, rule, reason });
  const m = String(raw).trim().toLowerCase().match(/^([^\s@<>"']+)@((?:[a-z0-9-]+\.)+[a-z]{2,})$/);
  const local = m && m[1]!.split("+")[0];
  if (!m || !local) return out("invalid", "not an address", "Enter a full email address.");
  const domain = m[2]!;
  const teach = " If you teach, use your staff address.";
  if (PERSONAL_PROVIDERS.test(domain) || lists.personalDomains.includes(domain)) return out("stop", "personal address", "This is a personal address. Use the one your university gave you.");
  if (!lists.universityDomains.some((u) => under(domain, u)) && !/\.(?:edu|(?:edu|ac)\.[a-z]{2})$/.test(domain)) return out("stop", "not a university", "We don't recognize this as a university address.");
  if (lists.studentHosts.includes(domain) || STUDENT_HOST.test("@" + domain)) return out("stop", "student or alumni domain", "This is a student or alumni address." + teach);
  if (/^(?![a-z]{1,4}\d)[a-z][a-z'._-]*20(1[89]|2\d|3[0-5])$/.test(local)) {
    return under(domain, "osu.edu")
      ? out("flag", "name plus a year-like number", "Number after the name looks like a year. Ohio State also gives staff name.number addresses.")
      : out("stop", "name plus class year", "The year after your name looks like a class year." + teach);
  }
  const ids = ID_SHAPES.filter(([re]) => re.test(local));
  if (ids.length) {
    return ids.some(([, schools]) => schools.some((u) => under(domain, u)))
      ? out("stop", "student ID number", "This looks like a student ID number." + teach)
      : out("flag", "student ID number", "Looks like a student ID number. The format this school uses is not confirmed.");
  }
  if (/^[a-z]{2,4}\d{1,6}$/.test(local)) return out("flag", "short letters plus digits", "Short letters plus digits. Some schools give this to everyone, students included.");
  if (/\d{2,}$/.test(local)) return out("flag", "number after the name", "Number after the name. It can be a class year, or a number given to staff.");
  return out("pass", "none", "");
}

/** The check against the live (admin-editable) lists. */
export async function runEmailCheck(raw: string): Promise<EmailCheckResult> {
  const [universityDomains, personalDomains, studentHosts] = await Promise.all([
    getSetting("emailCheck.universityDomains"), getSetting("emailCheck.personalDomains"), getSetting("emailCheck.studentHosts"),
  ]);
  return checkEmail(raw, { universityDomains, personalDomains, studentHosts });
}

/** The prototype's linkEmail: is this address inside the class's student domain (the domain itself or a subdomain)? */
export function domainAllowed(raw: string, studentDomain: string): "ok" | "outside" | "invalid" {
  const m = /^[^\s@<>"']+@((?:[a-z0-9-]+\.)+[a-z]{2,})$/.exec(String(raw).trim().toLowerCase());
  if (!m) return "invalid";
  return m[1] === studentDomain || m[1]!.endsWith("." + studentDomain) ? "ok" : "outside";
}
