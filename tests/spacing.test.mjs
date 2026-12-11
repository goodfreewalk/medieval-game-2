import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createEmptyWorld,
  createDemoWorld,
  canPlaceBuilding
} from "../public/js/shared/world.js";

function building(kind, tx, ty, w, h, id) {
  return {
    id,
    kind,
    owner: 0,
    team: 1,
    tx,
    ty,
    w,
    h,
    progress: 10000,
    hp: 100,
    maxHp: 100,
    queue: [],
    rally: null
  };
}

function emptyWorld() {
  const map = createMap(48, 48, 7);
  map.tiles.fill(TERRAIN.GRASS);
  const world = createEmptyWorld(map);
  world.players.push({
    id: 0,
    team: 1,
    color: "blue",
    resources: { food: 1000, wood: 1000, gold: 1000, stone: 1000, iron: 1000 },
    techs: { mining: true, farming: true },
    research: null,
    allowAllyControl: false
  });
  return world;
}

function addOre(world, id, type, tx, ty) {
  const node = {
    id,
    type,
    tx,
    ty,
    amount: 100,
    maxAmount: 100,
    source: "map",
    tier: "normal",
    depositId: null,
    infinite: false,
    depleted: false,
    speedMultiplier: 1,
    resource: type
  };
  world.resourceNodes.push(node);
  world.resourceByTile.set(ty * world.map.width + tx, node);
}

test("дом не ставится ближе двух пустых клеток к ратуше", () => {
  const world = emptyWorld();
  world.buildings.push(building("town", 5, 5, 3, 3, 1));

  assert.equal(canPlaceBuilding(world, "house", 9, 5, 0), false);
  assert.equal(canPlaceBuilding(world, "house", 10, 5, 0), true);
});

test("дом не ставится вплотную к другому зданию", () => {
  const world = emptyWorld();
  world.buildings.push(building("house", 20, 20, 2, 2, 1));

  assert.equal(canPlaceBuilding(world, "house", 22, 20, 0), false);
  assert.equal(canPlaceBuilding(world, "house", 23, 20, 0), true);
});

test("дом не ставится вплотную к золоту, железу и камню", () => {
  const world = emptyWorld();
  addOre(world, 1, "gold", 30, 30);

  assert.equal(canPlaceBuilding(world, "house", 31, 30, 0), false);
  assert.equal(canPlaceBuilding(world, "house", 32, 30, 0), true);
});

test("шахта ставится на месторождение без отступа от его клеток", () => {
  const world = emptyWorld();
  world.deposits.push({
    id: 1,
    type: "gold",
    tx: 40,
    ty: 40,
    w: 2,
    h: 2,
    mineBuildingId: null
  });
  for (let y = 40; y < 42; y++) {
    for (let x = 40; x < 42; x++) {
      world.map.tiles[y * world.map.width + x] = TERRAIN.GOLD;
      addOre(world, 10 + y * 2 + x, "gold", x, y);
    }
  }

  assert.equal(canPlaceBuilding(world, "mine", 40, 40, 0), true);
  assert.equal(canPlaceBuilding(world, "house", 42, 40, 0), false);
});

test("на стартовой базе остаётся место под новый дом", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const town = world.buildings.find(
    (building) => building.kind === "town" && building.team === 0
  );

  let found = false;
  for (let radius = 4; radius < 14 && !found; radius++) {
    for (let dy = -radius; dy <= radius && !found; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        if (canPlaceBuilding(world, "house", town.tx + dx, town.ty + dy, 0)) {
          found = true;
          break;
        }
      }
    }
  }

  assert.ok(found, "рядом с базой должно найтись место под дом");
});
