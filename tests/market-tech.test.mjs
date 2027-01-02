import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  placeBuilding,
  queueResearch,
  tradeAtMarket,
  getMarketPrice,
  cancelQueueUnit,
  resourceGatherBonus,
  getResources,
  hasTech,
  canPlaceBuilding,
  queueUnit,
  techRequirementsMet,
  getBuildingCost,
  getPopulation,
  getPopulationCap,
  spawnUnit,
  tickWorld,
  unitTile,
  removeOwnBuilding,
  removeOwnUnit,
  MARKET_LOT,
  MARKET_COOLDOWN_TICKS
} from "../public/js/shared/world.js";

function freshWorld() {
  return createDemoWorld(createMap(48, 48, 7));
}

test("лесопилка нужна для технологий дерева", () => {
  const world = freshWorld();
  assert.equal(queueResearch(world, 0, "hardenedAxes"), false);

  const camp = placeBuilding(world, 0, "lumberCamp", 30, 12);
  assert.ok(camp);
  camp.progress = 10000;
  assert.equal(queueResearch(world, 0, "hardenedAxes"), true);
  assert.equal(world.players[0].research.tech, "hardenedAxes");
});

test("технологии дают бонус к добыче дерева и еды", () => {
  const world = freshWorld();
  world.players[0].techs.hardenedAxes = true;
  world.players[0].techs.millstones = true;

  const wood = world.resourceNodes.find((node) => node.type === "wood");
  const food = world.resourceNodes.find(
    (node) => node.type === "food" && node.source === "map"
  );
  const fish = world.resourceNodes.find((node) => node.source === "fish");

  assert.equal(resourceGatherBonus(world, 0, wood), 0.15);
  assert.equal(resourceGatherBonus(world, 0, food), 0.15);
  assert.equal(resourceGatherBonus(world, 0, fish), 0);
});

test("эпоха замков открывает конюшню и башню", () => {
  const world = freshWorld();
  const player = world.players[0];
  assert.equal(canPlaceBuilding(world, "tower", 15, 20, 0), false);
  assert.equal(canPlaceBuilding(world, "stable", 25, 5, 0), false);

  player.research = { tech: "castleAge", remaining: 1 };
  player.techs.castleAge = false;
  tickWorld(world);
  assert.equal(player.age, 1);
  assert.equal(canPlaceBuilding(world, "tower", 15, 20, 0), true);
  assert.equal(canPlaceBuilding(world, "stable", 25, 5, 0), true);
});

test("стоимость башни постоянная", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.age = 1;
  for (const key of Object.keys(player.resources)) player.resources[key] = 9999;
  const first = getBuildingCost(world, 0, "tower");
  assert.deepEqual(first, { wood: 80, stone: 40 });
  assert.ok(placeBuilding(world, 0, "tower", 15, 20));
  assert.deepEqual(getBuildingCost(world, 0, "tower"), { wood: 80, stone: 40 });
});

test("башня обстреливает вражеского юнита", () => {
  const world = freshWorld();
  world.units = world.units.filter((unit) => unit.owner === 0);
  world.ai = null;
  const enemy = spawnUnit(world, "militia", 1, 21, 8);
  enemy.task = null;
  world.buildings.push({
    id: 100,
    kind: "tower",
    owner: 0,
    team: 0,
    tx: 20,
    ty: 8,
    w: 1,
    h: 1,
    progress: 10000,
    hp: 450,
    maxHp: 450,
    queue: [],
    rally: null
  });

  const before = enemy.hp;
  tickWorld(world);
  assert.ok(enemy.hp < before);
});

test("тяжёлый рыцарь требует технологию", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.age = 1;
  for (const key of Object.keys(player.resources)) player.resources[key] = 9999;
  const stable = {
    id: 101,
    kind: "stable",
    owner: 0,
    team: 0,
    tx: 20,
    ty: 8,
    w: 2,
    h: 2,
    progress: 10000,
    hp: 900,
    maxHp: 900,
    queue: [],
    rally: null
  };
  world.buildings.push(stable);

  assert.equal(queueUnit(world, stable.id, "knight"), false);
  player.techs.knighthood = true;
  assert.equal(queueUnit(world, stable.id, "knight"), true);
});

test("стройка вытесняет своих юнитов с клетки", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.age = 1;
  for (const key of Object.keys(player.resources)) player.resources[key] = 9999;
  const worker = world.units.find((unit) => unit.owner === 0 && unit.type === "villager");
  worker.x = 15 * 16 + 8;
  worker.y = 20 * 16 + 8;
  worker.task = { type: "gather", resourceId: 1, phase: "gathering", progress: 0 };

  assert.equal(canPlaceBuilding(world, "tower", 15, 20, 0), true);
  assert.ok(placeBuilding(world, 0, "tower", 15, 20));
  const tile = unitTile(worker);
  assert.notEqual(`${tile.x}:${tile.y}`, "15:20");
  assert.equal(worker.task, null);
});

test("удаление здания возвращает половину стоимости", () => {
  const world = freshWorld();
  const player = world.players[0];
  for (const key of Object.keys(player.resources)) player.resources[key] = 9999;
  const house = placeBuilding(world, 0, "house", 30, 12);
  assert.ok(house);
  const before = player.resources.wood;
  assert.equal(removeOwnBuilding(world, 0, house.id), true);
  assert.equal(player.resources.wood, before + 15);
});

test("нельзя удалить чужого юнита", () => {
  const world = freshWorld();
  const enemy = spawnUnit(world, "militia", 1, 20, 20);
  assert.equal(removeOwnUnit(world, 0, enemy.id), false);
  assert.ok(world.units.includes(enemy));
});

test("рынок продаёт и покупает ресурсы без задержки между сделками", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.resources = { food: 500, wood: 500, gold: 100, stone: 500, iron: 0 };
  world.buildings.push({
    id: 99,
    kind: "market",
    owner: 0,
    team: player.team,
    tx: 20,
    ty: 20,
    w: 3,
    h: 3,
    progress: 10000,
    hp: 600,
    maxHp: 600,
    queue: [],
    rally: null
  });

  const beforeFood = player.resources.food;
  const beforeGold = player.resources.gold;
  const sold = tradeAtMarket(world, 0, 99, "food", "sell");
  assert.ok(sold);
  assert.equal(player.resources.food, beforeFood - MARKET_LOT);
  assert.equal(player.resources.gold, beforeGold + 2);
  assert.equal(sold.gold, 2);
  assert.equal(player.marketCooldown, MARKET_COOLDOWN_TICKS);
  // Ожидания между сделками больше нет — вторая сделка сразу проходит.
  const soldWood = tradeAtMarket(world, 0, 99, "wood", "sell");
  assert.ok(soldWood);
  assert.equal(soldWood.gold, 2);

  const beforeIron = player.resources.iron;
  const bought = tradeAtMarket(world, 0, 99, "iron", "buy");
  assert.ok(bought);
  assert.equal(player.resources.iron, beforeIron + MARKET_LOT);
  assert.equal(getResources(world, 0).gold, beforeGold + 2 + 2 - 9);
  assert.equal(hasTech(world, 0, "sawmill"), false);
});
