// DU-6.1 (spec §5.6) — one serialized write queue per scenario. Pure: it never
// reads React state; every edit carries the exact payload its writer sends.
import type { Scenario } from "@workspace/api-client-react";

export const AUTOSAVE_DEBOUNCE_MS = 1000;
export const AUTOSAVE_UNDO_LIMIT = 20;
// Browsers reject keepalive fetches once in-flight keepalive bodies pass 64 KiB.
export const KEEPALIVE_MAX_CHARS = 60_000;

export type AutosaveField = "inputs" | "distanceBands" | "inboundDistanceBands";
export type AutosaveStatus = "idle" | "saving" | "saved" | "error";

/** `previous` is the draft value before this edit, recorded for undo. Absent = not undoable. */
export interface QueuedEdit { field: AutosaveField; payload: unknown; previous?: unknown }
export interface WriteQueueState { status: AutosaveStatus; error: unknown; canUndo: boolean }

export interface WriteQueueOpts {
  write(field: AutosaveField, payload: unknown, init?: RequestInit): Promise<Scenario>;
  /** Every ack, in send order. isLatest=false: a newer edit to this field was enqueued after the
   *  send, so the caller must not adopt `scenario` into local state (stale-response rejection). */
  onAck(field: AutosaveField, payload: unknown, scenario: Scenario, isLatest: boolean): void;
  onUndo(field: AutosaveField, previous: unknown): void;
  onChange(state: WriteQueueState): void;
  debounceMs?: number;
  undoLimit?: number;
}

export interface WriteQueue {
  enqueue(edit: QueuedEdit): void;
  flush(opts?: { keepalive?: boolean }): Promise<void>;
  undo(): void;
  reset(): void;
  readonly status: AutosaveStatus;
  readonly state: WriteQueueState;
}

// Whole-input first: its body carries the band lens too, so a band write after it only moves the lens forward.
const ORDER: readonly AutosaveField[] = ["inputs", "distanceBands", "inboundDistanceBands"];
// pagehide: the page is unloading, nothing can render this; the edit stays pending (a bfcache restore resends it).
const ignoreUnloadingKeepalive = () => undefined;

export function createWriteQueue(opts: WriteQueueOpts): WriteQueue {
  const debounceMs = opts.debounceMs ?? AUTOSAVE_DEBOUNCE_MS;
  const undoLimit = opts.undoLimit ?? AUTOSAVE_UNDO_LIMIT;
  const pending = new Map<AutosaveField, { rev: number; payload: unknown }>();
  const latestRev = new Map<AutosaveField, number>();
  const undoStack: { field: AutosaveField; previous: unknown }[] = [];
  let rev = 0;
  // MPR-11 SF3 — bumped by reset(): a write that was in flight across a reset is discarded, never retained or surfaced.
  let generation = 0;
  let sending: { field: AutosaveField; payload: unknown } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let draining = false;
  let status: AutosaveStatus = "idle";
  let error: unknown = null;
  let waiters: { resolve: () => void; reject: (e: unknown) => void }[] = [];

  const snapshot = (): WriteQueueState => ({ status, error, canUndo: undoStack.length > 0 });
  const setStatus = (next: AutosaveStatus, err: unknown = null) => { status = next; error = err; opts.onChange(snapshot()); };
  const settle = (failed: boolean, err?: unknown) => {
    const w = waiters;
    waiters = [];
    for (const x of w) if (failed) x.reject(err); else x.resolve();
  };

  async function drain(): Promise<void> {
    if (draining) return;
    draining = true;
    try {
      for (;;) {
        if (timer) return; // a debounce window reopened; its timer restarts the drain
        const field = ORDER.find(f => pending.has(f));
        if (!field) break;
        const edit = pending.get(field)!;
        pending.delete(field);
        sending = { field, payload: edit.payload };
        const gen = generation;
        let scenario: Scenario;
        try {
          scenario = await opts.write(field, edit.payload);
        } catch (err) {
          if (gen !== generation) continue; // reset() discarded this write; its failure is not news
          if (!pending.has(field)) pending.set(field, edit); // retain; a newer coalesced edit wins
          setStatus("error", err);
          settle(true, err);
          return;
        } finally {
          sending = null;
        }
        opts.onAck(field, edit.payload, scenario, latestRev.get(field) === edit.rev);
      }
      setStatus("saved");
      settle(false);
    } finally {
      draining = false;
    }
  }

  return {
    enqueue(edit) {
      rev += 1;
      latestRev.set(edit.field, rev);
      // One undo step per field window (OQ2): only the window's first edit records its previous.
      if ("previous" in edit && !pending.has(edit.field)) {
        undoStack.push({ field: edit.field, previous: edit.previous });
        if (undoStack.length > undoLimit) undoStack.shift();
      }
      pending.set(edit.field, { rev, payload: edit.payload });
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void drain(); }, debounceMs);
      setStatus("saving");
    },

    flush(o) {
      if (o?.keepalive) {
        const out = sending ? [sending] : [];
        for (const f of ORDER) {
          const p = pending.get(f);
          if (p) out.push({ field: f, payload: p.payload });
        }
        for (const e of out) {
          const keepalive = JSON.stringify(e.payload).length <= KEEPALIVE_MAX_CHARS;
          opts.write(e.field, e.payload, { keepalive }).catch(ignoreUnloadingKeepalive);
        }
        return Promise.resolve();
      }
      if (timer) { clearTimeout(timer); timer = null; }
      if (!draining && pending.size === 0) return Promise.resolve();
      const done = new Promise<void>((resolve, reject) => waiters.push({ resolve, reject }));
      if (status === "error") setStatus("saving"); // Retry
      void drain();
      return done;
    },

    undo() {
      const last = undoStack.pop();
      if (!last) return;
      opts.onChange(snapshot());
      opts.onUndo(last.field, last.previous);
    },

    reset() {
      if (timer) { clearTimeout(timer); timer = null; }
      generation += 1;
      pending.clear();
      undoStack.length = 0;
      for (const f of ORDER) latestRev.set(f, ++rev); // any in-flight ack is now stale
      setStatus(draining ? "saving" : "idle");
      settle(false);
    },

    get status() { return status; },
    get state() { return snapshot(); },
  };
}
