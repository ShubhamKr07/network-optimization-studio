import type { QueryClient } from "@tanstack/react-query";
import { getListCohortsQueryKey, type Cohort } from "@workspace/api-client-react";

type CohortList = { items: Cohort[] };

/** Writes a cohort the server just returned into the list cache (replace by id, else append), so the panel never builds from a stale list. */
export function putCohort(qc: QueryClient, c: Cohort) {
  qc.setQueryData(getListCohortsQueryKey(), (old: CohortList | undefined) =>
    old && { ...old, items: old.items.some((x) => x.id === c.id) ? old.items.map((x) => (x.id === c.id ? c : x)) : [...old.items, c] });
}

export function dropCohort(qc: QueryClient, id: number) {
  qc.setQueryData(getListCohortsQueryKey(), (old: CohortList | undefined) => old && { ...old, items: old.items.filter((x) => x.id !== id) });
}
