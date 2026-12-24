import type { CollectionItem } from "./types";

export function getAvailableItems(items: readonly CollectionItem[]): CollectionItem[] {
  return items.filter((item) => !item.excluded);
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