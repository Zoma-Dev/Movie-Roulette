import type { CollectionItem } from "../collection";
import { getSegmentIndexAtAngle, type CompletedSpinState } from "../wheel";
import { isValidCollectionItem } from "./collectionStorage";

const STORAGE_KEY = "movie-roulette:last-spin:v1";
const SCHEMA_VERSION = 1;

function isValidSpin(value: unknown): value is CompletedSpinState {
  if (!value || typeof value !== "object") return false;
  const { segments, winnerIndex, winnerItem, selectedIndex, finalAngle } = value as Partial<CompletedSpinState>;
  if (!Array.isArray(segments) || segments.length < 6 || segments.length > 24) return false;
  if (!segments.every((segment, index) =>
    segment?.slotIndex === index && (segment.item === null || isValidCollectionItem(segment.item))
  )) return false;

  if (selectedIndex != null && (!Number.isInteger(selectedIndex)
    || selectedIndex < 0 || selectedIndex >= segments.length || !segments[selectedIndex]!.item)) return false;

  return typeof winnerIndex === "number" && Number.isInteger(winnerIndex)
    && winnerIndex >= 0 && winnerIndex < segments.length
    && (winnerItem === null
      ? segments[winnerIndex]!.item === null && selectedIndex !== undefined
      : isValidCollectionItem(winnerItem) && winnerItem.id === segments[winnerIndex]!.item?.id)
    && typeof finalAngle === "number" && Number.isFinite(finalAngle)
    && getSegmentIndexAtAngle(finalAngle, segments.length) === winnerIndex;
}

export function loadLastCompletedSpin(storage?: Storage): CompletedSpinState | null {
  try {
    const raw = (storage ?? window.localStorage).getItem(STORAGE_KEY);
    if (!raw) return null;
    const payload: unknown = JSON.parse(raw);
    if (!payload || typeof payload !== "object" || !("version" in payload)
      || payload.version !== SCHEMA_VERSION || !("spin" in payload)) return null;
    return isValidSpin(payload.spin) ? payload.spin : null;
  } catch (error) {
    console.warn("Failed to load last spin:", error);
    return null;
  }
}

export function saveLastCompletedSpin(state: CompletedSpinState, storage?: Storage): void {
  try {
    const payload = { version: SCHEMA_VERSION, spin: state };
    (storage ?? window.localStorage).setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.error("Failed to save last spin:", error);
  }
}

export function clearLastCompletedSpin(storage?: Storage): void {
  try {
    (storage ?? window.localStorage).removeItem(STORAGE_KEY);
  } catch (error) {
    console.error("Failed to clear last spin:", error);
  }
}

export function stripDeletedItemMetadata(
  state: CompletedSpinState,
  deletedId: string,
): CompletedSpinState {
  const strip = (item: CollectionItem | null): CollectionItem | null =>
    item?.id === deletedId ? { ...item, metadata: null, metadataStatus: "idle" } : item;

  return {
    ...state,
    segments: state.segments.map(segment => ({ ...segment, item: strip(segment.item) })),
    winnerItem: strip(state.winnerItem),
  };
}
