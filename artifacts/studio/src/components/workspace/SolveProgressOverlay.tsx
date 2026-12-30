import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useElapsed, type ElapsedJobStatus } from "@/lib/useElapsed";
import { SOLVE_QUIPS, QUIP_INTERVAL_MS } from "@/lib/solveQuips";

/**
 * CH4UX-5 — the whole solve lifecycle, owned by Workspace.tsx.
 *
 * `"idle"` — nothing running; this overlay is unmounted.
 * `"saving"` — a dirty localInputs draft is being persisted before solve.
 * `"solving"` — the job has been enqueued and/or is being polled.
 * `"failed"` — the save, the enqueue, or the job itself ended in an error.
 *
 * This type has exactly two consumers — this component and
 * `Workspace.tsx`'s `solvePhase` state.
 */
export type SolvePhase = "idle" | "saving" | "solving" | "failed";

export interface SolveProgressOverlayProps {
  /** The ONLY mount control. `open` is derived internally as
   * `phase !== "idle"`, deliberately: a separate `open` prop would let a
   * caller pass a contradictory pair that TypeScript cannot rule out. */
  phase: SolvePhase;
  queuedAt?: Date | string | number | null;
  startedAt?: Date | string | number | null;
  finishedAt?: Date | string | number | null;
  jobStatus?: ElapsedJobStatus;
  /** The server's safe public message. Never a raw diagnostic. */
  errorMessage?: string | null;
  /** Close the overlay and open Optimization Parameters so the student can
   * change something before rerunning. The only retry path — a solve that just
   * failed is unlikely to succeed unchanged, so there is no blind retry. */
  onAdjust: () => void;
  /** MPR-4a (O11) — hide the overlay while the solve keeps running. Not a
   * cancel: the API has none. */
  onKeepWorking: () => void;
  /** Dismiss and stay put. */
  onClose: () => void;
  /** MPF-1 (F9) — "connection": the server was unreachable, so the action is Try Again, not Adjust. */
  errorKind?: "solver" | "connection";
  onTryAgain?: () => void;
  /** ROAD — the "saving" phase is the pre-solve road fetch (can take up to two minutes). */
  fetchingRoad?: boolean;
}

// CH4UX-5 — a Radix AlertDialog, NOT a bare `fixed inset-0` div and NOT
// `Dialog`. A plain div blocks pointer events at best: it does not make the
// background inert to keyboard or assistive technology, does not trap or
// restore focus, exposes no `aria-modal`, and cannot stop a Leaflet/portal
// layer painting above it. `Dialog`'s `DialogContent` hardcodes an X close
// control with no opt-out seam, which disqualifies it for a surface that is
// deliberately inescapable while running. AlertDialog already suppresses
// outside-click dismissal, so only Escape needs explicit prevention.
//
// There is nothing to cancel: the API has no cancel endpoint
// (`/scenarios/{id}/solve-jobs/{jobId}` is GET-only), so offering a cancel
// affordance would be a lie. "Keep Working" (MPR-4a) only hides this overlay.
export function SolveProgressOverlay({
  phase,
  queuedAt,
  startedAt,
  finishedAt,
  jobStatus,
  errorMessage,
  onAdjust,
  onClose,
  onKeepWorking,
  errorKind = "solver",
  onTryAgain,
  fetchingRoad,
}: SolveProgressOverlayProps) {
  const open = phase !== "idle";
  // MPR-9b F1 — Radix keeps the content mounted for its exit animation after
  // `phase` goes idle; render that last non-idle body, so a successful solve
  // fades out as "running" instead of flashing the failed card.
  const lastPhase = useRef<Exclude<SolvePhase, "idle">>("solving");
  if (phase !== "idle") lastPhase.current = phase;
  const shown = lastPhase.current;
  const running = shown === "saving" || shown === "solving";

  const elapsed = useElapsed({ queuedAt, startedAt, finishedAt, status: jobStatus });

  // CH4UX-6 review (Finding 3) — claim focus explicitly when the overlay
  // opens. MEASURED in jsdom, not assumed: without this, pressing Solve
  // leaves `document.activeElement === document.body`, and it STAYS there
  // across a macrotask and an animation frame.
  //
  // Since MPR-4a the trigger is `button-run-optimizer` itself, which
  // `solvePhase !== "idle"` has just DISABLED, so Radix's focus return is a
  // no-op and focus can fall to <body>.
  //
  // Net effect without the `onOpenAutoFocus` handler below: a keyboard user
  // sits on <body>, OUTSIDE a modal that has set `body { pointer-events:
  // none }`.
  //
  // Done via `onOpenAutoFocus` rather than a `useEffect` keyed on `open`: a
  // userland effect would race Radix's own `FocusScope` mount-time auto-focus,
  // whereas `onOpenAutoFocus` is the documented hook Radix fires exactly once,
  // after the content and its FocusScope already exist, precisely so a caller
  // can redirect that focus. (Measured in jsdom: on the commit where `open`
  // flips true, `contentRef.current` is still null inside a parent effect —
  // Radix mounts this content through `Presence` — so a `useEffect`-based
  // version would be a silent no-op there regardless of the race.)
  const contentRef = useRef<HTMLDivElement>(null);
  const [quipIndex, setQuipIndex] = useState(0);
  useEffect(() => {
    if (!open || !running) {
      setQuipIndex(0);
      return;
    }
    const id = setInterval(() => {
      setQuipIndex(i => (i + 1) % SOLVE_QUIPS.length);
    }, QUIP_INTERVAL_MS);
    return () => clearInterval(id);
  }, [open, running]);

  return (
    <AlertDialog open={open}>
      <AlertDialogContent
        ref={contentRef}
        data-testid="solve-progress-overlay"
        className="max-w-sm"
        // See the focus note above. Radix's default hunts for the first
        // focusable child; the running branch has none, and the fallback
        // lands on <body> — outside the modal. Point it at the container,
        // which carries Radix's own `tabIndex={-1}`.
        //
        // Gated on `running`, matching this handler's actual job: the
        // redirect below exists ONLY because the running branch has no
        // focusable child for Radix's own default to land on (see the note
        // above). The failed branch has two — Close and an `autoFocus`
        // Adjust — so Radix's default already does the right thing there and
        // this handler has nothing to add. CH4UX-6 follow-up review raised
        // the concern that an unconditional version of this handler could
        // race a cold mount straight into "failed" (a synchronous
        // save/enqueue rejection collapsing "saving"/"solving" and "failed"
        // into one batch) and steal focus from Adjust's `autoFocus`.
        // MEASURED, not assumed, that this is narrower than it sounds:
        // traced against @radix-ui/react-focus-scope's actual source and
        // confirmed with a throwaway probe, React commits a host element's
        // `autoFocus` during the mutation phase, strictly before any passive
        // effect — including the one that would dispatch the
        // `onMountAutoFocus` event this handler is wired to. That effect's
        // own `hasFocusedCandidate` check is therefore already true by the
        // time it runs whenever a focusable `autoFocus` child exists, so it
        // never dispatches at all; this handler is provably unreachable on
        // that exact path regardless of the guard. The guard is kept anyway
        // because it makes the handler's actual scope match its stated
        // intent (only the no-focusable-child branch needs a redirect), and
        // it costs nothing — but do not cite "prevented a live focus theft
        // on cold-mount-into-failed" as its justification; that path was
        // never reachable to begin with. See
        // `SolveProgressOverlay.test.tsx`'s "leaves focus on Adjust..." test
        // for the full measurement.
        onOpenAutoFocus={e => {
          if (!running) return;
          e.preventDefault();
          contentRef.current?.focus();
        }}
        // Radix restores focus, on close, to whatever was focused when this
        // FocusScope MOUNTED — here the Run Optimizer button, which is
        // disabled while running, so that restore is a no-op and
        // Close/Adjust/Keep Working would leave focus on <body> — the mirror
        // of the open-side hole `onOpenAutoFocus` above fixes. Redirect to the
        // Run Optimizer trigger instead: at the
        // moment Close is clicked the phase is still "failed" and the
        // trigger is still disabled, but that same click synchronously calls
        // `resetSolveState()` (see `Workspace.tsx`'s `onClose`), which
        // re-enables it before this unmount effect runs — so by the time
        // `onCloseAutoFocus` fires, the trigger is already focusable.
        onCloseAutoFocus={e => {
          // whole-branch review, M5 — only suppress Radix's own restore when
          // the trigger is actually there to take focus. Unconditionally
          // calling preventDefault() and then finding no node would strand
          // focus on <body> with Radix's restore also suppressed — worse
          // than doing nothing.
          const trigger = document.querySelector<HTMLElement>('[data-testid="button-run-optimizer"]');
          if (!trigger) return;
          e.preventDefault();
          trigger.focus();
        }}
        // Radix fires this before any close attempt. Prevented while running
        // so Escape cannot dismiss a surface with no cancel behind it.
        onEscapeKeyDown={e => {
          if (running) e.preventDefault();
        }}
      >
        {running ? (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="flex items-center gap-2 font-heading">
                <Loader2 className="w-4 h-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                Running the optimizer
              </AlertDialogTitle>
              {/* The ONLY live region. The clock below must not be one, or a
                  screen reader announces it once per second. */}
              <AlertDialogDescription aria-live="polite" data-testid="solve-progress-phase">
                {shown === "saving" ? (fetchingRoad ? "Fetching road distances…" : "Saving changes…") : "Solving…"}
              </AlertDialogDescription>
            </AlertDialogHeader>

            {!fetchingRoad && (
              <p
                className="text-sm text-muted-foreground"
                aria-hidden="true"
                data-testid="solve-progress-quip"
              >
                {SOLVE_QUIPS[quipIndex]}
              </p>
            )}

            {elapsed.label && (
              <p className="text-xs font-mono text-muted-foreground" data-testid="solve-progress-elapsed">
                {elapsed.label}
              </p>
            )}

            <AlertDialogFooter>
              <Button type="button" variant="outline" onClick={onKeepWorking} data-testid="solve-progress-keep-working">
                Keep Working
              </Button>
            </AlertDialogFooter>
          </>
        ) : (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="font-heading">
                {errorKind === "connection" ? "Couldn't reach the server" : "The solve didn't finish"}
              </AlertDialogTitle>
              <AlertDialogDescription role="alert" data-testid="solve-progress-error">
                {errorMessage ?? "The solver did not complete. Try again."}
              </AlertDialogDescription>
            </AlertDialogHeader>

            {elapsed.label && (
              <p className="text-xs font-mono text-muted-foreground" data-testid="solve-progress-elapsed">
                {elapsed.label}
              </p>
            )}

            <AlertDialogFooter>
              <Button type="button" variant="outline" onClick={onClose} data-testid="solve-progress-close">
                Close
              </Button>
              {errorKind === "connection" ? (
                <Button type="button" autoFocus onClick={onTryAgain} data-testid="solve-progress-try-again">
                  Try Again
                </Button>
              ) : (
                <Button type="button" autoFocus onClick={onAdjust} data-testid="solve-progress-adjust">
                  Adjust &amp; Re-solve
                </Button>
              )}
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
