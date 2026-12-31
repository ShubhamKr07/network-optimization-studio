import { AlertTriangle, Check } from "lucide-react";
import { getGetAdminRoadUsageQueryKey, useGetAdminRoadUsage } from "@workspace/api-client-react";
import { keepPreviousData } from "@tanstack/react-query";
import { BarListCard } from "@/components/admin/BarListCard";
import { ChartCard, DataTable } from "@/components/admin/ChartCard";
import { LineCard } from "@/components/admin/LineCard";
import { Tile } from "@/components/admin/Tiles";
import { dayLabel, num } from "@/lib/adminMetrics";
import { ROAD_CAPTION } from "@/lib/adminRoad";

const chip = "inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-[13px]";
const ok = "border-input bg-card";
const warn = "border-warning-border bg-warning-bg text-warning";

/** R-12. Mounted only while its tab is selected, so the query is not issued before then. */
export function RoadQuotaTab({ from, to, includeAdmins }: { from: string; to: string; includeAdmins: boolean }) {
  const params = { from, to, ...(includeAdmins && { includeAdmins }) };
  const q = useGetAdminRoadUsage(params, { query: { queryKey: getGetAdminRoadUsageQueryKey(params), placeholderData: keepPreviousData } });
  const u = q.data;
  if (q.isError) return <div className="py-10 text-center text-sm">Couldn't load road usage. Try again. <button type="button" className="ml-1 underline" onClick={() => void q.refetch()}>Retry</button></div>;
  if (!u) return <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>;

  const { days, totals: t, dailyLimit, reviewThreshold } = u;
  const last = days[days.length - 1];
  const hot = days.filter((d) => d.requests >= reviewThreshold);
  // RRT-3: every new field is tolerated absent (an older API) and reads as zero.
  const dLimit = u.directionsDailyLimit ?? 0;
  const dReview = dLimit / 2;
  const dPeak = t.peakDayDirectionsRequests ?? 0, dQuota = t.directionsQuota ?? 0;
  const dDays = days.map((d) => ({ ...d, directionsRequests: d.directionsRequests ?? 0 }));
  const dHot = dLimit > 0 ? dDays.filter((d) => d.directionsRequests >= dReview) : [];
  const dLast = dDays[dDays.length - 1];
  const cache = u.routeCache ?? { rows: 0, bytes: 0, budgetBytes: 0 };
  const cacheFull = cache.budgetBytes > 0 && cache.bytes >= cache.budgetBytes * 0.8;
  const w = u.worker, lanes = u.queue ?? { pending: 0, parked: 0 };
  const mb = (b: number) => (b / 1_048_576 >= 10 ? Math.round(b / 1_048_576) : Math.round(b / 104_857.6) / 10);
  const gb = (b: number) => Math.round((b / 1_073_741_824) * 10) / 10;
  const workerLine = !w ? "Route worker: no data" : w.mode === "off" ? "Route worker: off (road shapes are not being fetched)"
    : `Route worker: ${w.mode === "on" ? "on" : "verify (one test request, then idle)"}${w.haltReason ? `, halted: ${w.haltReason === "auth" ? "ORS rejected the API key" : w.haltReason}` : ""}${w.nextAttemptAt ? `, next attempt ${new Date(w.nextAttemptAt).toLocaleString()}` : ""}`;
  return (
    <div className="col-span-full grid gap-3 md:grid-cols-2">
      <div role="group" aria-label="Needs attention" className="col-span-full flex flex-wrap gap-2">
        <span className={`${chip} ${hot.length ? warn : ok}`}>
          {hot.length ? <AlertTriangle size={16} aria-hidden /> : <Check size={16} aria-hidden />}
          {hot.length ? `${hot.length} day${hot.length === 1 ? "" : "s"} at ${reviewThreshold}+ requests: ${hot.map((d) => dayLabel(d.date)).join(", ")}` : `No day reached ${reviewThreshold} requests · normal`}
        </span>
        <span className={`${chip} ${t.quota ? warn : ok}`}>
          {t.quota ? <AlertTriangle size={16} aria-hidden /> : <Check size={16} aria-hidden />}
          {t.quota ? `${num(t.quota)} quota refusal${t.quota === 1 ? "" : "s"} from ORS in this range` : "No quota refusals · normal"}
        </span>
        <span className={`${chip} ${dHot.length || dQuota ? warn : ok}`}>
          {dHot.length || dQuota ? <AlertTriangle size={16} aria-hidden /> : <Check size={16} aria-hidden />}
          {dHot.length ? `${dHot.length} day${dHot.length === 1 ? "" : "s"} at ${num(dReview)}+ Directions requests: ${dHot.map((d) => dayLabel(d.date)).join(", ")}`
            : dQuota ? `${num(dQuota)} Directions quota refusal${dQuota === 1 ? "" : "s"} in this range` : "Directions use normal"}
        </span>
        <span className={`${chip} ${cacheFull ? warn : ok}`}>
          {cacheFull ? <AlertTriangle size={16} aria-hidden /> : <Check size={16} aria-hidden />}
          {cacheFull ? `Road shapes at ${Math.round((cache.bytes / cache.budgetBytes) * 100)}% of the storage budget` : "Road shape storage normal"}
        </span>
        <span className={`${chip} ${w?.haltReason ? warn : ok}`} data-testid="road-worker-line">
          {w?.haltReason ? <AlertTriangle size={16} aria-hidden /> : <Check size={16} aria-hidden />}{workerLine}
        </span>
      </div>
      <div className="col-span-full grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={`Requests, ${dayLabel(last?.date ?? to)}`} value={`${num(last?.requests ?? 0)} of ${num(dailyLimit)}`} sub={`review marker at ${num(reviewThreshold)}`} />
        <Tile label="Peak day" value={num(t.peakDayRequests)} sub="requests in the range" />
        <Tile label="Quota 429s" value={num(t.quota)} sub="fetches ORS refused" />
        <Tile label="Unroutable pairs found" value={num(t.unroutable)} sub={`${num(t.pairs)} pairs stored with a distance`} />
      </div>
      <div className="col-span-full grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={`Directions, ${dayLabel(dLast?.date ?? to)}`} value={`${num(dLast?.directionsRequests ?? 0)} of ${num(dLimit)}`} sub="route-shape requests" />
        <Tile label="Directions peak day" value={num(dPeak)} sub="requests in the range" />
        <Tile label="Road shapes stored" value={num(cache.rows)} sub={`${mb(cache.bytes)} MB of ${gb(cache.budgetBytes)} GB`} />
        <Tile label="Lanes waiting" value={num(lanes.pending)} sub={`${num(lanes.parked)} parked after 5 tries`} />
      </div>
      <LineCard id="rd1" wide title="Requests per day" meta={`Hosted ORS requests, all roles, against ${num(dailyLimit)} per day`} xHead="Day"
        xs={days.map((d) => dayLabel(d.date))} fmt={num} yMax={Math.max(dailyLimit, t.peakDayRequests)} yTicks={[0, reviewThreshold, dailyLimit]}
        refLine={[{ y: reviewThreshold, label: `Review at ${num(reviewThreshold)}` }, { y: dailyLimit, label: `Daily limit ${num(dailyLimit)}` }]}
        series={[{ name: "Requests", tone: "olive", values: days.map((d) => d.requests) }]} />
      <LineCard id="rd4" wide title="Directions requests per day" meta={`Route-shape requests against ${num(dLimit)} per day (a reference, not a cap)`} xHead="Day"
        xs={days.map((d) => dayLabel(d.date))} fmt={num} yMax={Math.max(dLimit, dPeak)} yTicks={[0, dReview, dLimit]}
        refLine={{ y: dLimit, label: `Daily limit ${num(dLimit)}` }}
        series={[{ name: "Directions requests", tone: "olive", values: dDays.map((d) => d.directionsRequests) }]} />
      <ChartCard id="rd5" wide title="Directions outcomes" meta="Per day; an ORS key rejection is counted under Failed and shown in the worker line">
        <DataTable cols={["Day", "OK", "No route", "Quota", "Failed"]}
          rows={days.map((d) => [dayLabel(d.date), num(d.directionsOk ?? 0), num(d.directionsNoRoute ?? 0), num(d.directionsQuota ?? 0), num(d.directionsFailed ?? 0)])} />
      </ChartCard>
      <ChartCard id="rd2" wide title="Days" meta="Fetches count calls that reached ORS; cooldown and busy are our own refusals and spend no requests">
        <DataTable cols={["Day", "Requests", "Fetches", "Pairs", "Unroutable", "Quota", "Failed", "Cooldown", "Busy"]}
          rows={days.map((d) => [dayLabel(d.date), d.requests, d.fetches, d.pairs, d.unroutable, d.quota, d.failed, d.cooldown, d.busy].map((v) => (typeof v === "number" ? num(v) : v)))} />
      </ChartCard>
      <BarListCard id="rd3" title="Top students by requests" meta="Rank labels, at most 10" valueHead="Requests" horizontal fmt={num}
        items={u.topStudents.map((s) => [s.label, s.requests])} />
      <p className="col-span-full text-xs text-muted-foreground">{ROAD_CAPTION}</p>
    </div>
  );
}
