import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  spawnUnit,
  tickWorld,
  issueGather,
  issueAttack,
  applyHelperCommand,
  ensureHelpers,
  getResourceNeeds,
  getMarketPrice,
  getResources,
  managerDistributeFree,
  managerSendToConstruction,
  UNIT_DEFS,
  SUB
} from "../public/js/shared/world.js";

function freshWorld() {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  for (const unit of world.units) {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
  }
  return world;
}

test("m78: планировщик ресурсов учитывает ближайшие постройки и очередь", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.resources = { food: 1000, wood: 0, gold: 0, stone: 0, iron: 0 };
  const needs = getResourceNeeds(world, 0);
  assert.ok(needs.upcoming.wood > 0, "нехватка дерева на лесопилку/мельницу учтена");
  assert.ok(needs.upcoming.gold > 0 || needs.upcoming.wood >= 60);

  const free = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager"
  );
  for (const unit of free) {
    unit.task = null;
    unit.path = [];
  }
  const assigned = managerDistributeFree(world, 0, 5);
  assert.ok(assigned > 0);
  const gathering = world.units.filter(
    (unit) => unit.owner === 0 && unit.task?.type === "gather"
  );
  assert.ok(gathering.length > 0);
  // Еда уже в избытке — не все крестьяне должны идти только на неё.
  assert.ok(
    gathering.some((unit) => unit.carryType !== "food"),
    "учитывается дефицит других ресурсов"
  );
});

test("m78: авторемонт отвлекает добытчика, если нет свободных строителей", () => {
  const world = freshWorld();
  const player = world.players[0];
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  assert.ok(town);
  town.hp = town.maxHp - 200;
  const node = world.resourceNodes.find((item) => item.type === "wood");
  assert.ok(node);
  for (const unit of world.units) {
    if (unit.owner !== 0 || unit.type !== "villager") continue;
    assert.ok(issueGather(world, [unit.id], node.id));
  }
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", {
      autoRepair: true,
      autoBalance: true
    })
  );
  assert.equal(ensureHelpers(player).manager.autoRepair, true);
  world.tick = 30;
  tickWorld(world);
  const repairers = world.units.filter(
    (unit) =>
      unit.owner === 0 &&
      unit.task?.type === "build" &&
      unit.task.buildingId === town.id
  );
  assert.ok(repairers.length >= 1, "один добытчик переключён на ремонт ратуши");
});

test("m78: автоторговля управляющего продаёт излишки при включённом флажке", () => {
  const world = freshWorld();
  const player = world.players[0];
  player.resources = { food: 200, wood: 2000, gold: 20, stone: 50, iron: 20 };
  player.market = { food: 0, wood: 0, stone: 0, iron: 0 };
  world.buildings.push({
    id: 950,
    kind: "market",
    owner: 0,
    team: 0,
    tx: 22,
    ty: 22,
    w: 2,
    h: 2,
    progress: 10000,
    hp: 600,
    maxHp: 600,
    queue: [],
    rally: null
  });
  assert.equal(ensureHelpers(player).manager.autoMarket, false);
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", {
      autoMarket: true,
      autoBalance: false
    })
  );
  assert.equal(ensureHelpers(player).manager.autoMarket, true);
  world.tick = 90;
  tickWorld(world);
  const resources = getResources(world, 0);
  assert.ok(
    resources.gold > 20 || resources.wood < 2000,
    "излишек дерева должен продаваться на рынке"
  );
  assert.ok(getMarketPrice(world, 0, "wood").pressure <= 0);
});

test("m78: ИИ реагирует на врага у своей ратуши и отдаёт приказ на защиту", () => {
  const world = createDemoWorld(createMap(48, 48, 7), {
    ai: true,
    aiDifficulty: "medium"
  });
  const bot = world.players.find((player) => player.bot);
  assert.ok(bot);
  const town = world.buildings.find(
    (building) => building.owner === bot.id && building.kind === "town"
  );
  assert.ok(town);
  const ai = world.ai.find((item) => item.owner === bot.id);
  assert.ok(ai);
  ai.truceUntil = 0;
  const enemy = spawnUnit(world, "militia", 0, town.tx + 9, town.ty + 1);
  enemy.cooldown = 99999;
  enemy.hp = 500;
  enemy.maxHp = 500;
  enemy.task = { type: "attack", targetKind: "building", targetId: town.id };
  const botArmy = world.units.filter(
    (unit) => unit.owner === bot.id && UNIT_DEFS[unit.type]?.military
  );
  assert.ok(botArmy.length > 0, "у бота есть стартовая армия");
  for (let tick = 0; tick < 120; tick++) tickWorld(world);
  assert.ok(
    botArmy.some(
      (unit) =>
        unit.task?.type === "attack" &&
        unit.task.targetKind === "unit" &&
        unit.task.targetId === enemy.id
    ),
    "армия ИИ должна получить приказ атаковать врага у ратуши"
  );
});

test("m78: ИИ строит рынок и расширяет очередь исследований", () => {
  const world = createDemoWorld(createMap(48, 48, 7), {
    ai: true,
    aiDifficulty: "medium"
  });
  const bot = world.players.find((player) => player.bot);
  assert.ok(bot);
  // Даём боту ресурсы и эпоху, чтобы он быстро дошёл до рынка и очереди наук.
  bot.resources = { food: 5000, wood: 5000, gold: 5000, stone: 5000, iron: 5000 };
  bot.age = 1;
  bot.techs.castleAge = true;
  bot.techs.mining = true;
  bot.techs.farming = true;
  let marketBuilt = false;
  let queued = false;
  for (let tick = 0; tick < 4000 && !world.result; tick++) {
    tickWorld(world);
    if (
      !marketBuilt &&
      world.buildings.some(
        (building) => building.owner === bot.id && building.kind === "market"
      )
    ) {
      marketBuilt = true;
    }
    if ((bot.researchQueue?.length || 0) > 0) queued = true;
    if (marketBuilt && queued) break;
  }
  assert.ok(marketBuilt, "ИИ должен построить рынок для торговли");
  assert.ok(queued, "ИИ должен ставить технологии в очередь");
});

test("m78: юнит в городе рядом с врагом не остаётся без защиты ИИ", () => {
  // Проверка, что ИИ не отправляет всю армию далеко, пока его крестьянин под угрозой.
  const world = createDemoWorld(createMap(48, 48, 7), {
    ai: true,
    aiDifficulty: "medium"
  });
  const bot = world.players.find((player) => player.bot);
  const ai = world.ai.find((item) => item.owner === bot.id);
  ai.truceUntil = 0;
  const villager = world.units.find(
    (unit) => unit.owner === bot.id && unit.type === "villager"
  );
  assert.ok(villager);
  const enemy = spawnUnit(
    world,
    "archer",
    villager.owner === 0 ? 1 : 0,
    Math.floor(villager.x / SUB) + 3,
    Math.floor(villager.y / SUB)
  );
  enemy.cooldown = 99999;
  enemy.hp = 500;
  enemy.maxHp = 500;
  let defended = false;
  for (let tick = 0; tick < 160; tick++) {
    tickWorld(world);
    if (
      world.units.some(
        (unit) =>
          unit.owner === bot.id &&
          UNIT_DEFS[unit.type]?.military &&
          unit.task?.type === "attack" &&
          unit.task.targetId === enemy.id
      )
    ) {
      defended = true;
      break;
    }
  }
  assert.ok(defended, "ИИ должен защищать крестьян от врага рядом");
});
