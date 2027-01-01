import { useState, type ReactElement } from "react";
import { Settings } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useListCohorts, type Cohort } from "@workspace/api-client-react";
import { NewCohortDialog } from "./NewCohortDialog";
import { CohortSettingsDialog } from "./CohortSettingsDialog";
import { PrepareForClass } from "./PrepareForClass";
import { ActivityCard } from "./ActivityCard";
import { StudentsTab } from "./StudentsTab";
import { ModelsTab } from "./ModelsTab";
import { ExpiryBanner } from "./ExpiryBanner";
import { putCohort, dropCohort } from "./cohortCache";

// Tabs are appended by later tasks as their content lands; each entry is [key, label, component].
const TABS: Array<[string, string, (p: { cohort: Cohort }) => ReactElement]> = [
  ["thisWeek", "This week", ({ cohort }) => <ThisWeek cohort={cohort} />],
  ["students", "Students", ({ cohort }) => <StudentsTab cohort={cohort} />],
  ["models", "Models", ({ cohort }) => <ModelsTab cohort={cohort} />],
];

function ThisWeek({ cohort }: { cohort: Cohort }) {
  return (
    <section aria-label="This week" className="grid gap-3">
      <PrepareForClass cohort={cohort} />
      <ActivityCard cohortId={cohort.id} />
      <p data-testid="text-joined-count" className="text-sm">{cohort.joinedCount} {cohort.joinedCount === 1 ? "student has" : "students have"} joined.</p>
    </section>
  );
}

export function InstructorPanel() {
  const queryClient = useQueryClient();
  const list = useListCohorts();
  const [picked, setPicked] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get("cohort");
    return raw && /^\d+$/.test(raw) ? Number(raw) : null;
  });
  const [tab, setTab] = useState(TABS[0]![0]);
  const [newOpen, setNewOpen] = useState(false);
  const [gearOpen, setGearOpen] = useState(false);

  if (list.isError) return <div className="py-10 text-center text-sm">Couldn't load your cohorts. <button type="button" className="underline" onClick={() => void list.refetch()}>Retry</button></div>;
  if (!list.data) return <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>;
  const items = list.data.items;
  const cohort = items.find((c) => c.id === picked) ?? items[0];
  const Active = TABS.find(([k]) => k === tab)![2];

  return (
    <div data-testid="instructor-panel" className="px-7 pb-10 pt-4">
      <div className="flex flex-wrap items-center gap-2.5 border-b border-border pb-3">
        <h1 className="mr-2 text-base font-semibold">Instructor Panel</h1>
        {cohort && (
          <label className="text-[13px]">Cohort{" "}
            <select data-testid="cohort-switcher" value={cohort.id} onChange={(e) => setPicked(Number(e.target.value))} className="rounded-md py-1">
              {items.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" data-testid="button-new-cohort" className="rounded-md border border-input px-3 py-1 text-[13px]" onClick={() => setNewOpen(true)}>New Cohort</button>
        {cohort && <button type="button" data-testid="button-cohort-settings" aria-label="Cohort Settings" className="grid size-8 place-items-center rounded-md border border-input" onClick={() => setGearOpen(true)}><Settings className="size-4" aria-hidden="true" /></button>}
      </div>
      {!cohort ? (
        <p data-testid="empty-cohorts" className="py-10 text-center text-sm">You have no cohorts yet. Create your first cohort to get a class link.</p>
      ) : (
        <>
          <div className="mt-4"><h2 data-testid="cohort-title" className="text-lg font-semibold">{cohort.name}</h2>{cohort.term && <p className="text-[13px] text-muted-foreground">{cohort.term}</p>}</div>
          <ExpiryBanner cohortId={cohort.id} deletesOn={cohort.deletesOn} />
          <div role="tablist" aria-label="Cohort sections" className="mb-3.5 mt-4 flex gap-0.5 border-b border-border">
            {TABS.map(([k, label]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3.5 py-2 text-sm ${tab === k ? "border-primary font-semibold" : "border-transparent text-muted-foreground"}`}>{label}</button>)}
          </div>
          <div role="tabpanel"><Active cohort={cohort} /></div>
          <CohortSettingsDialog key={cohort.id} cohort={cohort} open={gearOpen} onOpenChange={setGearOpen} onDeleted={() => { dropCohort(queryClient, cohort.id); setPicked(null); }} />
        </>
      )}
      <NewCohortDialog open={newOpen} onOpenChange={setNewOpen} onCreated={(c) => { putCohort(queryClient, c); setPicked(c.id); }} />
    </div>
  );
}
