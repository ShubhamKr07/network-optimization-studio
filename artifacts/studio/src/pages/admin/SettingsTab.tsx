import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type AdminSetting, getGetAdminSettingsQueryKey, useGetAdminSettings, usePutAdminSetting, useResetAdminSetting,
} from "@workspace/api-client-react";
import { describeWriteError } from "@/lib/describeWriteError";

const SOURCE_LABEL = { db: "Set here", env: "From the environment", default: "Default" } as const;
const field = "rounded-md border border-input bg-card px-2 py-1 text-sm";
const btn = "rounded-md border border-input px-3 py-1 text-[13px] hover:bg-secondary disabled:opacity-50";

function Row({ s }: { s: AdminSetting }) {
  const queryClient = useQueryClient();
  const put = usePutAdminSetting();
  const reset = useResetAdminSetting();
  const initial = Array.isArray(s.value) ? s.value.join("\n") : String(s.value);
  const [text, setText] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const busy = put.isPending || reset.isPending;
  // An emptied number box is Number("") === 0, which would silently switch a limit off.
  const invalidNumber = s.kind === "number" && (text.trim() === "" || !Number.isFinite(Number(text)));
  const refresh = () => void queryClient.invalidateQueries({ queryKey: getGetAdminSettingsQueryKey() });
  const onSuccess = () => { setError(null); refresh(); };
  const fail = (e: unknown) => setError(describeWriteError(e, "Could not save the setting."));

  function save() {
    const value = s.kind === "number" ? Number(text) : text.split("\n").map((l) => l.trim().toLowerCase()).filter(Boolean);
    put.mutate({ key: s.key, data: { value } }, { onSuccess, onError: fail });
  }
  return (
    <li data-testid={`setting-row-${s.key}`} className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h3 className="text-sm font-semibold">{s.label}</h3>
        <span className="text-xs text-muted-foreground">{SOURCE_LABEL[s.source]}</span>
        {s.source === "db" && s.updatedBy && <span className="text-xs text-muted-foreground">last changed by {s.updatedBy}{s.updatedAt ? ` on ${s.updatedAt.slice(0, 10)}` : ""}</span>}
      </div>
      <p className="mt-1 text-[13px] text-muted-foreground">{s.description}</p>
      <div className="mt-2 flex flex-wrap items-start gap-2">
        {s.kind === "number"
          ? <input type="number" aria-label={s.label} className={`${field} w-32`} value={text} min={s.bounds.min} max={s.bounds.max} step="any" onChange={(e) => setText(e.target.value)} />
          : <textarea aria-label={s.label} className={`${field} h-40 w-full max-w-md font-mono`} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />}
        <button type="button" className={btn} disabled={busy || text === initial || invalidNumber} onClick={save}>Save</button>
        {s.source === "db" && <button type="button" className={btn} disabled={busy} onClick={() => reset.mutate({ key: s.key }, { onSuccess, onError: fail })}>Reset</button>}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {s.kind === "number" ? `Allowed ${s.bounds.min} to ${s.bounds.max}. Default ${String(s.default)}.` : `One domain per line, at most ${s.bounds.max}.`}
      </p>
      {error && <p role="alert" className="mt-1 text-[13px] text-destructive">{error}</p>}
    </li>
  );
}

export function SettingsTab() {
  const q = useGetAdminSettings();
  if (q.isError) return <div className="py-10 text-center text-sm">Couldn't load the settings. <button type="button" className="underline" onClick={() => void q.refetch()}>Retry</button></div>;
  if (!q.data) return <div className="py-10 text-center text-sm text-muted-foreground">Loading…</div>;
  return (
    <section aria-label="Settings" className="col-span-full">
      <p className="mb-3 text-[13px] text-muted-foreground">The email-code rules (10 minutes, 5 tries, 3 sends an hour) and the 2-student threshold floor are fixed in code.</p>
      <ul className="grid gap-3">{q.data.items.map((s) => <Row key={`${s.key}|${s.source}|${JSON.stringify(s.value)}`} s={s} />)}</ul>
    </section>
  );
}
