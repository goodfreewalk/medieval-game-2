import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  canCommandUnit,
  UNIT_DEFS
} from "../public/js/shared/world.js";
import {
  canInspectEnemyUnit,
  enemyUnitInfo
} from "../public/js/enemy-info.js";

function blankGrassWorld() {
  const map = createMap(48, 48, 7);
  map.tiles.fill(TERRAIN.GRASS);
  map.fishSites = [];
  map.ponds = [];
  const world = createDemoWorld(map);
  world.ai = null;
  world.units = [];
  return { map, world };
}

test("вражеский видимый юнит выбирается для информации, но им нельзя командовать", () => {
  const { world } = blankGrassWorld();
  const enemy = spawnUnit(world, "swordsman", 1, 20, 20);
  assert.equal(canInspectEnemyUnit(world, enemy, 0), true);
  assert.equal(canCommandUnit(world, 0, enemy), false);
  const info = enemyUnitInfo(world, enemy);
  assert.equal(info.type, "swordsman");
  assert.equal(info.owner, 1);
  assert.equal(info.attack, UNIT_DEFS.swordsman.attack);
  assert.equal(info.armor, UNIT_DEFS.swordsman.armor);
  assert.equal(info.range, UNIT_DEFS.swordsman.range);
  assert.equal(info.hp, UNIT_DEFS.swordsman.hp);
  assert.equal(info.maxHp, UNIT_DEFS.swordsman.hp);
  assert.ok(info.cooldownSeconds > 0);
});

test("свой и скрытый в лесу юнит не выбираются как вражеские", () => {
  const { map, world } = blankGrassWorld();
  const own = spawnUnit(world, "militia", 0, 20, 20);
  assert.equal(canInspectEnemyUnit(world, own, 0), false);
  const hidden = spawnUnit(world, "archer", 1, 22, 20);
  map.tiles[20 * map.width + 22] = TERRAIN.FOREST;
  assert.equal(canInspectEnemyUnit(world, hidden, 0), false);
  hidden.hidden = true;
  map.tiles[20 * map.width + 22] = TERRAIN.GRASS;
  assert.equal(canInspectEnemyUnit(world, hidden, 0), false);
});
