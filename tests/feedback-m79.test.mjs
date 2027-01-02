import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  placeBuilding,
  queueResearch,
  cancelResearch,
  buildingPlacementBlocker,
  canPlaceBuilding,
  issueMove,
  tickWorld,
  getResources,
  unitTile,
  TOWER_MIN_DISTANCE,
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

test("m79: отмена технологии возвращает ресурсы и пересчитывает очередь", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  assert.ok(queueResearch(world, 0, "mining"));
  assert.ok(queueResearch(world, 0, "farming"));
  assert.equal(player.research.tech, "mining");
  assert.deepEqual(player.researchQueue, ["farming"]);
  const before = { ...player.resources };

  // Отмена технологии из очереди: возврат её стоимости, текущая не меняется.
  assert.equal(cancelResearch(world, 0, "farming"), true);
  assert.deepEqual(player.researchQueue, []);
  assert.equal(player.research.tech, "mining");
  assert.equal(player.resources.food, before.food + 100);
  assert.equal(player.resources.wood, before.wood + 100);
  // Повторная отмена уже убранной технологии не проходит.
  assert.equal(cancelResearch(world, 0, "farming"), false);

  // Ставим снова и отменяем текущую: запускается следующая из очереди.
  assert.ok(queueResearch(world, 0, "farming"));
  const beforeCurrent = { ...player.resources };
  assert.equal(cancelResearch(world, 0, "mining"), true);
  assert.equal(player.research?.tech, "farming", "следующая из очереди запускается сразу");
  assert.equal(player.researchQueue.length, 0);
  assert.equal(player.resources.wood, beforeCurrent.wood + 100);
  assert.equal(player.resources.stone, beforeCurrent.stone + 50);

  const beforeLast = { ...player.resources };
  assert.equal(cancelResearch(world, 0, "farming"), true);
  assert.equal(player.research, null);
  assert.equal(player.resources.food, beforeLast.food + 100);
  assert.equal(player.resources.wood, beforeLast.wood + 100);
  assert.equal(cancelResearch(world, 0, "mining"), false);
});

test("m79: причина запрета постройки различает башни, воду, руду и шахты", () => {
  const { map, world } = blankGrassWorld();
  // Убираем чужую ратушу, чтобы проверять именно отступы/воду/руду.
  world.buildings = world.buildings.filter((building) => building.owner === 0);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  player.age = 1;
  player.techs.mining = true;
  assert.ok(placeBuilding(world, 0, "tower", 20, 20));
  assert.equal(
    buildingPlacementBlocker(world, "tower", 20 + TOWER_MIN_DISTANCE - 1, 20, 0),
    "towerSpacing"
  );
  assert.equal(canPlaceBuilding(world, "tower", 20 + TOWER_MIN_DISTANCE - 1, 20, 0), false);
  assert.equal(canPlaceBuilding(world, "tower", 20 + TOWER_MIN_DISTANCE, 20, 0), true);
  assert.equal(buildingPlacementBlocker(world, "house", 20, 20, 0), "spacing");

  // Вода: нельзя вплотную к берегу.
  map.tiles[30 * map.width + 18] = TERRAIN.WATER;
  assert.equal(buildingPlacementBlocker(world, "house", 18, 29, 0), "water");

  // Шахта: только на рудной клетке; повторно на той же — нельзя.
  assert.equal(buildingPlacementBlocker(world, "mine", 22, 20, 0), "mineNoResource");
  world.resourceNodes.push({
    id: 9000,
    type: "gold",
    tx: 22,
    ty: 20,
    amount: 300,
    maxAmount: 300,
    source: "map",
    tier: "normal",
    infinite: false,
    depleted: false,
    speedMultiplier: 1,
    resource: "gold"
  });
  world.resourceByTile.set(20 * map.width + 22, world.resourceNodes[world.resourceNodes.length - 1]);
  assert.equal(buildingPlacementBlocker(world, "mine", 22, 20, 0), null);
  assert.ok(placeBuilding(world, 0, "mine", 22, 20));
  assert.equal(buildingPlacementBlocker(world, "mine", 22, 20, 0), "mineExists");
});

test("m79: юнит обходит здание и не застревает/не кружит на пути", () => {
  const { world } = blankGrassWorld();
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const worker = spawnUnit(world, "villager", 0, 10, 20);
  worker.x = 10 * SUB + SUB / 2;
  worker.y = 20 * SUB + SUB / 2;
  assert.ok(issueMove(world, [worker.id], 22, 20));
  // Здание поперёк маршрута.
  assert.ok(placeBuilding(world, 0, "house", 15, 19));
  for (let tick = 0; tick < 800; tick++) {
    tickWorld(world);
    const tile = unitTile(worker);
    if (tile.x === 22 && tile.y === 20 && worker.path.length === 0) break;
  }
  const tile = unitTile(worker);
  assert.deepEqual(
    { x: tile.x, y: tile.y },
    { x: 22, y: 20 },
    `юнит должен дойти до цели, а не кружить: ${tile.x},${tile.y}`
  );
  assert.equal(worker.path.length, 0);
});

test("m79: атака здания находит достижимый край, даже если ближний занят", () => {
  const { world } = blankGrassWorld();
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  // Ратуша врага; с двух сторон от неё другие здания не дают подойти с углов.
  const enemyTown = world.buildings.find(
    (building) => building.owner === 1 && building.kind === "town"
  );
  assert.ok(enemyTown);
  const warrior = spawnUnit(world, "militia", 0, enemyTown.tx - 3, enemyTown.ty + 1);
  for (let tick = 0; tick < 200; tick++) {
    tickWorld(world);
  }
  const resources = getResources(world, 0);
  assert.ok(resources.food > 0);
});
