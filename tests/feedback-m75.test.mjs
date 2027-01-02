import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  placeBuilding,
  tickWorld,
  issueDefend,
  applyHelperCommand,
  warlordCounts,
  warlordSetManualCount,
  warlordSetDefenderCount,
  queueResearch,
  techRequirementsMet,
  canTeamSeeUnit,
  canCommandUnit,
  isUnitInForest,
  getResources,
  UNIT_DEFS,
  SUB
} from "../public/js/shared/world.js";
import { OnlineMatch } from "../public/js/online.js";

function blankGrassWorld(seed = 7, options = undefined) {
  const map = createMap(48, 48, seed);
  map.tiles.fill(TERRAIN.GRASS);
  map.fishSites = [];
  map.ponds = [];
  const world = createDemoWorld(map, options);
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
        if (!isWalkable(world, x, y)) continue;
        if (
          world.buildings.some(
            (b) => x >= b.tx && x < b.tx + b.w && y >= b.ty && y < b.ty + b.h
          )
        ) {
          continue;
        }
        tiles.push({ x, y });
      }
    }
  }
  return tiles;
}

function isWalkable(world, x, y) {
  if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) return false;
  if (world.map.tiles[y * world.map.width + x] === TERRAIN.WATER) return false;
  return world.blocked[y * world.map.width + x] === 0;
}

test("m75: войска на обороне — отдельная категория, «−» снимает с обороны", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 2, town.ty + 2, 4).slice(0, 2);
  const first = spawnUnit(world, "militia", 0, spots[0].x, spots[0].y);
  const second = spawnUnit(world, "militia", 0, spots[1].x, spots[1].y);
  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "defend" }));
  let counts = warlordCounts(world, 0);
  assert.equal(counts.total, 2);
  assert.equal(counts.manual, 0);
  assert.equal(counts.defenders, 0);
  assert.equal(counts.auto, 2);

  assert.ok(issueDefend(world, [first.id], { kind: "point", x: 20, y: 20 }));
  counts = warlordCounts(world, 0);
  assert.equal(first.manual, true);
  assert.equal(counts.manual, 0, "обороняющий не входит в ручные войска");
  assert.equal(counts.defenders, 1);
  assert.equal(counts.auto, 1);

  // «+» у ручных забирает только свободных бойцов, не трогая обороняющегося.
  assert.equal(warlordSetManualCount(world, 0, 1), 1);
  assert.equal(first.manual, true);
  assert.ok(first.defendOrder, "обороняющий остаётся на обороне");
  assert.equal(second.manual, true, "в ручные взят второй боец");
  counts = warlordCounts(world, 0);
  assert.equal(counts.manual, 1);
  assert.equal(counts.defenders, 1);
  assert.equal(counts.auto, 0);
  assert.equal(warlordSetManualCount(world, 0, 2), 0, "сверх свободных не набрать");
  assert.equal(warlordSetManualCount(world, 0, 0), 1);
  assert.equal(warlordCounts(world, 0).manual, 0);
  assert.equal(warlordCounts(world, 0).defenders, 1);

  // «+» у обороны недоступен, «−» снимает с обороны и возвращает военачальнику.
  assert.equal(
    applyHelperCommand(world, 0, "warlord", "defenders", { delta: 1 }),
    false
  );
  assert.ok(
    applyHelperCommand(world, 0, "warlord", "defenders", { delta: -1 })
  );
  assert.equal(first.manual, false);
  assert.equal(first.defendOrder, null);
  counts = warlordCounts(world, 0);
  assert.equal(counts.manual, 0);
  assert.equal(counts.defenders, 0);
  assert.equal(counts.auto, 2);

  // Если оба на обороне, «−» снимает одного, второй остаётся на обороне.
  assert.ok(issueDefend(world, [first.id, second.id], { kind: "point", x: 20, y: 20 }));
  assert.equal(warlordCounts(world, 0).defenders, 2);
  assert.equal(warlordSetDefenderCount(world, 0, 1), 1);
  counts = warlordCounts(world, 0);
  assert.equal(counts.defenders, 1);
  assert.equal(counts.manual, 0);
  assert.equal(counts.auto, 1);
  assert.equal(world.units.filter((unit) => unit.manual && !unit.defendOrder).length, 0);
  assert.equal(warlordSetDefenderCount(world, 0, 0), 1);
  assert.equal(warlordCounts(world, 0).defenders, 0);
  assert.ok(world.units.every((unit) => !unit.defendOrder && !unit.manual));
});

test("m75: очередь исследований — порядок, стоимость и переход к следующей", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };

  assert.equal(queueResearch(world, 0, "mining"), true);
  assert.equal(player.research.tech, "mining");
  assert.deepEqual(player.researchQueue, []);

  const beforeWood = player.resources.wood;
  const beforeFood = player.resources.food;
  assert.equal(queueResearch(world, 0, "farming"), true);
  assert.equal(player.research.tech, "mining", "идёт первая технология");
  assert.deepEqual(player.researchQueue, ["farming"]);
  assert.equal(player.resources.wood, beforeWood - 100);
  assert.equal(player.resources.food, beforeFood - 100);
  assert.equal(queueResearch(world, 0, "farming"), false, "дубль в очередь не ставится");
  assert.equal(queueResearch(world, 0, "mining"), false, "текущая не ставится повторно");
  assert.equal(queueResearch(world, 0, "unknownTech"), false);

  for (let index = 0; index < 400; index++) tickWorld(world);
  assert.equal(player.techs.mining, true);
  assert.equal(player.research?.tech, "farming", "после первой стартует следующая");
  assert.deepEqual(player.researchQueue, []);
  for (let index = 0; index < 400; index++) tickWorld(world);
  assert.equal(player.techs.farming, true);
  assert.equal(player.research, null);
  assert.deepEqual(player.researchQueue, []);
});

test("m75: технология с незавершённой предпосылкой ставится в очередь", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  world.ai = null;
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const camp = placeBuilding(world, 0, "lumberCamp", 30, 12);
  assert.ok(camp);
  camp.progress = 10000;

  assert.equal(techRequirementsMet(world, 0, "sawmill"), false);
  assert.equal(queueResearch(world, 0, "hardenedAxes"), true);
  assert.equal(queueResearch(world, 0, "sawmill"), true);
  assert.deepEqual(player.researchQueue, ["sawmill"]);
  assert.equal(techRequirementsMet(world, 0, "sawmill"), false, "без учёта очереди ещё нельзя");
  assert.equal(techRequirementsMet(world, 0, "sawmill", true), true);
  assert.equal(queueResearch(world, 0, "sawmill"), false);

  for (let index = 0; index < 400; index++) tickWorld(world);
  assert.equal(player.techs.hardenedAxes, true);
  assert.equal(player.research?.tech, "sawmill");
  for (let index = 0; index < 600; index++) tickWorld(world);
  assert.equal(player.techs.sawmill, true);
  assert.equal(player.research, null);
});

test("m75: союзные юниты в лесу видны своей команде, враги — нет", () => {
  const { map, world } = blankGrassWorld(7, {
    seats: [
      { id: 0, team: 1, allowAllyControl: true },
      { id: 1, team: 1, allowAllyControl: true },
      { id: 2, team: 2, allowAllyControl: false }
    ]
  });
  const forest = { x: 20, y: 20 };
  map.tiles[forest.y * map.width + forest.x] = TERRAIN.FOREST;
  const own = spawnUnit(world, "archer", 0, forest.x, forest.y);
  const ally = spawnUnit(world, "militia", 1, forest.x, forest.y);
  const enemy = spawnUnit(world, "militia", 2, forest.x, forest.y);
  assert.equal(isUnitInForest(world, own), true);
  assert.equal(isUnitInForest(world, ally), true);
  assert.equal(canTeamSeeUnit(world, own, 1), true);
  assert.equal(canTeamSeeUnit(world, ally, 1), true, "союзник виден как свой");
  assert.equal(canTeamSeeUnit(world, enemy, 1), false, "враг в лесу скрыт");
  assert.equal(canCommandUnit(world, 0, ally), true, "союзное управление разрешено");
  assert.equal(canCommandUnit(world, 2, ally), false, "враг не управляет союзником");
});

test("m75: военачальник управляет только своими войсками, не союзными", () => {
  const { world } = blankGrassWorld(7, {
    seats: [
      { id: 0, team: 1, allowAllyControl: true },
      { id: 1, team: 1, allowAllyControl: false },
      { id: 2, team: 2, allowAllyControl: false }
    ]
  });
  const ownerUnit = spawnUnit(world, "militia", 0, 10, 10);
  const allyUnit = spawnUnit(world, "militia", 1, 12, 10);
  const enemy = spawnUnit(world, "militia", 2, 38, 38);
  ownerUnit.cooldown = 99999;
  allyUnit.cooldown = 99999;
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  // Включаем военачальника союзника (игрока 1) в режиме атаки на врага.
  assert.ok(
    applyHelperCommand(world, 1, "warlord", "settings", {
      enabled: true,
      mode: "attack",
      targetPlayer: 2
    })
  );
  assert.equal(world.players[0].helpers.warlord.enabled, false);
  for (let tick = 0; tick < 3; tick++) {
    world.tick = (tick + 1) * 10;
    tickWorld(world);
  }
  assert.equal(ownerUnit.task, null, "чужой военачальник не отдаёт приказы моему бойцу");
  assert.equal(ownerUnit.path.length, 0);
  assert.equal(ownerUnit.manual, false);
  // Ручное управление обороной союзником переводит бойца в ручной режим.
  assert.ok(issueDefend(world, [ownerUnit.id], { kind: "point", x: 14, y: 14 }));
  assert.equal(ownerUnit.manual, true);
  assert.equal(warlordCounts(world, 0).defenders, 1);
  assert.equal(warlordCounts(world, 0).manual, 0);
  assert.equal(warlordCounts(world, 1).defenders, 0);
});

test("m75: онлайн-снимок передаёт очередь исследований и приказ обороны", () => {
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
        resources: { food: 1, wood: 1, gold: 1, stone: 1, iron: 1 },
        techs: { mining: false, farming: false },
        research: { tech: "mining", remaining: 300 },
        researchQueue: ["farming", "castleAge"]
      }
    ],
    units: [
      {
        id: 1,
        type: "militia",
        owner: 0,
        team: 0,
        x: 16,
        y: 16,
        hp: 45,
        maxHp: 45,
        defendOrder: { kind: "point", x: 5, y: 6 }
      }
    ],
    buildings: [],
    deposits: [],
    effects: []
  });
  assert.deepEqual(match.world.players[0].researchQueue, ["farming", "castleAge"]);
  assert.equal(match.world.units[0].defendOrder?.kind, "point");
  match.update(performance.now() + 1000);
  assert.deepEqual(match.world.players[0].researchQueue, ["farming", "castleAge"]);
  assert.equal(match.world.units[0].defendOrder?.kind, "point");
  assert.equal(getResources(match.world, 0).food, 1);
  assert.ok(UNIT_DEFS.militia.military && SUB > 0);
});
