import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  placeBuilding,
  canPlaceBuilding,
  issueBuild,
  issueGather,
  tickWorld,
  isBuildingComplete,
  resourceAt,
  setRally,
  getUnitWork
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
        if (canPlaceBuilding(world, kind, tx, ty, 0)) return { tx, ty };
      }
    }
  }
  return null;
}

test("крестьяне на ферме не скрываются, ходят по полю и собирают урожай", () => {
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
    .slice(0, 3);
  assert.ok(issueGather(world, villagers.map((unit) => unit.id), farmNode.id));

  let sawWalking = false;
  let sawHarvest = false;
  let sawHidden = false;
  for (let tick = 0; tick < 800; tick++) {
    tickWorld(world);
    for (const unit of villagers) {
      if (unit.hidden) sawHidden = true;
      if (unit.task?.type !== "gather" || unit.task.resourceId !== farmNode.id) continue;
      if (unit.path.length > 0) {
        sawWalking = true;
      } else if (unit.task.phase === "gathering") {
        const work = getUnitWork(world, unit);
        if (work?.action === "harvest") sawHarvest = true;
      }
    }
  }
  assert.equal(sawHidden, false, "крестьяне на ферме не должны скрываться");
  assert.ok(sawWalking, "крестьяне должны ходить по полю");
  assert.ok(sawHarvest, "на поле должна включаться анимация сбора урожая");
});

test("точка сбора только у зданий, производящих юнитов", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  const town = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  assert.ok(setRally(world, town.id, town.tx + 5, town.ty + 5));
  assert.deepEqual(town.rally, { x: town.tx + 5, y: town.ty + 5 });

  const addBuilding = (kind) => {
    const building = {
      id: world.nextBuildingId++,
      kind,
      owner: 0,
      team: 0,
      tx: town.tx + 10,
      ty: town.ty + 10,
      w: 1,
      h: 1,
      progress: 0,
      hp: 1,
      maxHp: 1,
      queue: [],
      rally: null
    };
    world.buildings.push(building);
    return building;
  };

  for (const kind of ["house", "warehouse", "market", "tower", "lumberCamp", "mill", "mine", "farm"]) {
    const building = addBuilding(kind);
    assert.equal(
      setRally(world, building.id, 5, 5),
      false,
      `${kind} не должен ставить точку сбора`
    );
    assert.equal(building.rally, null);
  }

  for (const kind of ["barracks", "stable"]) {
    const building = addBuilding(kind);
    assert.equal(setRally(world, building.id, 5, 5), true, `${kind} должен ставить точку сбора`);
    assert.deepEqual(building.rally, { x: 5, y: 5 });
  }
});
