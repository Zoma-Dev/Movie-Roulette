import type { CollectionItem } from "../collection";
import type { CompletedSpinState } from "../wheel";
import type { HdrezkaLookupResult } from "./hdrezkaClient";

export function posterUrl(path: string, domain: string): string {
  return `/api/poster?path=${encodeURIComponent(path)}&domain=${encodeURIComponent(domain)}`;
}

export function prepareMetadata(
  items: readonly CollectionItem[],
  previousTitles?: ReadonlyMap<string, string>,
  domainChanged = false,
): CollectionItem[] {
  const missing: CollectionItem[] = [];
  for (const item of items) {
    const previous = previousTitles?.get(item.id);
    if (previousTitles && previous !== item.title) {
      item.metadata = undefined;
      item.metadataStatus = "idle";
    }
    if (!item.metadataStatus || (item.metadataStatus === "loading" && (!previousTitles || domainChanged))
      || (domainChanged && item.metadataStatus === "error")) {
      item.metadataStatus = "idle";
    }
    if (item.metadataStatus === "idle") missing.push(item);
  }
  return missing;
}

// Keep the editor's textarea and the in-flight wheel's item references intact.
export function applyLookup(
  items: readonly CollectionItem[], id: string, title: string, result: HdrezkaLookupResult,
): CollectionItem | undefined {
  const item = items.find(entry => entry.id === id && entry.title === title);
  if (!item) return;
  item.metadataStatus = result.status;
  item.metadata = result.status === "found" ? result.metadata ?? null : null;
  return item;
}

export function persistentItem(item: CollectionItem): CollectionItem {
  return item.metadataStatus === "loading" ? { ...item, metadataStatus: "idle" } : item;
}

// Restored segments are detached copies. Preserve their order, angle and selection.
export function syncSpinMetadata(
  spin: CompletedSpinState, items: readonly CollectionItem[],
): CompletedSpinState {
  const byId = new Map(items.map(item => [item.id, item]));
  const segments = spin.segments.map(({ slotIndex, item }) => {
    const current = item && byId.get(item.id);
    return { slotIndex, item: current && !current.queued ? { ...persistentItem(current) } : null };
  });
  const selected = spin.selectedIndex === undefined ? spin.winnerIndex : spin.selectedIndex;
  return {
    ...spin, segments,
    winnerItem: segments[spin.winnerIndex]!.item,
    selectedIndex: selected !== null && segments[selected]?.item ? spin.selectedIndex : null,
  };
}
