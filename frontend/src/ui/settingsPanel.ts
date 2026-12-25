import {
  DEFAULT_HDREZKA_DOMAIN,
  normalizeHdrezkaDomain,
  sanitizeSettings,
  type AppSettings,
} from "../storage/settingsStorage";

export interface SettingsPanelOptions {
  container: HTMLElement;
  initialSettings: AppSettings;
  onChange: (settings: AppSettings) => void;
}

export interface SettingsPanelHandle {
  getSettings: () => AppSettings;
  setSettings: (settings: AppSettings) => void;
  setDisabled: (disabled: boolean) => void;
}

const ranges = [
  { key: "segmentCount", label: "Количество сегментов", min: 6, max: 24, step: 1,
    format: (value: number) => String(value) },
  { key: "durationSec", label: "Длительность вращения", min: 10, max: 30, step: 1,
    format: (value: number) => `${value} с` },
  { key: "speed", label: "Скорость вращения", min: 0.2, max: 2, step: 0.1,
    format: (value: number) => `${value.toFixed(1)}×` },
] as const;

export function createSettingsPanel(options: SettingsPanelOptions): SettingsPanelHandle {
  const { container, onChange } = options;
  let current = sanitizeSettings(options.initialSettings);

  container.innerHTML = `
    <div class="settings-header"><h2>Настройки</h2></div>
    <div class="settings-list">
      ${ranges.map(({ key, label, min, max, step }) => `
        <div class="setting-row">
          <div class="setting-label-row">
            <label for="setting-${key}">${label}</label>
            <output class="setting-value" for="setting-${key}"></output>
          </div>
          <input class="setting-range" id="setting-${key}" type="range"
            min="${min}" max="${max}" step="${step}">
        </div>
      `).join("")}
      <div class="setting-row">
        <label for="setting-domain">Домен HDRezka</label>
        <input class="setting-input" id="setting-domain" type="text"
          placeholder="${DEFAULT_HDREZKA_DOMAIN}" autocomplete="off" spellcheck="false">
      </div>
    </div>
  `;

  const domain = container.querySelector<HTMLInputElement>("#setting-domain")!;
  const controls = ranges.map(({ key, format }) => {
    const input = container.querySelector<HTMLInputElement>(`#setting-${key}`)!;
    const output = container.querySelector<HTMLOutputElement>(`output[for="setting-${key}"]`)!;

    function sync(): void {
      input.value = String(current[key]);
      output.value = format(current[key]);
      input.setAttribute("aria-valuetext", output.value);
    }

    input.addEventListener("input", () => {
      current = sanitizeSettings({ ...current, [key]: input.valueAsNumber });
      sync();
      onChange({ ...current });
    });
    return { input, sync };
  });

  domain.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      domain.blur();
    }
  });
  domain.addEventListener("blur", () => {
    const normalized = normalizeHdrezkaDomain(domain.value);
    domain.value = normalized;
    if (normalized === current.hdrezkaDomain) return;
    current = { ...current, hdrezkaDomain: normalized };
    onChange({ ...current });
  });

  function syncFields(): void {
    controls.forEach(control => control.sync());
    domain.value = current.hdrezkaDomain;
  }

  syncFields();
  return {
    getSettings: () => ({ ...current }),
    setSettings: next => {
      current = sanitizeSettings(next);
      syncFields();
    },
    setDisabled: disabled => {
      controls.forEach(({ input }) => { input.disabled = disabled; });
      domain.disabled = disabled;
      container.classList.toggle("settings-disabled", disabled);
    },
  };
}
