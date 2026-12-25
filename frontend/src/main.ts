import "./styles/main.css";
import { deleteItem, setItemExcluded, type CollectionItem } from "./collection";
import { applyLookup, persistentItem, prepareMetadata, syncSpinMetadata } from "./metadata/collectionMetadata";
import { createMetadataQueue } from "./metadata/metadataQueue";
import { loadCollection, saveCollection } from "./storage/collectionStorage";
import { loadSettings, saveSettings } from "./storage/settingsStorage";
import {
  loadLastCompletedSpin,
  saveLastCompletedSpin,
  clearLastCompletedSpin,
} from "./storage/spinStorage";
import { createCollectionEditor } from "./ui/collectionEditor";
import { createResultCard } from "./ui/resultCard";
import { createSettingsPanel } from "./ui/settingsPanel";
import { buildWheelSegments, getSegmentIndexAtAngle } from "./wheel";
import { createWheelView } from "./ui/wheelView";

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Root element #app not found");
}

app.innerHTML = `
  <aside class="source-notice" hidden>
    <span role="status">HDRezka временно недоступна. Рулетка работает локально.</span>
    <button type="button" aria-label="Закрыть уведомление">×</button>
  </aside>
  <main class="layout">
    <section class="panel" id="result-panel"></section>
    <section class="panel" id="wheel-panel"></section>
    <div class="side-column">
      <section class="panel" id="collection-panel"></section>
      <section class="panel" id="settings-panel"></section>
    </div>
  </main>
`;

const resultPanel = document.querySelector<HTMLElement>("#result-panel");
const wheelPanel = document.querySelector<HTMLElement>("#wheel-panel");
const collectionPanel = document.querySelector<HTMLElement>("#collection-panel");

const settingsPanelEl = document.querySelector<HTMLElement>("#settings-panel");

if (!resultPanel || !wheelPanel || !collectionPanel || !settingsPanelEl) {
  throw new Error("Required layout containers not found");
}

const initialItems = loadCollection();
const initialSettings = loadSettings();
let lastCompletedSpin = loadLastCompletedSpin();
let previousTitles = new Map(initialItems.map(item => [item.id, item.title]));
let currentHdrezkaDomain = initialSettings.hdrezkaDomain;
let lastWinner: CollectionItem | null = null;

const notice = app.querySelector<HTMLElement>(".source-notice")!;
const noticeKey = "movie-roulette:hdrezka-notice:v1";
let notified = false;
notice.querySelector("button")!.addEventListener("click", () => { notice.hidden = true; });

function showSourceNotice(): void {
  if (notified) return;
  notified = true;
  try {
    if (sessionStorage.getItem(noticeKey)) return;
    sessionStorage.setItem(noticeKey, "1");
  } catch (error) {
    console.warn("Cannot persist notification state:", error);
  }
  notice.hidden = false;
}

const queue = createMetadataQueue({
  onStart: id => {
    const item = collectionEditor.getItems().find(entry => entry.id === id);
    if (item) item.metadataStatus = "loading";
  },
  onComplete: (id, title, result) => {
    const items = collectionEditor.getItems();
    const item = applyLookup(items, id, title, result);
    if (!item) return;
    saveCollection(items.map(persistentItem));
    if (result.status === "error") showSourceNotice();
    if (lastWinner?.id === id) syncWinner(items);
    if (lastCompletedSpin?.segments.some(segment => segment.item.id === id)) {
      lastCompletedSpin = syncSpinMetadata(lastCompletedSpin, [item]);
      saveLastCompletedSpin(lastCompletedSpin);
      if (!wheelView.isSpinning()) {
        wheelView.renderCompletedState(lastCompletedSpin);
      }
    }
  },
});

function scheduleMissingMetadata(items: CollectionItem[], reason: "startup" | "edit" | "mirror"): void {
  const missing = prepareMetadata(items, reason === "startup" ? undefined : previousTitles, reason === "mirror");
  queue.schedule(missing, currentHdrezkaDomain, { keepRunning: true });
}

const settingsPanel = createSettingsPanel({
  container: settingsPanelEl,
  initialSettings,
  onChange: settings => {
    saveSettings(settings);
    if (settings.hdrezkaDomain !== currentHdrezkaDomain) {
      currentHdrezkaDomain = settings.hdrezkaDomain;
      notice.hidden = true;
      scheduleMissingMetadata(collectionEditor.getItems(), "mirror");
      if (lastWinner) resultCard.render(lastWinner);
      if (lastCompletedSpin && !wheelView.isSpinning()) wheelView.renderCompletedState(lastCompletedSpin);
    }
  },
});

const resultCard = createResultCard({
  container: resultPanel,
  getHdrezkaDomain: () => settingsPanel.getSettings().hdrezkaDomain,
  onToggleExclude: (id, nextExcluded) => {
    const updated = setItemExcluded(collectionEditor.getItems(), id, nextExcluded);
    collectionEditor.setItems(updated);
  },
  onDelete: (id) => {
    const updated = deleteItem(collectionEditor.getItems(), id);
    collectionEditor.setItems(updated);
  },
});

function selectedItemId(): string | undefined {
  if (!lastCompletedSpin) return;
  const { segments, selectedIndex = lastCompletedSpin.winnerIndex } = lastCompletedSpin;
  return selectedIndex === null ? undefined : segments[selectedIndex]?.item.id;
}

function syncWinner(items: readonly CollectionItem[]): void {
  const id = selectedItemId();
  lastWinner = items.find(item => item.id === id) ?? null;
  resultCard.render(lastWinner);
}

function rebuildAfterRemoval(items: readonly CollectionItem[]): void {
  const previous = lastCompletedSpin;
  const segments = buildWheelSegments(items.map(persistentItem), settingsPanel.getSettings().segmentCount);
  if (!segments.length) {
    lastCompletedSpin = null;
    clearLastCompletedSpin();
  } else {
    const finalAngle = previous?.finalAngle ?? 0;
    const winnerIndex = getSegmentIndexAtAngle(finalAngle, segments.length);
    // Keep an unaffected selection even when the random sample omits it.
    const selectedId = selectedItemId();
    const selected = items.find(item => item.id === selectedId && !item.excluded);
    let selectedIndex: number | null = null;
    if (selected) {
      selectedIndex = segments.findIndex(segment => segment.item.id === selected.id);
      if (selectedIndex === -1) {
        selectedIndex = winnerIndex;
        segments[selectedIndex]!.item = persistentItem(selected);
      }
    }
    lastCompletedSpin = {
      segments, finalAngle, winnerIndex, winnerItem: segments[winnerIndex]!.item, selectedIndex,
    };
    saveLastCompletedSpin(lastCompletedSpin);
  }
  wheelView.renderCompletedState(lastCompletedSpin);
}

const collectionEditor = createCollectionEditor({
  container: collectionPanel,
  initialItems,
  onChange: (items) => {
    wheelView.updateAvailability();

    const nextTitles = new Map(items.map(item => [item.id, item.title]));
    const removedIds = [...previousTitles.keys()].filter(id => !nextTitles.has(id));
    const renamed = items.filter(item => previousTitles.has(item.id) && previousTitles.get(item.id) !== item.title);
    for (const id of removedIds) queue.cancel(id);
    for (const item of renamed) queue.cancel(item.id);
    scheduleMissingMetadata(items, "edit");
    previousTitles = nextTitles;
    saveCollection(items.map(persistentItem));
    if (removedIds.length) {
      rebuildAfterRemoval(items);
    } else if (lastCompletedSpin && renamed.length) {
      lastCompletedSpin = syncSpinMetadata(lastCompletedSpin, renamed);
      wheelView.renderCompletedState(lastCompletedSpin);
      saveLastCompletedSpin(lastCompletedSpin);
    }
    syncWinner(items);
  },
});

const wheelView = createWheelView({
  container: wheelPanel,
  getItems: () => collectionEditor.getItems(),
  getSettings: settingsPanel.getSettings,
  getHdrezkaDomain: () => currentHdrezkaDomain,
  onSegmentSelect: selectedIndex => {
    if (!lastCompletedSpin) return;
    lastCompletedSpin = { ...lastCompletedSpin, selectedIndex };
    saveLastCompletedSpin(lastCompletedSpin);
    syncWinner(collectionEditor.getItems());
  },
  onSpinStart: () => {
    collectionEditor.setDisabled(true);
    resultCard.setActionsDisabled(true);
    settingsPanel.setDisabled(true);
  },
  onSpinEnd: (result) => {
    collectionEditor.setDisabled(false);
    resultCard.setActionsDisabled(false);
    settingsPanel.setDisabled(false);
    lastCompletedSpin = syncSpinMetadata(result, collectionEditor.getItems());
    saveLastCompletedSpin(lastCompletedSpin);
    syncWinner(collectionEditor.getItems());
  },
});

scheduleMissingMetadata(initialItems, "startup");
if (lastCompletedSpin) {
  // Older saves kept deleted entries in the wheel after stripping their metadata.
  if (lastCompletedSpin.segments.some(({ item }) => !previousTitles.has(item.id))) {
    rebuildAfterRemoval(initialItems);
  } else {
    lastCompletedSpin = syncSpinMetadata(lastCompletedSpin, initialItems);
    wheelView.renderCompletedState(lastCompletedSpin);
  }
  syncWinner(initialItems);
}
