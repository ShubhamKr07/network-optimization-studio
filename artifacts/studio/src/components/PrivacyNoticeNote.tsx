import { NewTabMark } from "@/components/auth/CoverShell";

// PLACEHOLDER-COPY: owner supplies the final text before the PR merge (IPD1.16 Step 10)
export const COHORT_PRIVACY_NOTICE =
  "Your instructor sees counts of how many students in the class were active, solved a lab or got stuck. Groups as small as 2 can be identifiable. Your instructor cannot see your name next to any of it, and cannot read your messages.";

// Plain <a target="_blank">, the same new-tab pattern as TermsConsent: a half-filled form survives the click.
const privacyHref = `${import.meta.env.BASE_URL.replace(/\/$/, "")}/privacy`;

/** What a class can and cannot see, shown before a student joins one (spec §5). */
export function PrivacyNoticeNote() {
  return (
    <div className="note" data-testid="privacy-notice-cohort">
      {COHORT_PRIVACY_NOTICE}{" "}
      <a href={privacyHref} target="_blank" rel="noopener noreferrer" data-testid="link-privacy-notice">Privacy Notice<NewTabMark /></a>
    </div>
  );
}
