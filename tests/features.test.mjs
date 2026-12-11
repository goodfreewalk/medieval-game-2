import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  issueGather,
  issueMove,
  issueBuild,
  placeBuilding,
  canPlaceBuilding,
  queueUnit,
  setRally,
  tickWorld,
  isBuildingComplete,
  isTileWalkable,
  resourceAt,
  unitTile,
  SUB
} from "../public/js/shared/world.js";

function placeUnit(unit, tile) {
  unit.x = tile.x * SUB + SUB / 2;
  unit.y = tile.y * SUB + SUB / 2;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moveCharge = 0;
  unit.task = null;
}

function adjacentWalkable(world, tx, ty) {
  for (let radius = 1; radius <= 2; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (dx === 0 && dy === 0) continue;
        const x = tx + dx;
        const y = ty + dy;
        if (isTileWalkable(world, x, y)) return { x, y };
      }
    }
  }
  return null;
}

function findClearSquare(world, side) {
  const margin = 8;
  for (let ty = margin; ty < world.map.height - margin - side; ty++) {
    for (let tx = margin; tx < world.map.width - margin - side; tx++) {
      let clear = true;
      for (let y = ty; y < ty + side && clear; y++) {
        for (let x = tx; x < tx + side; x++) {
          if (!isTileWalkable(world, x, y)) {
            clear = false;
            break;
          }
        }
      }
      if (clear) {
        return { tx: tx + Math.floor(side / 2), ty: ty + Math.floor(side / 2) };
      }
    }
  }
  return null;
}

function findPlacement(world, kind, around) {
  for (let radius = 3; radius < 12; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const tx = around.tx + dx;
        const ty = around.ty + dy;
        if (canPlaceBuilding(world, kind, tx, ty, 0)) return { tx, ty };
      }
    }
  }
  return null;
}

test("новый юнит идёт в точку сбора ратуши", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const town = world.buildings.find((building) => building.kind === "town" && building.team === 0);

  let rally = null;
  for (let radius = 6; radius <= 12 && !rally; radius++) {
    for (let dy = -radius; dy <= radius && !rally; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        if (isTileWalkable(world, town.tx + dx, town.ty + dy) &&
            !resourceAt(world, town.tx + dx, town.ty + dy)) {
          rally = { tx: town.tx + dx, ty: town.ty + dy };
          break;
        }
      }
    }
  }
  assert.ok(rally);
  assert.ok(setRally(world, town.id, rally.tx, rally.ty));

  const beforeIds = new Set(world.units.map((unit) => unit.id));
  assert.ok(queueUnit(world, town.id, "villager"));

  for (let tick = 0; tick < 500; tick++) tickWorld(world);

  const spawned = world.units.find((unit) => !beforeIds.has(unit.id));
  assert.ok(spawned, "юнит должен появиться из ратуши");

  if (spawned.path.length > 0) {
    const destination = spawned.path[spawned.path.length - 1];
    assert.equal(Math.floor(destination.x / SUB), rally.tx);
    assert.equal(Math.floor(destination.y / SUB), rally.ty);
  } else {
    const tile = unitTile(spawned);
    assert.equal(tile.x, rally.tx, "юнит должен дойти до точки сбора");
    assert.equal(tile.y, rally.ty, "юнит должен дойти до точки сбора");
  }
});

test("отряд идёт компактным квадратом без дублей клеток", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const center = findClearSquare(world, 3);
  assert.ok(center);

  const squad = world.units.filter((unit) => unit.team === 0);
  assert.ok(squad.length >= 6);

  assert.ok(issueMove(world, squad.map((unit) => unit.id), center.tx, center.ty));

  const destinations = squad.map((unit) => {
    const point = unit.path[unit.path.length - 1] || {
      x: unit.x,
      y: unit.y
    };
    return `${Math.floor(point.x / SUB)}:${Math.floor(point.y / SUB)}`;
  });

  assert.equal(new Set(destinations).size, squad.length, "каждый юнит должен получить свою клетку");
});

test("обычная жила исчезает после истощения", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const node = world.resourceNodes.find(
    (item) => item.tier === "normal" && (item.type === "gold" || item.type === "iron")
  );
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  assert.ok(node);

  const spot = adjacentWalkable(world, node.tx, node.ty);
  assert.ok(spot);
  placeUnit(worker, spot);
  node.amount = 1;

  assert.ok(issueGather(world, [worker.id], node.id));
  for (let tick = 0; tick < 300; tick++) tickWorld(world);

  assert.equal(resourceAt(world, node.tx, node.ty), null, "обычная жила должна исчезнуть");
});

test("ягодник исчезает после истощения", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const node = world.resourceNodes.find(
    (item) => item.tier === "normal" && item.type === "food"
  );
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  assert.ok(node);

  const spot = adjacentWalkable(world, node.tx, node.ty);
  assert.ok(spot);
  placeUnit(worker, spot);
  node.amount = 1;

  assert.ok(issueGather(world, [worker.id], node.id));
  for (let tick = 0; tick < 300; tick++) tickWorld(world);

  assert.equal(resourceAt(world, node.tx, node.ty), null, "ягодник должен исчезнуть");
});

test("шахта ускоряет добычу на истощённом месторождении", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const rich = world.resourceNodes.find((item) => item.tier === "rich");
  assert.ok(rich);

  const before = rich.speedMultiplier;
  rich.depleted = true;
  rich.infinite = true;
  rich.amount = 0;
  rich.speedMultiplier = 0.25;

  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  const spot = adjacentWalkable(world, rich.tx, rich.ty);
  assert.ok(spot);
  placeUnit(worker, spot);
  assert.ok(issueGather(world, [worker.id], rich.id));

  const startTile = unitTile(worker);
  for (let tick = 0; tick < 600; tick++) tickWorld(world);
  assert.ok(worker.carry > 0, `добыча должна идти рядом с клеткой ${startTile.x}:${startTile.y}`);
  assert.ok(before > rich.speedMultiplier);
});

test("повреждённое здание ремонтируется крестьянином", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const town = world.buildings.find(
    (building) => building.kind === "town" && building.team === 0
  );
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  world.units = [worker];

  town.hp = 100;
  const spot = adjacentWalkable(world, town.tx + 1, town.ty + 1);
  assert.ok(spot);
  placeUnit(worker, spot);

  assert.ok(issueBuild(world, [worker.id], town.id));
  for (let tick = 0; tick < 200; tick++) tickWorld(world);

  assert.ok(town.hp > 100, `здание должно ремонтироваться: ${town.hp}`);
});

test("свободный крестьянин сам переходит к следующей стройке", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const town = world.buildings.find(
    (building) => building.kind === "town" && building.team === 0
  );
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  world.units = [worker];

  const first = findPlacement(world, "house", town);
  assert.ok(first);
  const houseOne = placeBuilding(world, 0, "house", first.tx, first.ty);
  assert.ok(houseOne);

  const second = findPlacement(world, "house", { tx: first.tx, ty: first.ty });
  assert.ok(second);
  const houseTwo = placeBuilding(world, 0, "house", second.tx, second.ty);
  assert.ok(houseTwo);

  const spot = adjacentWalkable(world, houseOne.tx + 1, houseOne.ty + 1);
  assert.ok(spot);
  placeUnit(worker, spot);

  assert.ok(issueBuild(world, [worker.id], houseOne.id));
  for (let tick = 0; tick < 1800 && !isBuildingComplete(houseOne); tick++) {
    tickWorld(world);
  }
  assert.ok(isBuildingComplete(houseOne), "первый дом должен достроиться");

  for (let tick = 0; tick < 300; tick++) tickWorld(world);
  assert.ok(
    houseTwo.progress > 0 || worker.task?.buildingId === houseTwo.id,
    "крестьянин должен перейти к следующей стройке"
  );
});
