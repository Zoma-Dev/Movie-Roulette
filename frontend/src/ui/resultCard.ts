import type { CollectionItem } from "../collection";
import { posterUrl } from "../metadata/collectionMetadata";

const DEFAULT_HDREZKA_DOMAIN = "rezka.ag";
const MEDIA_LABELS: Record<string, string> = {
  film: "Фильм", series: "Сериал", cartoon: "Мультфильм", anime: "Аниме",
};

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

    const metaChips: string[] = [];
    if (meta?.year !== undefined) {
      metaChips.push(`<span class="result-chip">${escapeHtml(String(meta.year))}</span>`);
    }
    if (meta?.mediaType) {
      metaChips.push(`<span class="result-chip">${escapeHtml(MEDIA_LABELS[meta.mediaType] ?? meta.mediaType)}</span>`);
    }

    const ratingBadges: string[] = [];
    if (typeof meta?.ratings?.hdrezka === "number") {
      ratingBadges.push(`<span class="rating-badge">HDRezka: <strong>${meta.ratings.hdrezka}</strong></span>`);
    }
    if (typeof meta?.ratings?.imdb === "number") {
      ratingBadges.push(`<span class="rating-badge">IMDb: <strong>${meta.ratings.imdb}</strong></span>`);
    }
    if (typeof meta?.ratings?.kinopoisk === "number") {
      ratingBadges.push(`<span class="rating-badge">КП: <strong>${meta.ratings.kinopoisk}</strong></span>`);
    }
    if (typeof meta?.ratings?.rottenTomatoes === "number") {
      ratingBadges.push(`<span class="rating-badge">RT: <strong>${meta.ratings.rottenTomatoes}%</strong></span>`);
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

        ${posterHtml}

        <h3 class="result-title">${escapeHtml(item.title)}</h3>

        ${metaChips.length > 0 ? `<div class="result-meta">${metaChips.join("")}</div>` : ""}
        ${ratingBadges.length > 0 ? `<div class="result-ratings">${ratingBadges.join("")}</div>` : ""}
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
