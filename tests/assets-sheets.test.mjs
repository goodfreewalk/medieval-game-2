import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const META_PATH = path.join(ROOT, "public", "assets", "aoe1", "meta.json");

test("листы анимаций не превышают лимит текстур 4096 px", () => {
  const meta = JSON.parse(fs.readFileSync(META_PATH, "utf8"));
  const sheets = Object.entries(meta.assets || {}).filter(([key]) => key.startsWith("anim/"));
  assert.ok(sheets.length > 0);
  for (const [key, box] of sheets) {
    assert.ok(box.w <= 4096, `${key}: ширина ${box.w} > 4096`);
    assert.ok(box.h <= 4096, `${key}: высота ${box.h} > 4096`);
    assert.ok(box.frameW > 0 && box.frameH > 0, `${key}: нет frameW/frameH`);
    assert.ok(box.maskExt, `${key}: нет маски перекраски`);
    assert.ok(box.maskFrameW > 0 && box.maskFrameH > 0, `${key}: нет размеров маски`);
    const maskFile = path.join(ROOT, "public", "assets", "aoe1", `${key}_mask.${box.maskExt}`);
    assert.ok(fs.existsSync(maskFile), `нет файла маски ${maskFile}`);
  }
  const buildings = Object.entries(meta.assets || {}).filter(([key]) => key.startsWith("building/"));
  for (const [key, box] of buildings) {
    assert.ok(box.maskExt, `${key}: нет маски перекраски`);
    const maskFile = path.join(ROOT, "public", "assets", "aoe1", `${key}_mask.${box.maskExt}`);
    assert.ok(fs.existsSync(maskFile), `нет файла маски ${maskFile}`);
  }
});

test("метаданных листов анимаций достаточно для подготовки в Worker без art.js", () => {
  const meta = JSON.parse(fs.readFileSync(META_PATH, "utf8"));
  const glSource = fs.readFileSync(path.join(ROOT, "public", "js", "gl-scene.js"), "utf8");
  const thresholdMatch = glSource.match(/const LARGE_TEXTURE_PIXELS = (\d+);/);
  assert.ok(thresholdMatch, "в gl-scene.js нет LARGE_TEXTURE_PIXELS");
  const threshold = Number(thresholdMatch[1]);
  const artSource = fs.readFileSync(path.join(ROOT, "public", "js", "art.js"), "utf8");
  assert.match(artSource, /export function getArtUrl\(key\)/);
  const sheets = Object.entries(meta.assets || {}).filter(([key]) => key.startsWith("anim/"));
  assert.ok(sheets.length > 0);
  for (const [key, box] of sheets) {
    assert.ok(box.w > 0 && box.h > 0, `${key}: нет исходных размеров w/h`);
    assert.ok(box.ext, `${key}: нет расширения исходника`);
    assert.ok(
      box.w * box.h > threshold,
      `${key}: лист меньше порога крупной текстуры и попадёт на главный поток`
    );
  }
});
