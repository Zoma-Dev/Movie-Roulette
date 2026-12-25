import {
  getAvailableItems,
  parseCollectionText,
  reconcileCollection,
  serializeCollectionToText,
  type CollectionItem,
} from "../collection";

export interface CollectionEditorOptions {
  container: HTMLElement;
  initialItems: CollectionItem[];
  onChange: (items: CollectionItem[]) => void;
}

export interface CollectionEditorHandle {
  getItems: () => CollectionItem[];
  setItems: (items: CollectionItem[]) => void;
  setDisabled: (disabled: boolean) => void;
}

export function createCollectionEditor(
  options: CollectionEditorOptions,
): CollectionEditorHandle {
  const { container, onChange } = options;
  let currentItems: CollectionItem[] = [...options.initialItems];

  container.innerHTML = `
    <div class="editor-header">
      <h2>Коллекция</h2>
      <span class="editor-stats" id="collection-stats"></span>
    </div>
    <p class="editor-hint">
      Каждая строка — отдельный фильм или сериал. Добавь <code>!</code> в начало строки, чтобы исключить.
    </p>
    <textarea
      id="collection-textarea"
      class="collection-textarea"
      placeholder="Матрица&#10;Интерстеллар&#10;!Начало"
      spellcheck="false"
    ></textarea>
  `;

  const textarea = container.querySelector<HTMLTextAreaElement>("#collection-textarea");
  const statsEl = container.querySelector<HTMLSpanElement>("#collection-stats");

  if (!textarea || !statsEl) {
    throw new Error("Failed to initialize collection editor DOM elements");
  }

  function updateStats(items: readonly CollectionItem[]): void {
    const total = items.length;
    const available = getAvailableItems(items).length;
    const excluded = total - available;
    statsEl!.textContent = `В пуле: ${available} · Исключено: ${excluded}`;
  }

  function commitText(text: string): void {
    const parsed = parseCollectionText(text);
    currentItems = reconcileCollection(currentItems, parsed);
    updateStats(currentItems);
    onChange(currentItems);
  }

  // Начальное заполнение
  textarea.value = serializeCollectionToText(currentItems);
  updateStats(currentItems);

  // Keep the pool current even if a spin starts before blur. Only metadata is debounced.
  textarea.addEventListener("input", () => commitText(textarea.value));

  return {
    getItems: () => currentItems,
    setItems: (items: CollectionItem[]) => {
      currentItems = [...items];
      textarea.value = serializeCollectionToText(currentItems);
      updateStats(currentItems);
      onChange(currentItems);
    },
    setDisabled: (disabled: boolean) => {
      textarea.disabled = disabled;
    },
  };
}