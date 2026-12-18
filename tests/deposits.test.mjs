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
  SUB,
  removePlayerAssets
} from "../public/js/shared/world.js";
import { TERRAIN } from "../public/js/shared/constants.js";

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

test("шахта ставится на рудную клетку только после технологии", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const ore = world.resourceNodes.find(
    (item) =>
      item.tier === "normal" &&
      (item.type === "gold" || item.type === "iron" || item.type === "stone")
  );
  const tiles = perimeter(world, { tx: ore.tx, ty: ore.ty, w: 1, h: 1 });

  assert.ok(ore);
  assert.ok(tiles.length > 0);
  assert.equal(canPlaceBuilding(world, "mine", ore.tx, ore.ty, 0), false);

  assert.ok(queueResearch(world, 0, "mining"));
  for (let tick = 0; tick < 420; tick++) tickWorld(world);
  assert.ok(hasTech(world, 0, "mining"));
  assert.equal(canPlaceBuilding(world, "mine", ore.tx, ore.ty, 0), true);

  const mine = placeBuilding(world, 0, "mine", ore.tx, ore.ty);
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
  const node = resourceAt(world, ore.tx, ore.ty);
  assert.ok(node);
  assert.equal(node.source, "mine");
  assert.equal(node.resource, ore.type);
  assert.equal(node.infinite, true);
  assert.equal(node.speedMultiplier, 1.5);
});

test("шахта бесконечна с бонусом, крестьянин скрывается внутри", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const ore = world.resourceNodes.find(
    (item) =>
      item.tier === "normal" &&
      (item.type === "gold" || item.type === "iron" || item.type === "stone")
  );
  const worker = world.units.find((unit) => unit.team === 0 && unit.type === "villager");
  const tiles = perimeter(world, { tx: ore.tx, ty: ore.ty, w: 1, h: 1 });

  world.players[0].techs.mining = true;
  const mine = placeBuilding(world, 0, "mine", ore.tx, ore.ty);
  assert.ok(mine);
  const mineNode = resourceAt(world, ore.tx, ore.ty);

  placeUnit(worker, tiles[0]);
  assert.ok(issueGather(world, [worker.id], mineNode.id));

  let sawHidden = false;
  let sawCarry = false;
  for (let tick = 0; tick < 500; tick++) {
    tickWorld(world);
    if (worker.hidden) sawHidden = true;
    if (worker.carry > 0) sawCarry = true;
  }

  const current = world.resourceNodes.find((item) => item.id === mineNode.id);
  assert.ok(current, "клетка под шахтой должна остаться");
  assert.equal(current.source, "mine");
  assert.equal(current.infinite, true);
  assert.equal(current.depleted, false);
  assert.equal(current.speedMultiplier, 1.5);
  assert.ok(sawHidden, "крестьянин должен скрываться внутри шахты");
  assert.ok(sawCarry, "крестьянин должен набирать ресурс");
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

test("разрушение шахты до истощения возвращает оставшуюся руду", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const ore = world.resourceNodes.find(
    (item) =>
      item.tier === "normal" &&
      (item.type === "gold" || item.type === "iron" || item.type === "stone")
  );

  world.players[0].techs.mining = true;
  const mine = placeBuilding(world, 0, "mine", ore.tx, ore.ty);
  assert.ok(mine);
  const mineNode = resourceAt(world, ore.tx, ore.ty);
  assert.ok(mineNode);

  removePlayerAssets(world, 0);

  const restored = resourceAt(world, ore.tx, ore.ty);
  assert.ok(restored);
  assert.equal(restored.type, ore.type);
  assert.equal(restored.amount, ore.amount);
  assert.equal(restored.source, "map");
  assert.equal(restored.tier, "normal");
});

test("разрушение истощённой шахты убирает клетку руды", () => {
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  const ore = world.resourceNodes.find(
    (item) =>
      item.tier === "normal" &&
      (item.type === "gold" || item.type === "iron" || item.type === "stone")
  );

  world.players[0].techs.mining = true;
  assert.ok(placeBuilding(world, 0, "mine", ore.tx, ore.ty));
  const mineNode = resourceAt(world, ore.tx, ore.ty);
  mineNode.infinite = true;
  mineNode.depleted = true;

  removePlayerAssets(world, 0);

  const restored = resourceAt(world, ore.tx, ore.ty);
  assert.ok(restored);
  assert.equal(restored.type, ore.type);
  assert.equal(restored.source, "map");
  assert.equal(restored.infinite, false);
});
