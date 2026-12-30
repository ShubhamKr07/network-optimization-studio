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
      </div>
      <div className="col-span-full grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={`Requests, ${dayLabel(last?.date ?? to)}`} value={`${num(last?.requests ?? 0)} of ${num(dailyLimit)}`} sub={`review marker at ${num(reviewThreshold)}`} />
        <Tile label="Peak day" value={num(t.peakDayRequests)} sub="requests in the range" />
        <Tile label="Quota 429s" value={num(t.quota)} sub="fetches ORS refused" />
        <Tile label="Unroutable pairs found" value={num(t.unroutable)} sub={`${num(t.pairs)} pairs stored with a distance`} />
      </div>
      <LineCard id="rd1" wide title="Requests per day" meta={`Hosted ORS requests, all roles, against ${num(dailyLimit)} per day`} xHead="Day"
        xs={days.map((d) => dayLabel(d.date))} fmt={num} yMax={Math.max(dailyLimit, t.peakDayRequests)} yTicks={[0, reviewThreshold, dailyLimit]}
        refLine={[{ y: reviewThreshold, label: `Review at ${num(reviewThreshold)}` }, { y: dailyLimit, label: `Daily limit ${num(dailyLimit)}` }]}
        series={[{ name: "Requests", tone: "olive", values: days.map((d) => d.requests) }]} />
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
