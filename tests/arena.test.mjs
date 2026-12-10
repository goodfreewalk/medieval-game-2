import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  prepareArena,
  getPopulation,
  getPopulationCap,
  getResources
} from "../public/js/shared/world.js";

test("арена для онлайна симметрична", () => {
  const world = prepareArena(createDemoWorld(createMap(48, 48, 7)));

  assert.equal(getPopulation(world, 0), 8);
  assert.equal(getPopulation(world, 1), 8);
  assert.equal(getPopulationCap(world, 0), 15);
  assert.equal(getPopulationCap(world, 1), 15);
  assert.deepEqual(getResources(world, 0), getResources(world, 1));
  assert.equal(world.buildings.filter((building) => building.team === 0).length, 3);
  assert.equal(world.buildings.filter((building) => building.team === 1).length, 3);
  assert.equal(world.ai, null);
});
