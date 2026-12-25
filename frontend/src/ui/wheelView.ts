import { getAvailableItems, type CollectionItem } from "../collection";
import { posterUrl } from "../metadata/collectionMetadata";
import {
  buildWheelSegments,
  DEFAULT_WHEEL_SETTINGS,
  getAngleAtElapsedMs,
  normalizeAngle,
  planSpin,
  type CompletedSpinState,
  type SpinPlan,
  type CompletedSlot,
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
  onSegmentSelect: (index: number) => void;
  onSpinStart: () => void;
  onSpinEnd: (result: CompletedSpinState) => void;
}

export interface WheelViewHandle {
  isSpinning: () => boolean;
  updateAvailability: () => void;
  updatePosters: (item: CollectionItem) => void;
  renderCompletedState: (state: CompletedSpinState | null) => void;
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

export function bindSegmentSelection(
  target: EventTarget, isSpinning: () => boolean, select: () => void,
): void {
  const activate = () => {
    if (!isSpinning()) select();
  };
  target.addEventListener("click", activate);
  target.addEventListener("keydown", event => {
    const { key } = event as KeyboardEvent;
    if (key === "Enter" || key === " ") {
      event.preventDefault();
      activate();
    }
  });
}

export function createWheelView(options: WheelViewOptions): WheelViewHandle {
  const { container, getItems, onSpinStart, onSpinEnd } = options;
  const getSettings = options.getSettings ?? (() => DEFAULT_WHEEL_SETTINGS);

  let spinning = false;
  let currentAngle = 0;
  let rafId: number | null = null;
  const posterSlots: { id: string; layer: SVGGElement; path: string }[] = [];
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
    <div class="wheel-brand"><img src="/icon-mark.svg" width="32" height="32" alt="" />Колесо Просмотра</div>
    <div class="wheel-wrapper">
      <div class="wheel-stage">
        <div class="wheel-pointer" aria-hidden="true"></div>
        <svg
          id="wheel-svg"
          class="wheel-svg"
          viewBox="0 0 ${SIZE} ${SIZE}"
          role="group"
          aria-label="Колесо случайного выбора"
        >
          <defs id="wheel-defs"></defs>
          <g id="wheel-rotor"></g>
        </svg>
        <button id="spin-btn" class="spin-btn-center" type="button">Крутить</button>
      </div>
    </div>
  `;

  const svgRoot = container.querySelector<SVGSVGElement>("#wheel-svg");
  const defsEl = container.querySelector<SVGDefsElement>("#wheel-defs");
  const rotorEl = container.querySelector<SVGGElement>("#wheel-rotor");
  const spinBtn = container.querySelector<HTMLButtonElement>("#spin-btn");

  if (!svgRoot || !defsEl || !rotorEl || !spinBtn) {
    throw new Error("Failed to initialize wheel view DOM elements");
  }

  function setRotorAngle(angleDeg: number): void {
    currentAngle = angleDeg;
    orientLabels();
    svgRoot!.style.transform = `rotate(${angleDeg.toFixed(4)}deg)`;
  }

  function setPoster(layer: SVGGElement, path: string, item: CollectionItem): void {
    layer.innerHTML = "";
    const posterPath = item.metadata?.posterPath;
    if (typeof posterPath !== "string" || !posterPath) return;
    const image = svgEl("image", {
      x: 0, y: 0, width: SIZE, height: SIZE, preserveAspectRatio: "xMidYMid slice",
    });
    image.addEventListener("error", () => {
      if (image.parentNode === layer) layer.innerHTML = "";
    }, { once: true });
    image.setAttribute("href", posterUrl(posterPath, options.getHdrezkaDomain()));
    layer.append(image, svgEl("path", { d: path, fill: "rgba(0, 0, 0, 0.62)" }));
  }

  function renderEmptyWheel(): void {
    posterSlots.length = 0;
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

  function renderSegments(segments: readonly CompletedSlot[], highlightIndex: number | null = null): void {
    labels.length = 0;
    posterSlots.length = 0;
    defsEl!.innerHTML = "";
    rotorEl!.innerHTML = "";

    if (segments.length === 0) {
      renderEmptyWheel();
      return;
    }

    const count = segments.length;
    const step = 360 / count;
    const fontSize = getFontSize(count);

    const controls = svgEl("g", { class: "wheel-controls" });
    segments.forEach((segment, index) => {
      const startDeg = index * step;
      const endDeg = (index + 1) * step;
      const pathD = createWedgePath(startDeg, endDeg);
      if (!segment.item) {
        rotorEl!.appendChild(svgEl("path", {
          d: pathD, fill: "#181d27", stroke: "#111318", "stroke-width": 2,
          "pointer-events": "none", "aria-hidden": "true",
        }));
        return;
      }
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

      const layer = svgEl("g", {});
      posterSlots.push({ id: segment.item.id, layer, path: pathD });
      setPoster(layer, pathD, segment.item);
      group.appendChild(layer);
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

      const control = svgEl("path", {
        d: pathD, class: "wheel-segment", role: "button",
        "aria-label": segment.item.title, "aria-pressed": String(index === highlightIndex),
        "aria-disabled": String(spinning), tabindex: spinning ? -1 : 0,
      });
      bindSegmentSelection(control, () => spinning, () => {
        controls.querySelector('[aria-pressed="true"]')?.setAttribute("aria-pressed", "false");
        control.setAttribute("aria-pressed", "true");
        options.onSegmentSelect(index);
      });
      controls.appendChild(control);
    });
    orientLabels();

    rotorEl!.appendChild(controls);
  }

  function updateAvailability(): void {
    if (spinning) {
      spinBtn!.disabled = true;
      return;
    }

    const availableCount = getAvailableItems(getItems()).length;
    spinBtn!.disabled = availableCount === 0;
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
      // main renders the finished wheel after resolving the latest collection entries.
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
    updatePosters: item => {
      for (const slot of posterSlots) {
        if (slot.id === item.id) setPoster(slot.layer, slot.path, item);
      }
    },
    renderCompletedState: state => {
      if (!state) {
        labels.length = 0;
        renderEmptyWheel();
        return;
      }
      const { selectedIndex = state.winnerIndex } = state;
      renderSegments(state.segments, selectedIndex);
      setRotorAngle(state.finalAngle);
    },
  };
}
