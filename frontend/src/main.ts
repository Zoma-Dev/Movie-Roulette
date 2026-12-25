import "./styles/main.css";
import { deleteItem, nextQueuedItem, promoteQueuedItem, setItemExcluded, type CollectionItem } from "./collection";
import { applyLookup, persistentItem, prepareMetadata, syncSpinMetadata } from "./metadata/collectionMetadata";
import { createMetadataQueue } from "./metadata/metadataQueue";
import { loadCollection, saveCollection } from "./storage/collectionStorage";
import { loadSettings, saveSettings } from "./storage/settingsStorage";
import {
  loadLastCompletedSpin,
  saveLastCompletedSpin,
} from "./storage/spinStorage";
import { createCollectionEditor } from "./ui/collectionEditor";
import { createResultCard } from "./ui/resultCard";
import { createSettingsPanel } from "./ui/settingsPanel";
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
  <dialog class="confirmation-dialog" id="delete-dialog" aria-labelledby="delete-question" aria-describedby="delete-title">
    <form method="dialog">
      <h2 id="delete-question">Удалить из коллекции?</h2>
      <p id="delete-title"></p>
      <div>
        <button class="card-action-btn card-action-btn--danger" value="delete">Удалить</button>
        <button class="card-action-btn" value="cancel" autofocus>Отмена</button>
      </div>
    </form>
  </dialog>
  <dialog class="confirmation-dialog queue-dialog" aria-labelledby="queue-question" aria-describedby="queue-title">
    <form method="dialog">
      <h2 id="queue-question">Добавить следующий фильм из очереди?</h2>
      <p id="queue-title"></p>
      <div>
        <button class="card-action-btn" value="yes">Да</button>
        <button class="card-action-btn" value="no" autofocus>Нет</button>
      </div>
    </form>
  </dialog>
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
    if (lastCompletedSpin?.segments.some(segment => segment.item?.id === id)) {
      syncWheel(items, item);
      if (selectedItemId() === id) syncWinner(items);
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
      syncWinner(collectionEditor.getItems());
      if (lastCompletedSpin && !wheelView.isSpinning()) wheelView.renderCompletedState(lastCompletedSpin);
    }
  },
});

function offerNextItem(): void {
  const next = nextQueuedItem(collectionEditor.getItems());
  if (!next) return;
  const dialog = app!.querySelector<HTMLDialogElement>(".queue-dialog")!;
  dialog.querySelector("#queue-title")!.textContent = next.title;
  dialog.returnValue = "";
  dialog.addEventListener("close", () => {
    if (dialog.returnValue !== "yes") return;
    const items = collectionEditor.getItems();
    if (nextQueuedItem(items)?.id === next.id) {
      collectionEditor.setItems(promoteQueuedItem(items, next.id));
    }
  }, { once: true });
  dialog.showModal();
}

const deleteDialog = app.querySelector<HTMLDialogElement>("#delete-dialog")!;
deleteDialog.addEventListener("click", event => {
  if (event.target !== deleteDialog) return;
  const { left, right, top, bottom } = deleteDialog.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
    deleteDialog.close("cancel");
  }
});

const resultCard = createResultCard({
  container: resultPanel,
  getHdrezkaDomain: () => settingsPanel.getSettings().hdrezkaDomain,
  onToggleExclude: (id, nextExcluded) => {
    const updated = setItemExcluded(collectionEditor.getItems(), id, nextExcluded);
    collectionEditor.setItems(updated);
  },
  onDelete: (id) => {
    const item = collectionEditor.getItems().find(entry => entry.id === id);
    if (!item || id !== selectedItemId() || deleteDialog.open) return;
    deleteDialog.querySelector("#delete-title")!.textContent = item.title;
    // Escape closes a native dialog without changing its previous returnValue.
    deleteDialog.returnValue = "cancel";
    deleteDialog.addEventListener("close", () => {
      if (deleteDialog.returnValue !== "delete" || id !== selectedItemId()) return;
      collectionEditor.setItems(deleteItem(collectionEditor.getItems(), id));
      offerNextItem();
    }, { once: true });
    deleteDialog.showModal();
  },
});

function selectedItemId(): string | undefined {
  if (!lastCompletedSpin) return;
  const { segments, selectedIndex = lastCompletedSpin.winnerIndex } = lastCompletedSpin;
  return selectedIndex === null ? undefined : segments[selectedIndex]?.item?.id;
}

function syncWinner(items: readonly CollectionItem[]): void {
  const id = selectedItemId();
  resultCard.render(items.find(item => item.id === id) ?? null);
}

function syncWheel(items: readonly CollectionItem[], posterUpdate?: CollectionItem): void {
  if (!lastCompletedSpin) return;
  lastCompletedSpin = syncSpinMetadata(lastCompletedSpin, items);
  saveLastCompletedSpin(lastCompletedSpin);
  if (wheelView.isSpinning()) return;
  if (posterUpdate) wheelView.updatePosters(posterUpdate);
  else wheelView.renderCompletedState(lastCompletedSpin);
}

// Only coalesce rapid title edits. Structural changes and card actions save immediately.
let saveTimer: ReturnType<typeof setTimeout> | undefined;
function flushEdits(): void {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  saveCollection(collectionEditor.getItems().map(persistentItem));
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
    const typing = renamed.length === 1 && !removedIds.length && nextTitles.size === previousTitles.size;
    previousTitles = nextTitles;
    if (!typing || saveTimer === undefined) saveCollection(items.map(persistentItem));
    clearTimeout(saveTimer);
    saveTimer = typing ? setTimeout(flushEdits, 250) : undefined;
    const queuedIds = new Set(items.filter(item => item.queued).map(item => item.id));
    if (lastCompletedSpin && (removedIds.length || renamed.length ||
      lastCompletedSpin.segments.some(({ item }) => item && queuedIds.has(item.id)))) {
      syncWheel(items);
    }
    syncWinner(items);
  },
});

collectionPanel.addEventListener("focusout", flushEdits);
window.addEventListener("pagehide", flushEdits);

const wheelView = createWheelView({
  container: wheelPanel,
  getItems: () => collectionEditor.getItems(),
  getSettings: settingsPanel.getSettings,
  getHdrezkaDomain: () => currentHdrezkaDomain,
  onSegmentSelect: selectedIndex => {
    if (!lastCompletedSpin?.segments[selectedIndex]?.item) return;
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
    const items = collectionEditor.getItems();
    lastCompletedSpin = result;
    syncWheel(items);
    syncWinner(items);
  },
});

scheduleMissingMetadata(initialItems, "startup");
if (lastCompletedSpin) {
  syncWheel(initialItems);
  syncWinner(initialItems);
}
