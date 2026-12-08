import test from "node:test";
import assert from "node:assert/strict";
import { createMap, isWalkable } from "../public/js/shared/map.js";
import { checksumBytes } from "../public/js/shared/checksum.js";
import { tileToProjected, projectedToTile } from "../public/js/shared/iso.js";
import { TERRAIN } from "../public/js/shared/constants.js";

test("карта детерминирована при одном seed", () => {
  const first = createMap(48, 48, 42);
  const second = createMap(48, 48, 42);

  assert.equal(first.tiles.length, 48 * 48);
  assert.equal(checksumBytes(first.tiles), checksumBytes(second.tiles));
});

test("разные seed дают разные карты", () => {
  const first = createMap(48, 48, 42);
  const second = createMap(48, 48, 43);

  assert.notEqual(checksumBytes(first.tiles), checksumBytes(second.tiles));
});

test("перевод тайл ↔ изометрия обратим", () => {
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 10; x++) {
      const point = tileToProjected(x + 0.5, y + 0.5);
      const tile = projectedToTile(point.x, point.y);

      assert.ok(Math.abs(tile.x - (x + 0.5)) < 1e-9);
      assert.ok(Math.abs(tile.y - (y + 0.5)) < 1e-9);
    }
  }
});

test("вода непроходима, трава проходима", () => {
  const map = createMap(48, 48, 7);
  let water = null;
  let grass = null;

  for (let y = 0; y < map.height && (!water || !grass); y++) {
    for (let x = 0; x < map.width; x++) {
      const tile = map.tiles[y * map.width + x];
      if (tile === TERRAIN.WATER && !water) water = { x, y };
      if (tile === TERRAIN.GRASS && !grass) grass = { x, y };
    }
  }

  assert.ok(water, "на демо-карте должно быть озеро");
  assert.ok(grass, "на демо-карте должна быть трава");
  assert.equal(isWalkable(map, water.x, water.y), false);
  assert.equal(isWalkable(map, grass.x, grass.y), true);
});
