import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_APP_SETTINGS,
  loadSettings,
  normalizeHdrezkaDomain,
  sanitizeSettings,
  saveSettings,
} from "../src/storage/settingsStorage";
import { createMemoryStorage } from "./memoryStorage";

const key = "movie-roulette:settings:v1";
const settings = { segmentCount: 18, durationSec: 20, speed: 1.2, hdrezkaDomain: "mirror.example" };

describe("settingsStorage", () => {
  it("round-trips settings and normalizes them before writing", () => {
    const storage = createMemoryStorage();
    expect(loadSettings(storage)).toEqual(DEFAULT_APP_SETTINGS);
    saveSettings({ ...settings, speed: 1.23, hdrezkaDomain: "https://Mirror.Example/movies/" }, storage);
    expect(JSON.parse(storage.getItem(key)!)).toEqual({ version: 1, settings });
    expect(loadSettings(storage)).toEqual(settings);
  });

  it("clamps both limits and rounds finite inputs", () => {
    expect(sanitizeSettings({ segmentCount: 1, durationSec: 0, speed: -1 }))
      .toMatchObject({ segmentCount: 6, durationSec: 10, speed: 0.2 });
    expect(sanitizeSettings({ segmentCount: 25, durationSec: 31, speed: 4 }))
      .toMatchObject({ segmentCount: 24, durationSec: 30, speed: 2 });
    expect(sanitizeSettings({ segmentCount: 10.8, durationSec: 17.4, speed: 0.76 }))
      .toMatchObject({ segmentCount: 11, durationSec: 17, speed: 0.8 });
  });

  it("uses defaults only for missing or invalid fields", () => {
    const storage = createMemoryStorage();
    storage.setItem(key, JSON.stringify({ version: 1, settings: { speed: 1.4 } }));
    expect(loadSettings(storage)).toEqual({ ...DEFAULT_APP_SETTINGS, speed: 1.4 });
    expect(sanitizeSettings({ segmentCount: NaN, durationSec: Infinity, speed: "1", hdrezkaDomain: 3 }))
      .toEqual(DEFAULT_APP_SETTINGS);
    expect(sanitizeSettings(null)).toEqual(DEFAULT_APP_SETTINGS);
  });

  it.each([
    ["https://Rezka.AG/films/123", "rezka.ag"],
    ["  HTTP://.Mirror-2.Example.../films/123  ", "mirror-2.example"],
    ["Mirror.Example?abc", "mirror.example"],
    ["Mirror.Example#test", "mirror.example"],
  ])("normalizes %s", (raw, expected) => {
    expect(normalizeHdrezkaDomain(raw)).toBe(expected);
  });

  it.each(["", "junk", "a b.test", "a..test", "-a.test", "a_.test", "user@a.test", "ftp://a.test"])(
    "rejects invalid domain %j", raw => expect(normalizeHdrezkaDomain(raw)).toBe("rezka.ag"),
  );

  it("falls back on wrong version, corrupted JSON and inaccessible storage", () => {
    const storage = createMemoryStorage();
    storage.setItem(key, JSON.stringify({ version: 2, settings }));
    expect(loadSettings(storage)).toEqual(DEFAULT_APP_SETTINGS);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      storage.setItem(key, "{bad");
      expect(loadSettings(storage)).toEqual(DEFAULT_APP_SETTINGS);
      storage.getItem = () => { throw new Error("blocked"); };
      expect(loadSettings(storage)).toEqual(DEFAULT_APP_SETTINGS);
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });
});
