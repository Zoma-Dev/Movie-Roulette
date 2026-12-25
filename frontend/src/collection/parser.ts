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

    const excluded = trimmed.startsWith("!");
    const rest = excluded ? trimmed.slice(1).trimStart() : trimmed;
    const queued = rest.startsWith("#");
    const title = queued ? rest.slice(1).trimStart() : rest;
    if (title) result.push(queued ? { title, excluded, queued } : { title, excluded });
  }

  return result;
}

export function serializeCollectionToText(items: readonly CollectionItem[]): string {
  return items
    .map((item) => (item.excluded ? "!" : "") + (item.queued ? "# " : "") + item.title)
    .join("\n");
}