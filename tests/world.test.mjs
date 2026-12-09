import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  issueMove,
  tickWorld,
  positionsChecksum,
  isTileWalkable,
  terrainSpeedPercent,
  SUB
} from "../public/js/shared/world.js";

function playerIds(world) {
  return world.units.filter((unit) => unit.team === 0).map((unit) => unit.id);
}

test("движение юнитов детерминировано", () => {
  function run() {
    const map = createMap(48, 48, 7);
    const world = createDemoWorld(map);
    assert.ok(issueMove(world, playerIds(world), 20, 20));
    for (let tick = 0; tick < 300; tick++) tickWorld(world);
    return positionsChecksum(world);
  }

  assert.equal(run(), run());
});

test("лес и ягоды замедляют движение", () => {
  const map = createMap(16, 16, 1);
  const world = { map };

  map.tiles[0] = TERRAIN.GRASS;
  map.tiles[1] = TERRAIN.FOREST;
  map.tiles[2] = TERRAIN.BERRY;
  map.tiles[3] = TERRAIN.WATER;

  assert.equal(terrainSpeedPercent(world, 0, 0), 100);
  assert.equal(terrainSpeedPercent(world, 1, 0), 50);
  assert.equal(terrainSpeedPercent(world, 2, 0), 75);
  assert.equal(terrainSpeedPercent(world, 3, 0), 0);
});

test("юниты не остаются на воде и в зданиях", () => {
  const map = createMap(48, 48, 11);
  const world = createDemoWorld(map);
  assert.ok(issueMove(world, playerIds(world), 20, 20));

  for (let tick = 0; tick < 300; tick++) {
    tickWorld(world);
    for (const unit of world.units) {
      const tx = Math.floor(unit.x / SUB);
      const ty = Math.floor(unit.y / SUB);
      assert.ok(
        isTileWalkable(world, tx, ty),
        `юнит ${unit.id} оказался на непроходимой клетке ${tx}:${ty}`
      );
    }
  }
});

test("приказ по воде ведёт к ближайшему берегу", () => {
  const map = createMap(48, 48, 3);
  const world = createDemoWorld(map);

  let water = null;
  for (let y = 0; y < map.height && !water; y++) {
    for (let x = 0; x < map.width; x++) {
      if (!isTileWalkable(world, x, y) && map.tiles[y * map.width + x] === TERRAIN.WATER) {
        water = { x, y };
        break;
      }
    }
  }

  assert.ok(water, "на карте должно быть озеро");
  assert.ok(issueMove(world, playerIds(world), water.x, water.y));

  for (let tick = 0; tick < 300; tick++) tickWorld(world);

  for (const unit of world.units) {
    const tx = Math.floor(unit.x / SUB);
    const ty = Math.floor(unit.y / SUB);
    assert.ok(isTileWalkable(world, tx, ty));
  }
});
