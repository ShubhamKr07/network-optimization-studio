import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { getRoadRoutes } from "@workspace/api-client-react";
import { decodePolyline } from "@/lib/roadPolyline";

type Shapes = ReadonlyMap<string, [number, number][]>;
const NO_SHAPES: Shapes = new Map();
const UNCHANGED_WINDOW_MS = 20 * 60_000;

/** The lane key the server and `NetworkMap` share: "<leg ?? ''>|<fromId>|<toId>". */
export const roadLaneKey = (e: { leg?: string | null; fromId: string; toId: string }) => `${e.leg ?? ""}|${e.fromId}|${e.toId}`;

/** Poll interval: 5 s, 15 s after 2 min, 30 s after 10 min (spec §10). */
const intervalFor = (elapsed: number) => (elapsed < 120_000 ? 5_000 : elapsed < 600_000 ? 15_000 : 30_000);

/**
 * RRT-2 — road shapes for the displayed result. The query key is [scenario, job], so a different scenario or history entry
 * starts with NO data (shapes drop at once, gcTime 0 so coming back starts clean). Within one scope the hook sends back the
 * fingerprint and cached count it last received; a response with `routes: null` keeps the held map, a response with routes
 * REPLACES it (never merged). Any error, a 404 from an older API included, means no shapes and no toast.
 */
export function useRoadRoutes(scenarioId: number | undefined, jobId: number | undefined, enabled: boolean) {
  const held = useRef<{ scope: string; fingerprint?: string; cached?: number; shapes: Shapes; startedAt: number; changedAt: number } | null>(null);
  const scope = `${scenarioId}|${jobId ?? ""}`;
  const q = useQuery({
    queryKey: ["road-routes", scenarioId, jobId ?? null],
    enabled: enabled && scenarioId !== undefined,
    retry: false,
    gcTime: 0,
    queryFn: async () => {
      const now = Date.now();
      if (held.current?.scope !== scope) held.current = { scope, shapes: NO_SHAPES, startedAt: now, changedAt: now };
      const h = held.current;
      const r = await getRoadRoutes(scenarioId!, { ...(jobId !== undefined ? { jobId } : {}), ...(h.fingerprint ? { fingerprint: h.fingerprint, cached: h.cached } : {}) });
      if (r.routes) h.shapes = new Map(r.routes.map((x) => [roadLaneKey(x), decodePolyline(x.polyline)]));
      if (h.cached !== r.cached) h.changedAt = now;
      h.fingerprint = r.fingerprint; h.cached = r.cached;
      return { ...r, shapes: h.shapes, expired: now - h.changedAt >= UNCHANGED_WINDOW_MS, elapsed: now - h.startedAt };
    },
    refetchInterval: (query) => {
      const d = query.state.data;
      return query.state.status !== "error" && d && d.applicable && d.pending > 0 && !d.expired ? intervalFor(d.elapsed) : false;
    },
  });
  const d = enabled ? q.data : undefined;
  // T-12: no note while road shapes are switched off (lanes are simply straight). Defect 2: at the end of the polling window the
  // lanes still pending are treated as straight, so the note can say so.
  const off = d?.disabledReason === "off";
  const gaveUp = !!d?.expired || q.isError;      // a failed poll keeps the last data: stop, and count what was pending as straight
  return {
    applicable: !!d?.applicable,
    fingerprint: d?.fingerprint ?? null,
    shapes: d?.applicable ? d.shapes : NO_SHAPES,
    pending: d?.applicable && !gaveUp ? d.pending : 0,
    straight: d?.applicable && !off ? d.straight + (gaveUp ? d.pending : 0) : 0,
    polling: !!d && d.applicable && d.pending > 0 && !d.expired && !q.isError,
    failed: enabled && q.isError,
  };
}

export type RoadRoutesState = ReturnType<typeof useRoadRoutes>;
export const NO_ROAD_ROUTES: RoadRoutesState = { applicable: false, fingerprint: null, shapes: NO_SHAPES, pending: 0, straight: 0, polling: false, failed: false };

/** Mounted by the map only while a Road result is possible (so a map with no Road result never touches the query client);
 *  the parent keys it by scenario and job, so a switch remounts it and the previous entry's shapes cannot linger. */
export function RoadRoutesSync(p: { scenarioId: number; jobId: number | undefined; onChange: (s: RoadRoutesState) => void }): null {
  const r = useRoadRoutes(p.scenarioId, p.jobId, true);
  const { onChange } = p;
  useEffect(() => { onChange(r); }, [onChange, r.applicable, r.fingerprint, r.shapes, r.pending, r.straight, r.polling, r.failed]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onChange(NO_ROAD_ROUTES), [onChange]);
  return null;
}
