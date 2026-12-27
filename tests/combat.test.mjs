import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  issueAttack,
  tickWorld,
  isTileWalkable,
  getPopulation,
  getResources,
  SUB
} from "../public/js/shared/world.js";

function findWalkablePair(world) {
  for (let y = 1; y < world.map.height - 1; y++) {
    for (let x = 1; x < world.map.width - 1; x++) {
      if (isTileWalkable(world, x, y) && isTileWalkable(world, x + 1, y)) {
        return [
          { x, y },
          { x: x + 1, y }
        ];
      }
    }
  }
  return null;
}

function placeUnit(unit, tile) {
  unit.x = tile.x * SUB + SUB / 2;
  unit.y = tile.y * SUB + SUB / 2;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moveCharge = 0;
  unit.task = null;
}

function findAdjacentToBuilding(world, building) {
  for (let y = building.ty - 1; y <= building.ty + building.h; y++) {
    for (let x = building.tx - 1; x <= building.tx + building.w; x++) {
      if (
        x >= building.tx &&
        x < building.tx + building.w &&
        y >= building.ty &&
        y < building.ty + building.h
      ) {
        continue;
      }
      if (isTileWalkable(world, x, y)) return { x, y };
    }
  }
  return null;
}

test("юнит атакует и убивает соседнего врага", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const pair = findWalkablePair(world);
  assert.ok(pair);

  const attacker = world.units.find((unit) => unit.team === 0 && unit.type === "militia");
  const defender = world.units.find((unit) => unit.team === 1 && unit.type === "militia");

  placeUnit(attacker, pair[0]);
  placeUnit(defender, pair[1]);
  defender.hp = 1;

  assert.ok(issueAttack(world, [attacker.id], "unit", defender.id));
  tickWorld(world);

  assert.ok(!world.units.includes(defender), "защитник должен погибнуть");
});

test("уничтожение вражеской ратуши даёт победу", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const town = world.buildings.find(
    (building) => building.kind === "town" && building.team === 1
  );
  const attacker = world.units.find((unit) => unit.team === 0 && unit.type === "militia");
  const spot = findAdjacentToBuilding(world, town);

  assert.ok(town);
  assert.ok(spot);

  // Убираем защитников, чтобы проверить именно разрушение здания.
  world.units = world.units.filter((unit) => unit.team !== 1);

  placeUnit(attacker, spot);
  town.hp = 1;

  assert.ok(issueAttack(world, [attacker.id], "building", town.id));
  tickWorld(world);

  assert.ok(!world.buildings.includes(town), "ратуша должна быть уничтожена");
  assert.equal(world.result?.winner, 0);
});

test("уничтожение своей ратуши даёт поражение", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const town = world.buildings.find(
    (building) => building.kind === "town" && building.team === 0
  );
  const attacker = world.units.find((unit) => unit.team === 1 && unit.type === "militia");
  const spot = findAdjacentToBuilding(world, town);

  assert.ok(town);
  assert.ok(spot);

  world.units = world.units.filter((unit) => unit.team !== 0);
  placeUnit(attacker, spot);
  attacker.cooldown = 0;
  town.hp = 1;

  assert.ok(issueAttack(world, [attacker.id], "building", town.id));
  tickWorld(world);

  assert.ok(!world.buildings.includes(town), "ратуша должна быть уничтожена");
  assert.equal(world.result?.winner, 1);
});

test("ИИ обучает юнитов и наращивает армию", () => {
  const world = createDemoWorld(createMap(48, 48, 7), { ai: true });
  const initial = getPopulation(world, 1);

  for (let tick = 0; tick < 600; tick++) tickWorld(world);

  const grown =
    getPopulation(world, 1) > initial ||
    world.buildings.some((building) => building.team === 1 && building.queue.length > 0);

  assert.ok(grown, "ИИ должен обучить хотя бы одного юнита");
});

test("ИИ отправляет армию в атаку", () => {
  const world = createDemoWorld(createMap(48, 48, 7), { ai: true });
  let attacked = false;

  // С отступом зданий от воды бот иногда собирает армию чуть позже 2500 тиков.
  for (let tick = 0; tick < 3500 && !attacked; tick++) {
    tickWorld(world);
    attacked = world.units.some(
      (unit) => unit.team === 1 && unit.task?.type === "attack"
    );
  }

  assert.ok(attacked, "ИИ должен отдать приказ на атаку");
});

test("ИИ соблюдает начальное перемирие", () => {
  const world = createDemoWorld(createMap(48, 48, 7), {
    ai: true,
    aiTruceTicks: 6000
  });
  let attacked = false;

  for (let tick = 0; tick < 5000 && !attacked; tick++) {
    tickWorld(world);
    attacked = world.units.some(
      (unit) => unit.team === 1 && unit.task?.type === "attack"
    );
  }

  assert.equal(attacked, false, "до конца перемирия ИИ не должен атаковать");
});

test("множитель стартовых ресурсов человека", () => {
  const world = createDemoWorld(createMap(48, 48, 7), {
    playerResourceMultiplier: 10
  });
  const resources = getResources(world, 0);

  assert.equal(resources.food, 2000);
  assert.equal(resources.wood, 2000);
  assert.equal(resources.gold, 1000);
  assert.equal(resources.stone, 1000);
  assert.equal(resources.iron, 500);
});
