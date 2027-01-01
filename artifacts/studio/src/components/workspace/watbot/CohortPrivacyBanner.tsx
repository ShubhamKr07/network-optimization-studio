import { useState } from "react";
import { useGetCurrentAuthUser } from "@workspace/api-client-react";
import { PrivacyNoticeNote } from "@/components/PrivacyNoticeNote";

const key = (cohortId: number) => `nos_cohort_notice_${cohortId}`;
// A throwing store means "not remembered": the notice shows again rather than failing closed.
const remembered = (cohortId: number) => { try { return localStorage.getItem(key(cohortId)) !== null; } catch { return false; } };

/** What the student's class can and cannot see, shown once per class at the top of WatBot until dismissed (spec §5). */
export function CohortPrivacyBanner() {
  const cohort = useGetCurrentAuthUser().data?.user?.cohort;
  const [dismissedNow, setDismissedNow] = useState<number | null>(null);
  if (!cohort || dismissedNow === cohort.id || remembered(cohort.id)) return null;
  const dismiss = () => {
    try { localStorage.setItem(key(cohort.id), "1"); } catch { /* not remembered; hidden for this session by state */ }
    setDismissedNow(cohort.id);
  };
  return (
    <div data-testid="cohort-privacy-banner" className="border-b px-3.5 py-2 text-sm">
      <PrivacyNoticeNote />
      <button type="button" data-testid="button-dismiss-cohort-notice" className="mt-1 text-[13px] underline" onClick={dismiss}>Dismiss</button>
    </div>
  );
}
