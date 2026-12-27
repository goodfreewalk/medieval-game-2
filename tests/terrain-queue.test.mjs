import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  spawnUnit,
  issueGather,
  issueMove,
  issueAttack,
  tickWorld,
  canStand,
  isTileWalkable,
  canTeamSeeUnit,
  terrainSpeedPercent,
  unitTile,
  placeBuilding,
  MAX_UNITS_PER_TILE,
  SUB
} from "../public/js/shared/world.js";
import { TERRAIN } from "../public/js/shared/constants.js";

function setTile(world, x, y, terrain) {
  const index = y * world.map.width + x;
  world.map.tiles[index] = terrain;
  world.blocked[index] = 0;
  world.terrainVersion += 1;
}

function place(unit, tx, ty) {
  unit.x = tx * SUB + SUB / 2;
  unit.y = ty * SUB + SUB / 2;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moveCharge = 0;
}

test("рудная клетка и шахта проходимы, но замедляют движение", () => {
  const map = createMap(48, 48, 7);
  for (let y = 19; y <= 21; y++) {
    for (let x = 19; x <= 21; x++) {
      map.tiles[y * map.width + x] = TERRAIN.GOLD;
    }
  }
  const world = createDemoWorld(map);
  world.units = [];
  world.ai = null;

  const center = 20;
  assert.equal(isTileWalkable(world, center, center), true);
  assert.equal(terrainSpeedPercent(world, center, center), 40);

  world.players[0].techs.mining = true;
  for (const key of Object.keys(world.players[0].resources)) {
    world.players[0].resources[key] = 9999;
  }
  assert.ok(placeBuilding(world, 0, "mine", center, center));
  assert.equal(isTileWalkable(world, center, center), true);
  world.passiveOwners.add(0);

  const worker = spawnUnit(world, "villager", 0, 16, 20);
  assert.ok(issueMove(world, [worker.id], center, center));
  for (let tick = 0; tick < 400; tick++) tickWorld(world);
  const tile = unitTile(worker);
  assert.equal(tile.x, center);
  assert.equal(tile.y, center);
});

test("юнит в лесу скрыт от врага и не выбирается целью", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  world.units = [];
  world.ai = null;

  const archer = spawnUnit(world, "archer", 0, 10, 10);
  const target = spawnUnit(world, "archer", 1, 12, 10);
  setTile(world, 10, 10, TERRAIN.GRASS);
  setTile(world, 12, 10, TERRAIN.FOREST);

  assert.equal(canTeamSeeUnit(world, target, 0), false);
  assert.equal(canTeamSeeUnit(world, target, 1), true);
  assert.equal(issueAttack(world, [archer.id], "unit", target.id), false);
  const before = target.hp;
  tickWorld(world);
  assert.equal(target.hp, before, "скрытого в лесу врага нельзя атаковать");
});

test("крестьяне распределяются по свободным ягодникам параллельно", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const node = world.resourceNodes.find((item) => item.type === "food" && item.source === "map");
  const villagers = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .slice(0, 3);

  assert.ok(node);
  assert.equal(villagers.length, 3);

  const issued = issueGather(world, villagers.map((unit) => unit.id), node.id);
  assert.ok(issued);

  const tasks = villagers.map((unit) => unit.task);
  const active = tasks.filter(
    (task) => task && (task.phase === "toResource" || task.phase === "gathering")
  );
  const waiting = tasks.filter((task) => task && task.phase === "waiting");

  assert.equal(active.length, 3);
  assert.equal(waiting.length, 0);
  assert.equal(new Set(active.map((task) => task.resourceId)).size, 3);
});

test("сверх ёмкости узла остальные крестьяне ждут рядом на разных клетках", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const node = world.resourceNodes.find((item) => item.type === "food" && item.source === "map");
  // Оставляем единственный узел, чтобы проверить именно очередь сверх ёмкости.
  world.resourceNodes = world.resourceNodes.filter((item) => item.id === node.id);
  world.resourceByTile = new Map([[node.ty * world.map.width + node.tx, node]]);
  const villagers = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .slice(0, 3);

  const issued = issueGather(world, villagers.map((unit) => unit.id), node.id);
  assert.ok(issued);

  const tasks = villagers.map((unit) => unit.task);
  const active = tasks.filter(
    (task) => task && (task.phase === "toResource" || task.phase === "gathering")
  );
  const waiting = tasks.filter((task) => task && task.phase === "waiting");

  assert.equal(active.length, 1);
  assert.equal(waiting.length, 2);

  const waitTiles = new Set(
    waiting.map((task) => `${task.waitTile.x}:${task.waitTile.y}`)
  );
  assert.equal(waitTiles.size, waiting.length);
});

test("в одной клетке можно разместить не больше пяти юнитов", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  world.units = [];
  world.ai = null;

  for (let index = 0; index < MAX_UNITS_PER_TILE; index++) {
    place(spawnUnit(world, "villager", 0, 8, 8), 8, 8);
  }
  const extra = spawnUnit(world, "villager", 0, 8, 8);
  place(extra, 8, 8);

  assert.equal(canStand(world, 8 * SUB + SUB / 2, 8 * SUB + SUB / 2, extra), false);
});
