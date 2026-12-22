import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  SUB,
  createDemoWorld,
  spawnUnit,
  placeBuilding,
  canPlaceBuilding,
  issueGather,
  issueBuild,
  issueMove,
  tickWorld,
  applyHelperCommand,
  applyManualControl,
  organizerCounts,
  organizerSetCount,
  organizerDistributeAll,
  managerDistributeFree,
  ensureHelpers,
  getUnitGatherType,
  isBuildingComplete,
  resourceAt,
  unitTile,
  BUILDING_DEFS,
  UNIT_DEFS
} from "../public/js/shared/world.js";

function clearTasks(world) {
  for (const unit of world.units) {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    unit.hidden = false;
  }
}

function findPlacement(world, kind, around, minRadius = 3, maxRadius = 16) {
  for (let radius = minRadius; radius < maxRadius; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const tx = around.tx + dx;
        const ty = around.ty + dy;
        if (canPlaceBuilding(world, kind, tx, ty)) return { tx, ty };
      }
    }
  }
  return null;
}

test("ручное управление исключает крестьян из автораспределения и снимается", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  const villagers = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .sort((first, second) => first.id - second.id);
  const manualWorker = villagers[0];

  applyManualControl(world, 0, [manualWorker.id], true);
  assert.equal(manualWorker.manual, true);

  const assigned = managerDistributeFree(world, 0);
  assert.ok(assigned > 0);
  assert.equal(manualWorker.task, null, "крестьянин с ручным управлением остаётся свободным");

  // Явный приказ игрока по-прежнему работает для ручного юнита.
  const node = world.resourceNodes.find((item) => item.type === "wood");
  assert.ok(issueGather(world, [manualWorker.id], node.id));
  assert.equal(manualWorker.task?.type, "gather");

  applyManualControl(world, 0, [manualWorker.id], false);
  assert.equal(manualWorker.manual, false);
  assert.equal(manualWorker.task, null, "при снятии ручного управления задача сбрасывается");
  assert.equal(manualWorker.path.length, 0);
});

test("военачальник не трогает ручных бойцов и подхватывает их после снятия", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  const soldier = world.units.find(
    (unit) => unit.owner === 0 && UNIT_DEFS[unit.type]?.military
  );
  const enemy = spawnUnit(world, "militia", 1, town.tx - 4, town.ty + 1);
  enemy.task = null;

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "defend" }));
  applyManualControl(world, 0, [soldier.id], true);
  soldier.task = null;
  soldier.path = [];

  world.tick = 10;
  tickWorld(world);
  assert.equal(
    world.units.find((unit) => unit.id === soldier.id)?.task,
    null,
    "военачальник не должен отдавать приказ ручному бойцу"
  );

  applyManualControl(world, 0, [soldier.id], false);
  world.tick = 20;
  tickWorld(world);
  const updated = world.units.find((unit) => unit.id === soldier.id);
  assert.ok(
    updated?.task?.type === "attack" || updated?.path.length > 0,
    "после снятия ручного управления военачальник снова командует бойцом"
  );
});

test("статус помощников согласован: явное включение, режимы и миграция", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const helperState = () => ensureHelpers(world.players[0]);

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "attack" }));
  assert.equal(helperState().warlord.mode, "attack");
  assert.equal(helperState().warlord.enabled, true);

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "hold" }));
  assert.equal(helperState().warlord.enabled, false);

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { enabled: true }));
  assert.equal(helperState().warlord.mode, "defend");
  assert.equal(helperState().warlord.enabled, true);

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { enabled: false }));
  assert.equal(helperState().warlord.enabled, false);

  assert.ok(applyHelperCommand(world, 0, "manager", "settings", { enabled: true }));
  assert.equal(helperState().manager.enabled, true);
  assert.equal(helperState().manager.autoBalance, true);
  assert.ok(applyHelperCommand(world, 0, "manager", "settings", { enabled: false }));
  assert.equal(helperState().manager.enabled, false);

  // Старые сохранения без manager.enabled мигрируют по авто-флагам.
  world.players[0].helpers = {
    manager: { autoBalance: true, autoRepair: false, autoHouse: false },
    warlord: { enabled: false, mode: "hold" }
  };
  const migrated = ensureHelpers(world.players[0]);
  assert.equal(migrated.manager.enabled, true);
  assert.equal(migrated.organizer.override, false);
});

test("органайзер задаёт количество вручную и блокирует управляющего до автораспределения", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  organizerDistributeAll(world, 0);
  assert.ok(applyHelperCommand(world, 0, "manager", "settings", { enabled: true }));

  assert.ok(applyHelperCommand(world, 0, "organizer", "setCount", { resource: "wood", count: 2 }));
  assert.equal(ensureHelpers(world.players[0]).organizer.override, true);
  const countsAfterSet = organizerCounts(world, 0);
  assert.equal(countsAfterSet.wood, 2);

  // Управляющий включён, но ручное распределение органайзера приоритетнее.
  const freed = world.units.find(
    (unit) => unit.owner === 0 && unit.type === "villager" && !unit.manual
  );
  freed.task = null;
  freed.path = [];
  freed.pathIndex = 0;
  freed.moveCharge = 0;
  world.tick = 30;
  tickWorld(world);
  assert.equal(freed.task, null, "управляющий не должен занимать крестьянина при override");

  assert.ok(applyHelperCommand(world, 0, "organizer", "auto"));
  assert.equal(ensureHelpers(world.players[0]).organizer.override, false);
  assert.ok(
    organizerCounts(world, 0).free === 0,
    "автораспределение снова расставляет свободных крестьян"
  );
});

test("ферма и шахта принимают до четырёх крестьян параллельно", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  world.players[0].techs.farming = true;
  world.players[0].resources.wood = 999;
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  const spot = findPlacement(world, "farm", town);
  assert.ok(spot);
  const farm = placeBuilding(world, 0, "farm", spot.tx, spot.ty);
  assert.ok(farm);
  const builders = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .slice(0, 3)
    .map((unit) => unit.id);
  assert.ok(issueBuild(world, builders, farm.id));
  for (let tick = 0; tick < 1200 && !isBuildingComplete(farm); tick++) tickWorld(world);
  assert.ok(isBuildingComplete(farm));

  clearTasks(world);
  const farmNode = resourceAt(world, farm.tx, farm.ty);
  assert.ok(farmNode);
  const villagers = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .slice(0, 5);
  // Добираем пятого крестьянина, если стартовых не хватило.
  while (villagers.length < 5) {
    villagers.push(spawnUnit(world, "villager", 0, farm.tx + 3, farm.ty + 3));
  }
  assert.ok(issueGather(world, villagers.map((unit) => unit.id), farmNode.id));

  const tasks = villagers.map((unit) => unit.task);
  const active = tasks.filter(
    (task) =>
      task &&
      task.resourceId === farmNode.id &&
      (task.phase === "toResource" || task.phase === "gathering")
  );
  const waiting = tasks.filter((task) => task && task.phase === "waiting");
  assert.equal(active.length, 4);
  assert.equal(waiting.length, 1);
});

test("после достройки лесопилки и шахты строители сами идут добывать", () => {
  // Лесопилка → дерево.
  const lumberWorld = createDemoWorld(createMap(48, 48, 7));
  clearTasks(lumberWorld);
  lumberWorld.players[0].resources.wood = 999;
  const lumberTown = lumberWorld.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  const lumberSpot = findPlacement(lumberWorld, "lumberCamp", lumberTown);
  assert.ok(lumberSpot);
  const camp = placeBuilding(lumberWorld, 0, "lumberCamp", lumberSpot.tx, lumberSpot.ty);
  assert.ok(camp);
  const campBuilders = lumberWorld.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .slice(0, 2);
  const campIds = campBuilders.map((unit) => unit.id);
  assert.ok(issueBuild(lumberWorld, campIds, camp.id));
  for (let tick = 0; tick < 1200 && !isBuildingComplete(camp); tick++) {
    tickWorld(lumberWorld);
  }
  assert.ok(isBuildingComplete(camp));
  for (const id of campIds) {
    const unit = lumberWorld.units.find((item) => item.id === id);
    assert.equal(unit?.task?.type, "gather");
    assert.equal(getUnitGatherType(lumberWorld, unit), "wood");
  }

  // Шахта → соответствующий рудный ресурс.
  const mineWorld = createDemoWorld(createMap(48, 48, 7));
  clearTasks(mineWorld);
  mineWorld.players[0].techs.mining = true;
  mineWorld.players[0].resources.wood = 999;
  let mine = null;
  let mineNode = null;
  for (const node of mineWorld.resourceNodes) {
    if (node.type !== "gold") continue;
    if (!canPlaceBuilding(mineWorld, "mine", node.tx, node.ty, 0)) continue;
    const placed = placeBuilding(mineWorld, 0, "mine", node.tx, node.ty);
    if (!placed) continue;
    mine = placed;
    mineNode = resourceAt(mineWorld, node.tx, node.ty);
    break;
  }
  assert.ok(mine && mineNode, "должна найтись золотая жила под шахту");
  const mineBuilders = mineWorld.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .slice(0, 2);
  const mineIds = mineBuilders.map((unit) => unit.id);
  assert.ok(issueBuild(mineWorld, mineIds, mine.id));
  for (let tick = 0; tick < 1200 && !isBuildingComplete(mine); tick++) {
    tickWorld(mineWorld);
  }
  assert.ok(isBuildingComplete(mine));
  for (const id of mineIds) {
    const unit = mineWorld.units.find((item) => item.id === id);
    assert.equal(unit?.task?.type, "gather");
    assert.equal(getUnitGatherType(mineWorld, unit), "gold");
    assert.equal(unit.task.resourceId, mineNode.id);
  }
});

test("путь крестьянина перестраивается, если на нём появилось новое здание", () => {
  const map = createMap(48, 48, 7);
  // Ровная площадка для чистого теста обхода (вне радиуса чужой ратуши).
  for (let y = 12; y <= 18; y++) {
    for (let x = 14; x <= 32; x++) {
      map.tiles[y * map.width + x] = TERRAIN.GRASS;
    }
  }
  const world = createDemoWorld(map);
  world.ai = null;
  world.units = [];
  world.players[0].resources.wood = 999;

  const worker = spawnUnit(world, "villager", 0, 15, 15);
  worker.x = 15 * SUB + SUB / 2;
  worker.y = 15 * SUB + SUB / 2;
  worker.path = [];
  worker.pathIndex = 0;
  assert.ok(issueMove(world, [worker.id], 30, 15));
  for (let tick = 0; tick < 5; tick++) tickWorld(world);

  // Ставим дом прямо поперёк текущего маршрута.
  const obstacle = placeBuilding(world, 0, "house", 22, 14);
  assert.ok(obstacle, "дом должен встать на пути");
  // Считаем здание уже достроенным, чтобы авто-помощь не увела крестьянина со стройки.
  obstacle.progress = 10000;
  for (let tick = 0; tick < 900; tick++) tickWorld(world);

  const tile = unitTile(worker);
  assert.equal(tile.x, 30, `крестьянин должен дойти до цели, а не стоять: ${tile.x},${tile.y}`);
  assert.equal(tile.y, 15);
});

test("средний бот развивается: строит экономику, исследует технологии и набирает армию", () => {
  const world = createDemoWorld(createMap(48, 48, 7), {
    ai: true,
    aiDifficulty: "medium"
  });
  const bot = world.players.find((player) => player.bot);
  assert.ok(bot);

  for (let tick = 0; tick < 17000 && !world.result; tick++) tickWorld(world);

  const buildings = world.buildings.filter((building) => building.owner === bot.id);
  const kinds = new Set(buildings.map((building) => building.kind));
  for (const kind of ["house", "lumberCamp", "mill", "warehouse", "farm"]) {
    assert.ok(kinds.has(kind), `бот должен построить ${BUILDING_DEFS[kind].name}`);
  }
  assert.ok(bot.techs.mining, "бот должен исследовать горное дело");
  assert.ok(bot.techs.farming, "бот должен исследовать земледелие");
  assert.ok(bot.techs.castleAge, "бот должен дорасти до эпохи замков");

  const units = world.units.filter((unit) => unit.owner === bot.id);
  const villagers = units.filter((unit) => unit.type === "villager");
  const army = units.filter((unit) => UNIT_DEFS[unit.type]?.military);
  assert.ok(villagers.length >= 10, `ожидается развитая экономика, крестьян: ${villagers.length}`);
  assert.ok(army.length >= 4, `ожидается армия, бойцов: ${army.length}`);
});
