import "./styles/main.css";
import { deleteItem, setItemExcluded, type CollectionItem } from "./collection";
import { loadCollection, saveCollection } from "./storage/collectionStorage";
import { loadSettings, saveSettings } from "./storage/settingsStorage";
import {
  loadLastCompletedSpin,
  saveLastCompletedSpin,
  stripDeletedItemMetadata,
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
let previousItemIds = new Set(initialItems.map(item => item.id));
let currentHdrezkaDomain = initialSettings.hdrezkaDomain;
let lastWinner: CollectionItem | null = null;
let lastWinnerDeleted = false;

const settingsPanel = createSettingsPanel({
  container: settingsPanelEl,
  initialSettings,
  onChange: settings => {
    saveSettings(settings);
    if (settings.hdrezkaDomain !== currentHdrezkaDomain) {
      currentHdrezkaDomain = settings.hdrezkaDomain;
      if (lastWinner) resultCard.render(lastWinner, { deleted: lastWinnerDeleted });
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

function syncWinner(items: readonly CollectionItem[]): void {
  if (!lastCompletedSpin) return;
  const { winnerItem } = lastCompletedSpin;
  const found = items.find(item => item.id === winnerItem.id);
  lastWinner = found ?? winnerItem;
  lastWinnerDeleted = !found;
  resultCard.render(lastWinner, { deleted: lastWinnerDeleted });
}

const collectionEditor = createCollectionEditor({
  container: collectionPanel,
  initialItems,
  onChange: (items) => {
    saveCollection(items);
    wheelView.updateAvailability();

    const nextItemIds = new Set(items.map(item => item.id));
    const removedIds = [...previousItemIds].filter(id => !nextItemIds.has(id));
    previousItemIds = nextItemIds;
    if (lastCompletedSpin && removedIds.length > 0) {
      for (const id of removedIds) {
        lastCompletedSpin = stripDeletedItemMetadata(lastCompletedSpin, id);
      }
      saveLastCompletedSpin(lastCompletedSpin);
    }
    syncWinner(items);
  },
});

const wheelView = createWheelView({
  container: wheelPanel,
  getItems: () => collectionEditor.getItems(),
  getSettings: settingsPanel.getSettings,
  onSpinStart: () => {
    collectionEditor.setDisabled(true);
    resultCard.setActionsDisabled(true);
    settingsPanel.setDisabled(true);
  },
  onSpinEnd: (result) => {
    collectionEditor.setDisabled(false);
    resultCard.setActionsDisabled(false);
    settingsPanel.setDisabled(false);
    lastCompletedSpin = result;
    saveLastCompletedSpin(result);
    lastWinner = result.winnerItem;
    lastWinnerDeleted = false;
    resultCard.render(lastWinner, { deleted: lastWinnerDeleted });
  },
});

if (lastCompletedSpin) {
  wheelView.renderCompletedState(lastCompletedSpin);
  syncWinner(initialItems);
}
