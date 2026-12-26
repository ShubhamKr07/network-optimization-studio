import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createWriteQueue, AUTOSAVE_DEBOUNCE_MS, KEEPALIVE_MAX_CHARS, type WriteQueueOpts, type AutosaveField } from "@/lib/autosave";
import type { Scenario } from "@workspace/api-client-react";

type Call = { field: AutosaveField; payload: unknown; init?: RequestInit; resolve: (s: Scenario) => void; reject: (e: unknown) => void };
const row = (n: number) => ({ id: 1, inputs: { n } }) as unknown as Scenario;

function harness(over: Partial<WriteQueueOpts> = {}) {
  const calls: Call[] = [];
  const opts = {
    write: vi.fn((field: AutosaveField, payload: unknown, init?: RequestInit) =>
      new Promise<Scenario>((resolve, reject) => calls.push({ field, payload, init, resolve, reject }))),
    onAck: vi.fn(),
    onUndo: vi.fn(),
    onChange: vi.fn(),
    ...over,
  };
  return { q: createWriteQueue(opts), opts, calls };
}
const tick = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createWriteQueue (DU-6.1, spec §5.6)", () => {
  it("debounces 1000 ms and the constant is 1000", async () => {
    expect(AUTOSAVE_DEBOUNCE_MS).toBe(1000);
    const { q, opts } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    expect(q.status).toBe("saving");
    await vi.advanceTimersByTimeAsync(999);
    expect(opts.write).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(opts.write).toHaveBeenCalledWith("inputs", { a: 1 });
  });

  it("coalesces edits to the same field inside the window (last payload wins, one write)", async () => {
    const { q, opts } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(500);
    q.enqueue({ field: "inputs", payload: { a: 2 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(opts.write).toHaveBeenCalledTimes(1);
    expect(opts.write).toHaveBeenCalledWith("inputs", { a: 2 });
  });

  it("keeps one request in flight; a later edit waits for the ack", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    q.enqueue({ field: "inputs", payload: { a: 2 } });
    await vi.advanceTimersByTimeAsync(5000);
    expect(opts.write).toHaveBeenCalledTimes(1);
    calls[0].resolve(row(1));
    await tick();
    expect(opts.write).toHaveBeenCalledTimes(2);
    expect(opts.write).toHaveBeenLastCalledWith("inputs", { a: 2 });
  });

  it("marks an ack stale (isLatest=false) when a newer edit to the field was enqueued after the send", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    q.enqueue({ field: "inputs", payload: { a: 2 } });
    calls[0].resolve(row(1));
    await tick();
    expect(opts.onAck).toHaveBeenLastCalledWith("inputs", { a: 1 }, row(1), false);
    await vi.advanceTimersByTimeAsync(1000);
    calls[1].resolve(row(2));
    await tick();
    expect(opts.onAck).toHaveBeenLastCalledWith("inputs", { a: 2 }, row(2), true);
    expect(q.status).toBe("saved");
  });

  it("sends inputs before distanceBands before inboundDistanceBands", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inboundDistanceBands", payload: [1] });
    q.enqueue({ field: "distanceBands", payload: [2] });
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    for (let i = 0; i < 3; i++) { calls[i].resolve(row(i)); await tick(); }
    expect(opts.write.mock.calls.map(c => c[0])).toEqual(["inputs", "distanceBands", "inboundDistanceBands"]);
  });

  it("retains a failed edit, reports the error, and flush() retries the same payload", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    const err = new Error("boom");
    calls[0].reject(err);
    await tick();
    expect(q.status).toBe("error");
    expect(q.state.error).toBe(err);
    expect(opts.onChange).toHaveBeenLastCalledWith({ status: "error", error: err, canUndo: false });
    const retried = q.flush();
    await tick();
    expect(opts.write).toHaveBeenLastCalledWith("inputs", { a: 1 });
    calls[1].resolve(row(1));
    await expect(retried).resolves.toBeUndefined();
    expect(q.status).toBe("saved");
  });

  it("a newer edit coalesces into a retained failure", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    calls[0].reject(new Error("x"));
    await tick();
    q.enqueue({ field: "inputs", payload: { a: 3 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(opts.write).toHaveBeenLastCalledWith("inputs", { a: 3 });
  });

  it("flush() skips the debounce, resolves after the ack, and rejects on failure", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "distanceBands", payload: [5] });
    const p = q.flush();
    await tick();
    expect(opts.write).toHaveBeenCalledTimes(1);
    calls[0].resolve(row(0));
    await expect(p).resolves.toBeUndefined();
    q.enqueue({ field: "distanceBands", payload: [6] });
    const p2 = q.flush();
    await tick();
    calls[1].reject(new Error("nope"));
    await expect(p2).rejects.toThrow("nope");
  });

  it("flush() on an empty queue resolves immediately", async () => {
    const { q } = harness();
    await expect(q.flush()).resolves.toBeUndefined();
    expect(q.status).toBe("idle");
  });

  it("records one undo entry per field window, with the window's first previous value", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 }, previous: { a: 0 } });
    q.enqueue({ field: "inputs", payload: { a: 2 }, previous: { a: 1 } });
    expect(q.state.canUndo).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    calls[0].resolve(row(2));
    await tick();
    q.enqueue({ field: "distanceBands", payload: [9], previous: [8] });
    q.undo();
    expect(opts.onUndo).toHaveBeenLastCalledWith("distanceBands", [8]);
    q.undo();
    expect(opts.onUndo).toHaveBeenLastCalledWith("inputs", { a: 0 });
    expect(q.state.canUndo).toBe(false);
    q.undo();
    expect(opts.onUndo).toHaveBeenCalledTimes(2);
  });

  it("keeps only the last 20 undo entries", async () => {
    const { q, opts, calls } = harness();
    for (let i = 0; i < 25; i++) {
      q.enqueue({ field: "inputs", payload: { a: i + 1 }, previous: { a: i } });
      await vi.advanceTimersByTimeAsync(1000);
      calls[i].resolve(row(i));
      await tick();
    }
    for (let i = 0; i < 25; i++) q.undo();
    expect(opts.onUndo).toHaveBeenCalledTimes(20);
    expect(opts.onUndo).toHaveBeenLastCalledWith("inputs", { a: 5 });
  });

  it("an edit without previous is not undoable", () => {
    const { q } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    expect(q.state.canUndo).toBe(false);
  });

  it("reset() drops pending work and undo entries, and marks the in-flight ack stale", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 }, previous: { a: 0 } });
    await vi.advanceTimersByTimeAsync(1000);
    q.enqueue({ field: "distanceBands", payload: [1], previous: [0] });
    q.reset();
    expect(q.state.canUndo).toBe(false);
    calls[0].resolve(row(1));
    await tick();
    expect(opts.onAck).toHaveBeenLastCalledWith("inputs", { a: 1 }, row(1), false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(opts.write).toHaveBeenCalledTimes(1);
    expect(q.status).toBe("saved");
  });

  it("reset() during an in-flight write that then FAILS does not re-queue it or flip status to error (MPR-11 SF3)", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    q.reset();
    calls[0].reject(new Error("boom"));
    await tick();
    expect(q.status).not.toBe("error");
    await vi.advanceTimersByTimeAsync(5000);
    expect(opts.write).toHaveBeenCalledTimes(1);
    expect(q.state.error).toBeNull();
  });

  it("an edit enqueued after reset still saves when the pre-reset write fails (MPR-11 SF3)", async () => {
    const { q, opts, calls } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);
    q.reset();
    q.enqueue({ field: "inputs", payload: { a: 2 } });
    calls[0].reject(new Error("boom"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(opts.write).toHaveBeenLastCalledWith("inputs", { a: 2 });
  });

  it("flush({keepalive}) fires copies of in-flight + pending edits and leaves the queue unchanged", async () => {
    const { q, opts } = harness();
    q.enqueue({ field: "inputs", payload: { a: 1 } });
    await vi.advanceTimersByTimeAsync(1000);                 // { a: 1 } in flight
    q.enqueue({ field: "distanceBands", payload: [1] });
    const big = { blob: "x".repeat(KEEPALIVE_MAX_CHARS) };
    q.enqueue({ field: "inputs", payload: big });
    await q.flush({ keepalive: true });
    const sent = opts.write.mock.calls.slice(1);
    expect(sent).toEqual([
      ["inputs", { a: 1 }, { keepalive: true }],
      ["inputs", big, { keepalive: false }],
      ["distanceBands", [1], { keepalive: true }],
    ]);
    expect(q.status).toBe("saving");                         // pending untouched
  });
});
