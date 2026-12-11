import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  queueUnit,
  cancelQueueUnit,
  BUILD_PROGRESS_MAX
} from "../public/js/shared/world.js";

function prepare() {
  const world = createDemoWorld(createMap(48, 48, 7));
  world.units = [];
  world.players[0].resources.food = 10000;
  world.players[0].resources.wood = 10000;
  const barracks = world.buildings.find(
    (building) => building.kind === "barracks" && building.team === 0
  );
  for (let index = 0; index < 4; index++) {
    world.buildings.push({
      id: 100 + index,
      kind: "house",
      owner: 0,
      team: 1,
      tx: 20 + index * 3,
      ty: 20,
      w: 2,
      h: 2,
      progress: BUILD_PROGRESS_MAX,
      hp: 600,
      maxHp: 600,
      queue: [],
      rally: null
    });
  }
  return { world, barracks };
}

test("в очереди можно держать до 9 юнитов каждого вида", () => {
  const { world, barracks } = prepare();

  for (let index = 0; index < 9; index++) {
    assert.ok(queueUnit(world, barracks.id, "militia"));
  }
  assert.equal(queueUnit(world, barracks.id, "militia"), false);

  for (let index = 0; index < 9; index++) {
    assert.ok(queueUnit(world, barracks.id, "archer"));
  }
  assert.equal(queueUnit(world, barracks.id, "archer"), false);
  assert.equal(barracks.queue.filter((item) => item.type === "militia").length, 9);
  assert.equal(barracks.queue.filter((item) => item.type === "archer").length, 9);
});

test("отмена убирает последнего юнита вида и возвращает стоимость", () => {
  const { world, barracks } = prepare();
  const foodBefore = world.players[0].resources.food;

  assert.ok(queueUnit(world, barracks.id, "militia"));
  assert.ok(queueUnit(world, barracks.id, "militia"));
  assert.ok(queueUnit(world, barracks.id, "archer"));
  barracks.queue[0].remaining = 123;

  assert.ok(cancelQueueUnit(world, barracks.id, "militia"));
  assert.equal(barracks.queue.length, 2);
  assert.deepEqual(
    barracks.queue.map((item) => item.type),
    ["militia", "archer"]
  );
  assert.equal(barracks.queue[0].remaining, 123);
  assert.equal(world.players[0].resources.food, foodBefore - 100);
});

test("текущего юнита можно отменить, если он последний этого вида", () => {
  const { world, barracks } = prepare();
  assert.ok(queueUnit(world, barracks.id, "militia"));
  barracks.queue[0].remaining = 200;

  assert.ok(cancelQueueUnit(world, barracks.id, "militia"));
  assert.equal(barracks.queue.length, 0);
});
