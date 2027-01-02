import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  queueUnit,
  cancelQueueUnit,
  tradeAtMarket,
  getMarketPrice,
  getResources,
  tickWorld,
  MARKET_LOT,
  MARKET_MAX_LOTS
} from "../public/js/shared/world.js";
import { OnlineMatch } from "../public/js/online.js";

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

test("m76: рынок без ожидания, сделки подряд и цена меняется по спросу", () => {
  const { world, player } = marketWorld();
  const initial = getMarketPrice(world, 0, "food");
  assert.deepEqual({ sell: initial.sell, buy: initial.buy }, { sell: 2, buy: 4 });

  const foodBefore = player.resources.food;
  const goldBefore = player.resources.gold;
  const first = tradeAtMarket(world, 0, 900, "food", "sell");
  assert.ok(first);
  assert.equal(first.amount, MARKET_LOT);
  assert.equal(first.gold, 2);
  assert.equal(player.resources.food, foodBefore - MARKET_LOT);
  assert.equal(player.resources.gold, goldBefore + 2);
  const afterSell = getMarketPrice(world, 0, "food");
  assert.equal(afterSell.sell, 1, "после продажи цена снизилась на 1");
  assert.equal(afterSell.buy, 3);
  assert.equal(afterSell.pressure, -1);

  // Сразу следующая продажа проходит без кулдауна и уже по сниженной цене.
  const second = tradeAtMarket(world, 0, 900, "food", "sell");
  assert.ok(second);
  assert.equal(second.gold, 1);
  assert.equal(player.resources.gold, goldBefore + 3);

  // Покупка двумя лотами возвращает цену к базовой и даёт 20 ед.
  const foodBeforeBuy = player.resources.food;
  const goldBeforeBuy = player.resources.gold;
  const buy = tradeAtMarket(world, 0, 900, "food", "buy", 2);
  assert.ok(buy);
  assert.equal(buy.amount, MARKET_LOT * 2);
  assert.equal(buy.gold, 3 * 2);
  assert.equal(player.resources.food, foodBeforeBuy + MARKET_LOT * 2);
  assert.equal(player.resources.gold, goldBeforeBuy - 6);
  const backToBase = getMarketPrice(world, 0, "food");
  assert.equal(backToBase.sell, 2);
  assert.equal(backToBase.buy, 4);
});

test("m76: цена меняется не сильно и ограничена по величине", () => {
  const { world, player } = marketWorld();
  player.resources.gold = 999999;

  for (let index = 0; index < 20; index++) {
    // Покупаем много лотов, чтобы давление выросло до максимума.
    tradeAtMarket(world, 0, 900, "iron", "buy", MARKET_MAX_LOTS);
  }
  const high = getMarketPrice(world, 0, "iron");
  assert.equal(high.shift, 1);
  assert.equal(high.sell, 6);
  assert.equal(high.buy, 10);
  assert.equal(world.players[0].market.iron, 6, "давление ограничено сверху");

  player.resources.iron = 9999;
  for (let index = 0; index < 20; index++) {
    tradeAtMarket(world, 0, 900, "iron", "sell", MARKET_MAX_LOTS);
  }
  const low = getMarketPrice(world, 0, "iron");
  assert.equal(low.shift, -1);
  assert.equal(low.sell, 4);
  assert.equal(low.buy, 8);
  assert.equal(world.players[0].market.iron, -6, "давление ограничено снизу");

  // Цена другого игрока не зависит от сделок первого.
  const other = getMarketPrice(world, 1, "iron");
  assert.equal(other.sell, 5);
  assert.equal(other.buy, 9);
  assert.equal(other.pressure, 0);
});

test("m76: цена постепенно возвращается к базовой, лоты валидируются", () => {
  const { world, player } = marketWorld();
  tradeAtMarket(world, 0, 900, "wood", "buy", 3);
  assert.equal(getMarketPrice(world, 0, "wood").pressure, 3);

  world.tick = 199;
  tickWorld(world); // world.tick стал 200, дрейф вызывается на следующем тике
  world.tick = 200;
  tickWorld(world);
  assert.equal(getMarketPrice(world, 0, "wood").pressure, 2, "один шаг возврата к базе");

  // Нельзя купить/продать 0 лотов или больше лимита.
  assert.equal(tradeAtMarket(world, 0, 900, "wood", "sell", 0), null);
  assert.equal(tradeAtMarket(world, 0, 900, "wood", "sell", MARKET_MAX_LOTS + 1), null);
  assert.equal(tradeAtMarket(world, 0, 900, "wood", "sell", 1.5), null);
  assert.ok(tradeAtMarket(world, 0, 900, "wood", "sell", MARKET_MAX_LOTS));

  // Без денег покупка не проходит, золото не уходит в минус.
  player.resources.gold = 0;
  assert.equal(tradeAtMarket(world, 0, 900, "iron", "buy"), null);
  assert.equal(getResources(world, 0).gold, 0);
});

test("m76: отмена очереди найма убирает одного юнита и возвращает стоимость", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const barracks = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "barracks"
  );
  assert.ok(barracks);
  assert.equal(queueUnit(world, barracks.id, "militia"), true);
  assert.equal(queueUnit(world, barracks.id, "militia"), true);
  assert.equal(queueUnit(world, barracks.id, "archer"), true);
  const beforeFood = player.resources.food;
  const beforeWood = player.resources.wood;
  assert.equal(barracks.queue.length, 3);
  // Отмена уменьшает очередь этого типа на одного и возвращает его стоимость.
  assert.equal(cancelQueueUnit(world, barracks.id, "militia"), true);
  assert.equal(barracks.queue.filter((item) => item.type === "militia").length, 1);
  assert.equal(barracks.queue.length, 2);
  assert.equal(player.resources.food, beforeFood + 60);
  assert.equal(player.resources.wood, beforeWood + 20);
  assert.equal(cancelQueueUnit(world, barracks.id, "archer"), true);
  assert.equal(barracks.queue.length, 1);
  assert.equal(cancelQueueUnit(world, barracks.id, "knight"), false);
});

test("m76: онлайн-снимок передаёт состояние цен рынка", () => {
  const map = createMap(32, 32, 7);
  const match = new OnlineMatch(map);
  match.reset(0);
  match.applySnapshot({
    tick: 5,
    players: [
      {
        id: 0,
        team: 0,
        color: "blue",
        name: "Игрок",
        resources: { food: 100, wood: 100, gold: 100, stone: 100, iron: 100 },
        techs: { mining: false, farming: false },
        research: null,
        researchQueue: [],
        market: { food: -2, wood: 3, stone: 0, iron: 0 }
      }
    ],
    units: [],
    buildings: [],
    deposits: [],
    effects: []
  });
  assert.deepEqual(match.world.players[0].market, {
    food: -2,
    wood: 3,
    stone: 0,
    iron: 0
  });
  assert.equal(getMarketPrice(match.world, 0, "wood").buy, 5);
});
