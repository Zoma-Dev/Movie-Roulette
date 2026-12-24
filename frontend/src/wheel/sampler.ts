import { getAvailableItems, type CollectionItem } from "../collection";
import type { WheelSegment } from "./types";

export type RandomFn = () => number; // возвращает число в [0, 1)

export function clampSegmentCount(count: number): number {
  return Math.min(24, Math.max(6, Math.round(count)));
}

function shuffleInPlace<T>(arr: T[], random: RandomFn): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

/**
 * Формирует выборку для колеса:
 * - Берёт только неисключённые записи.
 * - Если доступных >= segmentCount: выбирает уникальные случайным образом.
 * - Если доступных < segmentCount: включает каждую доступную минимум 1 раз,
 *   остальные слоты заполняет случайными дубликатами и перемешивает.
 */
export function buildWheelSegments(
  items: readonly CollectionItem[],
  requestedSegmentCount: number,
  random: RandomFn = Math.random,
): WheelSegment[] {
  const available = getAvailableItems(items);
  if (available.length === 0) {
    return [];
  }

  const targetCount = clampSegmentCount(requestedSegmentCount);
  let selected: CollectionItem[];

  if (available.length >= targetCount) {
    const shuffled = shuffleInPlace([...available], random);
    selected = shuffled.slice(0, targetCount);
  } else {
    selected = [...available];
    while (selected.length < targetCount) {
      const idx = Math.floor(random() * available.length);
      selected.push(available[idx]!);
    }
    shuffleInPlace(selected, random);
  }

  return selected.map((item, slotIndex) => ({
    slotIndex,
    item,
  }));
}