import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useSetCohortModels, getListCohortsQueryKey, type Cohort } from "@workspace/api-client-react";
import { CHAPTERS } from "@/lib/chapters";
import { Switch } from "@/components/ui/switch";
import { describeWriteError } from "@/lib/describeWriteError";

/** One switch per lab the instructor controls. A lab is ON unless it is in the class's modelsOff, so a new lab starts on. */
export function ModelsTab({ cohort }: { cohort: Cohort }) {
  const queryClient = useQueryClient();
  const save = useSetCohortModels();
  const [error, setError] = useState<string | null>(null);
  // Site-locked and hidden chapters are not the instructor's to switch.
  const labs = CHAPTERS.filter((c) => !c.hiddenFromLanding && !c.locked);

  function toggle(modelId: string, on: boolean) {
    const modelsOff = on ? cohort.modelsOff.filter((m) => m !== modelId) : [...cohort.modelsOff, modelId];
    setError(null);
    save.mutate({ id: cohort.id, data: { modelsOff } }, {
      onSuccess: () => void queryClient.invalidateQueries({ queryKey: getListCohortsQueryKey() }),
      onError: (err) => setError(describeWriteError(err, "Could not save the labs.")),
    });
  }

  return (
    <section aria-label="Models" className="grid gap-3">
      <p data-testid="text-models-note" className="text-[13px] text-muted-foreground">Saved scenarios are untouched. New labs start on.</p>
      {error && <p role="alert" data-testid="alert-models-error" className="text-sm text-destructive">{error}</p>}
      <ul className="grid gap-2">
        {labs.map((c) => (
          <li key={c.modelId} className="flex items-center gap-3">
            <Switch id={`lab-${c.modelId}`} data-testid={`lab-switch-${c.modelId}`} checked={!cohort.modelsOff.includes(c.modelId)} disabled={save.isPending}
              onCheckedChange={(on) => toggle(c.modelId, on)} />
            <label htmlFor={`lab-${c.modelId}`} className="text-sm">{c.chapter}: {c.title}</label>
          </li>
        ))}
      </ul>
    </section>
  );
}
