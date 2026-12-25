import type { CollectionItem, MetadataStatus } from "../collection";

const STORAGE_KEY = "movie-roulette:collection:v1";
const SCHEMA_VERSION = 1;

interface StoredCollectionPayload {
  version: number;
  items: CollectionItem[];
}

const VALID_STATUSES: ReadonlySet<string> = new Set<MetadataStatus>([
  "idle",
  "loading",
  "found",
  "not_found",
  "error",
]);

export function isValidCollectionItem(value: unknown): value is CollectionItem {
  if (typeof value !== "object" || value === null) return false;
  const item = value as Record<string, unknown>;

  return (
    typeof item["id"] === "string" &&
    item["id"].length > 0 &&
    typeof item["title"] === "string" &&
    item["title"].trim().length > 0 &&
    (item["queued"] === undefined || typeof item["queued"] === "boolean") &&
    typeof item["excluded"] === "boolean" &&
    typeof item["metadataStatus"] === "string" &&
    VALID_STATUSES.has(item["metadataStatus"]) &&
    (typeof item["metadata"] === "object" ||
      (item["metadataStatus"] === "idle" && item["metadata"] === undefined))
  );
}

export function loadCollection(storage: Storage = window.localStorage): CollectionItem[] {
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return [];

    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return [];

    const payload = parsed as { version?: unknown; items?: unknown[] };
    if (payload.version !== SCHEMA_VERSION || !Array.isArray(payload.items)) {
      return [];
    }

    return payload.items.map(item => {
      if (item && typeof item === "object" && !("metadataStatus" in item)) {
        return { ...item, metadataStatus: "idle" as const, metadata: null };
      }
      return item;
    }).filter(isValidCollectionItem);
  } catch (error) {
    console.warn("Failed to load collection from localStorage:", error);
    return [];
  }
}

export function saveCollection(
  items: readonly CollectionItem[],
  storage: Storage = window.localStorage,
): void {
  try {
    const payload: StoredCollectionPayload = {
      version: SCHEMA_VERSION,
      items: [...items],
    };
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.error("Failed to save collection to localStorage:", error);
  }
}
