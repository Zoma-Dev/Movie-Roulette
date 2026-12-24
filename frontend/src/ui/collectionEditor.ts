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
  debounceMs?: number;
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
  const { container, onChange, debounceMs = 300 } = options;
  let currentItems: CollectionItem[] = [...options.initialItems];
  let debounceTimer: number | null = null;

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

  textarea.addEventListener("input", () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
    }
    debounceTimer = window.setTimeout(() => {
      debounceTimer = null;
      commitText(textarea.value);
    }, debounceMs);
  });

  // Если пользователь закрыл/перезагрузил вкладку раньше окончания debounce
  textarea.addEventListener("blur", () => {
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
      commitText(textarea.value);
    }
  });

  return {
    getItems: () => currentItems,
    setItems: (items: CollectionItem[]) => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
        debounceTimer = null;
      }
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