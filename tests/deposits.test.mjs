import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  queueResearch,
  hasTech,
  canPlaceBuilding,
  placeBuilding,
  issueBuild,
  issueGather,
  tickWorld,
  isBuildingComplete,
  isTileWalkable,
  resourceAt,
  SUB
} from "../public/js/shared/world.js";

function perimeter(world, deposit) {
  const tiles = [];
  for (let y = deposit.ty - 1; y <= deposit.ty + deposit.h; y++) {
    for (let x = deposit.tx - 1; x <= deposit.tx + deposit.w; x++) {
      if (
        x >= deposit.tx &&
        x < deposit.tx + deposit.w &&
        y >= deposit.ty &&
        y < deposit.ty + deposit.h
      ) {
        continue;
      }
      if (isTileWalkable(world, x, y)) tiles.push({ x, y });
    }
  }
  return tiles;
}

function placeUnit(unit, tile) {
  unit.x = tile.x * SUB + SUB / 2;
  unit.y = tile.y * SUB + SUB / 2;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moveCharge = 0;
  unit.task = null;
}

test("месторождение 2×2 открывает шахту только после технологии", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const deposit = world.deposits[0];
  const tiles = perimeter(world, deposit);

  assert.ok(deposit);
  assert.ok(tiles.length >= 3);
  assert.equal(canPlaceBuilding(world, "mine", deposit.tx, deposit.ty, 0), false);

  assert.ok(queueResearch(world, 0, "mining"));
  for (let tick = 0; tick < 420; tick++) tickWorld(world);
  assert.ok(hasTech(world, 0, "mining"));
  assert.equal(canPlaceBuilding(world, "mine", deposit.tx, deposit.ty, 0), true);

  const mine = placeBuilding(world, 0, "mine", deposit.tx, deposit.ty);
  assert.ok(mine);

  const builders = world.units
    .filter((unit) => unit.team === 0 && unit.type === "villager")
    .slice(0, 3)
    .map((unit, index) => {
      placeUnit(unit, tiles[index % tiles.length]);
      return unit.id;
    });

  assert.ok(issueBuild(world, builders, mine.id));
  for (let tick = 0; tick < 1200; tick++) tickWorld(world);

  assert.ok(isBuildingComplete(mine));
  const node = resourceAt(world, deposit.tx, deposit.ty);
  assert.ok(node);
  assert.equal(node.source, "mine");
  assert.equal(node.infinite, true);
  assert.equal(node.resource, deposit.type);
});

test("истощённое богатое месторождение остаётся, но замедляет добычу", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const node = world.resourceNodes.find((item) => item.tier === "rich");
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  const tiles = perimeter(world, { tx: node.tx, ty: node.ty, w: 1, h: 1 });

  placeUnit(worker, tiles[0]);
  node.amount = 1;
  assert.ok(issueGather(world, [worker.id], node.id));

  for (let tick = 0; tick < 500; tick++) tickWorld(world);

  const current = world.resourceNodes.find((item) => item.id === node.id);
  assert.ok(current, "богатое месторождение не должно исчезать");
  assert.equal(current.tier, "rich");
  assert.equal(current.depleted, true);
  assert.equal(current.infinite, true);
  assert.ok(current.speedMultiplier < 1);
});

test("рыбное место бесконечно и даёт еду", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const fish = world.resourceNodes.find((node) => node.type === "fish");
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  const tiles = perimeter(world, { tx: fish.tx, ty: fish.ty, w: 1, h: 1 });

  assert.ok(fish);
  assert.equal(fish.infinite, true);
  assert.equal(fish.resource, "food");
  assert.equal(fish.speedMultiplier, 0.5);
  assert.ok(tiles.length > 0);

  const berry = world.resourceNodes.find(
    (node) => node.type === "food" && node.tier === "normal"
  );
  assert.ok(berry);
  assert.equal(berry.speedMultiplier, 1);

  placeUnit(worker, tiles[0]);
  assert.ok(issueGather(world, [worker.id], fish.id));

  for (let tick = 0; tick < 300; tick++) tickWorld(world);

  const current = world.resourceNodes.find((node) => node.id === fish.id);
  assert.ok(current);
  assert.equal(current.infinite, true);
  assert.ok(worker.carry > 0);
});
