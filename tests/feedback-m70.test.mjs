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
  applyHelperCommand,
  ensureHelpers,
  issueAttack,
  issueBuild,
  warlordCounts,
  targetPriority,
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

function clearTasks(world) {
  for (const unit of world.units) {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    unit.defenseMode = null;
    unit.defenseResume = null;
    unit.manual = false;
  }
}

function walkableTilesNear(world, cx, cy, radius = 10) {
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

function placeOwnTown(world, owner = 0) {
  return world.buildings.find(
    (building) => building.owner === owner && building.kind === "town"
  );
}

function tileGap(first, second) {
  const dx = Math.max(first.tx - second.tx, 0, second.tx - ((first.tx || 0) + (first.w || 1) - 1));
  const dy = Math.max(first.ty - second.ty, 0, second.ty - ((first.ty || 0) + (first.h || 1) - 1));
  return Math.max(dx, dy);
}

function findBuildSpot(world, kind, owner, minGap = 0, maxGap = Infinity) {
  const def = { tower: { w: 1, h: 1 }, house: { w: 2, h: 2 } }[kind];
  const town = placeOwnTown(world, owner);
  for (let y = 1; y < world.map.height - def.h; y++) {
    for (let x = 1; x < world.map.width - def.w; x++) {
      if (!canPlaceBuilding(world, kind, x, y, owner)) continue;
      const spot = { tx: x, ty: y, w: def.w, h: def.h };
      const gap = tileGap(spot, town);
      if (gap < minGap || gap > maxGap) continue;
      return { tx: x, ty: y };
    }
  }
  return null;
}

test("m70: управляющий не оставляет свободных крестьян и не учитывает reserveBuilders", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.ai = null;
  clearTasks(world);
  const player = world.players[0];
  // Старые сохранения получают новые поля и не требуют свободных крестьян.
  player.helpers = {
    manager: {
      enabled: true,
      autoBalance: true,
      autoRepair: false,
      autoHouse: false,
      autoEconomy: false,
      reserveBuilders: 3
    },
    warlord: { enabled: false, mode: "hold" },
    organizer: { override: false }
  };
  const migrated = ensureHelpers(player);
  assert.equal(migrated.manager.autoMilitary, false);
  assert.equal(migrated.manager.reserveBuilders, 0);

  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", {
      autoBalance: false,
      autoMilitary: true,
      reserveBuilders: 4
    })
  );
  assert.equal(ensureHelpers(player).manager.enabled, true);
  assert.equal(ensureHelpers(player).manager.autoBalance, false);
  assert.equal(ensureHelpers(player).manager.reserveBuilders, 0);
  world.tick = 30;
  tickWorld(world);
  const villagers = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager" && !unit.manual
  );
  assert.ok(villagers.length >= 5);
  assert.ok(
    villagers.every((unit) => unit.task?.type === "gather"),
    "все не-ручные крестьяне должны работать"
  );
});

test("m70: управляющий строит военные постройки экономно и башни в сторону врага", () => {
  const { world } = blankGrassWorld();
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  player.age = 1;
  player.techs.castleAge = true;
  const town = placeOwnTown(world, 0);
  const spots = walkableTilesNear(world, town.tx + 2, town.ty + 2, 6).slice(0, 14);
  for (const spot of spots) spawnUnit(world, "villager", 0, spot.x, spot.y);
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", {
      autoMilitary: true,
      autoBalance: true
    })
  );
  for (let tick = 0; tick < 4000; tick++) tickWorld(world);

  const count = (kind) =>
    world.buildings.filter(
      (building) => building.owner === 0 && building.kind === kind
    ).length;
  assert.ok(count("barracks") <= 2, "не должно быть спама казарм");
  assert.equal(count("stable"), 1, "конюшня строится одна");
  assert.ok(count("tower") >= 1 && count("tower") <= 3, "башен немного");
  assert.equal(count("tower") > 0, true);
  const enemyTown = world.buildings.find(
    (building) => building.owner === 1 && building.kind === "town"
  );
  const townCenter = {
    x: town.tx + town.w / 2,
    y: town.ty + town.h / 2
  };
  const enemyDir = {
    x: enemyTown.tx + enemyTown.w / 2 - townCenter.x,
    y: enemyTown.ty + enemyTown.h / 2 - townCenter.y
  };
  for (const tower of world.buildings.filter(
    (building) => building.owner === 0 && building.kind === "tower"
  )) {
    const toTower = { x: tower.tx - townCenter.x, y: tower.ty - townCenter.y };
    assert.ok(
      toTower.x * enemyDir.x + toTower.y * enemyDir.y > 0,
      "башня должна стоять со стороны вражеской ратуши"
    );
  }
});

test("m70: отключение военачальника делает войска ручными, режим 50/50 делит армию", () => {
  const { world } = blankGrassWorld();
  const town = placeOwnTown(world, 0);
  const spots = walkableTilesNear(world, town.tx + 2, town.ty + 2, 4).slice(0, 6);
  for (const spot of spots) spawnUnit(world, "militia", 0, spot.x, spot.y);
  assert.equal(warlordCounts(world, 0).total, 6);

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { enabled: true }));
  assert.ok(applyHelperCommand(world, 0, "warlord", "manual", { delta: 2 }));
  assert.equal(warlordCounts(world, 0).manual, 2);

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { enabled: false }));
  const counts = warlordCounts(world, 0);
  assert.equal(counts.manual, counts.total, "при отключении все войска ручные");
  assert.ok(
    world.units
      .filter((unit) => unit.owner === 0 && UNIT_DEFS[unit.type]?.military)
      .every((unit) => unit.manual === true && !unit.task && unit.path.length === 0)
  );

  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "split50" }));
  const settings = ensureHelpers(world.players[0]).warlord;
  assert.equal(settings.mode, "split50");
  assert.equal(settings.enabled, true);
  assert.equal(warlordCounts(world, 0).manual, 0);
  world.tick = 10;
  tickWorld(world);
  assert.equal(
    ensureHelpers(world.players[0]).warlord.defenderIds.length,
    3,
    "50/50 от шести бойцов — трое в обороне"
  );
});

test("m70: при атаке на дальнюю постройку выдвигается ближайший отряд", () => {
  const { world } = blankGrassWorld();
  const town = placeOwnTown(world, 0);
  const houseSpot = findBuildSpot(world, "house", 0, 20);
  assert.ok(houseSpot);
  const house = placeBuilding(world, 0, "house", houseSpot.tx, houseSpot.ty);
  assert.ok(house);
  const enemyTile = walkableTilesNear(world, house.tx + 1, house.ty + 1, 3).find(
    (tile) =>
      !(tile.x >= house.tx && tile.x < house.tx + house.w && tile.y >= house.ty && tile.y < house.ty + house.h)
  );
  assert.ok(enemyTile);
  const enemy = spawnUnit(world, "militia", 1, enemyTile.x, enemyTile.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;

  // Ближний к дальней постройке отряд и дальний у ратуши.
  const nearSpots = walkableTilesNear(world, house.tx - 4, house.ty - 4, 6).slice(0, 2);
  const farSpots = walkableTilesNear(world, town.tx + 3, town.ty + 3, 4).slice(0, 2);
  const nearSquad = nearSpots.map((tile) => spawnUnit(world, "militia", 0, tile.x, tile.y));
  const farSquad = farSpots.map((tile) => spawnUnit(world, "militia", 0, tile.x, tile.y));
  for (const unit of [...nearSquad, ...farSquad]) {
    unit.cooldown = 0;
    unit.manual = false;
  }
  // Убираем врага подальше от отрядов до приказа, чтобы не сработала автоатака.
  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "defend" }));
  world.tick = 10;
  tickWorld(world);

  const nearEngaged = nearSquad.some(
    (unit) =>
      unit.task?.type === "attack" &&
      unit.task.targetKind === "unit" &&
      unit.task.targetId === enemy.id
  );
  assert.ok(nearEngaged, "ближайший отряд должен выдвинуться к дальней цели");
  assert.ok(
    !farSquad.some(
      (unit) =>
        unit.task?.type === "attack" && unit.task.targetId === enemy.id
    ),
    "дальний отряд не должен идти вместо ближайшего"
  );

  // Угроза устранена — отряд возвращается к обороне.
  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  world.tick = 20;
  tickWorld(world);
  assert.ok(
    !nearSquad.some((unit) => unit.task?.type === "attack"),
    "без угрозы отряд не продолжает атаку"
  );
});

test("m70: крестьяне убегают от врага, ручные остаются ручными", () => {
  const { world } = blankGrassWorld();
  const town = placeOwnTown(world, 0);
  const townSpots = walkableTilesNear(world, town.tx + 2, town.ty + 2, 4);
  const defender = spawnUnit(world, "militia", 0, townSpots[0].x, townSpots[0].y);
  defender.cooldown = 99999;

  // Дальняя стройка и ручной крестьянин на ней.
  const houseSpot = findBuildSpot(world, "house", 0, 20);
  assert.ok(houseSpot);
  const house = placeBuilding(world, 0, "house", houseSpot.tx, houseSpot.ty);
  assert.ok(house);
  const workerSpot = walkableTilesNear(world, house.tx - 2, house.ty - 2, 3)[0];
  const worker = spawnUnit(world, "villager", 0, workerSpot.x, workerSpot.y);
  worker.manual = true;
  assert.ok(issueBuild(world, [worker.id], house.id));
  assert.equal(worker.task?.type, "build");

  const enemySpot = walkableTilesNear(world, workerSpot.x + 1, workerSpot.y, 2)[0];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  tickWorld(world);

  assert.equal(worker.manual, true, "ручной крестьянин остаётся ручным");
  assert.ok(worker.defenseMode, "крестьянин перешёл в оборону");
  assert.notEqual(worker.task?.type, "build", "работа брошена");
  assert.ok(
    worker.task?.type === "flee" || worker.path.length > 0,
    "крестьянин уходит к ратуше"
  );

  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  tickWorld(world);
  tickWorld(world);
  assert.equal(worker.manual, true);
  assert.equal(worker.defenseMode, null);
  assert.notEqual(worker.task?.type, "gather", "помощники не забирают ручного в работу");
});

test("m70: без войск крестьяне собираются отрядом 2–3 у ратуши и атакуют", () => {
  const { world } = blankGrassWorld();
  const town = placeOwnTown(world, 0);
  const spots = walkableTilesNear(world, town.tx + 1, town.ty + 1, 3);
  const villagers = spots
    .slice(0, 3)
    .map((tile) => spawnUnit(world, "villager", 0, tile.x, tile.y));
  const enemySpot = spots[spots.length - 1];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  const attackers = villagers.filter(
    (unit) =>
      unit.task?.type === "attack" &&
      unit.task.targetKind === "unit" &&
      unit.task.targetId === enemy.id
  );
  assert.ok(attackers.length >= 2, "атакуют группой минимум из двух");
  assert.equal(attackers.length, 3, "все трое идут отрядом");
});

test("m70: крестьяне-строители башен не убегают и продолжают стройку под атакой", () => {
  const { world } = blankGrassWorld();
  const player = world.players[0];
  player.age = 1;
  player.techs.castleAge = true;
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const town = placeOwnTown(world, 0);
  const towerSpot = findBuildSpot(world, "tower", 0, 20);
  assert.ok(towerSpot);
  const tower = placeBuilding(world, 0, "tower", towerSpot.tx, towerSpot.ty);
  assert.ok(tower);
  const builderSpot = walkableTilesNear(world, tower.tx, tower.ty, 2).find(
    (tile) => Math.max(Math.abs(tile.x - tower.tx), Math.abs(tile.y - tower.ty)) === 1
  );
  assert.ok(builderSpot);
  const builder = spawnUnit(world, "villager", 0, builderSpot.x, builderSpot.y);
  assert.ok(issueBuild(world, [builder.id], tower.id));
  assert.equal(builder.task?.type, "build");
  const enemySpot = walkableTilesNear(world, tower.tx + 1, tower.ty + 1, 3).find(
    (tile) =>
      !(tile.x === builderSpot.x && tile.y === builderSpot.y) &&
      !(tile.x === tower.tx && tile.y === tower.ty) &&
      Math.max(Math.abs(tile.x - tower.tx), Math.abs(tile.y - tower.ty)) <= 3
  );
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  world.tick = 0;
  tickWorld(world);
  tickWorld(world);
  assert.equal(builder.task?.type, "build", "строитель не бросает башню");
  assert.equal(builder.task?.buildingId, tower.id);
  assert.equal(builder.defenseMode, null, "строитель башни не переходит в бегство");
  assert.ok(tower.progress > 0, "стройка башни продолжается");
});

test("m70: приоритет целей военных — военные, крестьяне, башни, военные постройки, прочие", () => {
  const { world } = blankGrassWorld();
  const player = world.players[1];
  player.age = 1;
  player.techs.castleAge = true;
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const soldier = spawnUnit(world, "militia", 0, 20, 20);
  soldier.cooldown = 99999;
  const enemyMilitia = spawnUnit(world, "militia", 1, 23, 20);
  const enemyVillager = spawnUnit(world, "villager", 1, 22, 20);
  const tower = placeBuilding(world, 1, "tower", 24, 20);
  const barracks = placeBuilding(world, 1, "barracks", 19, 24);
  assert.ok(tower);
  assert.ok(barracks);
  for (const unit of [enemyMilitia, enemyVillager]) {
    unit.cooldown = 99999;
    unit.hp = 10000;
    unit.maxHp = 10000;
  }
  assert.equal(targetPriority("unit", enemyMilitia), 1);
  assert.equal(targetPriority("unit", enemyVillager), 2);
  assert.equal(targetPriority("building", tower), 3);
  assert.equal(targetPriority("building", barracks), 4);

  const resetSoldier = () => {
    soldier.task = null;
    soldier.path = [];
    soldier.pathIndex = 0;
    soldier.moveCharge = 0;
    soldier.cooldown = 99999;
  };
  world.tick = 0;
  tickWorld(world);
  assert.equal(soldier.task?.targetId, enemyMilitia.id, "сначала военный юнит");

  world.units = world.units.filter((unit) => unit.id !== enemyMilitia.id);
  resetSoldier();
  tickWorld(world);
  assert.equal(soldier.task?.targetId, enemyVillager.id, "затем крестьянин");

  world.units = world.units.filter((unit) => unit.id !== enemyVillager.id);
  resetSoldier();
  tickWorld(world);
  assert.equal(soldier.task?.targetId, tower.id, "затем башня");
  assert.equal(soldier.task?.targetKind, "building");

  world.buildings = world.buildings.filter((building) => building.id !== tower.id);
  resetSoldier();
  tickWorld(world);
  assert.equal(soldier.task?.targetId, barracks.id, "затем военная постройка");
});

test("m70: ближний бой сокращён, дальность лучников сохранена", () => {
  const { world } = blankGrassWorld();
  world.units = [];
  const attacker = spawnUnit(world, "militia", 0, 20, 20);
  const defender = spawnUnit(world, "villager", 1, 21, 20);
  defender.hp = 100;
  defender.maxHp = 100;
  defender.cooldown = 99999;
  attacker.cooldown = 0;
  // Соседние клетки, центры: расстояние 16 подтайлов — удар вплотную проходит.
  assert.ok(issueAttack(world, [attacker.id], "unit", defender.id));
  tickWorld(world);
  assert.ok(defender.hp < 100, "вплотную удар проходит");

  // Края соседних клеток: расстояние 30 подтайлов — это уже не вплотную.
  const { world: farWorld } = blankGrassWorld();
  farWorld.units = [];
  const farAttacker = spawnUnit(farWorld, "militia", 0, 20, 20);
  farAttacker.x = 20 * SUB + 1;
  farAttacker.y = 20 * SUB + 8;
  const target = spawnUnit(farWorld, "villager", 1, 21, 20);
  target.x = 21 * SUB + 15;
  target.y = 20 * SUB + 8;
  target.hp = 100;
  target.maxHp = 100;
  target.cooldown = 99999;
  farAttacker.cooldown = 0;
  assert.ok(issueAttack(farWorld, [farAttacker.id], "unit", target.id));
  tickWorld(farWorld);
  assert.equal(target.hp, 100, "через край клетки ближний бой не достаёт");
  assert.ok(farAttacker.x > 20 * SUB + 1, "ближний боец подходит ближе");

  assert.equal(UNIT_DEFS.archer.range, 5);
  assert.equal(UNIT_DEFS.horseArcher.range, 4);
  const { world: rangedWorld } = blankGrassWorld();
  rangedWorld.units = [];
  const archer = spawnUnit(rangedWorld, "archer", 0, 20, 20);
  const farTarget = spawnUnit(rangedWorld, "villager", 1, 25, 20);
  farTarget.hp = 100;
  farTarget.maxHp = 100;
  farTarget.cooldown = 99999;
  archer.cooldown = 0;
  assert.ok(issueAttack(rangedWorld, [archer.id], "unit", farTarget.id));
  tickWorld(rangedWorld);
  assert.ok(farTarget.hp < 100, "лучник по-прежнему стреляет на 5 клеток");
});
