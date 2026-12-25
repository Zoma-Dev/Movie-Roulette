import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HdrezkaLookupResult, lookupHdrezka } from "../src/metadata/hdrezkaClient";
import { createMetadataQueue } from "../src/metadata/metadataQueue";

const domain = "rezka.ag";
const items = ["A", "B", "C", "D"].map(title => ({ id: title, title }));
const one = items.slice(0, 1);
const result: HdrezkaLookupResult = { status: "not_found" };

function setup() {
  const onComplete = vi.fn();
  const onStart = vi.fn();
  const finish: Array<(value: HdrezkaLookupResult) => void> = [];
  // Deliberately ignore abort to check late responses from a stale task.
  const fetcher = vi.fn<typeof lookupHdrezka>(() => new Promise(resolve => finish.push(resolve)));
  const queue = createMetadataQueue({ onComplete, onStart, fetcher });
  return { ...queue, onComplete, onStart, fetcher, finish };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe("metadataQueue", () => {
  it("starts at most two lookups and frees one slot per completion", async () => {
    const q = setup();
    q.schedule(items, domain);
    await vi.advanceTimersByTimeAsync(500);
    expect(q.onStart.mock.calls).toEqual([["A"], ["B"]]);
    q.finish[1]!(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(q.fetcher).toHaveBeenCalledTimes(3);
    q.finish[0]!(result);
    await vi.advanceTimersByTimeAsync(0);
    expect(q.fetcher).toHaveBeenCalledTimes(4);
    q.finish[2]!(result);
    q.finish[3]!(result);
    await vi.runAllTimersAsync();
    expect(q.onComplete).toHaveBeenCalledTimes(4);
  });

  it("debounces snapshots, deduplicates active and pending IDs, preserves duplicate titles", async () => {
    const q = setup();
    q.schedule(items, domain);
    await vi.advanceTimersByTimeAsync(400);
    const latest = [...one, ...one, { id: "Z", title: "A" }];
    q.schedule(latest, domain);
    await vi.advanceTimersByTimeAsync(499);
    expect(q.fetcher).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    q.schedule(latest, domain);
    q.finish.forEach(resolve => resolve(result));
    await vi.runAllTimersAsync();
    expect(q.onStart.mock.calls).toEqual([["A"], ["Z"]]);
    expect(q.onComplete).toHaveBeenCalledTimes(2);
  });

  it.each(["removed", "renamed", "cancelled", "readded", "mirror"])(
    "ignores a stale response when %s", async change => {
      const q = setup();
      q.schedule(one, domain);
      await vi.advanceTimersByTimeAsync(500);
      if (change === "removed") q.schedule([], domain);
      if (change === "renamed") q.schedule([{ id: "A", title: "New" }], domain);
      if (change === "mirror") q.schedule(one, "mirror.example");
      if (change === "cancelled" || change === "readded") q.cancel("A");
      if (change === "readded") q.schedule(one, domain);
      expect(q.fetcher.mock.calls[0]![2]!.signal!.aborted).toBe(true);
      q.finish[0]!(result);
      await vi.advanceTimersByTimeAsync(500);
      expect(q.onComplete).not.toHaveBeenCalled();
      if (["renamed", "readded", "mirror"].includes(change)) {
        expect(q.fetcher.mock.calls[1]![1]).toBe(change === "mirror" ? "mirror.example" : domain);
        q.finish[1]!(result);
        await vi.runAllTimersAsync();
        expect(q.onComplete.mock.calls).toEqual([["A", change === "renamed" ? "New" : "A", result]]);
      }
    },
  );

  it("continues after error results and rejected requests", async () => {
    const fetcher = vi.fn<typeof lookupHdrezka>()
      .mockResolvedValueOnce({ status: "error", error: "timeout" })
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue(result);
    const onComplete = vi.fn();
    const queue = createMetadataQueue({ fetcher, onComplete, debounceMs: 5, maxConcurrency: 1 });
    queue.schedule(items, domain);
    await vi.advanceTimersByTimeAsync(5);
    expect(onComplete.mock.calls.map(call => call[2].status)).toEqual([
      "error", "error", "not_found", "not_found",
    ]);
  });

  it("clears active, queued and debounced tasks", async () => {
    const q = setup();
    q.schedule(items, domain);
    await vi.advanceTimersByTimeAsync(500);
    q.clear();
    for (const call of q.fetcher.mock.calls) expect(call[2]!.signal!.aborted).toBe(true);
    q.finish.forEach(resolve => resolve(result));
    q.schedule(one, domain);
    q.clear();
    await vi.runAllTimersAsync();
    expect(q.fetcher).toHaveBeenCalledTimes(2);
    expect(q.onComplete).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
