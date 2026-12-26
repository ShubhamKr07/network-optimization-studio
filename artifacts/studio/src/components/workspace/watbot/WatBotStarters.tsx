import type { ModelTutor } from "@workspace/api-client-react";
import { orderStarters } from "@/lib/watbotStarters";

export function WatBotStarters({ chapter, tutor, activeTab, viewLabel, disabled, onPick }: {
  chapter: string; tutor: ModelTutor; activeTab: string | null; viewLabel: string | null; disabled: boolean;
  onPick: (text: string, generic: boolean) => void;
}) {
  if (!tutor.fixedQuestions.length) return null;
  // F11/F18: the open view's starters lead (an authored one, else a generated one), other views' starters are demoted.
  const questions = orderStarters(tutor.fixedQuestions, activeTab, viewLabel);
  return (
    <section aria-label={`${chapter} questions from your instructor`} className="flex flex-col gap-2">
      <h3 className="font-mono text-[11px] tracking-widest text-muted-foreground">{chapter.toUpperCase()} · QUESTIONS FROM YOUR INSTRUCTOR</h3>
      {questions.map((q, i) => (
        <button key={q.id} type="button" disabled={disabled} onClick={() => onPick(q.text, q.generic)}
          className="flex min-h-11 items-start gap-2 rounded-md border px-3 py-2 text-left text-sm hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60">
          <span className="font-mono text-[11px] text-muted-foreground">Q{i + 1}</span>
          <span className="flex-1">{q.text}</span>
          {q.badge === "this-view" && <span className="rounded-full border px-2 font-mono text-[11px]">For this view</span>}
          {q.badge === "other-view" && <span className="rounded-full border px-2 font-mono text-[11px] text-muted-foreground">For another view</span>}
        </button>
      ))}
    </section>
  );
}
