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
  }
});
