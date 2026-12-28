import test from "node:test";
import assert from "node:assert/strict";
import {
  QUALITY_PRESETS,
  normalizeQualityMode,
  detectAutoQuality,
  resolveQualitySettings
} from "../public/js/quality.js";

test("уровни графики: пресеты и нормализация", () => {
  assert.deepEqual(QUALITY_PRESETS.low, {
    maxTextureSide: 1024,
    dprCap: 1.5,
    textureBudgetMB: 200
  });
  assert.deepEqual(QUALITY_PRESETS.medium, {
    maxTextureSide: 1536,
    dprCap: 2,
    textureBudgetMB: 260
  });
  assert.deepEqual(QUALITY_PRESETS.high, {
    maxTextureSide: 2048,
    dprCap: 2,
    textureBudgetMB: 340
  });
  assert.equal(normalizeQualityMode("medium"), "medium");
  assert.equal(normalizeQualityMode("unknown"), "auto");
  assert.equal(normalizeQualityMode(null), "auto");
});

test("автовыбор графики по памяти и ядрам", () => {
  assert.equal(detectAutoQuality({ deviceMemory: 2, hardwareConcurrency: 8 }), "medium");
  assert.equal(detectAutoQuality({ deviceMemory: 4, hardwareConcurrency: 8 }), "high");
  assert.equal(detectAutoQuality({ deviceMemory: 1, hardwareConcurrency: 8 }), "low");
  assert.equal(detectAutoQuality({ hardwareConcurrency: 2 }), "low");
  assert.equal(detectAutoQuality({ hardwareConcurrency: 4 }), "medium");
  assert.equal(detectAutoQuality({}), "high");
});

test("ручной выбор графики перекрывает автоопределение", () => {
  const device = { deviceMemory: 2, hardwareConcurrency: 8 };
  const low = resolveQualitySettings("low", device);
  assert.equal(low.level, "low");
  assert.equal(low.maxTextureSide, 1024);
  assert.equal(low.dprCap, 1.5);
  const high = resolveQualitySettings("high", device);
  assert.equal(high.level, "high");
  assert.equal(high.maxTextureSide, 2048);
  const auto = resolveQualitySettings("auto", device);
  assert.equal(auto.mode, "auto");
  assert.equal(auto.level, "medium");
  assert.equal(auto.maxTextureSide, 1536);
});
