import { useState } from "react";
import { useCreateScenario, useImportScenarioNetwork } from "@workspace/api-client-react";
import type { Scenario } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { describeWriteError } from "@/lib/describeWriteError";
import { SUPER_SAMPLE_URL } from "@/lib/superNetwork";

// MPR-5 (F31) — first-run "Start from the sample network": a new scenario, then the shipped sample
// through the ordinary replace-import (POST /network/import), so nothing here knows the network's shape.
export function SuperSampleStart({ createInputs, onStarted }: {
  createInputs: Record<string, unknown>;
  onStarted: (created: Scenario, imported: Scenario) => void;
}) {
  const create = useCreateScenario();
  const importNetwork = useImportScenarioNetwork();
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    try {
      const res = await fetch(SUPER_SAMPLE_URL);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const doc = await res.json();
      const created = await create.mutateAsync({ data: { name: "Sample network", modelId: "super-model", inputs: createInputs } });
      const { scenario } = await importNetwork.mutateAsync({ scenarioId: created.id, data: doc, params: { mode: "replace" } });
      onStarted(created, scenario);
    } catch (err) {
      toast({ title: "Couldn't load the sample network", description: describeWriteError(err), variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Button size="sm" onClick={() => void start()} disabled={busy} data-testid="button-start-from-sample">
      Start from the sample network
    </Button>
  );
}
