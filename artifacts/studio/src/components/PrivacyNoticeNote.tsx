import { NewTabMark } from "@/components/auth/CoverShell";

export const COHORT_PRIVACY_NOTICE =
  "Your instructor sees your email on the class roster, and weekly counts of how many students were active, solved a lab or got stuck. Counts never show names, but in a small class a count can point to one person. Your instructor cannot read your WatBot messages or open your scenarios.";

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
