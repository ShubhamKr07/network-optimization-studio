import { useEffect, useRef, useState, type ReactNode } from "react";
import { History, X } from "lucide-react";
import type { ModelTutor, WatBotStatus } from "@workspace/api-client-react";
import type { WorkspaceView } from "@/lib/workspaceView";
import { buildContextChip } from "./contextChip";
import { WatBotStarters } from "./WatBotStarters";
import { WatBotGlyph } from "./WatBotLauncher";
import { CohortPrivacyBanner } from "./CohortPrivacyBanner";

export type AskOptions = { tab: string | null; includeContext: boolean; starter?: "view-generic" };
const MAX_QUESTION_CHARS = 2000;

export function WatBotPanel(props: {
  status: WatBotStatus | undefined; modelId: string; chapter: string; tutor: ModelTutor | undefined; view: WorkspaceView | null;
  scenario: { name: string; inputs?: unknown } | null; busy?: boolean; hasMessages?: boolean;
  onAsk: (question: string, opts: AskOptions) => void; onClose: () => void; onOpenHistory: () => void;
  /** MPR-7 (D13): at tablet widths the panel is a sheet over the page; otherwise a docked grid column. */
  sheet?: boolean;
  children?: ReactNode;
}) {
  const { status } = props;
  const [contextOn, setContextOn] = useState(true);
  const [draft, setDraft] = useState("");
  const chip = buildContextChip(props.view, props.scenario);
  // Spec §4: the chip "updates on tab or scenario change" — a removed chip comes back when its label changes.
  useEffect(() => setContextOn(true), [chip?.label]);
  const unavailable = status ? !status.available : false;
  const studentLimited = status ? status.studentRemaining === 0 : false;
  const projectLimited = status?.projectCapReached ?? false;
  const blocked = unavailable || studentLimited || projectLimited;
  const inputDisabled = blocked || !!props.busy;
  const inputRef = useRef<HTMLInputElement>(null);
  const wasBusy = useRef(false);
  // A11y: the input is disabled while answering (focus drops to body); give it back when the answer
  // ends — but only if focus was actually lost, never steal it from another control.
  useEffect(() => {
    const a = document.activeElement;
    if (wasBusy.current && !props.busy && (!a || a === document.body)) inputRef.current?.focus();
    wasBusy.current = !!props.busy;
  }, [props.busy]);
  const asideRef = useRef<HTMLElement>(null);
  // A11y: the panel mounts after the map in DOM order; move focus in on open (input, else the region).
  useEffect(() => { (inputRef.current && !inputRef.current.disabled ? inputRef.current : asideRef.current)?.focus(); }, []);
  const ask = (q: string, generic = false) => { if (q.trim()) props.onAsk(q.trim(), { tab: chip?.tab ?? null, includeContext: contextOn && !!chip, ...(generic ? { starter: "view-generic" as const } : {}) }); };

  return (
    <aside ref={asideRef} tabIndex={-1} aria-label="WatBot"
      // F2 — Esc closes the panel (onClose returns focus to the opener); a nested control that handled Esc itself wins.
      onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) { e.stopPropagation(); props.onClose(); } }} data-layout={props.sheet ? "sheet" : "dock"}
      className={`flex flex-col border-l bg-background outline-none ${props.sheet ? "fixed inset-y-0 right-0 z-[75] w-[min(420px,100%)] shadow-xl" : "w-[380px] flex-shrink-0"}`} data-testid="watbot-panel">
      <header className="flex h-11 items-center gap-2 border-b pl-3.5 pr-2">
        <WatBotGlyph className="size-3.5" />
        <b className="font-serif text-sm">WatBot</b>
        {unavailable && <span className="rounded border border-warning-border bg-warning-bg px-2 text-xs font-semibold text-warning">Unavailable</span>}
        {(studentLimited || projectLimited) && <span className="rounded border border-warning-border bg-warning-bg px-2 text-xs font-semibold text-warning">Limit reached</span>}
        <span className="flex-1" />
        <button type="button" aria-label="Conversation history" disabled={!!props.busy} onClick={props.onOpenHistory} className="grid size-8 place-items-center rounded hover:bg-muted"><History className="size-4" aria-hidden="true" /></button>
        <button type="button" aria-label="Close WatBot panel" onClick={props.onClose} className="grid size-8 place-items-center rounded hover:bg-muted"><X className="size-4" aria-hidden="true" /></button>
      </header>
      <CohortPrivacyBanner />
      {chip && contextOn && (
        <div className="flex items-center gap-1.5 border-b bg-muted/50 px-3.5 py-2">
          <span className="flex-shrink-0 font-mono text-xs tracking-widest text-muted-foreground">LOOKING AT</span>
          <span title={chip.label} className="inline-flex h-6 min-w-0 items-center gap-1 rounded-full border px-2 font-mono text-xs">
            <span className="truncate">{chip.label}</span>
            <button type="button" aria-label="Remove context" onClick={() => setContextOn(false)} className="ml-1 grid size-6 flex-shrink-0 place-items-center"><X className="size-3" aria-hidden="true" /></button>
          </span>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3.5">
        {unavailable && <Notice title="WatBot is unavailable right now" body="Your conversation is saved and resumes when it is back." />}
        {studentLimited && <Notice title="You've asked 50 questions in the last 24 hours"
          body={`You can ask again ${status?.studentResetAt ? `after ${new Date(status.studentResetAt).toLocaleString()}` : "soon"}. Your conversation is saved.`} />}
        {projectLimited && !studentLimited && <Notice title="WatBot has reached its monthly limit" body="It will be back next month. Your conversation is saved." />}
        {!props.hasMessages && props.tutor && (
          <WatBotStarters chapter={props.chapter} tutor={props.tutor} activeTab={chip?.tab ?? null} viewLabel={props.view?.label ?? null} disabled={blocked || !!props.busy} onPick={ask} />
        )}
        {props.children}
      </div>
      <form className="border-t px-4 py-2.5" onSubmit={(e) => { e.preventDefault(); ask(draft); setDraft(""); }}>
        <div className="flex gap-2">
          <input ref={inputRef} type="text" aria-label="Ask WatBot" maxLength={MAX_QUESTION_CHARS} disabled={inputDisabled}
            placeholder={unavailable ? "WatBot is unavailable" : blocked ? "Question limit reached" : props.busy ? "WatBot is answering…" : props.hasMessages ? "Ask a follow-up…" : props.modelId === "super-model" ? "Ask about this model…" : "Ask about this chapter…"}
            value={draft} onChange={(e) => setDraft(e.target.value)} className="h-9 min-w-0 flex-1 rounded-md border px-3 text-sm placeholder:text-muted-foreground disabled:bg-muted" />
          <button type="submit" aria-label="Send question" disabled={inputDisabled} className="size-9 rounded-md bg-primary text-primary-foreground disabled:bg-muted disabled:text-muted-foreground">↵</button>
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">Answers come from the course materials and cite them.</p>
      </form>
    </aside>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <div role="status" className="rounded-md border border-warning-border bg-warning-bg px-3.5 py-2.5 text-sm text-warning">
      <b className="font-semibold">{title}</b><br />{body}
    </div>
  );
}
