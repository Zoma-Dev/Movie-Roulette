import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollectionItem, MetadataStatus } from "../src/collection";
import {
  applyLookup, persistentItem, posterUrl, prepareMetadata, syncSpinMetadata,
} from "../src/metadata/collectionMetadata";
import { createMetadataQueue } from "../src/metadata/metadataQueue";
import { loadCollection } from "../src/storage/collectionStorage";
import { createMemoryStorage } from "./memoryStorage";

function item(id: string, metadataStatus: MetadataStatus = "idle"): CollectionItem {
  return { id, title: id, excluded: false, metadataStatus, metadata: null };
}

afterEach(() => { vi.useRealTimers(); });

describe("collection metadata", () => {
  it("recovers interrupted lookups and only retries errors on a mirror change", () => {
    const items = [item("a"), item("b", "loading"), item("c", "found"),
      item("d", "not_found"), item("e", "error")];
    expect(prepareMetadata(items).map(i => i.id)).toEqual(["a", "b"]);
    const titles = new Map(items.map(i => [i.id, i.title]));
    items[1]!.metadataStatus = "loading";
    expect(prepareMetadata(items, titles).map(i => i.id)).toEqual(["a"]);
    expect(prepareMetadata(items, titles, true).map(i => i.id)).toEqual(["a", "b", "e"]);
  });

  it("loads legacy entries with missing status", () => {
    const storage = createMemoryStorage();
    storage.setItem("movie-roulette:collection:v1", JSON.stringify({
      version: 1, items: [{ id: "A", title: "A", excluded: false }, null, {}],
    }));
    expect(loadCollection(storage)).toEqual([item("A")]);
  });

  it("resets a renamed entry and rejects stale or deleted results", () => {
    const entry = item("movie", "found");
    entry.metadata = { year: 2000 };
    const entries = [entry];
    expect(prepareMetadata(entries, new Map([["movie", "Movie"]]))).toEqual([item("movie")]);
    expect(applyLookup(entries, "movie", "Movie", { status: "error" })).toBeUndefined();
    expect(applyLookup([], "movie", "movie", { status: "error" })).toBeUndefined();
    expect(entry.metadataStatus).toBe("idle");
  });

  it("keeps live wheel references current and updates restored duplicates without moving the wheel", () => {
    const live = item("film", "loading");
    const restored = {
      segments: [live, item("other"), live].map((entry, slotIndex) => ({ slotIndex, item: persistentItem(entry) })),
      winnerItem: persistentItem(live), winnerIndex: 2, finalAngle: 810,
    };
    expect(live.metadataStatus).toBe("loading");
    expect(restored.winnerItem.metadataStatus).toBe("idle");
    const metadata = { posterPath: "/i/a.jpg" };
    applyLookup([live], "film", "film", { status: "found", metadata });
    expect(live.metadata).toEqual(metadata);
    const updated = syncSpinMetadata(restored, [live]);
    expect(updated.segments.map(s => s.item.metadata)).toEqual([metadata, null, metadata]);
    expect(updated.winnerItem).toEqual(live);
    expect(updated.finalAngle).toBe(810);
    expect(updated.winnerIndex).toBe(2);
    expect(restored.winnerItem.metadata).toBeNull();
  });

  it("preserves active requests across idle-only schedules and cancels removed IDs", async () => {
    vi.useFakeTimers();
    const entries = [item("a"), item("b")];
    const done = vi.fn();
    const fetcher = vi.fn(async () => {
      await new Promise(resolve => setTimeout(resolve, 50));
      return { status: "not_found" as const };
    });
    const queue = createMetadataQueue({
      debounceMs: 1, fetcher, onComplete: done,
      onStart: id => { entries.find(i => i.id === id)!.metadataStatus = "loading"; },
    });
    queue.schedule(entries, "rezka.ag");
    await vi.advanceTimersByTimeAsync(1);
    queue.cancel("b");
    const missing = prepareMetadata([entries[0]!], new Map([["a", "a"]]));
    queue.schedule(missing, "rezka.ag", { keepRunning: true });
    await vi.runAllTimersAsync();
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(done.mock.calls).toEqual([["a", "a", { status: "not_found" }]]);
  });

  it.each(["/i/a.jpg", "https://static.hdrezka.ac/i/a.jpg?a=1&b=2"])(
    "encodes path and domain for %s", path => {
      expect(posterUrl(path, "mirror.example")).toBe(
        "/api/poster?path=" + encodeURIComponent(path) + "&domain=mirror.example",
      );
    },
  );
});
