import test from "node:test";
import assert from "node:assert/strict";
import { Camera } from "../public/js/camera.js";
import { TILE_W, TILE_H } from "../public/js/shared/constants.js";

test("Camera uses actual map size for bounds (hex 96x96)", () => {
  const camera = new Camera();
  camera.setMapSize(96, 96);

  // Угол (95,95) должен быть достижим: старые границы 64x64 обрезали y до 2048.
  camera.centerOn(95, 95);
  assert.ok(camera.y > 2048, `camera.y=${camera.y} should exceed old 64x64 bound`);
  assert.ok(camera.y <= ((96 + 96) * TILE_H) / 2 + camera.margin);
  assert.ok(camera.x >= -(96 * TILE_W) / 2 - camera.margin);
  assert.ok(camera.x <= (96 * TILE_W) / 2 + camera.margin);

  // Прыжок миникартой вызывает clamp(0): точка внутри карты не должна сдвигаться.
  camera.x = 0;
  camera.y = ((96 + 96) * TILE_H) / 2 - 192;
  const before = { x: camera.x, y: camera.y };
  camera.clamp(0);
  assert.equal(camera.x, before.x);
  assert.equal(camera.y, before.y);
});

test("Camera map size updates for quad 80x80 and hover bounds", () => {
  const camera = new Camera();
  camera.setMapSize(80, 80);

  camera.centerOn(79, 79);
  assert.ok(camera.y > 2048);
  assert.ok(camera.y <= ((80 + 80) * TILE_H) / 2 + camera.margin);

  assert.equal(camera.containsTile(0, 0), true);
  assert.equal(camera.containsTile(79, 79), true);
  assert.equal(camera.containsTile(80, 79), false);
  assert.equal(camera.containsTile(79, 80), false);
  assert.equal(camera.containsTile(-1, 0), false);

  // После возврата на карту 64x64 старые границы снова действуют.
  camera.setMapSize(64, 64);
  assert.equal(camera.containsTile(64, 64), false);
  camera.centerOn(63, 63);
  assert.ok(camera.y <= ((64 + 64) * TILE_H) / 2 + camera.margin);
});
