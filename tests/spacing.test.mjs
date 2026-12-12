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

test("шахта ставится на одну рудную клетку", () => {
  const world = emptyWorld();
  addOre(world, 1, "gold", 40, 40);
  world.map.tiles[40 * world.map.width + 40] = TERRAIN.GOLD;

  assert.equal(canPlaceBuilding(world, "mine", 40, 40, 0), true);
  assert.equal(canPlaceBuilding(world, "house", 41, 40, 0), false);
});

test("нельзя строить ближе 16 клеток к чужой ратуше", () => {
  const world = emptyWorld();
  world.buildings.push({
    ...building("town", 40, 40, 3, 3, 99),
    owner: 1,
    team: 2
  });

  assert.equal(canPlaceBuilding(world, "house", 30, 40, 0), false);
  assert.equal(canPlaceBuilding(world, "house", 25, 40, 0), false);
  assert.equal(canPlaceBuilding(world, "house", 23, 40, 0), true);
});

test("на стартовой базе остаётся место под новый дом", () => {  const world = createDemoWorld(createMap(48, 48, 7));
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
