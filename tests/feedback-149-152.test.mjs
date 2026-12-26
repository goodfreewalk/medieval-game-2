import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import {
  createDemoWorld,
  issueGather,
  applyHelperCommand,
  organizerCounts,
  getUnitGatherType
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

function nodeType(node) {
  return node.resource || (node.type === "fish" ? "food" : node.type);
}

test("органайзер: +/− ручных крестьян забирает менее важных и возвращает управляющему", () => {
  const world = createDemoWorld(createMap(48, 48, 7));
  clearTasks(world);
  const villagers = world.units
    .filter((unit) => unit.owner === 0 && unit.type === "villager")
    .sort((first, second) => first.id - second.id);
  assert.ok(villagers.length >= 6);

  // Назначаем крестьян на ресурсы с разными приоритетами управляющего.
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", {
      priorities: { food: 2, wood: 1.8, gold: 1, stone: 0.3, iron: 0.25 }
    })
  );
  const assignment = ["food", "wood", "gold", "stone", "iron", "iron"];
  assignment.forEach((type, index) => {
    const node = world.resourceNodes.find(
      (item) => nodeType(item) === type && (item.infinite || item.amount > 0)
    );
    assert.ok(node, `нужен узел ${type}`);
    assert.ok(issueGather(world, [villagers[index].id], node.id));
  });
  assert.equal(organizerCounts(world, 0).manual, 0);

  // Первым забирается менее важный — один из двух крестьян на железе.
  assert.ok(
    applyHelperCommand(world, 0, "organizer", "manual", { delta: 1 })
  );
  let counts = organizerCounts(world, 0);
  assert.equal(counts.manual, 1);
  const firstManual = world.units.find(
    (unit) => unit.owner === 0 && unit.type === "villager" && unit.manual
  );
  assert.ok(firstManual);
  assert.ok(
    [villagers[4].id, villagers[5].id].includes(firstManual.id),
    "первым должен забраться крестьянин с менее важного железа"
  );
  assert.equal(firstManual.task, null);
  assert.equal(firstManual.hidden, false);

  // Ещё +4: остаётся только крестьянин на еде (самый важный ресурс).
  assert.ok(
    applyHelperCommand(world, 0, "organizer", "manual", { delta: 4 })
  );
  counts = organizerCounts(world, 0);
  assert.equal(counts.manual, 5);
  const remaining = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager" && !unit.manual
  );
  assert.equal(remaining.length, 1);
  assert.equal(getUnitGatherType(world, remaining[0]), "food");

  // −2: двое возвращаются управляющему и сразу получают работу.
  assert.ok(
    applyHelperCommand(world, 0, "organizer", "manual", { delta: -2 })
  );
  counts = organizerCounts(world, 0);
  assert.equal(counts.manual, 3);
  const released = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager" && !unit.manual
  );
  assert.equal(released.length, 3);
  assert.ok(released.every((unit) => unit.task?.type === "gather"));

  // −100: ограничивается нулём, все возвращаются управляющему.
  assert.ok(
    applyHelperCommand(world, 0, "organizer", "manual", { delta: -100 })
  );
  counts = organizerCounts(world, 0);
  assert.equal(counts.manual, 0);
  const allWorkers = world.units.filter(
    (unit) => unit.owner === 0 && unit.type === "villager"
  );
  assert.equal(allWorkers.length, villagers.length);
  assert.ok(allWorkers.every((unit) => !unit.manual && unit.task?.type === "gather"));
});
