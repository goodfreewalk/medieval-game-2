// Уровни качества графики: размер листов анимаций, предел DPR и бюджет GPU-текстур.
// Автовыбор опирается на то, что отдаёт браузер (deviceMemory в грубых ступенях:
// 3 ГБ телефон сообщает 2, 4 ГБ — 4; плюс число ядер), без динамических скачков
// качества во время матча.

export const QUALITY_STORAGE_KEY = "bz2GraphicsQuality";

export const QUALITY_MODES = Object.freeze(["auto", "low", "medium", "high"]);

export const QUALITY_PRESETS = Object.freeze({
  low: Object.freeze({ maxTextureSide: 1024, dprCap: 1.5, textureBudgetMB: 200 }),
  medium: Object.freeze({ maxTextureSide: 1536, dprCap: 2, textureBudgetMB: 260 }),
  high: Object.freeze({ maxTextureSide: 2048, dprCap: 2, textureBudgetMB: 340 })
});

export function normalizeQualityMode(mode) {
  return QUALITY_MODES.includes(mode) ? mode : "auto";
}

export function detectAutoQuality(device = {}) {
  const memory = Number(device.deviceMemory);
  const cores = Number(device.hardwareConcurrency);
  const memoryKnown = Number.isFinite(memory) && memory > 0;
  const coresKnown = Number.isFinite(cores) && cores > 0;
  if ((memoryKnown && memory <= 1) || (coresKnown && cores <= 2)) return "low";
  if ((memoryKnown && memory <= 2) || (coresKnown && cores <= 4)) return "medium";
  return "high";
}

export function resolveQualitySettings(mode, device = {}) {
  const normalized = normalizeQualityMode(mode);
  const level = normalized === "auto" ? detectAutoQuality(device) : normalized;
  return { mode: normalized, level, ...QUALITY_PRESETS[level] };
}
