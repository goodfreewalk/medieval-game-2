import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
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

test("управляющий строит хозяйственные постройки рядом с ресурсами, но не военные", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  player.techs.farming = true;
  player.techs.mining = true;
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", { autoEconomy: true })
  );

  const kinds = ["lumberCamp", "mill", "warehouse", "farm", "mine"];
  for (let tick = 0; tick < 8000; tick++) {
    tickWorld(world);
    if (kinds.every((kind) => ownedBuildings(world, 0, kind).length > 0)) break;
  }
  for (const kind of kinds) {
    assert.ok(
      ownedBuildings(world, 0, kind).length >= 1,
      `управляющий должен построить ${kind}`
    );
  }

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

  const mill = ownedBuildings(world, 0, "mill")[0];
  const foodNodes = world.resourceNodes.filter(
    (node) =>
      (node.resource || node.type) === "food" &&
      node.source !== "farm" &&
      node.source !== "mine"
  );
  assert.ok(
    foodNodes.some((node) => minDistanceToNode(mill, node) <= 8),
    "мельница должна быть рядом с едой"
  );

  const warehouse = ownedBuildings(world, 0, "warehouse")[0];
  const mapNodes = world.resourceNodes.filter(
    (node) => node.source !== "farm" && node.source !== "mine"
  );
  assert.ok(
    mapNodes.some((node) => minDistanceToNode(warehouse, node) <= 8),
    "склад должен быть рядом с ресурсами"
  );

  const farm = ownedBuildings(world, 0, "farm")[0];
  const farmFoodNodes = world.resourceNodes.filter(
    (node) =>
      (node.resource || node.type) === "food" &&
      node.source !== "farm" &&
      node.source !== "mine"
  );
  assert.ok(
    farmFoodNodes.some((node) => minDistanceToNode(farm, node) <= 8),
    "ферма должна быть рядом с едой"
  );

  const mine = ownedBuildings(world, 0, "mine")[0];
  const mineNode = resourceAt(world, mine.tx, mine.ty);
  assert.ok(mineNode);
  assert.equal(mineNode.source, "mine");
  assert.ok(["gold", "iron", "stone"].includes(mineNode.type));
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
