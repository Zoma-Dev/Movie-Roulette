import type { CollectionItem } from "../collection";

export interface WheelSettings {
  segmentCount: number; // 6..24
  durationSec: number;  // 10..30
  speed: number;        // 0.2..2.0 (default 0.6)
}

export const DEFAULT_WHEEL_SETTINGS: WheelSettings = {
  segmentCount: 12,
  durationSec: 15,
  speed: 0.6,
};

export interface WheelSegment {
  slotIndex: number;
  item: CollectionItem;
}

export interface SpinPlan {
  segments: WheelSegment[];
  winnerIndex: number;
  winnerItem: CollectionItem;
  startAngle: number;
  targetAngle: number;
  durationMs: number;
  fullTurns: number;
}

// Only a stopped wheel may contain vacant slots. SpinPlan always has real items.
export interface CompletedSlot {
  slotIndex: number;
  item: CollectionItem | null;
}

export interface CompletedSpinState {
  segments: CompletedSlot[];
  winnerIndex: number;
  winnerItem: CollectionItem | null;
  finalAngle: number;
  // undefined follows the pointer, null means the selection was deleted.
  selectedIndex?: number | null;
}