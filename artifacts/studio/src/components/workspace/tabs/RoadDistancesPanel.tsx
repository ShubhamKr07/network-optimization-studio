// ROAD (spec §8.2) — the Road method's status line under the toggle: fetch the missing pairs, then enter a distance for
// any pair the road network cannot route. Every failure shows the server's own sentence, never its code.
import { useEffect, useState } from "react";
import { useFetchRoadDistances, type RoadPairRef } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { READ_ONLY_TITLE } from "@/components/data-table/entityCells";
import { describeRoadError } from "@/lib/describeRoadError";
import { roadPartialMessage } from "@/lib/roadRun";
import { UnroutablePairsForm, type UnroutableRow } from "./UnroutablePairsForm";

export interface RoadDistancesPanelProps {
  scenarioId: number;
  missing: number;
  unroutable: ReadonlyArray<{ fromId: string; toId: string; leg?: string }>;
  labelOf: (id: string) => { name: string; id: string };
  onFetched: () => void;
  onSaveOverrides: (rows: UnroutableRow[]) => void;
  readOnly: boolean;
}

export function RoadDistancesPanel({ scenarioId, missing, unroutable, labelOf, onFetched, onSaveOverrides, readOnly }: RoadDistancesPanelProps) {
  const fetchRoad = useFetchRoadDistances();
  const [confirming, setConfirming] = useState(false);
  const [partial, setPartial] = useState<string | null>(null);
  // The fetch's own list opens the form at once (R-11a); a fresh server list replaces it.
  const [fetched, setFetched] = useState<RoadPairRef[] | null>(null);
  const serverKey = unroutable.map(p => `${p.leg ?? ""}|${p.fromId}|${p.toId}`).join(",");
  useEffect(() => { setFetched(null); }, [serverKey]);
  const shown = fetched ?? unroutable;
  const pending = fetchRoad.isPending;

  const send = () => { setPartial(null); fetchRoad.mutate({ scenarioId }, {
    onSuccess: ({ fetched: n, remaining, unroutablePairs }) => {
      setConfirming(false);
      setFetched(unroutablePairs);
      setPartial(remaining > 0 ? roadPartialMessage(n, remaining, "Fetch") : null);
      onFetched();
    },
    onError: () => setConfirming(false),
  }); };

  return (
    <div className="mb-2 space-y-2 text-xs" data-testid="road-panel">
      {missing > 0 && !confirming && !pending && (
        <p className="flex flex-wrap items-center gap-2" data-testid="road-missing">
          <span>{missing} {missing === 1 ? "pair needs" : "pairs need"} road distances.</span>
          <Button size="sm" variant="outline" disabled={readOnly} title={readOnly ? READ_ONLY_TITLE : undefined}
            onClick={() => { fetchRoad.reset(); setConfirming(true); }} data-testid="road-fetch">Fetch Road Distances</Button>
        </p>
      )}
      {(confirming || pending) && (
        <div className="space-y-2" data-testid="road-confirm">
          <p data-testid="road-privacy">
            This sends the coordinates of the pairs to OpenRouteService (openrouteservice.org), which returns truck (driving-hgv)
            road distances. Names and demand are not sent.
          </p>
          {pending && <p data-testid="road-fetching">Fetching road distances...</p>}
          <div className="flex gap-2">
            <Button size="sm" disabled={pending} onClick={send} data-testid="road-send">{pending ? "Fetching…" : "Send and Fetch"}</Button>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => setConfirming(false)} data-testid="road-cancel">Cancel</Button>
          </div>
        </div>
      )}
      {partial && <p data-testid="road-partial">{partial}</p>}
      {fetchRoad.isError && <p className="text-destructive" data-testid="road-error">{describeRoadError(fetchRoad.error)}</p>}
      {shown.length > 0 && (
        <div className="space-y-2" data-testid="road-unroutable">
          <p>No road route exists for {shown.length} {shown.length === 1 ? "pair" : "pairs"}. Enter a distance for each below, or choose another method.</p>
          <UnroutablePairsForm pairs={shown} labelOf={labelOf} onSaveOverrides={onSaveOverrides} readOnly={readOnly} />
        </div>
      )}
    </div>
  );
}
