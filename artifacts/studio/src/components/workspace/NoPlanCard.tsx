import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** MPF-9 (N3) — what every result tab shows instead of a table of zeros when the run found no plan. */
export function NoPlanCard({ headline, cause, onChangeSettings, children }: { headline: string; cause: string; onChangeSettings?: () => void; children?: ReactNode }) {
  return (
    <section aria-label="No plan" data-testid="no-plan-card" className="m-4 max-w-prose rounded-md border bg-card px-4 py-3">
      <p className="font-serif text-[18px] leading-snug" data-testid="no-plan-card-headline">{headline}</p>
      <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <p data-testid="no-plan-card-cause">{cause}</p>
        {onChangeSettings && <Button type="button" size="sm" variant="outline" onClick={onChangeSettings} data-testid="button-change-settings">Change Settings</Button>}
      </div>
      {children}
    </section>
  );
}
