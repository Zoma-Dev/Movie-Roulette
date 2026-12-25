import { afterEach, describe, expect, it, vi } from "vitest";
import { parseCollectionText, reconcileCollection, type CollectionItem, type MetadataStatus } from "../src/collection";
import {
  applyLookup, persistentItem, posterUrl, prepareMetadata, syncSpinMetadata,
} from "../src/metadata/collectionMetadata";
import { createMetadataQueue } from "../src/metadata/metadataQueue";
import { loadCollection, saveCollection } from "../src/storage/collectionStorage";
import { createMemoryStorage } from "./memoryStorage";

function item(id: string, metadataStatus: MetadataStatus = "idle"): CollectionItem {
  return { id, title: id, excluded: false, metadataStatus, metadata: null };
}

afterEach(() => { vi.useRealTimers(); });

describe("collection metadata", () => {
  it("keeps a replacement between anchors but never reuses a removed ID across an anchor", () => {
    const entries = ["A", "B", "C", "D"].map(id => ({
      ...item(id, "found"), metadata: { year: 2000 },
    }));
    const updated = reconcileCollection(entries, parseCollectionText("B\nChanged\nD\nNew"), () => "fresh");
    expect(updated.map(entry => entry.id)).toEqual(["B", "C", "D", "fresh"]);
    for (const index of [1, 3]) {
      expect(updated[index]!.metadataStatus).toBe("idle");
      expect(updated[index]!.metadata).toBeUndefined();
    }
    const storage = createMemoryStorage();
    saveCollection(updated, storage);
    expect(loadCollection(storage)).toEqual(updated);
  });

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
    expect(prepareMetadata(entries, new Map([["movie", "Movie"]]))).toHaveLength(1);
    expect(entry.metadata).toBeUndefined();
    expect(applyLookup(entries, "movie", "Movie", { status: "error" })).toBeUndefined();
    expect(applyLookup([], "movie", "movie", { status: "error" })).toBeUndefined();
    expect(entry.metadataStatus).toBe("idle");
  });

  it("searches again after editing a not_found winner and updates its saved slots", async () => {
    vi.useFakeTimers();
    const metadata = { hdrezkaPath: "/films/movie.html", posterPath: "/i/movie.jpg", year: 2014 };
    const fetcher = vi.fn(async (title: string) => title === "Интерстеллар"
      ? { status: "found" as const, metadata }
      : { status: "not_found" as const });
    let items = reconcileCollection([], parseCollectionText("Интерстелар"), () => "winner");
    const queue = createMetadataQueue({
      fetcher,
      onStart: id => { items.find(entry => entry.id === id)!.metadataStatus = "loading"; },
      onComplete: (id, title, result) => { applyLookup(items, id, title, result); },
    });
    queue.schedule(prepareMetadata(items), "rezka.ag");
    await vi.advanceTimersByTimeAsync(500);
    const winner = items[0]!;
    expect(winner.metadataStatus).toBe("not_found");
    const spin = {
      winnerItem: winner, winnerIndex: 0, finalAngle: 330,
      segments: Array.from({ length: 6 }, (_, slotIndex) => ({ slotIndex, item: winner })),
    };
    const titles = new Map([[winner.id, winner.title]]);
    items = reconcileCollection(items, parseCollectionText("Интерстеллар"));
    expect(items[0]).toMatchObject({ id: "winner", metadataStatus: "idle" });
    expect(items[0]!.metadata).toBeUndefined();
    queue.schedule(prepareMetadata(items, titles), "rezka.ag", { keepRunning: true });
    await vi.advanceTimersByTimeAsync(499);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(fetcher.mock.calls.map(([title]) => title)).toEqual(["Интерстелар", "Интерстеллар"]);
    expect(items[0]).toMatchObject({ metadataStatus: "found", metadata });
    const updated = syncSpinMetadata(spin, items);
    expect(updated.winnerItem).toEqual(items[0]);
    expect(updated.segments.every(segment => segment.item?.title === "Интерстеллар"
      && segment.item.metadata?.posterPath === metadata.posterPath)).toBe(true);
    expect(updated.finalAngle).toBe(spin.finalAngle);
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
    const updated = syncSpinMetadata(restored, [live, item("other")]);
    expect(updated.segments.map(s => s.item?.metadata)).toEqual([metadata, null, metadata]);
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
