import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  issueGather,
  issueBuild,
  placeBuilding,
  queueUnit,
  queueResearch,
  hasTech,
  tickWorld,
  getResources,
  getPopulation,
  getPopulationCap,
  isBuildingComplete,
  canPlaceBuilding,
  resourceAt,
  unitTile,
  worldChecksum
} from "../public/js/shared/world.js";

function villagers(world) {
  return world.units.filter((unit) => unit.team === 0 && unit.type === "villager");
}

function nearestNode(world, unit, type) {
  const tile = unitTile(unit);
  let best = null;
  let bestDistance = Infinity;

  for (const node of world.resourceNodes) {
    if (node.type !== type) continue;
    const distance = Math.abs(node.tx - tile.x) + Math.abs(node.ty - tile.y);
    if (distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }

  return best;
}

function findPlacement(world, kind, around) {
  for (let radius = 3; radius < 16; radius++) {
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

test("крестьянин собирает дерево и приносит его на базу", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const worker = villagers(world)[0];

  const candidates = world.resourceNodes
    .filter((node) => node.type === "wood")
    .sort((first, second) => {
      const tile = unitTile(worker);
      const firstDistance = Math.abs(first.tx - tile.x) + Math.abs(first.ty - tile.y);
      const secondDistance = Math.abs(second.tx - tile.x) + Math.abs(second.ty - tile.y);
      return firstDistance - secondDistance;
    });

  let issued = false;
  for (const node of candidates) {
    if (issueGather(world, [worker.id], node.id)) {
      issued = true;
      break;
    }
  }

  assert.ok(issued, "должен найтись доступный ягодник или лес рядом с базой");
  const before = getResources(world, 0).wood;

  for (let tick = 0; tick < 4000; tick++) tickWorld(world);

  assert.ok(
    getResources(world, 0).wood > before,
    `дерево должно вырасти: было ${before}, стало ${getResources(world, 0).wood}`
  );
});

test("дом строится и повышает лимит населения", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const town = world.buildings.find((building) => building.kind === "town" && building.team === 0);
  const spot = findPlacement(world, "house", town);
  assert.ok(spot, "рядом с ратушей должно найтись место под дом");

  const woodBefore = getResources(world, 0).wood;
  const house = placeBuilding(world, 0, "house", spot.tx, spot.ty);
  assert.ok(house);
  assert.equal(getResources(world, 0).wood, woodBefore - 30);

  const capBefore = getPopulationCap(world, 0);
  const builders = villagers(world).slice(0, 3).map((unit) => unit.id);
  assert.ok(issueBuild(world, builders, house.id));

  for (let tick = 0; tick < 4000; tick++) tickWorld(world);

  assert.ok(isBuildingComplete(house), `дом не достроен: ${house.progress}`);
  assert.equal(getPopulationCap(world, 0), capBefore + 5);
});

test("ратуша обучает крестьянина за еду", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const town = world.buildings.find((building) => building.kind === "town" && building.team === 0);

  const foodBefore = getResources(world, 0).food;
  const populationBefore = getPopulation(world, 0);

  assert.ok(queueUnit(world, town.id, "villager"));
  assert.equal(getResources(world, 0).food, foodBefore - 50);

  for (let tick = 0; tick < 400; tick++) tickWorld(world);

  assert.equal(getPopulation(world, 0), populationBefore + 1);
});

test("ферма после постройки даёт запас еды", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const town = world.buildings.find((building) => building.kind === "town" && building.team === 0);

  assert.ok(queueResearch(world, 0, "farming"));
  for (let tick = 0; tick < 420; tick++) tickWorld(world);
  assert.ok(hasTech(world, 0, "farming"));

  const spot = findPlacement(world, "farm", town);
  assert.ok(spot);

  const farm = placeBuilding(world, 0, "farm", spot.tx, spot.ty);
  assert.ok(farm);

  assert.ok(issueBuild(world, villagers(world).slice(0, 3).map((unit) => unit.id), farm.id));
  for (let tick = 0; tick < 4000; tick++) tickWorld(world);

  assert.ok(isBuildingComplete(farm));
  const foodNode = resourceAt(world, farm.tx, farm.ty);
  assert.ok(foodNode);
  assert.equal(foodNode.type, "food");
  assert.equal(foodNode.speedMultiplier, 1.5);
  assert.equal(foodNode.infinite, true);
  assert.ok(foodNode.amount > 0);
});

test("экономика детерминирована", () => {
  function run() {
    const map = createMap(48, 48, 9);
    const world = createDemoWorld(map);
    const town = world.buildings.find((building) => building.kind === "town" && building.team === 0);
    const workers = villagers(world);
    const node = nearestNode(world, workers[0], "wood");

    issueGather(world, [workers[0].id], node.id);
    const spot = findPlacement(world, "house", town);
    const house = placeBuilding(world, 0, "house", spot.tx, spot.ty);
    issueBuild(world, workers.slice(1, 4).map((unit) => unit.id), house.id);
    queueUnit(world, town.id, "villager");

    for (let tick = 0; tick < 2500; tick++) tickWorld(world);
    return worldChecksum(world);
  }

  assert.equal(run(), run());
});
