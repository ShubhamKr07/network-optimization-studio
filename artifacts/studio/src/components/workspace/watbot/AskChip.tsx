import { createContext, useContext } from "react";
import { cn } from "@/lib/utils";

/** Provided by Workspace: opens WatBot and asks, after the autosave flush (Phase 6 D18). */
export const WatBotAskContext = createContext<((question: string) => void) | null>(null);

/** An inline "Ask WatBot" chip. Renders nothing outside a provider (e.g. a tab mounted standalone). */
export function AskChip({ question, children, className, disabled, ...rest }: {
  question: string; children: React.ReactNode; className?: string; disabled?: boolean; "data-testid"?: string;
}) {
  const ask = useContext(WatBotAskContext);
  if (!ask) return null;
  return (
    <button type="button" disabled={disabled} onClick={() => ask(question)} data-testid={rest["data-testid"]}
      className={cn("rounded-full border px-3 py-1 text-xs hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60", className)}>
      {children}
    </button>
  );
}
