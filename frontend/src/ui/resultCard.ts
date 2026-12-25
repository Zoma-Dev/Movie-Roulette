import type { CollectionItem } from "../collection";
import { posterUrl } from "../metadata/collectionMetadata";

const DEFAULT_HDREZKA_DOMAIN = "rezka.ag";
const MEDIA_LABELS: Record<string, string> = {
  film: "Фильм", series: "Сериал", cartoon: "Мультфильм", anime: "Аниме",
};

export function getRatingColor(value: unknown): string | null {
  const score = typeof value === "string" && /^\d+(?:[.,]\d+)?$/.test(value.trim())
    ? Number(value.replace(",", "."))
    : value;
  if (typeof score !== "number" || !Number.isFinite(score) || score < 0 || score > 10) return null;
  if (score >= 7.5) return "#4ade80";
  if (score >= 6.5) return "#a3e635";
  if (score >= 5.5) return "#facc15";
  if (score >= 4) return "#fb923c";
  return "#f87171";
}

export interface ResultCardOptions {
  container: HTMLElement;
  getHdrezkaDomain?: () => string;
  onToggleExclude: (id: string, nextExcluded: boolean) => void;
  onDelete: (id: string) => void;
}

export interface ResultCardHandle {
  render: (item: CollectionItem | null, options?: { deleted?: boolean }) => void;
  setActionsDisabled: (disabled: boolean) => void;
}

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isWebLink(value: unknown): value is string {
  return typeof value === "string" && /^https?:\/\//i.test(value) && URL.canParse(value);
}

function buildHdrezkaUrl(domain: string, path: string): string {
  const cleanDomain = domain.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "");
  const cleanPath = path.startsWith("/") ? path : `/${path}`;
  return `https://${cleanDomain || DEFAULT_HDREZKA_DOMAIN}${cleanPath}`;
}

export function createResultCard(options: ResultCardOptions): ResultCardHandle {
  const { container, onToggleExclude, onDelete } = options;
  const getDomain = options.getHdrezkaDomain ?? (() => DEFAULT_HDREZKA_DOMAIN);

  let currentItem: CollectionItem | null = null;
  let isDeleted = false;
  let actionsDisabled = false;

  function renderView(): void {
    if (!currentItem) {
      container.innerHTML = `
        <div class="result-empty">
          <h2>Результат</h2>
          <p class="status">Нажмите «Крутить», чтобы выбрать фильм или сериал.</p>
        </div>
      `;
      return;
    }

    const item = currentItem;
    const meta = item.metadata;

    const info = [meta?.year, meta?.mediaType && (MEDIA_LABELS[meta.mediaType] ?? meta.mediaType)]
      .filter(Boolean).map(value => `<span>${escapeHtml(String(value))}</span>`).join("");

    const ratings = meta?.ratings;
    const rows: string[] = [];
    for (const [label, value] of [
      ["HDRezka", ratings?.hdrezka], ["IMDb", ratings?.imdb], ["КП", ratings?.kinopoisk],
    ] as const) {
      const color = getRatingColor(value);
      if (color) rows.push(`<dt>${label}</dt><dd style="color: ${color}">${escapeHtml(String(value))}</dd>`);
    }
    if (typeof ratings?.rottenTomatoes === "number") {
      rows.push(`<dt>RT</dt><dd>${ratings.rottenTomatoes}%</dd>`);
    }

    const externalLinks: string[] = [];
    if (isWebLink(meta?.links?.imdb)) {
      externalLinks.push(
        `<a class="ext-link" href="${escapeHtml(meta.links.imdb)}" target="_blank" rel="noopener noreferrer">IMDb</a>`,
      );
    }
    if (isWebLink(meta?.links?.rottenTomatoes)) {
      externalLinks.push(
        `<a class="ext-link" href="${escapeHtml(meta.links.rottenTomatoes)}" target="_blank" rel="noopener noreferrer">Rotten Tomatoes</a>`,
      );
    }
    if (isWebLink(meta?.links?.kinopoisk)) {
      externalLinks.push(
        `<a class="ext-link" href="${escapeHtml(meta.links.kinopoisk)}" target="_blank" rel="noopener noreferrer">Кинопоиск</a>`,
      );
    }

    const posterHtml = typeof meta?.posterPath === "string" && meta.posterPath
      ? `<div class="result-poster-wrap"><img class="result-poster" src="${escapeHtml(posterUrl(meta.posterPath, getDomain()))}" alt="${escapeHtml(item.title)}" /></div>`
      : "";

    const watchUrl = typeof meta?.hdrezkaPath === "string" && meta.hdrezkaPath.trim() ? buildHdrezkaUrl(getDomain(), meta.hdrezkaPath) : null;
    const watchButtonHtml = watchUrl
      ? `<a class="watch-btn" href="${escapeHtml(watchUrl)}" target="_blank" rel="noopener noreferrer">СМОТРЕТЬ</a>`
      : `<button class="watch-btn watch-btn--disabled" type="button" disabled>СМОТРЕТЬ</button>`;

    const actionsHtml = isDeleted
      ? `<span class="result-deleted-badge">Удалено</span>`
      : `
        <button
          type="button"
          class="card-action-btn"
          id="card-toggle-exclude"
          ${actionsDisabled ? "disabled" : ""}
        >${item.excluded ? "Вернуть" : "Исключить"}</button>
        <button
          type="button"
          class="card-action-btn card-action-btn--danger"
          id="card-delete"
          ${actionsDisabled ? "disabled" : ""}
        >Удалить</button>
      `;

    container.innerHTML = `
      <div class="result-card">
        <div class="result-card-header">
          <h2>Результат</h2>
          <div class="result-card-actions">${actionsHtml}</div>
        </div>

        ${posterHtml || info || rows.length ? `
          <div class="result-summary">
            ${posterHtml}
            <div class="result-details">
              ${info ? `<div class="result-meta">${info}</div>` : ""}
              ${rows.length ? `<dl class="result-ratings">${rows.join("")}</dl>` : ""}
            </div>
          </div>` : ""}
        <h3 class="result-title" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</h3>

        ${externalLinks.length > 0 ? `<div class="result-links">${externalLinks.join("")}</div>` : ""}

        <div class="result-footer">
          ${watchButtonHtml}
        </div>
      </div>
    `;

    const poster = container.querySelector("img");
    poster?.addEventListener("error", () => poster.parentElement?.remove());

    const toggleBtn = container.querySelector<HTMLButtonElement>("#card-toggle-exclude");
    const deleteBtn = container.querySelector<HTMLButtonElement>("#card-delete");

    toggleBtn?.addEventListener("click", () => {
      if (!currentItem || isDeleted || actionsDisabled) return;
      onToggleExclude(currentItem.id, !currentItem.excluded);
    });

    deleteBtn?.addEventListener("click", () => {
      if (!currentItem || isDeleted || actionsDisabled) return;
      const confirmed = window.confirm(`Удалить «${currentItem.title}» из коллекции?`);
      if (!confirmed) return;
      onDelete(currentItem.id);
    });
  }

  renderView();

  return {
    render: (item, renderOptions) => {
      currentItem = item ? { ...item } : null;
      isDeleted = renderOptions?.deleted ?? false;
      renderView();
    },
    setActionsDisabled: (disabled: boolean) => {
      actionsDisabled = disabled;
      container.querySelectorAll<HTMLButtonElement>(".card-action-btn").forEach((button) => {
        button.disabled = disabled;
      });
    },
  };
}
