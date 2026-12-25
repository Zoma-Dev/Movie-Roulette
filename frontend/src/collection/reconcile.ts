import { normalizeTitle } from "./parser";
import type { CollectionItem, ParsedLine } from "./types";

export type IdGenerator = () => string;

const defaultIdGenerator: IdGenerator = () => crypto.randomUUID();

/**
 * Вычисляет пары индексов (prevIdx, nextIdx) для наибольшей общей подпоследовательности (LCS)
 * по нормализованному названию. Построение таблицы с конца гарантирует стабильный порядок
 * сопоставления для дубликатов.
 */
function computeLcsMatches(prevKeys: readonly string[], nextKeys: readonly string[]): Array<[number, number]> {
  const n = prevKeys.length;
  const m = nextKeys.length;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));

  for (let i = n - 1; i >= 0; i--) {
    const row = dp[i]!;
    const nextRow = dp[i + 1]!;
    for (let j = m - 1; j >= 0; j--) {
      if (prevKeys[i] === nextKeys[j]) {
        row[j] = (nextRow[j + 1] ?? 0) + 1;
      } else {
        row[j] = Math.max(nextRow[j] ?? 0, row[j + 1] ?? 0);
      }
    }
  }

  const matches: Array<[number, number]> = [];
  let i = 0;
  let j = 0;

  while (i < n && j < m) {
    if (prevKeys[i] === nextKeys[j]) {
      matches.push([i, j]);
      i++;
      j++;
    } else if ((dp[i + 1]?.[j] ?? 0) >= (dp[i]?.[j + 1] ?? 0)) {
      i++;
    } else {
      j++;
    }
  }

  return matches;
}

export function reconcileCollection(
  prevItems: readonly CollectionItem[],
  parsedLines: readonly ParsedLine[],
  generateId: IdGenerator = defaultIdGenerator,
): CollectionItem[] {
  function reconcileLine(line: ParsedLine, previous?: CollectionItem): CollectionItem {
    if (previous?.title === line.title) {
      return previous.excluded === line.excluded && !!previous.queued === !!line.queued
        ? previous : { ...previous, excluded: line.excluded, queued: !!line.queued };
    }
    return {
      id: previous?.id ?? generateId(),
      title: line.title,
      excluded: line.excluded,
      queued: !!line.queued,
      metadataStatus: "idle",
      metadata: undefined,
    };
  }

  // A single edit can temporarily match a neighbouring title. LCS would
  // move that neighbour into the edited slot and drop the edited ID.
  if (prevItems.length === parsedLines.length) {
    let changes = 0;
    for (const [index, line] of parsedLines.entries()) {
      if (line.title !== prevItems[index]!.title && ++changes > 1) break;
    }
    if (changes <= 1) return parsedLines.map((line, i) => reconcileLine(line, prevItems[i]));
  }

  const prevKeys = prevItems.map((item) => normalizeTitle(item.title));
  const nextKeys = parsedLines.map((line) => normalizeTitle(line.title));

  // Prefer exact states among duplicate titles when a row is inserted or removed.
  // The second pass still matches titles whose markers changed.
  const key = (item: ParsedLine) =>
    (item.excluded ? "!" : "-") + (item.queued ? "#" : "-") + normalizeTitle(item.title);
  const lcsMatches = computeLcsMatches(prevItems.map(key), parsedLines.map(key));

  const usedPrevIndices = new Set<number>();
  const matchedPrevByNext = new Map<number, number>();

  // Проход 1: стабильные совпадения из LCS
  for (const [prevIdx, nextIdx] of lcsMatches) {
    usedPrevIndices.add(prevIdx);
    matchedPrevByNext.set(nextIdx, prevIdx);
  }

  // Проход 2: сопоставление перемещённых строк по порядку появления
  const remainingPrevByKey = new Map<string, number[]>();
  for (let prevIdx = 0; prevIdx < prevItems.length; prevIdx++) {
    if (usedPrevIndices.has(prevIdx)) continue;
    const key = prevKeys[prevIdx]!;
    const bucket = remainingPrevByKey.get(key);
    if (bucket) {
      bucket.push(prevIdx);
    } else {
      remainingPrevByKey.set(key, [prevIdx]);
    }
  }

  for (let nextIdx = 0; nextIdx < parsedLines.length; nextIdx++) {
    if (matchedPrevByNext.has(nextIdx)) continue;
    const key = nextKeys[nextIdx]!;
    const bucket = remainingPrevByKey.get(key);
    if (bucket && bucket.length > 0) {
      const prevIdx = bucket.shift()!;
      usedPrevIndices.add(prevIdx);
      matchedPrevByNext.set(nextIdx, prevIdx);
    }
  }

  // Между совпавшими строками оставшиеся пары — правки названий.
  // Уже сопоставленные перемещения не расходуют ID в этих промежутках.
  let prevStart = 0;
  let nextStart = 0;
  for (const [prevEnd, nextEnd] of [...lcsMatches, [prevItems.length, parsedLines.length] as const]) {
    let prev = prevStart;
    for (let next = nextStart; next < nextEnd; next++) {
      if (matchedPrevByNext.has(next)) continue;
      while (prev < prevEnd && usedPrevIndices.has(prev)) prev++;
      if (prev === prevEnd) break;
      matchedPrevByNext.set(next, prev++);
    }
    prevStart = prevEnd + 1;
    nextStart = nextEnd + 1;
  }

  return parsedLines.map((line, nextIdx) => {
    const matchedPrevIdx = matchedPrevByNext.get(nextIdx);
    const prevItem = matchedPrevIdx === undefined ? undefined : prevItems[matchedPrevIdx];
    return reconcileLine(line, prevItem);
  });
}
