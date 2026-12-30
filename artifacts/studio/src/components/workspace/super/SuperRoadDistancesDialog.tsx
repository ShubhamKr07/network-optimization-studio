import { useState } from "react";
import { useFetchRoadDistances, RoadDistancesErrorCode } from "@workspace/api-client-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { describeWriteError } from "@/lib/describeWriteError";

/** A road error carries its own sentence (`message`); `error` is a closed code (spec §8), never shown raw. */
export function describeRoadError(err: unknown): string {
  const data = (err as { data?: { error?: unknown; message?: unknown } } | null)?.data;
  if (data && typeof data.error === "string" && (Object.values(RoadDistancesErrorCode) as string[]).includes(data.error) && typeof data.message === "string") return data.message;
  return describeWriteError(err, "Could not fetch road distances.");
}

export interface SuperRoadDistancesDialogProps { open: boolean; onOpenChange(o: boolean): void; scenarioId: number; onApplied(): void }

export function SuperRoadDistancesDialog({ open, onOpenChange, scenarioId, onApplied }: SuperRoadDistancesDialogProps) {
  const fetchRoad = useFetchRoadDistances();
  const [partial, setPartial] = useState<string | null>(null);
  // Closing mid-fetch would reset() (detaching the observer), so onSuccess never ran and the workspace stayed stale.
  const finish = () => { fetchRoad.reset(); setPartial(null); onOpenChange(false); };
  return (
    <Dialog open={open} onOpenChange={o => { if (!o && fetchRoad.isPending) return; if (!o) finish(); else onOpenChange(o); }}>
      <DialogContent data-testid="super-road-dialog" className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Fetch road distances</DialogTitle><DialogDescription>Fetch truck road distances for this scenario from OpenRouteService.</DialogDescription></DialogHeader>
        <div className="space-y-2 text-sm">
          <p data-testid="super-road-privacy">
            This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv)
            road distances. Names and demand are not sent.
          </p>
          <p className="text-xs text-muted-foreground">It can take up to two minutes. Distance overrides still win over road distances.</p>
          {partial && <p className="text-xs" data-testid="super-road-partial">{partial}</p>}
          {fetchRoad.isError && <p className="text-xs text-destructive" data-testid="super-road-error">{describeRoadError(fetchRoad.error)}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" disabled={fetchRoad.isPending} onClick={finish}>Cancel</Button>
          <Button size="sm" disabled={fetchRoad.isPending} data-testid="super-road-confirm"
            onClick={() => fetchRoad.mutate({ scenarioId }, {
              onSuccess: ({ fetched, remaining }) => {
                onApplied();
                if (remaining > 0) { setPartial(`Fetched ${fetched}, ${remaining} remaining. Fetch again to continue.`); return; }
                toast({ title: "Road distances fetched" });
                finish();
              },
            })}>
            {fetchRoad.isPending ? "Fetching…" : "Send and Fetch"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
