import type { CollectionItem, ParsedLine } from "./types";

export function normalizeTitle(title: string): string {
  return title.trim().toLowerCase();
}

export function parseCollectionText(text: string): ParsedLine[] {
  const lines = text.split(/\r?\n/);
  const result: ParsedLine[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith("!")) {
      const title = trimmed.slice(1).trim();
      if (!title) continue;
      result.push({ title, excluded: true });
    } else {
      result.push({ title: trimmed, excluded: false });
    }
  }

  return result;
}

export function serializeCollectionToText(items: readonly CollectionItem[]): string {
  return items
    .map((item) => (item.excluded ? `!${item.title}` : item.title))
    .join("\n");
}