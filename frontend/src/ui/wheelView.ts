import type { CollectionItem } from "../collection";
import { posterUrl } from "../metadata/collectionMetadata";
import {
  buildWheelSegments,
  DEFAULT_WHEEL_SETTINGS,
  getAngleAtElapsedMs,
  normalizeAngle,
  planSpin,
  type CompletedSpinState,
  type SpinPlan,
  type WheelSegment,
  type WheelSettings,
} from "../wheel";

const SVG_NS = "http://www.w3.org/2000/svg";
const SIZE = 500;
const CENTER = SIZE / 2;
const RADIUS = 236;

const SEGMENT_PALETTE = [
  "#263248",
  "#2f3d56",
  "#233746",
  "#343952",
  "#283e4a",
  "#37344d",
];

export interface WheelViewOptions {
  container: HTMLElement;
  getItems: () => CollectionItem[];
  getSettings?: () => WheelSettings;
  getHdrezkaDomain: () => string;
  onSpinStart: () => void;
  onSpinEnd: (result: CompletedSpinState) => void;
}

export interface WheelViewHandle {
  isSpinning: () => boolean;
  updateAvailability: () => void;
  renderCompletedState: (state: CompletedSpinState) => void;
}

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  };
}

function createWedgePath(startDeg: number, endDeg: number): string {
  const start = polarToCartesian(CENTER, CENTER, RADIUS, startDeg);
  const end = polarToCartesian(CENTER, CENTER, RADIUS, endDeg);
  const largeArcFlag = endDeg - startDeg > 180 ? 1 : 0;

  return [
    `M ${CENTER} ${CENTER}`,
    `L ${start.x.toFixed(2)} ${start.y.toFixed(2)}`,
    `A ${RADIUS} ${RADIUS} 0 ${largeArcFlag} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`,
    "Z",
  ].join(" ");
}

function truncateTitle(title: string, segmentCount: number): string {
  const maxLen = segmentCount <= 10 ? 20 : segmentCount <= 16 ? 16 : 13;
  if (title.length <= maxLen) return title;
  return `${title.slice(0, maxLen - 1).trimEnd()}…`;
}

function getFontSize(segmentCount: number): number {
  if (segmentCount <= 8) return 15;
  if (segmentCount <= 14) return 13;
  if (segmentCount <= 18) return 11;
  return 9.5;
}

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    el.setAttribute(key, String(value));
  }
  return el;
}

export function createWheelView(options: WheelViewOptions): WheelViewHandle {
  const { container, getItems, onSpinStart, onSpinEnd } = options;
  const getSettings = options.getSettings ?? (() => DEFAULT_WHEEL_SETTINGS);

  let spinning = false;
  let currentAngle = 0;
  let rafId: number | null = null;
  const labels: { node: SVGTextElement; angle: number; flipped?: boolean }[] = [];

  function orientLabels(): void {
    for (const label of labels) {
      const screenAngle = normalizeAngle(label.angle + currentAngle);
      const flipped = screenAngle > 90 && screenAngle < 270;
      if (flipped === label.flipped) continue;
      label.flipped = flipped;
      const direction = flipped ? -1 : 1;
      label.node.setAttribute("x", String(CENTER + direction * (RADIUS - 16)));
      label.node.setAttribute("text-anchor", flipped ? "start" : "end");
      const angle = label.angle + (flipped ? 180 : 0);
      label.node.setAttribute("transform", `rotate(${angle} ${CENTER} ${CENTER})`);
    }
  }

  container.innerHTML = `
    <div class="wheel-wrapper">
      <div class="wheel-stage">
        <div class="wheel-pointer" aria-hidden="true"></div>
        <svg
          id="wheel-svg"
          class="wheel-svg"
          viewBox="0 0 ${SIZE} ${SIZE}"
          role="img"
          aria-label="Колесо случайного выбора"
        >
          <defs id="wheel-defs"></defs>
          <g id="wheel-rotor"></g>
        </svg>
        <button id="spin-btn" class="spin-btn-center" type="button">Крутить</button>
      </div>
      <p id="wheel-status" class="wheel-status">Добавьте фильмы в коллекцию и нажмите «Крутить».</p>
    </div>
  `;

  const svgRoot = container.querySelector<SVGSVGElement>("#wheel-svg");
  const defsEl = container.querySelector<SVGDefsElement>("#wheel-defs");
  const rotorEl = container.querySelector<SVGGElement>("#wheel-rotor");
  const spinBtn = container.querySelector<HTMLButtonElement>("#spin-btn");
  const statusEl = container.querySelector<HTMLParagraphElement>("#wheel-status");

  if (!svgRoot || !defsEl || !rotorEl || !spinBtn || !statusEl) {
    throw new Error("Failed to initialize wheel view DOM elements");
  }

  function setRotorAngle(angleDeg: number): void {
    currentAngle = angleDeg;
    orientLabels();
    svgRoot!.style.transform = `rotate(${angleDeg.toFixed(4)}deg)`;
  }

  function renderEmptyWheel(): void {
    defsEl!.innerHTML = "";
    rotorEl!.innerHTML = "";

    const circle = svgEl("circle", {
      cx: CENTER,
      cy: CENTER,
      r: RADIUS,
      fill: "#181d27",
      stroke: "#2f3747",
      "stroke-width": 3,
    });
    rotorEl!.appendChild(circle);
    setRotorAngle(0);
  }

  function renderSegments(segments: readonly WheelSegment[], highlightIndex: number | null = null): void {
    labels.length = 0;
    defsEl!.innerHTML = "";
    rotorEl!.innerHTML = "";

    if (segments.length === 0) {
      renderEmptyWheel();
      return;
    }

    const count = segments.length;
    const step = 360 / count;
    const fontSize = getFontSize(count);

    segments.forEach((segment, index) => {
      const startDeg = index * step;
      const endDeg = (index + 1) * step;
      const pathD = createWedgePath(startDeg, endDeg);
      const clipId = `wheel-seg-clip-${index}`;

      const clipPath = svgEl("clipPath", { id: clipId });
      clipPath.appendChild(svgEl("path", { d: pathD }));
      defsEl!.appendChild(clipPath);

      const group = svgEl("g", { "clip-path": `url(#${clipId})` });

      const baseColor = SEGMENT_PALETTE[index % SEGMENT_PALETTE.length]!;
      group.appendChild(
        svgEl("path", {
          d: pathD,
          fill: baseColor,
        }),
      );

      const posterPath = segment.item.metadata?.posterPath;
      if (typeof posterPath === "string" && posterPath) {
        const layer = svgEl("g", {});
        const image = svgEl("image", {
          x: 0, y: 0, width: SIZE, height: SIZE, preserveAspectRatio: "xMidYMid slice",
        });
        image.addEventListener("error", () => layer.remove(), { once: true });
        image.setAttribute("href", posterUrl(posterPath, options.getHdrezkaDomain()));
        layer.append(image, svgEl("path", { d: pathD, fill: "rgba(0, 0, 0, 0.62)" }));
        group.appendChild(layer);
      }

      rotorEl!.appendChild(group);

      rotorEl!.appendChild(
        svgEl("path", {
          d: pathD,
          fill: "none",
          stroke: "#111318",
          "stroke-width": 2,
        }),
      );

      // Белый текст с тенью (без обводки), вдоль биссектрисы
      const midDeg = startDeg + step / 2;
      const textAngle = midDeg - 90;
      const label = svgEl("text", {
        class: "wheel-label",
        y: CENTER,
        fill: "#ffffff",
        "font-size": fontSize,
        "font-weight": 600,
        "dominant-baseline": "central",
      });
      label.textContent = truncateTitle(segment.item.title, count);
      labels.push({ node: label, angle: textAngle });
      rotorEl!.appendChild(label);
    });
    orientLabels();

    // Подсветка победителя поверх всех границ
    if (highlightIndex !== null && highlightIndex >= 0 && highlightIndex < count) {
      const winPath = createWedgePath(highlightIndex * step, (highlightIndex + 1) * step);
      rotorEl!.appendChild(
        svgEl("path", {
          d: winPath,
          fill: "none",
          stroke: "#ffd166",
          "stroke-width": 4,
          "stroke-linejoin": "round",
        }),
      );
    }
  }

  function updateAvailability(): void {
    if (spinning) {
      spinBtn!.disabled = true;
      return;
    }

    const availableCount = getItems().filter((item) => !item.excluded).length;
    spinBtn!.disabled = availableCount === 0;

    if (availableCount === 0) {
      statusEl!.textContent = "Нет доступных записей — добавьте фильмы или снимите «!».";
    } else if (rotorEl!.children.length <= 1) {
      statusEl!.textContent = `Готово к запуску (в пуле: ${availableCount}).`;
    }
  }

  function runAnimation(plan: SpinPlan): void {
    const startTime = performance.now();

    function frame(now: number): void {
      const elapsed = now - startTime;
      const angle = getAngleAtElapsedMs(plan, elapsed);
      setRotorAngle(angle);

      if (elapsed < plan.durationMs) {
        rafId = window.requestAnimationFrame(frame);
        return;
      }

      rafId = null;
      spinning = false;
      setRotorAngle(plan.targetAngle);
      renderSegments(plan.segments, plan.winnerIndex);

      statusEl!.textContent = `Выпало: ${plan.winnerItem.title}`;
      updateAvailability();

      onSpinEnd({
        segments: plan.segments,
        winnerIndex: plan.winnerIndex,
        winnerItem: plan.winnerItem,
        finalAngle: plan.targetAngle,
      });
    }

    rafId = window.requestAnimationFrame(frame);
  }

  spinBtn.addEventListener("click", () => {
    if (spinning) return;

    const settings = getSettings();
    const segments = buildWheelSegments(getItems(), settings.segmentCount);
    if (segments.length === 0) {
      updateAvailability();
      return;
    }

    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }

    spinning = true;
    spinBtn.disabled = true;
    statusEl.textContent = "Колесо вращается...";

    renderSegments(segments, null);
    const plan = planSpin(segments, settings, currentAngle);
    onSpinStart();
    runAnimation(plan);
  });

  renderEmptyWheel();
  updateAvailability();

  return {
    isSpinning: () => spinning,
    updateAvailability,
    renderCompletedState: (state: CompletedSpinState) => {
      renderSegments(state.segments, state.winnerIndex);
      setRotorAngle(state.finalAngle);
      statusEl.textContent = `Последний результат: ${state.winnerItem.title}`;
    },
  };
}
