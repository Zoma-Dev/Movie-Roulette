import { describe, expect, it } from "vitest";
import { loadCollection, saveCollection } from "../src/storage/collectionStorage";
import type { CollectionItem } from "../src/collection";

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => Array.from(map.keys())[index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

describe("collectionStorage", () => {
  it("saves and restores valid collection items", () => {
    const storage = createMemoryStorage();
    const items: CollectionItem[] = [
      { id: "1", title: "Матрица", excluded: false, metadataStatus: "idle", metadata: null },
      { id: "2", title: "Дюна", excluded: true, metadataStatus: "found", metadata: { year: 2021 } },
    ];

    saveCollection(items, storage);
    expect(loadCollection(storage)).toEqual(items);
  });

  it("returns empty array on corrupted JSON", () => {
    const storage = createMemoryStorage();
    storage.setItem("movie-roulette:collection:v1", "{broken json");
    expect(loadCollection(storage)).toEqual([]);
  });

  it("returns empty array on wrong schema version", () => {
    const storage = createMemoryStorage();
    storage.setItem("movie-roulette:collection:v1", JSON.stringify({ version: 999, items: [] }));
    expect(loadCollection(storage)).toEqual([]);
  });
});