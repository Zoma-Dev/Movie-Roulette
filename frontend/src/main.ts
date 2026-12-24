import "./styles/main.css";
import { loadCollection, saveCollection } from "./storage/collectionStorage";
import { createCollectionEditor } from "./ui/collectionEditor";
import { createWheelView } from "./ui/wheelView";

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
  throw new Error("Root element #app not found");
}

app.innerHTML = `
  <main class="layout">
    <section class="panel" id="result-panel">
      <h2>Результат</h2>
      <p class="status" id="result-placeholder">Нажмите «Крутить», чтобы выбрать фильм.</p>
    </section>
    <section class="panel" id="wheel-panel"></section>
    <section class="panel" id="collection-panel"></section>
  </main>
`;

const wheelPanel = document.querySelector<HTMLElement>("#wheel-panel");
const collectionPanel = document.querySelector<HTMLElement>("#collection-panel");
const resultPlaceholder = document.querySelector<HTMLParagraphElement>("#result-placeholder");

if (!wheelPanel || !collectionPanel || !resultPlaceholder) {
  throw new Error("Required layout containers not found");
}

const initialItems = loadCollection();

let wheelView: ReturnType<typeof createWheelView> | null = null;

const collectionEditor = createCollectionEditor({
  container: collectionPanel,
  initialItems,
  onChange: (items) => {
    saveCollection(items);
    wheelView?.updateAvailability();
  },
});

wheelView = createWheelView({
  container: wheelPanel,
  getItems: () => collectionEditor.getItems(),
  onSpinStart: () => {
    collectionEditor.setDisabled(true);
  },
  onSpinEnd: (result) => {
    collectionEditor.setDisabled(false);
    resultPlaceholder.textContent = `Выпало: ${result.winnerItem.title}`;
  },
});