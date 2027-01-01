const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const DEFAULT_BASE_URL = "https://app.networkdesignbook.com";

export const inviteEmailSubject = (cohortName: string) => `You are invited to ${cohortName} on Network Design Labs`;

/** The link is a URL FRAGMENT (like the reset link): it is never sent to the server, so the token stays out of access logs. */
export function inviteEmailHtml(p: { instructorName: string; cohortName: string; token: string }): string {
  const base = process.env.APP_BASE_URL ?? DEFAULT_BASE_URL;
  return [
    `<p>${esc(p.instructorName)} invited you to the class <strong>${esc(p.cohortName)}</strong> on Network Design Labs.</p>`,
    `<p><a href="${base}/invite#token=${p.token}">Accept the invitation</a></p>`,
    "<p>The link works for 14 days. If you did not expect this email, ignore it: nothing changes until you accept.</p>",
  ].join("\n");
}

export const expiryEmailSubject = (cohortName: string, date: string) => `Your cohort ${cohortName} will be deleted on ${date}`;

/** A plain panel URL that needs the usual sign-in: never a one-click action token (spec §4.6). */
export function expiryEmailHtml(p: { instructorName: string; cohortName: string; date: string; cohortId: number }): string {
  const base = process.env.APP_BASE_URL ?? DEFAULT_BASE_URL;
  return [
    `<p>${esc(p.instructorName)}, your cohort <strong>${esc(p.cohortName)}</strong> has had no activity for 83 days.</p>`,
    `<p>It will be deleted on <strong>${esc(p.date)}</strong>, together with its student list. Students' own accounts and work are not affected.</p>`,
    `<p><a href="${base}/instructor?cohort=${p.cohortId}">Open the cohort</a> and choose Keep this cohort to restart the 90 days. Any change you make to the cohort also keeps it.</p>`,
  ].join("\n");
}
