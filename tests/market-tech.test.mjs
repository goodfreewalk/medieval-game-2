import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  placeBuilding,
  queueResearch,
  tradeAtMarket,
  resourceGatherBonus,
  getResources,
  hasTech,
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

test("рынок продаёт и покупает ресурсы с задержкой", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.resources.gold = 100;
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
  assert.equal(player.marketCooldown, MARKET_COOLDOWN_TICKS);
  assert.equal(tradeAtMarket(world, 0, 99, "wood", "sell"), null);

  player.marketCooldown = 0;
  const beforeIron = player.resources.iron;
  const bought = tradeAtMarket(world, 0, 99, "iron", "buy");
  assert.ok(bought);
  assert.equal(player.resources.iron, beforeIron + MARKET_LOT);
  assert.equal(getResources(world, 0).gold, beforeGold + 2 - 9);
  assert.equal(hasTech(world, 0, "sawmill"), false);
});
