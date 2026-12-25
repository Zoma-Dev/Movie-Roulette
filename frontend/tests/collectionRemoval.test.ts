import { afterEach, expect, it, vi } from "vitest";
import type { CollectionItem } from "../src/collection";
import { loadCollection, saveCollection } from "../src/storage/collectionStorage";
import { loadLastCompletedSpin, saveLastCompletedSpin } from "../src/storage/spinStorage";
import { createMemoryStorage } from "./memoryStorage";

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
  append(...children: ElementStub[]) { this.children.push(...children); }
  appendChild(child: ElementStub) { this.children.push(child); }
  querySelector(selector: string) { return nodes.get(selector) ?? null; }
  querySelectorAll() { return []; }
}

const nodes = new Map<string, ElementStub>();
const node = (selector: string) => nodes.get(selector)!;
const item = (id: string, excluded = false): CollectionItem =>
  ({ id, title: id, excluded, metadataStatus: "idle", metadata: null });

async function mount(stale = false, initial?: CollectionItem[]) {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ status: "not_found" })));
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
  saveCollection(initial ?? (stale ? [b, excluded] : [a, b, excluded]), storage);
  if (!initial || initial.length) saveLastCompletedSpin({
    segments: [a, b, a, b, a, b].map((item, slotIndex) => ({ item, slotIndex })),
    winnerIndex: 0, winnerItem: a, finalAngle: 330,
  }, storage);
  await import("../src/main");
  return (start = true) => {
    if (start) node("#spin-btn").dispatchEvent(new Event("click"));
    finish(performance.now() + 31000);
  };
}

afterEach(() => {
  vi.useRealTimers();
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
    await vi.advanceTimersByTimeAsync(500);
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("title=Dune"))).toBe(false);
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

const metadata = {
  hdrezkaPath: "/films/new.html", posterPath: "https://static.hdrezka.ac/i/new.jpg",
  year: 2024, mediaType: "film", ratings: { hdrezka: 9.1, imdb: 8.2, kinopoisk: 7.3 },
  links: { imdb: "https://www.imdb.com/title/tt123/", kinopoisk: "https://kinopoisk.ru/film/123/" },
};

function input(value: string) {
  const editor = node("#collection-textarea");
  editor.value = value;
  editor.dispatchEvent(new Event("input"));
}

function expectSynced(id: string) {
  const entry = loadCollection().find(i => i.id === id);
  expect(entry).toMatchObject({ title: "New", metadataStatus: "found", metadata });
  const spin = loadLastCompletedSpin()!;
  expect(spin.winnerItem).toEqual(entry);
  expect(spin.segments.every(s => s.item.id === id && s.item.metadata?.year === 2024)).toBe(true);
  const card = node("#result-panel").innerHTML;
  for (const value of ["New", "Фильм", "2024", "9.1", "8.2", "7.3", metadata.hdrezkaPath,
    encodeURIComponent(metadata.posterPath), ...Object.values(metadata.links)]) {
    expect(card).toContain(value);
  }
  const images: string[] = [];
  function visit(el: ElementStub) {
    if (el.attrs.has("href")) images.push(el.attrs.get("href")!);
    el.children.forEach(visit);
  }
  visit(node("#wheel-rotor"));
  expect(images).toEqual(Array(6).fill("/api/poster?path=" + encodeURIComponent(metadata.posterPath) + "&domain=rezka.ag"));
}

it.each(["during", "after"])("syncs a new entry when found arrives %s the spin", async timing => {
  const finish = await mount(false, []);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "found", metadata }));
  input("N");
  const id = loadCollection()[0]!.id;
  input("New");
  node("#spin-btn").dispatchEvent(new Event("click"));
  if (timing === "after") finish(false);
  const controls = node("#wheel-rotor").children.at(-1);
  await vi.advanceTimersByTimeAsync(500);
  // A poster arriving between pointerdown and click must not detach the target.
  expect(node("#wheel-rotor").children.at(-1)).toBe(controls);
  if (timing === "during") finish(false);
  expectSynced(id);
  input("New\n");
  node("#collection-textarea").dispatchEvent(new Event("blur"));
  node("#wheel-rotor").children.at(-1)!.children[2]!.dispatchEvent(new Event("click"));
  await vi.advanceTimersByTimeAsync(500);
  expect(fetch).toHaveBeenCalledTimes(1);
  expectSynced(id);
});

it("resets a selected entry and aborts intermediate lookups while rewriting", async () => {
  const spin = await mount(false, []);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    status: "found", metadata: { hdrezkaPath: "/old", posterPath: "/i/old.jpg", year: 2001 },
  }));
  input("Old");
  await vi.advanceTimersByTimeAsync(500);
  spin();
  const id = loadCollection()[0]!.id;
  expect(node("#result-panel").innerHTML).toContain("2001");
  let late!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { late = resolve; }));
  input("Ne");
  expect(loadCollection()[0]).toMatchObject({ id, metadataStatus: "idle" });
  expect(loadLastCompletedSpin()!.segments.every(s => s.item.title === "Ne" && !s.item.metadata)).toBe(true);
  expect(node("#result-panel").innerHTML).not.toContain("2001");
  expect(node("#result-panel").innerHTML).not.toContain("old.jpg");
  expect(node("#wheel-rotor").children.at(-1)!.children.every(
    control => control.attrs.get("aria-label") === "Ne",
  )).toBe(true);
  expect(node("#wheel-rotor").children[0]!.children[1]!.children).toHaveLength(0);
  await vi.advanceTimersByTimeAsync(500);
  input("New");
  expect(vi.mocked(fetch).mock.calls[1]![1]!.signal!.aborted).toBe(true);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "found", metadata }));
  await vi.advanceTimersByTimeAsync(500);
  late(Response.json({ status: "not_found" }));
  await vi.advanceTimersByTimeAsync(0);
  expectSynced(id);
});

it("keeps the edited row's id as typing passes through a duplicate title", async () => {
  await mount(false, [{ ...item("Dune"), metadataStatus: "found", metadata }, item("Matrix")]);
  input("Matrix\nMatrix");
  expect(loadCollection()[0]!.metadata).toBeUndefined();
  expect(loadLastCompletedSpin()!.winnerItem.id).toBe("Dune");
  expect(node("#result-panel").innerHTML).toContain(">Matrix</h3>");
  input("Matrix 2\nMatrix");
  expect(loadCollection().map(i => i.id)).toEqual(["Dune", "Matrix"]);
});

it("repairs a stale stored spin from the collection on startup", async () => {
  await mount(false, [{ ...item("Dune"), metadataStatus: "found", metadata }, item("Matrix")]);
  expect(loadLastCompletedSpin()!.winnerItem.metadata).toEqual(metadata);
});

it("updates a manually selected non-winner without changing the original winner", async () => {
  const spin = await mount(false, []);
  vi.mocked(fetch).mockImplementation(async url => {
    const title = new URL(String(url), "http://localhost").searchParams.get("title");
    return Response.json({ status: "found", metadata: { ...metadata, year: title === "A" ? 1999 : 2024 } });
  });
  input("A\nB");
  spin();
  const winner = loadLastCompletedSpin()!.winnerItem;
  const other = winner.title === "A" ? "B" : "A";
  const controls = node("#wheel-rotor").children.at(-1)!;
  const target = controls.children.find(path => path.attrs.get("aria-label") === other)!;
  target.dispatchEvent(new Event("click"));
  await vi.advanceTimersByTimeAsync(500);
  const updated = loadLastCompletedSpin()!;
  expect(updated.winnerItem.id).toBe(winner.id);
  expect(updated.segments[updated.selectedIndex!]!.item.title).toBe(other);
  expect(node("#result-panel").innerHTML).toContain(">" + other + "</h3>");
  expect(node("#result-panel").innerHTML).toContain(other === "A" ? "1999" : "2024");
  controls.children[updated.winnerIndex]!.dispatchEvent(new Event("click"));
  expect(node("#result-panel").innerHTML).toContain(winner.title === "A" ? "1999" : "2024");
});
