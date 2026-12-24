import type { RandomFn } from "./sampler";
import type { SpinPlan, WheelSegment, WheelSettings } from "./types";

export function clampDurationSec(durationSec: number): number {
  return Math.min(30, Math.max(10, durationSec));
}

export function clampSpeed(speed: number): number {
  return Math.min(2.0, Math.max(0.2, speed));
}

export function normalizeAngle(angleDeg: number): number {
  return ((angleDeg % 360) + 360) % 360;
}

export function calculateFullTurns(durationSec: number, speed: number): number {
  const safeDuration = clampDurationSec(durationSec);
  const safeSpeed = clampSpeed(speed);
  return Math.max(2, Math.round(safeDuration * safeSpeed * 0.5));
}

/**
 * Определяет индекс сегмента под неподвижным верхним указателем (0°)
 * при повороте колеса по часовой стрелке на angleDeg градусов.
 */
export function getSegmentIndexAtAngle(angleDeg: number, segmentCount: number): number {
  if (segmentCount <= 0) {
    throw new Error("segmentCount must be positive");
  }
  const step = 360 / segmentCount;
  const wheelPointUnderPointer = normalizeAngle(360 - normalizeAngle(angleDeg));
  return Math.floor(wheelPointUnderPointer / step) % segmentCount;
}

/**
 * Плавное замедление (easeOutQuart): t in [0, 1] -> [0, 1].
 */
export function easeOutQuart(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return 1 - Math.pow(1 - clamped, 4);
}

export function getAngleAtElapsedMs(plan: SpinPlan, elapsedMs: number): number {
  if (plan.durationMs <= 0) return plan.targetAngle;
  const progress = Math.min(1, Math.max(0, elapsedMs / plan.durationMs));
  const eased = easeOutQuart(progress);
  return plan.startAngle + (plan.targetAngle - plan.startAngle) * eased;
}

/**
 * Планирует вращение: заранее выбирает победителя и рассчитывает точный угол остановки.
 */
export function planSpin(
  segments: readonly WheelSegment[],
  settings: WheelSettings,
  startAngle = 0,
  random: RandomFn = Math.random,
): SpinPlan {
  if (segments.length === 0) {
    throw new Error("Cannot plan a spin with zero segments");
  }

  const winnerIndex = Math.floor(random() * segments.length);
  const winnerSegment = segments[winnerIndex]!;
  const step = 360 / segments.length;

  // Случайная точка внутри сегмента (от 15% до 85%), чтобы не останавливаться на границе
  const interiorOffset = 0.15 + random() * 0.7;
  const targetWheelPoint = (winnerIndex + interiorOffset) * step;
  const normalizedTargetAngle = normalizeAngle(360 - targetWheelPoint);

  const currentNormalized = normalizeAngle(startAngle);
  const deltaToTarget = normalizeAngle(normalizedTargetAngle - currentNormalized);

  const safeDuration = clampDurationSec(settings.durationSec);
  const fullTurns = calculateFullTurns(safeDuration, settings.speed);
  const targetAngle = startAngle + fullTurns * 360 + deltaToTarget;

  return {
    segments: [...segments],
    winnerIndex,
    winnerItem: winnerSegment.item,
    startAngle,
    targetAngle,
    durationMs: safeDuration * 1000,
    fullTurns,
  };
}