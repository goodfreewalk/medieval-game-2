import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  placeBuilding,
  tickWorld,
  isTileWalkable,
  canPlaceBuilding,
  applyHelperCommand,
  issueGather,
  issueBuild,
  removeOwnBuilding,
  VILLAGE_DEFENSE_RADIUS,
  UNIT_DEFS,
  SUB
} from "../public/js/shared/world.js";

function blankGrassWorld(seed = 7) {
  const map = createMap(48, 48, seed);
  map.tiles.fill(TERRAIN.GRASS);
  map.fishSites = [];
  map.ponds = [];
  const world = createDemoWorld(map);
  world.ai = null;
  world.units = [];
  return { map, world };
}

function ownTown(world, owner = 0) {
  return world.buildings.find(
    (building) => building.owner === owner && building.kind === "town"
  );
}

function walkableNear(world, cx, cy, radius = 6) {
  const tiles = [];
  for (let r = 0; r <= radius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) continue;
        if (!isTileWalkable(world, x, y)) continue;
        if (world.buildings.some((b) => x >= b.tx && x < b.tx + b.w && y >= b.ty && y < b.ty + b.h)) {
          continue;
        }
        tiles.push({ x, y });
      }
    }
  }
  return tiles;
}

function findBuildSpot(world, kind, owner, minGap = 0) {
  const def = { house: { w: 2, h: 2 }, tower: { w: 1, h: 1 } }[kind];
  const town = ownTown(world, owner);
  for (let y = 1; y < world.map.height - def.h; y++) {
    for (let x = 1; x < world.map.width - def.w; x++) {
      if (!canPlaceBuilding(world, kind, x, y, owner)) continue;
      const dx = Math.max(town.tx - x, 0, x - (town.tx + town.w - 1));
      const dy = Math.max(town.ty - y, 0, y - (town.ty + town.h - 1));
      if (Math.max(dx, dy) < minGap) continue;
      return { tx: x, ty: y };
    }
  }
  return null;
}

test("m71: без войск больший отряд крестьян атакует врага вместе в границах селения", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 1, town.ty + 1, 3);
  const villagers = spots
    .slice(0, 5)
    .map((tile) => spawnUnit(world, "villager", 0, tile.x, tile.y));
  const enemySpot = spots[spots.length - 1];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  const attackers = villagers.filter(
    (unit) =>
      unit.task?.type === "attack" &&
      unit.task.targetKind === "unit" &&
      unit.task.targetId === enemy.id
  );
  assert.equal(attackers.length, 5, "весь собравшийся отряд идёт в атаку");
});

test("m71: крестьяне не преследуют врага, убегающего за пределы селения", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 1, town.ty + 1, 3);
  const villagers = spots
    .slice(0, 3)
    .map((tile) => spawnUnit(world, "villager", 0, tile.x, tile.y));
  const enemy = spawnUnit(world, "militia", 1, spots[spots.length - 1].x, spots[spots.length - 1].y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  assert.ok(villagers.every((unit) => unit.task?.type === "attack"));

  // Враг убегает далеко за границы селения.
  const farSpot = walkableNear(
    world,
    town.tx + VILLAGE_DEFENSE_RADIUS + 8,
    town.ty,
    8
  ).find(
    (tile) =>
      Math.max(
        Math.abs(tile.x - (town.tx + (town.w - 1) / 2)),
        Math.abs(tile.y - (town.ty + (town.h - 1) / 2))
      ) >
      VILLAGE_DEFENSE_RADIUS + 3
  );
  assert.ok(farSpot);
  enemy.x = farSpot.x * SUB + SUB / 2;
  enemy.y = farSpot.y * SUB + SUB / 2;
  enemy.task = null;
  for (let i = 0; i < 4; i++) tickWorld(world);
  assert.ok(
    villagers.every((unit) => unit.task?.type !== "attack"),
    "крестьяне не гонятся за врагом за пределы селения"
  );
  for (let i = 0; i < 80; i++) tickWorld(world);
  for (const unit of villagers) {
    const tile = { x: Math.floor(unit.x / SUB), y: Math.floor(unit.y / SUB) };
    assert.ok(
      Math.max(
        Math.abs(tile.x - (town.tx + (town.w - 1) / 2)),
        Math.abs(tile.y - (town.ty + (town.h - 1) / 2))
      ) <=
        VILLAGE_DEFENSE_RADIUS + 1,
      "крестьяне остаются в границах селения"
    );
  }
});

test("m71: атакующий враг в лесу всё равно поднимает крестьян на оборону", () => {
  const { map, world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 1, town.ty + 1, 3);
  const villager = spawnUnit(world, "villager", 0, spots[0].x, spots[0].y);
  const enemyTile = spots[1];
  map.tiles[enemyTile.y * map.width + enemyTile.x] = TERRAIN.FOREST;
  const enemy = spawnUnit(world, "militia", 1, enemyTile.x, enemyTile.y);
  enemy.cooldown = 99999;
  enemy.task = { type: "attack", targetKind: "unit", targetId: villager.id };
  world.tick = 0;
  tickWorld(world);
  assert.ok(villager.defenseMode, "крестьянин узнал об атаке врага в лесу");
});

test("m71: ручной крестьянин возвращается к прерванной работе и остаётся ручным", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 900, wood: 900, gold: 500, stone: 500, iron: 300 };
  // Убираем вражеские войска, чтобы не мешали сценарию.
  world.units = world.units.filter((unit) => unit.owner === 0);
  const town = ownTown(world);
  const townSpots = walkableNear(world, town.tx + 2, town.ty + 2, 4);
  const defender = spawnUnit(world, "militia", 0, townSpots[0].x, townSpots[0].y);
  defender.cooldown = 99999;

  const houseSpot = findBuildSpot(world, "house", 0, 18);
  assert.ok(houseSpot);
  const house = placeBuilding(world, 0, "house", houseSpot.tx, houseSpot.ty);
  assert.ok(house);
  const workerSpot = walkableNear(world, house.tx - 2, house.ty - 2, 3)[0];
  const worker = spawnUnit(world, "villager", 0, workerSpot.x, workerSpot.y);
  worker.manual = true;
  assert.ok(issueBuild(world, [worker.id], house.id));
  assert.equal(worker.task?.type, "build");

  const enemySpot = walkableNear(world, workerSpot.x + 1, workerSpot.y + 1, 2)[0];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  assert.ok(worker.defenseMode);
  assert.notEqual(worker.task?.type, "build");

  // Угроза ушла — ручной крестьянин сам возвращается к стройке.
  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  tickWorld(world);
  assert.equal(worker.manual, true, "ручное управление сохраняется");
  assert.equal(worker.defenseMode, null);
  assert.equal(worker.task?.type, "build", "прерванная стройка возобновлена");
  assert.equal(worker.task?.buildingId, house.id);
});

test("m71: если прерванная стройка разрушена, ручной крестьянин остаётся на месте", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 900, wood: 900, gold: 500, stone: 500, iron: 300 };
  world.units = world.units.filter((unit) => unit.owner === 0);
  const town = ownTown(world);
  const townSpots = walkableNear(world, town.tx + 2, town.ty + 2, 4);
  const defender = spawnUnit(world, "militia", 0, townSpots[0].x, townSpots[0].y);
  defender.cooldown = 99999;
  const houseSpot = findBuildSpot(world, "house", 0, 18);
  assert.ok(houseSpot);
  const house = placeBuilding(world, 0, "house", houseSpot.tx, houseSpot.ty);
  const workerSpot = walkableNear(world, house.tx - 2, house.ty - 2, 3)[0];
  const worker = spawnUnit(world, "villager", 0, workerSpot.x, workerSpot.y);
  worker.manual = true;
  assert.ok(issueBuild(world, [worker.id], house.id));

  const enemySpot = walkableNear(world, workerSpot.x + 1, workerSpot.y + 1, 2)[0];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  assert.ok(worker.defenseMode);

  // Стройку полностью разрушили, затем ушла угроза.
  const before = { x: worker.x, y: worker.y };
  removeOwnBuilding(world, 0, house.id);
  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  tickWorld(world);
  assert.equal(worker.manual, true);
  assert.equal(worker.defenseMode, null);
  assert.equal(worker.task, null, "некуда возвращаться — остаётся без задачи");
  assert.ok(
    Math.abs(worker.x - before.x) <= 2 && Math.abs(worker.y - before.y) <= 2,
    "остаётся на месте, никуда не уходит"
  );
});

test("m71: после атаки крестьяне управляющего снова распределяются по работам", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 900, wood: 900, gold: 500, stone: 500, iron: 300 };
  world.units = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager"
  );
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoBalance: true })
  );
  const town = ownTown(world);
  const spot = walkableNear(world, town.tx + town.w + 2, town.ty + 1, 3)[0];
  const enemy = spawnUnit(world, "militia", 1, spot.x, spot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  for (let i = 0; i < 6; i++) tickWorld(world);
  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  // Даём помощнику такт на распределение (каждые 30 тиков).
  for (let i = 0; i < 40; i++) tickWorld(world);
  const villagers = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager"
  );
  assert.ok(villagers.length >= 5);
  assert.ok(villagers.every((unit) => !unit.defenseMode));
  assert.ok(
    villagers.every((unit) => unit.task && unit.task.type !== "attack"),
    "все крестьяне снова работают"
  );
});
