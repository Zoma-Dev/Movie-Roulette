import { describe, expect, it } from "vitest";
import {
  deleteItem,
  getAvailableItems,
  parseCollectionText,
  reconcileCollection,
  serializeCollectionToText,
  setItemExcluded,
  type CollectionItem,
} from "../src/collection";

function createSequentialIdGenerator() {
  let counter = 0;
  return () => `id-${++counter}`;
}

describe("parseCollectionText", () => {
  it("ignores empty lines, trims whitespace, and parses ! prefix", () => {
    const text = "\n  Матрица  \n\n!Интерстеллар\n!  Начало \n!\n   \nМатрица\n";
    expect(parseCollectionText(text)).toEqual([
      { title: "Матрица", excluded: false },
      { title: "Интерстеллар", excluded: true },
      { title: "Начало", excluded: true },
      { title: "Матрица", excluded: false },
    ]);
  });
});

describe("reconcileCollection", () => {
  it("preserves ids and metadata when inserting, deleting, and toggling !", () => {
    const nextId = createSequentialIdGenerator();
    const initial = reconcileCollection([], parseCollectionText("Матрица\nНачало"), nextId);
    const withMeta: CollectionItem[] = initial.map((item) => ({
      ...item,
      metadataStatus: "found",
      metadata: { year: item.title === "Матрица" ? 1999 : 2010 },
    }));

    // Вставили "Дюна" в начало и исключили "Матрица" через !
    const updated = reconcileCollection(
      withMeta,
      parseCollectionText("Дюна\n!Матрица\nНачало"),
      nextId,
    );

    expect(updated).toHaveLength(3);
    expect(updated[0]).toMatchObject({ id: "id-3", title: "Дюна", metadataStatus: "idle" });
    expect(updated[1]).toMatchObject({
      id: "id-1",
      title: "Матрица",
      excluded: true,
      metadataStatus: "found",
      metadata: { year: 1999 },
    });
    expect(updated[2]).toMatchObject({
      id: "id-2",
      title: "Начало",
      excluded: false,
      metadataStatus: "found",
      metadata: { year: 2010 },
    });
  });

  it("keeps duplicates independent and stable in order", () => {
    const nextId = createSequentialIdGenerator();
    const initial = reconcileCollection([], parseCollectionText("Дюна\nМатрица\nДюна"), nextId);
    expect(initial.map((i) => i.id)).toEqual(["id-1", "id-2", "id-3"]);

    // Удалили "Матрица" из середины — оба дубликата "Дюна" сохранили свои id
    const updated = reconcileCollection(initial, parseCollectionText("Дюна\nДюна"), nextId);
    expect(updated.map((i) => i.id)).toEqual(["id-1", "id-3"]);
  });

  it("preserves id when a line is moved", () => {
    const nextId = createSequentialIdGenerator();
    const initial = reconcileCollection([], parseCollectionText("Фильм A\nФильм B"), nextId);

    const moved = reconcileCollection(initial, parseCollectionText("Фильм B\nФильм A"), nextId);
    expect(moved.map((i) => [i.title, i.id])).toEqual([
      ["Фильм B", "id-2"],
      ["Фильм A", "id-1"],
    ]);
  });
});

describe("collection operations", () => {
  it("excludes, restores, deletes items and serializes back to text", () => {
    const nextId = createSequentialIdGenerator();
    let items = reconcileCollection([], parseCollectionText("Фильм 1\nФильм 2\nФильм 3"), nextId);

    items = setItemExcluded(items, "id-2", true);
    expect(getAvailableItems(items).map((i) => i.id)).toEqual(["id-1", "id-3"]);
    expect(serializeCollectionToText(items)).toBe("Фильм 1\n!Фильм 2\nФильм 3");

    items = setItemExcluded(items, "id-2", false);
    expect(getAvailableItems(items)).toHaveLength(3);

    items = deleteItem(items, "id-1");
    expect(items.map((i) => i.id)).toEqual(["id-2", "id-3"]);
  });
});
describe("watch queue", () => {
  it("trims markers, ignores blank entries and round-trips both states", () => {
    const lines = parseCollectionText(" A \n ! B \n #  C \n !#   D  \n ! # E \n# \n!#\n");
    expect(lines.map(i => [i.title, i.excluded, !!i.queued])).toEqual([
      ["A", false, false], ["B", true, false], ["C", false, true],
      ["D", true, true], ["E", true, true],
    ]);
    const entries = reconcileCollection([], lines, createSequentialIdGenerator());
    expect(parseCollectionText(serializeCollectionToText(entries))).toEqual(lines);
    expect(getAvailableItems(entries).map(i => i.title)).toEqual(["A"]);
  });

  it("retains duplicate IDs and metadata through marker edits and deletion", () => {
    const generate = createSequentialIdGenerator();
    const original = reconcileCollection([], parseCollectionText("A\nA\nA"), generate)
      .map((item, index) => ({ ...item, metadataStatus: "found" as const, metadata: { year: 2000 + index } }));
    const queued = reconcileCollection(original, parseCollectionText("A\n# A\n!# A"), generate);
    const remaining = reconcileCollection(queued, parseCollectionText("A\n!# A"), generate);
    expect(remaining.map(i => [i.id, i.metadata?.year])).toEqual([["id-1", 2000], ["id-3", 2002]]);
    expect(remaining[1]).toMatchObject({ queued: true, excluded: true, metadataStatus: "found" });
  });
});
