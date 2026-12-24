import { describe, expect, it } from "vitest";
import type { CollectionItem } from "../src/collection";
import {
  buildWheelSegments,
  calculateFullTurns,
  DEFAULT_WHEEL_SETTINGS,
  getAngleAtElapsedMs,
  getSegmentIndexAtAngle,
  planSpin,
} from "../src/wheel";

function makeItems(count: number, excludedIndices: number[] = []): CollectionItem[] {
  const excludedSet = new Set(excludedIndices);
  return Array.from({ length: count }, (_, i) => ({
    id: `id-${i + 1}`,
    title: `Фильм ${i + 1}`,
    excluded: excludedSet.has(i),
    metadataStatus: "idle",
    metadata: null,
  }));
}

describe("buildWheelSegments", () => {
  it("returns empty array when no available items exist", () => {
    expect(buildWheelSegments([], 12)).toEqual([]);
    expect(buildWheelSegments(makeItems(3, [0, 1, 2]), 12)).toEqual([]);
  });

  it("picks unique items when available count >= segmentCount", () => {
    const items = makeItems(20);
    const segments = buildWheelSegments(items, 12);

    expect(segments).toHaveLength(12);
    const uniqueIds = new Set(segments.map((s) => s.item.id));
    expect(uniqueIds.size).toBe(12);
  });

  it("includes every available item at least once when available < segmentCount", () => {
    const items = makeItems(3);
    const segments = buildWheelSegments(items, 6);

    expect(segments).toHaveLength(6);
    const presentIds = new Set(segments.map((s) => s.item.id));
    expect(presentIds).toEqual(new Set(["id-1", "id-2", "id-3"]));
  });

  it("handles a single available item by filling all segments with it", () => {
    const items = makeItems(1);
    const segments = buildWheelSegments(items, 6);

    expect(segments).toHaveLength(6);
    expect(segments.every((s) => s.item.id === "id-1")).toBe(true);
  });

  it("never includes excluded items", () => {
    const items = makeItems(10, [0, 2, 4, 6, 8]);
    const segments = buildWheelSegments(items, 12);

    expect(segments).toHaveLength(12);
    expect(segments.every((s) => !s.item.excluded)).toBe(true);
  });

  it("clamps segmentCount to 6..24", () => {
    const items = makeItems(30);
    expect(buildWheelSegments(items, 2)).toHaveLength(6);
    expect(buildWheelSegments(items, 50)).toHaveLength(24);
  });
});

describe("planSpin and pointer alignment", () => {
  it("always lands strictly inside the chosen winnerIndex across all segments and start angles", () => {
    for (const segmentCount of [6, 7, 12, 17, 24]) {
      const segments = buildWheelSegments(makeItems(segmentCount), segmentCount);

      for (let targetIdx = 0; targetIdx < segmentCount; targetIdx++) {
        // Фиксируем random так, чтобы выбрался конкретный targetIdx и крайние отступы
        const startAngles = [0, 37.5, 180, 359.9, 1450.25];
        for (const startAngle of startAngles) {
          let call = 0;
          const fixedRandom = () => {
            call++;
            if (call === 1) return (targetIdx + 0.001) / segmentCount;
            return 0.5;
          };

          const plan = planSpin(segments, DEFAULT_WHEEL_SETTINGS, startAngle, fixedRandom);
          expect(plan.winnerIndex).toBe(targetIdx);
          expect(plan.targetAngle).toBeGreaterThan(startAngle);
          expect(getSegmentIndexAtAngle(plan.targetAngle, segmentCount)).toBe(targetIdx);
        }
      }
    }
  });

  it("respects duration and speed formula", () => {
    expect(calculateFullTurns(15, 0.6)).toBe(5);
    expect(calculateFullTurns(10, 0.2)).toBe(2); // минимум 2 оборота
    expect(calculateFullTurns(30, 2.0)).toBe(30);
  });

  it("interpolates cleanly from startAngle to targetAngle", () => {
    const segments = buildWheelSegments(makeItems(6), 6);
    const plan = planSpin(segments, { segmentCount: 6, durationSec: 10, speed: 0.6 }, 45);

    expect(getAngleAtElapsedMs(plan, 0)).toBe(45);
    expect(getAngleAtElapsedMs(plan, plan.durationMs)).toBe(plan.targetAngle);
    expect(getAngleAtElapsedMs(plan, plan.durationMs + 500)).toBe(plan.targetAngle);

    const midAngle = getAngleAtElapsedMs(plan, plan.durationMs / 2);
    expect(midAngle).toBeGreaterThan(45);
    expect(midAngle).toBeLessThan(plan.targetAngle);
  });
});