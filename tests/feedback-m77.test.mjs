import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  getMarketPrice,
  tradeAtMarket,
  MARKET_LOT,
  MARKET_MAX_LOTS,
  TOWER_MIN_DISTANCE,
  towerSpacingRadius,
  BUILDING_DEFS
} from "../public/js/shared/world.js";

function marketWorld() {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 500, wood: 500, gold: 500, stone: 500, iron: 500 };
  world.buildings.push({
    id: 900,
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
  return { world, player };
}

test("m77: рынок позволяет торговать до 100 единиц (10×10) за сделку", () => {
  assert.equal(MARKET_MAX_LOTS, 10);
  assert.equal(MARKET_LOT * MARKET_MAX_LOTS, 100);
  const { world, player } = marketWorld();
  const goldBefore = player.resources.gold;
  const ironBefore = player.resources.iron;
  const price = getMarketPrice(world, 0, "iron");
  const bought = tradeAtMarket(world, 0, 900, "iron", "buy", 10);
  assert.ok(bought);
  assert.equal(bought.amount, 100);
  assert.equal(bought.lots, 10);
  assert.equal(bought.gold, price.buy * 10);
  assert.equal(player.resources.iron, ironBefore + 100);
  assert.equal(player.resources.gold, goldBefore - price.buy * 10);

  const foodBefore = player.resources.food;
  const goldBeforeSell = player.resources.gold;
  const sold = tradeAtMarket(world, 0, 900, "food", "sell", 10);
  assert.ok(sold);
  assert.equal(sold.amount, 100);
  assert.equal(player.resources.food, foodBefore - 100);
  assert.equal(player.resources.gold, goldBeforeSell + sold.gold);

  // Больше 10 лотов (100 единиц) за одну сделку нельзя.
  assert.equal(tradeAtMarket(world, 0, 900, "food", "sell", 11), null);
  assert.equal(tradeAtMarket(world, 0, 900, "food", "sell", 0), null);
});

test("m77: радиус постройки башен и описание башни используют общие данные", () => {
  assert.equal(TOWER_MIN_DISTANCE, 8);
  assert.equal(towerSpacingRadius({ mode: "standard" }), 8);
  assert.equal(towerSpacingRadius({ mode: "raids" }), 2);
  assert.equal(BUILDING_DEFS.tower.attack, 5);
  assert.equal(BUILDING_DEFS.tower.range, 5);
});
