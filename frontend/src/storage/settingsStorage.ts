import {
  DEFAULT_WHEEL_SETTINGS,
  clampDurationSec,
  clampSegmentCount,
  clampSpeed,
  type WheelSettings,
} from "../wheel";

const STORAGE_KEY = "movie-roulette:settings:v1";
const SCHEMA_VERSION = 1;

export interface AppSettings extends WheelSettings {
  hdrezkaDomain: string;
}

export const DEFAULT_HDREZKA_DOMAIN = "rezka.ag";
export const DEFAULT_APP_SETTINGS: AppSettings = {
  ...DEFAULT_WHEEL_SETTINGS,
  hdrezkaDomain: DEFAULT_HDREZKA_DOMAIN,
};

export function normalizeHdrezkaDomain(raw: string): string {
  const host = raw.trim().toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[/?#].*$/s, "")
    .replace(/^\.+|\.+$/g, "");
  const labels = host.split(".");
  const validLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
  if (host.length > 253 || labels.length < 2 || !labels.every(label => validLabel.test(label))
    || !/[a-z]/.test(labels[labels.length - 1]!)) {
    return DEFAULT_HDREZKA_DOMAIN;
  }
  return host;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function sanitizeSettings(partial: unknown): AppSettings {
  if (!partial || typeof partial !== "object") return { ...DEFAULT_APP_SETTINGS };
  const { segmentCount, durationSec, speed, hdrezkaDomain } = partial as Record<string, unknown>;
  return {
    segmentCount: isFiniteNumber(segmentCount)
      ? clampSegmentCount(segmentCount) : DEFAULT_APP_SETTINGS.segmentCount,
    durationSec: isFiniteNumber(durationSec)
      ? clampDurationSec(Math.round(durationSec)) : DEFAULT_APP_SETTINGS.durationSec,
    speed: isFiniteNumber(speed)
      ? Math.round(clampSpeed(speed) * 10) / 10 : DEFAULT_APP_SETTINGS.speed,
    hdrezkaDomain: typeof hdrezkaDomain === "string"
      ? normalizeHdrezkaDomain(hdrezkaDomain) : DEFAULT_HDREZKA_DOMAIN,
  };
}

export function loadSettings(storage?: Storage): AppSettings {
  try {
    const raw = (storage ?? window.localStorage).getItem(STORAGE_KEY);
    if (raw) {
      const payload: unknown = JSON.parse(raw);
      if (payload && typeof payload === "object" && "version" in payload
        && payload.version === SCHEMA_VERSION && "settings" in payload) {
        return sanitizeSettings(payload.settings);
      }
    }
  } catch (error) {
    console.warn("Failed to load settings:", error);
  }
  return { ...DEFAULT_APP_SETTINGS };
}

export function saveSettings(settings: AppSettings, storage?: Storage): void {
  try {
    const payload = { version: SCHEMA_VERSION, settings: sanitizeSettings(settings) };
    (storage ?? window.localStorage).setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch (error) {
    console.error("Failed to save settings:", error);
  }
}
