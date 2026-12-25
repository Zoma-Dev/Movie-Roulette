import { describe, expect, it, vi } from "vitest";
import type { CollectionItem } from "../src/collection";
import type { CompletedSpinState } from "../src/wheel";
import {
  clearLastCompletedSpin,
  loadLastCompletedSpin,
  saveLastCompletedSpin,
  stripDeletedItemMetadata,
} from "../src/storage/spinStorage";
import { createMemoryStorage } from "./memoryStorage";

const key = "movie-roulette:last-spin:v1";

function spin(count = 6): CompletedSpinState {
  const winnerItem: CollectionItem = {
    id: "winner", title: "Dune", excluded: false, metadataStatus: "found", metadata: { year: 2021 },
  };
  const other = { ...winnerItem, id: "other", metadata: { year: 1984 } };
  const segments = Array.from({ length: count }, (_, slotIndex) => ({
    slotIndex, item: slotIndex === 1 || slotIndex === 4 ? winnerItem : other,
  }));
  return { segments, winnerIndex: 1, winnerItem, finalAngle: 1080 - 1.5 * (360 / count) };
}

function restore(value: unknown, version = 1) {
  const storage = createMemoryStorage();
  storage.setItem(key, JSON.stringify({ version, spin: value }));
  return loadLastCompletedSpin(storage);
}

describe("spinStorage", () => {
  it("restores manual selection without replacing the winner or changing the angle", () => {
    const state = { ...spin(), selectedIndex: 2 };
    expect(restore(state)).toEqual(state);
    for (const selectedIndex of [-1, 6, 1.5, "2"]) {
      expect(restore({ ...state, selectedIndex })).toBeNull();
    }
  });

  it.each([6, 12, 24])("round-trips %i segments and clears only the spin", count => {
    const storage = createMemoryStorage();
    storage.setItem("other", "keep");
    const state = spin(count);
    saveLastCompletedSpin(state, storage);
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ version: 1, spin: state });
    expect(loadLastCompletedSpin(storage)).toEqual(state);
    clearLastCompletedSpin(storage);
    expect(loadLastCompletedSpin(storage)).toBeNull();
    expect(storage.getItem("other")).toBe("keep");
  });

  it.each([0, 5, 25])("rejects %i segments", count => {
    expect(restore(spin(count))).toBeNull();
  });

  it("rejects missing data, unsupported versions and malformed segments", () => {
    expect(restore(null)).toBeNull();
    expect(restore(spin(), 2)).toBeNull();
    const state = spin();
    state.segments[3]!.slotIndex = 2;
    expect(restore(state)).toBeNull();
    state.segments[3]!.slotIndex = 3;
    state.segments[3]!.item!.title = "";
    expect(restore(state)).toBeNull();
  });

  it.each([-1, 1.5, 6, "1"])("rejects winner index %j", winnerIndex => {
    expect(restore({ ...spin(), winnerIndex })).toBeNull();
  });

  it("rejects invalid winner data and a different ID with the same title", () => {
    const state = spin();
    expect(restore({ ...state, winnerItem: { ...state.winnerItem, title: "" } })).toBeNull();
    expect(restore({ ...state, winnerItem: state.segments[0]!.item })).toBeNull();
  });

  it.each([NaN, Infinity, -Infinity, "990", 810])("rejects invalid or inconsistent angle %s", finalAngle => {
    // 810 points at slot 4, which has the same item ID as slot 1.
    expect(restore({ ...spin(), finalAngle })).toBeNull();
  });

  it("rejects numeric overflow while parsing a stored angle", () => {
    const storage = createMemoryStorage();
    const raw = JSON.stringify({ version: 1, spin: { ...spin(), finalAngle: "overflow" } });
    storage.setItem(key, raw.replace('"overflow"', "1e999"));
    expect(loadLastCompletedSpin(storage)).toBeNull();
  });

  it("handles corrupted JSON and unavailable storage", () => {
    const storage = createMemoryStorage();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      storage.setItem(key, "{bad");
      expect(loadLastCompletedSpin(storage)).toBeNull();
      storage.getItem = () => { throw new Error("blocked"); };
      expect(loadLastCompletedSpin(storage)).toBeNull();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });
});

describe("stripDeletedItemMetadata", () => {
  it("cleans every matching slot and the winner without mutating the original", () => {
    const state = spin();
    state.winnerItem!.excluded = true;
    const original = structuredClone(state);
    const result = stripDeletedItemMetadata(state, "winner");
    const cleaned = { ...original.winnerItem, metadata: null, metadataStatus: "idle" };
    expect(result).toEqual({
      ...original,
      winnerItem: cleaned,
      segments: original.segments.map(segment =>
        [1, 4].includes(segment.slotIndex) ? { ...segment, item: cleaned } : segment),
    });
    expect(state).toEqual(original);
    expect(restore(result)).toEqual(result);
  });

  it("preserves the winner for a different or missing ID", () => {
    const state = spin();
    const result = stripDeletedItemMetadata(state, "other");
    expect(result.winnerItem).toEqual(state.winnerItem);
    expect(result.segments[0]!.item).toMatchObject({ metadata: null, metadataStatus: "idle" });
    expect(stripDeletedItemMetadata(state, "unknown")).toEqual(state);
  });
});

it("round-trips an empty pointer slot and rejects a manual selection of a vacant slot", () => {
  const state = spin();
  state.segments[1]!.item = null;
  state.winnerItem = null;
  state.selectedIndex = 0;
  expect(restore(state)).toEqual(state);
  expect(restore({ ...state, selectedIndex: 1 })).toBeNull();
  expect(restore({ ...state, winnerItem: spin().winnerItem })).toBeNull();
});
