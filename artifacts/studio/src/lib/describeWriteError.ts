const GENERIC = "Something went wrong. Please try again.";

export const NETWORK_ERROR_MESSAGE =
  "Couldn't reach the server. Check your connection. On a work or school network, it may be blocking this site.";

// Routes that put a machine code in `error` instead of a sentence. Each is turned into one plain sentence here, so no raw code reaches a student.
const CODE_SENTENCES: Record<string, string> = {
  domain: "This class link is only for school email addresses. Use the one your school gave you.",
  not_student: "Only student accounts can join a class.",
  wrong_email: "This invitation is for a different email address. Log out and open it again with the invited address.",
  needs_invite: "You left this class earlier. Ask your instructor to invite you again.",
  join_unavailable: "This class link is no longer available, so your account was not created. Ask your instructor for a new link.",
  code_invalid: "That code is not right, or it has expired. Check the email, or ask for a new code.",
  email_unavailable: "We could not send the code email right now. Please try again in a few minutes.",
  has_cohorts: "This instructor still has cohorts. Ask them to delete their cohorts first.",
  terms_required: "Please accept the Terms of Service and Privacy Notice to continue.",
  "Not found": "We could not find that. It may have been removed.",
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

/** A server message we can show a student. Rejects anything that looks like a
 *  serialised structure — belt and braces, since the formatter is supposed to
 *  make this unreachable. */
function usableSentence(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const t = value.trim();
  if (t === "") return null;
  if (t.startsWith("{") || t.startsWith("[")) return null;
  return t;
}

function detailFrom(errors: unknown): string | null {
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const parts = errors
    .map(e => usableSentence(e) ?? usableSentence(asRecord(e)?.message))
    .filter((s): s is string => s !== null);
  return parts.length > 0 ? parts.join("; ") : null;
}

// custom-fetch.ts's generated `ApiError` isn't re-exported from the package
// index (see custom-fetch.ts, and exportEntity.ts's `isLegacyResolveRejection`
// for the same workaround elsewhere in this codebase), so importing it here
// would mean reaching into package internals. Duck-type instead: ApiError
// always sets a numeric `status`, which a plain `Error` never does. This is
// a structural check, not a message-text one — unlike a `message.startsWith
// ("HTTP ")` test, it can't misfire on a genuine Error whose text happens to
// start that way (this repo's own test mocks do exactly that, e.g.
// `new Error("HTTP 422: ...")` in Studio.test.tsx / Workspace.test.tsx).
function isApiErrorShaped(err: unknown): boolean {
  return typeof asRecord(err)?.status === "number";
}

/** The machine code in a failed response: `data.code` (DELETE /auth/account) else `data.error` (every other code-bearing route). */
export function errorCode(err: unknown): string | undefined {
  const data = asRecord(asRecord(err)?.data);
  const v = typeof data?.code === "string" ? data.code : data?.error;
  return typeof v === "string" ? v : undefined;
}

/**
 * Turns a mutation rejection into one sentence fit for a toast.
 *
 * Reads `ApiError.data` rather than `.message`, because custom-fetch.ts's
 * buildErrorMessage prefixes the message with "HTTP <status> <statusText>: ".
 * Reading `.data` avoids that prefix entirely instead of stripping it, so
 * there is no regex to drift.
 *
 * Two server body shapes are handled: `{ error }` (every input-validation
 * 422, formatted server-side) and `{ error, errors[] }` (the network-edit
 * precheck, where `error` is only a label and the reasons are in `errors`).
 */
export function describeWriteError(err: unknown, fallback: string = GENERIC): string {
  const data = asRecord(asRecord(err)?.data);
  if (data) {
    const detail = detailFrom(data.errors);
    const label = typeof data.error === "string" && Object.hasOwn(CODE_SENTENCES, data.error) ? CODE_SENTENCES[data.error]! : usableSentence(data.error);
    if (detail && label) return `${label}: ${detail}`;
    if (detail) return detail;
    if (label) return label;
  }
  // custom-fetch.ts's NetworkError: the request never got a response. Matched
  // by name for the same reason as isApiErrorShaped (not re-exported).
  if (asRecord(err)?.name === "NetworkError") return NETWORK_ERROR_MESSAGE;
  if (err instanceof Error && !isApiErrorShaped(err)) {
    // A bare Error (not ApiError-shaped) carries no HTTP prefix convention to
    // worry about; an ApiError would have been handled by the `data` branch
    // above (or, if its body had nothing usable, falls through to `fallback`
    // below rather than leaking its own "HTTP ..." message).
    const m = usableSentence(err.message);
    if (m) return m;
  }
  return fallback;
}
