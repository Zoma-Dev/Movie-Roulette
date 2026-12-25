import type { CollectionItem } from "./types";

export function getAvailableItems(items: readonly CollectionItem[]): CollectionItem[] {
  return items.filter((item) => !item.excluded && !item.queued);
}

export function setItemExcluded(
  items: readonly CollectionItem[],
  id: string,
  excluded: boolean,
): CollectionItem[] {
  return items.map((item) => (item.id === id ? { ...item, excluded } : item));
}

export function deleteItem(items: readonly CollectionItem[], id: string): CollectionItem[] {
  return items.filter((item) => item.id !== id);
}

export function nextQueuedItem(items: readonly CollectionItem[]): CollectionItem | undefined {
  return items.find(item => item.queued && !item.excluded);
}

export function promoteQueuedItem(items: readonly CollectionItem[], id: string): CollectionItem[] {
  return items.map(item => item.id === id && item.queued && !item.excluded
    ? { ...item, queued: false }
    : item);
}
