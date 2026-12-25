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
      <code>!</code> — исключить из рулетки, <code>#</code> — добавить в очередь,
      <code>!#</code> — исключить запись очереди.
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
    const available = getAvailableItems(items).length;
    const excluded = items.filter(item => item.excluded).length;
    const queued = items.length - available - excluded;
    statsEl!.textContent = `В пуле: ${available} · В очереди: ${queued} · Исключено: ${excluded}`;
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

  // Keep the pool current even if a spin starts before blur.
  let editingFromCard = false;
  textarea.addEventListener("input", () => {
    if (!editingFromCard) commitText(textarea.value);
  });

  // Preserve blank lines and the native undo history when a card changes one row.
  function editRow(field: HTMLTextAreaElement, items: CollectionItem[]): void {
    const next = new Map(items.map(item => [item.id, item]));
    const lines = field.value.split("\n");
    let row = 0;
    let offset = 0;
    for (const line of lines) {
      if (parseCollectionText(line).length) {
        const previous = currentItems[row++]!;
        const updated = next.get(previous.id);
        if (!updated || previous.excluded !== updated.excluded || !!previous.queued !== !!updated.queued) {
          let start = offset;
          let end = offset + line.length;
          const replacement = updated ? serializeCollectionToText([updated]) : "";
          if (!updated) {
            if (end < field.value.length) end++;
            else if (start > 0) start--;
          }
          const scroll = field.scrollTop;
          field.focus({ preventScroll: true });
          field.setSelectionRange(start, end);
          editingFromCard = true;
          try {
            // insertText/delete participate in browser undo, unlike assigning .value.
            const applied = replacement
              ? document.execCommand?.("insertText", false, replacement)
              : document.execCommand?.("delete");
            if (!applied) field.setRangeText(replacement, start, end, "end");
          } finally {
            editingFromCard = false;
            field.scrollTop = scroll;
          }
          return;
        }
      }
      offset += line.length + 1;
    }
  }

  return {
    getItems: () => currentItems,
    setItems: (items: CollectionItem[]) => {
      editRow(textarea, items);
      currentItems = [...items];
      updateStats(currentItems);
      onChange(currentItems);
    },
    setDisabled: (disabled: boolean) => {
      textarea.disabled = disabled;
    },
  };
}