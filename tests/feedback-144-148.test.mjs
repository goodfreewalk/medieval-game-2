import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  tickWorld,
  applyHelperCommand,
  ensureHelpers,
  resourceAt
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

function emptyGrassMap(width = 48, height = 48, seed = 7) {
  const map = createMap(width, height, seed);
  map.tiles.fill(TERRAIN.GRASS);
  map.fishSites = [];
  map.ponds = [];
  return map;
}

function setTile(map, x, y, terrain) {
  map.tiles[y * map.width + x] = terrain;
}

function ownedBuildings(world, owner, kind) {
  return world.buildings.filter(
    (building) => building.owner === owner && building.kind === kind
  );
}

function minDistanceToNode(building, node) {
  let best = Infinity;
  for (let y = building.ty; y < building.ty + building.h; y++) {
    for (let x = building.tx; x < building.tx + building.w; x++) {
      best = Math.min(best, Math.max(Math.abs(x - node.tx), Math.abs(y - node.ty)));
    }
  }
  return best;
}

function distanceToTown(building, town) {
  const dx = Math.max(town.tx - (building.tx + building.w - 1), building.tx - (town.tx + town.w - 1), 0);
  const dy = Math.max(town.ty - (building.ty + building.h - 1), building.ty - (town.ty + town.h - 1), 0);
  return Math.max(dx, dy);
}

test("управляющий: новая настройка autoEconomy включается, мигрирует и сбрасывается", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const player = world.players[0];

  // Старые сохранения без autoEconomy получают значение по умолчанию.
  player.helpers = {
    manager: { enabled: true, autoBalance: true, autoRepair: false, autoHouse: false },
    warlord: { enabled: false, mode: "hold" },
    organizer: { override: false }
  };
  const migrated = ensureHelpers(player);
  assert.equal(migrated.manager.autoEconomy, false);

  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );
  assert.equal(player.helpers.manager.autoEconomy, true);
  assert.equal(player.helpers.manager.enabled, true);

  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { enabled: false })
  );
  assert.equal(player.helpers.manager.enabled, false);
  assert.equal(player.helpers.manager.autoEconomy, false);
  assert.equal(player.helpers.manager.autoBalance, false);
  assert.equal(player.helpers.manager.autoHouse, false);
});

test("управляющий строит одну лесопилку на лесной массив, ферму и шахту, но не военные постройки", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  player.techs.farming = true;
  player.techs.mining = true;
  // Много крестьян: раньше это провоцировало вторую и третью лесопилки.
  for (let index = 0; index < 6; index++) {
    spawnUnit(world, "villager", 0, 8, 8);
  }
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );
  for (let tick = 0; tick < 7000; tick++) tickWorld(world);

  assert.equal(
    ownedBuildings(world, 0, "lumberCamp").length,
    1,
    "одного лесопилки достаточно на лесной массив"
  );
  assert.ok(ownedBuildings(world, 0, "farm").length >= 1);
  assert.ok(ownedBuildings(world, 0, "mine").length >= 1);

  // Военные постройки (кроме стартовой казармы) не строятся.
  assert.equal(ownedBuildings(world, 0, "barracks").length, 1);
  assert.equal(ownedBuildings(world, 0, "stable").length, 0);
  assert.equal(ownedBuildings(world, 0, "tower").length, 0);
  assert.equal(ownedBuildings(world, 0, "market").length, 0);

  const lumberCamp = ownedBuildings(world, 0, "lumberCamp")[0];
  const woodNodes = world.resourceNodes.filter(
    (node) => node.type === "wood" && node.source === "map"
  );
  assert.ok(
    woodNodes.some((node) => minDistanceToNode(lumberCamp, node) <= 8),
    "лесопилка должна быть рядом с лесом"
  );
  const mine = ownedBuildings(world, 0, "mine")[0];
  const mineNode = resourceAt(world, mine.tx, mine.ty);
  assert.ok(mineNode);
  assert.equal(mineNode.source, "mine");
  assert.ok(["gold", "iron", "stone"].includes(mineNode.type));
});

test("у ратуши с ягодниками управляющий строит одну мельницу для технологий, но не склад", () => {
  const map = emptyGrassMap();
  // Ягодники вплотную к ратуше игрока 0 (её центр около 8,8).
  for (const [x, y] of [
    [10, 10],
    [11, 10],
    [10, 11],
    [11, 11]
  ]) {
    setTile(map, x, y, TERRAIN.BERRY);
  }
  const world = createDemoWorld(map);
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );

  for (let tick = 0; tick < 1200; tick++) tickWorld(world);
  const before = world.buildings.filter((building) => building.owner === 0).length;
  assert.equal(before, 4, "строится только одна мельница");
  assert.equal(ownedBuildings(world, 0, "mill").length, 1, "первая мельница нужна для технологий");
  assert.equal(ownedBuildings(world, 0, "warehouse").length, 0, "склад рядом с ратушей не нужен");
  const berryNodes = world.resourceNodes.filter(
    (node) => (node.resource || node.type) === "food" && node.source !== "farm"
  );
  assert.ok(
    berryNodes.some((node) => minDistanceToNode(ownedBuildings(world, 0, "mill")[0], node) <= 8),
    "мельница должна стоять рядом с едой"
  );

  // С изученным земледелием появляется только ферма у базы, но не склад.
  player.techs.farming = true;
  for (let tick = 0; tick < 1500; tick++) tickWorld(world);
  assert.equal(ownedBuildings(world, 0, "farm").length, 1);
  assert.equal(ownedBuildings(world, 0, "mill").length, 1);
  assert.equal(ownedBuildings(world, 0, "warehouse").length, 0);
});

test("у далёких ягодников управляющий строит мельницу, а не склад", () => {
  const map = emptyGrassMap();
  for (const [x, y] of [
    [32, 14],
    [33, 14],
    [34, 14],
    [32, 15],
    [33, 15],
    [34, 15]
  ]) {
    setTile(map, x, y, TERRAIN.BERRY);
  }
  const world = createDemoWorld(map);
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );
  for (let tick = 0; tick < 1200; tick++) tickWorld(world);

  const mills = ownedBuildings(world, 0, "mill");
  assert.equal(mills.length, 1, "у далёких ягодников нужна мельница");
  assert.equal(ownedBuildings(world, 0, "warehouse").length, 0, "склад у ягодников не нужен");
  const berryNodes = world.resourceNodes.filter(
    (node) => (node.resource || node.type) === "food" && node.source !== "farm"
  );
  assert.ok(
    berryNodes.some((node) => minDistanceToNode(mills[0], node) <= 8),
    "мельница должна быть рядом с ягодниками"
  );
});

test("склад строится у дальней группы разных ресурсов, а не у еды", () => {
  const map = emptyGrassMap();
  setTile(map, 28, 14, TERRAIN.FOREST);
  setTile(map, 29, 14, TERRAIN.FOREST);
  setTile(map, 30, 14, TERRAIN.GOLD);
  setTile(map, 31, 14, TERRAIN.IRON);
  const world = createDemoWorld(map);
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );
  for (let tick = 0; tick < 1500; tick++) tickWorld(world);

  const warehouses = ownedBuildings(world, 0, "warehouse");
  assert.equal(warehouses.length, 1, "склад у дальней смешанной группы ресурсов выгоден");
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  assert.ok(distanceToTown(warehouses[0], town) >= 12, "склад должен быть у дальних ресурсов");
  const mapNodes = world.resourceNodes.filter(
    (node) => node.source === "map" && ["wood", "gold", "iron", "stone"].includes(node.resource || node.type)
  );
  assert.ok(
    mapNodes.some((node) => minDistanceToNode(warehouses[0], node) <= 8),
    "склад должен быть рядом с ресурсами"
  );
});

test("после первой мельницы у далёких ягодников управляющий строит склад, а не вторую мельницу", () => {
  const map = emptyGrassMap();
  // Ближние ягодники у ратуши — для первой мельницы (технологии).
  for (const [x, y] of [
    [10, 10],
    [11, 10],
    [10, 11],
    [11, 11]
  ]) {
    setTile(map, x, y, TERRAIN.BERRY);
  }
  // Далёкие ягодники — там выгоднее склад, чем вторая мельница.
  for (const [x, y] of [
    [32, 14],
    [33, 14],
    [34, 14],
    [32, 15],
    [33, 15],
    [34, 15]
  ]) {
    setTile(map, x, y, TERRAIN.BERRY);
  }
  const world = createDemoWorld(map);
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );
  for (let tick = 0; tick < 2000; tick++) tickWorld(world);

  assert.equal(ownedBuildings(world, 0, "mill").length, 1, "вторая мельница не нужна");
  const warehouses = ownedBuildings(world, 0, "warehouse");
  assert.equal(warehouses.length, 1, "у далёких ягодников выгоднее склад");
  const farBerries = world.resourceNodes.filter((node) => {
    const type = node.resource || node.type;
    return (
      type === "food" &&
      node.source !== "farm" &&
      Math.max(Math.abs(node.tx - 40), Math.abs(node.ty - 40)) <= 40 &&
      node.tx >= 30 &&
      node.ty <= 20
    );
  });
  assert.ok(farBerries.length >= 3);
  assert.ok(
    farBerries.some((node) => minDistanceToNode(warehouses[0], node) <= 8),
    "склад должен быть рядом с далёкими ягодниками"
  );
});

test("без включённого пункта управляющий не строит хозяйственные постройки", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const before = world.buildings.filter((building) => building.owner === 0).length;
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoBalance: true })
  );
  assert.equal(player.helpers.manager.autoEconomy, false);
  for (let tick = 0; tick < 400; tick++) tickWorld(world);
  const after = world.buildings.filter((building) => building.owner === 0).length;
  assert.equal(after, before);
});
