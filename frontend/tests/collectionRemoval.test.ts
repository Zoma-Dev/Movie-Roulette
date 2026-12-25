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
  textContent = "";
  returnValue = "";
  open = false;
  showModal = vi.fn(() => { this.open = true; });
  close(value = this.returnValue) {
    this.returnValue = value;
    this.open = false;
    this.dispatchEvent(new Event("close"));
  }
  getBoundingClientRect() { return { left: 100, right: 500, top: 100, bottom: 300 }; }
  focus() {}
  setSelectionRange() {}
  setRangeText(value: string, start: number, end: number) {
    this.value = this.value.slice(0, start) + value + this.value.slice(end);
  }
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
    "#delete-dialog", "#delete-title", ".queue-dialog", "#queue-title", "#card-toggle-exclude", "#app", ".source-notice", "button", "#collection-panel", "#collection-textarea",
    "#collection-stats", "#settings-panel", "#result-panel", "#card-delete",
    "#wheel-panel", "#wheel-svg", "#wheel-defs", "#wheel-rotor", "#spin-btn",
  ]) nodes.set(selector, new ElementStub());
  const storage = createMemoryStorage();
  let finish!: FrameRequestCallback;
  vi.stubGlobal("document", { querySelector: node, createElementNS: () => new ElementStub() });
  vi.stubGlobal("window", {
    addEventListener: vi.fn(), localStorage: storage,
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

function expectOnlyMatrix(vacancies = true) {
  const controls = node("#wheel-rotor").children.at(-1)!;
  expect(controls.children.map(path => path.attrs.get("aria-label"))).toEqual(Array(vacancies ? 3 : 6).fill("Matrix"));
  expect(loadLastCompletedSpin()?.segments.map(s => s.item?.id ?? null)).toEqual(
    vacancies ? [null, "Matrix", null, "Matrix", null, "Matrix"] : Array(6).fill("Matrix"),
  );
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
      confirmDeletion();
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
  expectOnlyMatrix(false);
  expect(card.innerHTML).toContain("Matrix");
});

it("keeps all slots empty when only excluded items remain", async () => {
  await mount();
  const editor = node("#collection-textarea");
  editor.value = "!Alien";
  editor.dispatchEvent(new Event("input"));
  const state = loadLastCompletedSpin()!;
  expect(state.winnerItem).toBeNull();
  expect(state.segments.every(s => s.item === null)).toBe(true);
  expect(node("#wheel-rotor").children.at(-1)!.children).toHaveLength(0);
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
  expect(loadLastCompletedSpin()?.selectedIndex).toBe(1);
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
  expect(spin.segments.every(s => s.item?.id === id && s.item.metadata?.year === 2024)).toBe(true);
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
  expect(loadLastCompletedSpin()!.segments.every(s => s.item?.title === "Ne" && !s.item.metadata)).toBe(true);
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
  expect(loadLastCompletedSpin()!.winnerItem?.id).toBe("Dune");
  expect(node("#result-panel").innerHTML).toContain(">Matrix</h3>");
  input("Matrix 2\nMatrix");
  await vi.advanceTimersByTimeAsync(250);
  expect(loadCollection().map(i => i.id)).toEqual(["Dune", "Matrix"]);
});

it("repairs a stale stored spin from the collection on startup", async () => {
  await mount(false, [{ ...item("Dune"), metadataStatus: "found", metadata }, item("Matrix")]);
  expect(loadLastCompletedSpin()!.winnerItem?.metadata).toEqual(metadata);
});

it("updates a manually selected non-winner without changing the original winner", async () => {
  const spin = await mount(false, []);
  vi.mocked(fetch).mockImplementation(async url => {
    const title = new URL(String(url), "http://localhost").searchParams.get("title");
    return Response.json({ status: "found", metadata: { ...metadata, year: title === "A" ? 1999 : 2024 } });
  });
  input("A\nB");
  spin();
  const winner = loadLastCompletedSpin()!.winnerItem!;
  const other = winner.title === "A" ? "B" : "A";
  const controls = node("#wheel-rotor").children.at(-1)!;
  const target = controls.children.find(path => path.attrs.get("aria-label") === other)!;
  target.dispatchEvent(new Event("click"));
  await vi.advanceTimersByTimeAsync(500);
  const updated = loadLastCompletedSpin()!;
  expect(updated.winnerItem?.id).toBe(winner.id);
  expect(updated.segments[updated.selectedIndex!]!.item?.title).toBe(other);
  expect(node("#result-panel").innerHTML).toContain(">" + other + "</h3>");
  expect(node("#result-panel").innerHTML).toContain(other === "A" ? "1999" : "2024");
  controls.children[updated.winnerIndex]!.dispatchEvent(new Event("click"));
  expect(node("#result-panel").innerHTML).toContain(winner.title === "A" ? "1999" : "2024");
});

function confirmDeletion() {
  node("#card-delete").dispatchEvent(new Event("click"));
  expect(node("#delete-dialog").open).toBe(true);
  node("#delete-dialog").close("delete");
}

function answer(value: string) {
  const dialog = node(".queue-dialog");
  dialog.close(value);
}

const queued = (id: string, excluded = false): CollectionItem => ({
  ...item(id, excluded), queued: true, title: "Next", metadata, metadataStatus: "found",
});

it.each(["winner", "manual", "excluded"])("offers exactly once for a deleted %s", async mode => {
  const spin = await mount(false, [item("Dune"), item("Matrix"), queued("skip", true), queued("a"), queued("b")]);
  const dialog = node(".queue-dialog");
  expect(node("#collection-stats").textContent).toBe("В пуле: 2 · В очереди: 2 · Исключено: 1");
  if (mode === "manual") {
    node("#wheel-rotor").children.at(-1)!.children[1]!.dispatchEvent(new Event("click"));
  }
  if (mode === "excluded") node("#card-toggle-exclude").dispatchEvent(new Event("click"));
  expect(dialog.showModal).not.toHaveBeenCalled();
  confirmDeletion();
  expect(dialog.showModal).toHaveBeenCalledOnce();
  expect(node("#queue-title").textContent).toBe("Next");
  const remaining = mode === "manual" ? "Dune" : "Matrix";
  const slots = loadLastCompletedSpin()!;
  expect(slots.finalAngle).toBe(330);
  expect(slots.segments.map(s => s.item?.id ?? null)).toEqual(mode === "manual"
    ? ["Dune", null, "Dune", null, "Dune", null] : [null, "Matrix", null, "Matrix", null, "Matrix"]);
  const controls = node("#wheel-rotor").children.at(-1);
  answer("yes");
  expect(node("#wheel-rotor").children.at(-1)).toBe(controls);
  expect(loadLastCompletedSpin()).toEqual(slots);
  expect(node("#collection-textarea").value).toBe(remaining + "\n!# Next\nNext\n# Next");
  expect(loadCollection()).toEqual([item(remaining), queued("skip", true), { ...queued("a"), queued: false }, queued("b")]);
  await vi.advanceTimersByTimeAsync(500);
  expect(dialog.showModal).toHaveBeenCalledOnce();
  expect(fetch).toHaveBeenCalledTimes(1);
  spin();
  const ids = new Set(loadLastCompletedSpin()!.segments.map(s => s.item?.id));
  expect(ids).toEqual(new Set([remaining, "a"]));
});

it("declining keeps the same head for the next deletion", async () => {
  await mount(false, [item("Dune"), item("Matrix"), queued("a"), queued("b")]);
  confirmDeletion();
  answer("no");
  expect(loadCollection()).toEqual([item("Matrix"), queued("a"), queued("b")]);
  node("#wheel-rotor").children.at(-1)!.children[0]!.dispatchEvent(new Event("click"));
  confirmDeletion();
  expect(node(".queue-dialog").showModal).toHaveBeenCalledTimes(2);
  answer("yes");
  expect(loadCollection()).toEqual([{ ...queued("a"), queued: false }, queued("b")]);
});

it.each([[], [queued("skip", true)]])("does not offer an unavailable queue %#", async (...entries) => {
  await mount(false, [item("Dune"), item("Matrix"), ...entries]);
  confirmDeletion();
  expect(node(".queue-dialog").showModal).not.toHaveBeenCalled();
});

it("vacates queued slots on input, leaving the offer and wheel untouched on unqueue", async () => {
  await mount();
  input(" #   Dune  \nMatrix\n!Alien");
  expectOnlyMatrix();
  expect(node("#result-panel").innerHTML).toContain("result-empty");
  input("Dune\nMatrix\n!Alien");
  expectOnlyMatrix();
  input("Dune\n# New");
  expect(node(".queue-dialog").showModal).not.toHaveBeenCalled();
});

it("prefetches queued metadata and keeps the response when promoted mid-request", async () => {
  await mount(false, [{ ...item("Dune"), metadataStatus: "not_found" }, { ...item("Matrix"), metadataStatus: "error" }]);
  let resolve!: (response: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  input("Dune\nMatrix\n\n   #    New    \n");
  const id = loadCollection()[2]!.id;
  await vi.advanceTimersByTimeAsync(500);
  expect(String(vi.mocked(fetch).mock.calls[0]![0])).toContain("title=New&");
  confirmDeletion();
  answer("yes");
  expect(node("#collection-textarea").value).toBe("Matrix\n\nNew\n");
  resolve(Response.json({ status: "found", metadata }));
  await vi.advanceTimersByTimeAsync(600);
  expect(loadCollection()[1]).toMatchObject({ id, queued: false, metadataStatus: "found", metadata });
  expect(fetch).toHaveBeenCalledOnce();
});

it("allows promoting a queued item after a failed lookup and restores it without retry", async () => {
  await mount(false, [{ ...item("Dune"), metadataStatus: "not_found" }, { ...item("Matrix"), metadataStatus: "not_found" }]);
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ status: "error", error: "timeout" }));
  vi.stubGlobal("sessionStorage", createMemoryStorage());
  input("Dune\nMatrix\n# Next");
  await vi.advanceTimersByTimeAsync(500);
  const next = loadCollection()[2]!;
  expect(next).toMatchObject({ queued: true, metadataStatus: "error" });
  confirmDeletion();
  answer("yes");
  await vi.advanceTimersByTimeAsync(500);
  expect(loadCollection()[1]).toEqual({ ...next, queued: false });
  expect(fetch).toHaveBeenCalledOnce();
});

it("cancels a queued lookup on deletion and never offers another title from textarea edits", async () => {
  await mount(false, [item("Dune"), item("Matrix"), queued("saved")]);
  vi.mocked(fetch).mockImplementation(async url => {
    if (String(url).includes("title=Pending")) return new Promise<Response>(() => {});
    return Response.json({ status: "not_found" });
  });
  input("Dune\nMatrix\n# Next\n# Pending");
  await vi.advanceTimersByTimeAsync(500);
  const pending = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("title=Pending"))!;
  input("Matrix\n# Next");
  expect(pending[1]!.signal!.aborted).toBe(true);
  expect(loadCollection().map(i => i.id)).toEqual(["Matrix", "saved"]);
  expect(node(".queue-dialog").showModal).not.toHaveBeenCalled();
});

it.each(["button", "Escape", "backdrop"])("cancels deletion via %s without offering the queue", async mode => {
  await mount(false, [item("Dune"), item("Matrix"), queued("a")]);
  const dialog = node("#delete-dialog");
  const collection = loadCollection();
  const spin = loadLastCompletedSpin();
  dialog.returnValue = "delete";
  node("#card-delete").dispatchEvent(new Event("click"));
  expect(dialog.open).toBe(true);
  expect(node("#delete-title").textContent).toBe("Dune");
  expect(loadCollection()).toEqual(collection);
  if (mode === "button") dialog.close("cancel");
  if (mode === "Escape") {
    dialog.dispatchEvent(new Event("cancel"));
    dialog.close();
  }
  if (mode === "backdrop") {
    dialog.dispatchEvent(Object.assign(new Event("click"), { clientX: 110, clientY: 110 }));
    expect(dialog.open).toBe(true);
    dialog.dispatchEvent(Object.assign(new Event("click"), { clientX: 90, clientY: 110 }));
  }
  expect(dialog.open).toBe(false);
  expect(loadCollection()).toEqual(collection);
  expect(loadLastCompletedSpin()).toEqual(spin);
  expect(node("#result-panel").innerHTML).toContain("Dune");
  expect(node(".queue-dialog").showModal).not.toHaveBeenCalled();
  confirmDeletion();
  expect(loadCollection()).toEqual([item("Matrix"), queued("a")]);
  expect(node(".queue-dialog").showModal).toHaveBeenCalledOnce();
});
