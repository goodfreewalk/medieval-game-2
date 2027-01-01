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
  issueMove,
  issueAttack,
  issueBuild,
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

function ownTown(world) {
  return world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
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

test("m72: нападение на крестьянина у ратуши — он и ближайшие свои сразу атакуют врага", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 1, town.ty + 1, 3);
  const victimSpot = spots[0];
  const victim = spawnUnit(world, "villager", 0, victimSpot.x, victimSpot.y);
  const around = walkableNear(world, victimSpot.x, victimSpot.y, 1).filter(
    (tile) => tile.x !== victimSpot.x || tile.y !== victimSpot.y
  );
  const neighbors = [
    spawnUnit(world, "villager", 0, around[0].x, around[0].y),
    spawnUnit(world, "villager", 0, around[1].x, around[1].y)
  ];
  // Защитник у селения есть (но не вплотную, чтобы враг бил именно
  // крестьянина) — атакованный крестьянин всё равно отвечает.
  const defenderSpot = walkableNear(world, victimSpot.x, victimSpot.y, 8).find(
    (tile) =>
      Math.max(Math.abs(tile.x - victimSpot.x), Math.abs(tile.y - victimSpot.y)) >= 5 &&
      Math.max(Math.abs(tile.x - victimSpot.x), Math.abs(tile.y - victimSpot.y)) <= 6
  );
  assert.ok(defenderSpot);
  const defender = spawnUnit(world, "archer", 0, defenderSpot.x, defenderSpot.y);
  defender.cooldown = 99999;
  const enemySpot = around[around.length - 1];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 0;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  assert.ok(issueAttack(world, [enemy.id], "unit", victim.id));
  world.tick = 0;
  tickWorld(world);

  assert.ok(
    victim.task?.type === "attack" && victim.task.targetId === enemy.id,
    "атакованный крестьянин сразу отвечает"
  );
  for (const neighbor of neighbors) {
    assert.ok(
      neighbor.task?.type === "attack" && neighbor.task.targetId === enemy.id,
      "ближайшие крестьяне подключаются к защите"
    );
  }
  const hpBefore = enemy.hp;
  for (let i = 0; i < 30; i++) tickWorld(world);
  assert.ok(enemy.hp < hpBefore, "крестьяне реально наносят урон напавшему");
});

test("m72: идущий воин при атаке останавливается, отвечает и возвращается к маршруту", () => {
  const { world } = blankGrassWorld();
  const start = { x: 8, y: 20 };
  const enemyTile = { x: 13, y: 20 };
  const goal = { x: 26, y: 20 };
  const warrior = spawnUnit(world, "militia", 0, start.x, start.y);
  warrior.cooldown = 0;
  assert.ok(issueMove(world, [warrior.id], goal.x, goal.y));
  assert.ok(warrior.path.length > 0);
  const enemy = spawnUnit(world, "militia", 1, enemyTile.x, enemyTile.y);
  enemy.cooldown = 0;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  assert.ok(issueAttack(world, [enemy.id], "unit", warrior.id));
  world.tick = 0;
  tickWorld(world);
  assert.ok(
    warrior.task?.type === "attack" && warrior.task.targetId === enemy.id,
    "воин на марше останавливается и отвечает атакующему"
  );

  // Враг побеждён — воин возвращается к прежнему маршруту.
  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  tickWorld(world);
  assert.ok(warrior.task?.type !== "attack");
  assert.ok(warrior.path.length > 0, "маршрут восстановлен");
  for (let i = 0; i < 320; i++) {
    tickWorld(world);
    if (
      Math.floor(warrior.x / SUB) === goal.x &&
      Math.floor(warrior.y / SUB) === goal.y
    ) {
      break;
    }
  }
  assert.equal(Math.floor(warrior.x / SUB), goal.x);
  assert.equal(Math.floor(warrior.y / SUB), goal.y);
});

test("m72: идущий крестьянин отвечает на нападение и возвращается к стройке", () => {
  const { world } = blankGrassWorld();
  const player = world.players[0];
  player.resources = { food: 900, wood: 900, gold: 500, stone: 500, iron: 300 };
  const town = ownTown(world);
  const townSpots = walkableNear(world, town.tx + 2, town.ty + 2, 4);
  const soldier = spawnUnit(world, "militia", 0, townSpots[0].x, townSpots[0].y);
  soldier.cooldown = 99999;
  // Дом вдали от ратуши, крестьянин идёт к нему.
  let house = null;
  for (let y = 2; y < world.map.height - 2 && !house; y++) {
    for (let x = 2; x < world.map.width - 2; x++) {
      if (!canPlaceBuilding(world, "house", x, y, 0)) continue;
      const dx = Math.max(town.tx - x, 0, x - (town.tx + town.w - 1));
      const dy = Math.max(town.ty - y, 0, y - (town.ty + town.h - 1));
      if (Math.max(dx, dy) < 18) continue;
      house = placeBuilding(world, 0, "house", x, y);
      break;
    }
  }
  assert.ok(house);
  const workerSpot = walkableNear(world, house.tx - 6, house.ty - 6, 4)[0];
  const worker = spawnUnit(world, "villager", 0, workerSpot.x, workerSpot.y);
  assert.ok(issueBuild(world, [worker.id], house.id));
  assert.equal(worker.task?.type, "build");
  assert.ok(worker.path.length > 0, "крестьянин идёт к стройке");

  const enemySpot = walkableNear(world, workerSpot.x + 1, workerSpot.y, 2)[0];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 0;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  assert.ok(issueAttack(world, [enemy.id], "unit", worker.id));
  world.tick = 0;
  tickWorld(world);
  assert.ok(
    worker.task?.type === "attack" && worker.task.targetId === enemy.id,
    "идущий крестьянин отвечает на нападение"
  );

  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  tickWorld(world);
  assert.equal(worker.task?.type, "build", "прерванная стройка возобновлена");
  assert.equal(worker.task?.buildingId, house.id);
});

test("m72: соседний воин подключается к защите атакованного союзника", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 1, town.ty + 1, 4);
  const victim = spawnUnit(world, "villager", 0, spots[0].x, spots[0].y);
  const ally = spawnUnit(world, "militia", 0, spots[2].x, spots[2].y);
  ally.cooldown = 99999;
  const enemy = spawnUnit(world, "militia", 1, spots[spots.length - 1].x, spots[spots.length - 1].y);
  enemy.cooldown = 0;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  assert.ok(issueAttack(world, [enemy.id], "unit", victim.id));
  world.tick = 0;
  tickWorld(world);
  assert.ok(
    ally.task?.type === "attack" && ally.task.targetId === enemy.id,
    "ближайший воин помогает отбить напавшего"
  );
});
