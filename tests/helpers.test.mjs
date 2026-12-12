import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  spawnUnit,
  placeBuilding,
  queueUnit,
  setRally,
  tickWorld,
  managerDistributeFree,
  managerSendToConstruction,
  applyHelperCommand,
  ensureHelpers,
  celebrateTransfer,
  getPopulation,
  getPopulationCap,
  UNIT_DEFS
} from "../public/js/shared/world.js";

function freshWorld() {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  for (const unit of world.units) {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
  }
  return world;
}

test("управляющий распределяет свободных крестьян по ресурсам", () => {
  const world = freshWorld();
  const assigned = managerDistributeFree(world, 0);
  assert.ok(assigned > 0);
  assert.ok(
    world.units.some(
      (unit) => unit.owner === 0 && unit.type === "villager" && unit.task?.type === "gather"
    )
  );
});

test("управляющий отправляет свободных крестьян на стройку", () => {
  const world = freshWorld();
  const house = placeBuilding(world, 0, "house", 30, 12);
  assert.ok(house);
  assert.equal(house.progress, 0);

  const assigned = managerSendToConstruction(world, 0);
  assert.ok(assigned > 0);
  assert.ok(
    world.units.some(
      (unit) => unit.owner === 0 && unit.type === "villager" && unit.task?.type === "build"
    )
  );
});

test("военачальник в обороне отправляет войска на врага", () => {
  const world = freshWorld();
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  const soldier = world.units.find(
    (unit) => unit.owner === 0 && UNIT_DEFS[unit.type]?.military
  );
  const enemy = spawnUnit(world, "militia", 1, town.tx + 4, town.ty + 1);
  enemy.task = null;

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "defend" }));
  assert.equal(ensureHelpers(world.players[0]).warlord.mode, "defend");

  world.tick = 10;
  tickWorld(world);
  assert.ok(
    soldier.task?.type === "attack" || soldier.path.length > 0,
    "воин должен получить приказ атаковать или идти к цели"
  );
});

test("точка сбора на ресурсе отправляет нового крестьянина добывать", () => {
  const world = freshWorld();
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  const node = world.resourceNodes.find((item) => item.type === "food" && item.source === "map");
  assert.ok(node);
  assert.ok(setRally(world, town.id, node.tx, node.ty));
  assert.ok(queueUnit(world, town.id, "villager"));

  const before = new Set(world.units.map((unit) => unit.id));
  for (let tick = 0; tick < 500; tick++) tickWorld(world);
  const spawned = world.units.find((unit) => !before.has(unit.id) && unit.owner === 0);
  assert.ok(spawned);
  assert.equal(spawned.task?.type, "gather");
});

test("точка сбора на стройке отправляет нового крестьянина строить", () => {
  const world = freshWorld();
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  const house = placeBuilding(world, 0, "house", 30, 12);
  assert.ok(house);
  assert.ok(setRally(world, town.id, house.tx, house.ty));
  assert.ok(queueUnit(world, town.id, "villager"));

  const before = new Set(world.units.map((unit) => unit.id));
  for (let tick = 0; tick < 500; tick++) tickWorld(world);
  const spawned = world.units.find((unit) => !before.has(unit.id) && unit.owner === 0);
  assert.ok(spawned);
  assert.equal(spawned.task?.type, "build");
});

test("передача ресурсов создаёт эффект фейерверка", () => {
  const world = freshWorld();
  const before = world.effects.length;
  celebrateTransfer(world, 0);
  assert.ok(world.effects.length > before);
  assert.equal(world.effects[world.effects.length - 1].type, "firework");
});

test("автопостройка домов учитывает очередь и свободных строителей", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.resources.wood = 9999;
  assert.ok(applyHelperCommand(world, 0, "manager", "settings", { autoHouse: true }));

  const villagers = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .sort((first, second) => first.id - second.id);
  // Оставляем только двух свободных строителей.
  for (const unit of villagers.slice(0, villagers.length - 2)) {
    unit.task = { type: "gather", resourceId: 1, phase: "gathering", progress: 0 };
  }

  const barracks = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "barracks"
  );
  for (let index = 0; index < 9; index++) {
    barracks.queue.push({ type: "archer", remaining: 360 });
  }

  let guard = 0;
  while (getPopulation(world, 0) < getPopulationCap(world, 0) - 2 && guard < 30) {
    spawnUnit(world, "militia", 0, 4, 4);
    guard++;
  }

  const houses = () =>
    world.buildings.filter(
      (building) => building.owner === 0 && building.kind === "house"
    ).length;
  const before = houses();

  world.tick = 60;
  tickWorld(world);
  const first = houses();
  assert.ok(first - before <= 2, "нельзя заказывать больше свободных строителей");

  world.tick = 120;
  tickWorld(world);
  const second = houses();
  assert.equal(second, first, "уже заказанные дома должны учитываться");
});
