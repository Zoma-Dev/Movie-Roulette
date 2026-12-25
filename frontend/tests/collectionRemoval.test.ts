import { afterEach, expect, it, vi } from "vitest";
import type { CollectionItem } from "../src/collection";
import { loadCollection, saveCollection } from "../src/storage/collectionStorage";
import { loadLastCompletedSpin, saveLastCompletedSpin } from "../src/storage/spinStorage";
import { createMemoryStorage } from "./memoryStorage";

const cancel = vi.hoisted(() => vi.fn());
vi.mock("../src/metadata/metadataQueue", () => ({
  createMetadataQueue: () => ({ cancel, schedule: vi.fn() }),
}));
vi.mock("../src/ui/settingsPanel", () => ({
  createSettingsPanel: () => ({
    getSettings: () => ({ segmentCount: 6, durationSec: 10, speed: 1, hdrezkaDomain: "rezka.ag" }),
    setDisabled: vi.fn(),
  }),
}));

// Small DOM surface for the real editor, result card and SVG wheel in Node.
class ElementStub extends EventTarget {
  value = "";
  style = {};
  children: ElementStub[] = [];
  attrs = new Map<string, string>();
  private html = "";
  set innerHTML(value: string) {
    this.html = value;
    this.children = [];
  }
  get innerHTML() { return this.html; }
  setAttribute(key: string, value: string) { this.attrs.set(key, value); }
  appendChild(child: ElementStub) { this.children.push(child); }
  querySelector(selector: string) { return nodes.get(selector) ?? null; }
  querySelectorAll() { return []; }
}

const nodes = new Map<string, ElementStub>();
const node = (selector: string) => nodes.get(selector)!;
const item = (id: string, excluded = false): CollectionItem =>
  ({ id, title: id, excluded, metadataStatus: "idle", metadata: null });

async function mount(stale = false) {
  for (const selector of [
    "#app", ".source-notice", "button", "#collection-panel", "#collection-textarea",
    "#collection-stats", "#settings-panel", "#result-panel", "#card-delete",
    "#wheel-panel", "#wheel-svg", "#wheel-defs", "#wheel-rotor", "#spin-btn",
  ]) nodes.set(selector, new ElementStub());
  const storage = createMemoryStorage();
  let finish!: FrameRequestCallback;
  vi.stubGlobal("document", { querySelector: node, createElementNS: () => new ElementStub() });
  vi.stubGlobal("window", {
    localStorage: storage, confirm: () => true,
    requestAnimationFrame: (frame: FrameRequestCallback) => { finish = frame; return 1; },
  });
  const a = item("Dune"), b = item("Matrix"), excluded = item("Alien", true);
  saveCollection(stale ? [b, excluded] : [a, b, excluded], storage);
  saveLastCompletedSpin({
    segments: [a, b, a, b, a, b].map((item, slotIndex) => ({ item, slotIndex })),
    winnerIndex: 0, winnerItem: a, finalAngle: 330,
  }, storage);
  await import("../src/main");
  return () => {
    node("#spin-btn").dispatchEvent(new Event("click"));
    finish(performance.now() + 31000);
  };
}

afterEach(() => {
  nodes.clear();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.resetModules();
});

function expectOnlyMatrix() {
  const controls = node("#wheel-rotor").children.at(-1)!;
  expect(controls.children.map(path => path.attrs.get("aria-label"))).toEqual(Array(6).fill("Matrix"));
  expect(loadLastCompletedSpin()?.segments.map(s => s.item.id)).toEqual(Array(6).fill("Matrix"));
  expect(window.localStorage.getItem("movie-roulette:last-spin:v1")).not.toContain("Dune");
}

it.each(["textarea", "delete button", "stale snapshot"])("removes all stale slots via %s", async mode => {
  const spin = await mount(mode === "stale snapshot");
  const editor = node("#collection-textarea");
  const card = node("#result-panel");
  if (mode !== "stale snapshot") {
    expect(card.innerHTML).toContain("Dune");
    if (mode === "textarea") {
      editor.value = " \nMatrix\n\n!Alien\n!  ";
      editor.dispatchEvent(new Event("input"));
    } else {
      node("#card-delete").dispatchEvent(new Event("click"));
      expect(editor.value).toBe("Matrix\n!Alien");
    }
    expect(cancel).toHaveBeenCalledWith("Dune");
  }
  expect(loadCollection().map(entry => entry.id)).toEqual(["Matrix", "Alien"]);
  expect(card.innerHTML).toContain("result-empty");
  expect(loadLastCompletedSpin()?.selectedIndex).toBeNull();
  expectOnlyMatrix();
  spin();
  expectOnlyMatrix();
  expect(card.innerHTML).toContain("Matrix");
});

it("clears the wheel and saved spin when only excluded items remain", async () => {
  await mount();
  const editor = node("#collection-textarea");
  editor.value = "!Alien";
  editor.dispatchEvent(new Event("input"));
  expect(loadLastCompletedSpin()).toBeNull();
  expect(node("#wheel-rotor").children).toHaveLength(1);
  expect(node("#result-panel").innerHTML).toContain("result-empty");
});

it("keeps a manual selection when the original winner is removed", async () => {
  await mount();
  const controls = node("#wheel-rotor").children.at(-1)!;
  controls.children[1]!.dispatchEvent(new Event("click"));
  const editor = node("#collection-textarea");
  editor.value = "Matrix\n!Alien";
  editor.dispatchEvent(new Event("input"));
  expectOnlyMatrix();
  expect(node("#result-panel").innerHTML).toContain("Matrix");
  expect(loadLastCompletedSpin()?.selectedIndex).toBe(0);
});
