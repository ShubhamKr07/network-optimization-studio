export const codeEmailSubject = "Your Network Design Labs code";

/** The code is in the BODY only, never the subject (spec §3.1 item 5). Digits only: nothing to escape. */
export function codeEmailHtml(code: string, purpose: "signup" | "instructor_request"): string {
  const why = purpose === "signup" ? "to finish creating your Network Design Labs account" : "to confirm your request for instructor access";
  return [
    `<p>Use this code ${why}:</p>`,
    `<p style="font-size:24px;letter-spacing:4px"><strong>${code}</strong></p>`,
    "<p>The code works for 10 minutes. If you asked for a new one, only the newest works.</p>",
    "<p>If this wasn't you, ignore this email: nothing has been created.</p>",
  ].join("\n");
}
