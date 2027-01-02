import test from "node:test";
import assert from "node:assert/strict";
import { MAP_PRESETS, createPresetMap } from "../public/js/shared/maps.js";
import {
  createDemoWorld,
  getResources,
  getPopulation,
  transferResources,
  canCommandUnit,
  tickWorld
} from "../public/js/shared/world.js";

function hexSeats() {
  return [0, 1, 2, 3, 4, 5].map((slot) => ({
    id: slot,
    team: slot < 3 ? 1 : 2,
    color: ["blue", "red", "green", "yellow", "purple", "orange"][slot],
    name: `Игрок ${slot + 1}`,
    bot: slot === 1,
    difficulty: "hard"
  }));
}

test("карты рассчитаны на 2, 4 и 6 мест", () => {
  assert.deepEqual(
    MAP_PRESETS.map((preset) => preset.maxPlayers),
    [2, 4, 4, 6]
  );
  assert.equal(createPresetMap("duel").spawns.length, 2);
  assert.equal(createPresetMap("quad").spawns.length, 4);
  assert.equal(createPresetMap("frontier").spawns.length, 4);
  assert.equal(createPresetMap("hex").spawns.length, 6);
});

test("шесть мест получают отдельные базы, армии и экономику", () => {
  const map = createPresetMap("hex");
  const world = createDemoWorld(map, { seats: hexSeats() });

  assert.equal(world.players.length, 6);
  assert.equal(world.ai.length, 1);
  assert.equal(world.ai[0].owner, 1);
  assert.equal(world.ai[0].difficulty, "hard");

  for (const player of world.players) {
    assert.equal(getPopulation(world, player.id), 8);
    assert.equal(
      world.buildings.filter((building) => building.owner === player.id).length,
      3
    );
    assert.ok(getResources(world, player.id).food > 0);
  }

  const first = world.players[0];
  const second = world.players[1];
  first.resources.food = 111;
  assert.notEqual(second.resources.food, 111, "экономика мест не должна быть общей");
});

test("ресурсы передаются только союзнику и переводятся целиком", () => {
  const world = createDemoWorld(createPresetMap("hex"), { seats: hexSeats() });
  const ally = world.players[1];
  const enemy = world.players[4];

  const beforeAlly = ally.resources.food;
  const beforeOwn = world.players[0].resources.food;

  assert.equal(
    transferResources(world, 0, 1, { food: 100, wood: 50 }),
    true
  );
  assert.equal(ally.resources.food, beforeAlly + 100);
  assert.equal(world.players[0].resources.food, beforeOwn - 100);

  const beforeEnemy = enemy.resources.food;
  assert.equal(transferResources(world, 0, 4, { food: 100 }), false);
  assert.equal(enemy.resources.food, beforeEnemy);
  assert.equal(
    transferResources(world, 0, 1, { food: 999999 }),
    false,
    "нельзя передать больше, чем есть"
  );
});

test("союзные войска не управляются другим игроком", () => {
  const world = createDemoWorld(createPresetMap("hex"), { seats: hexSeats() });
  const ownerUnit = world.units.find((unit) => unit.owner === 0);
  const allyUnit = world.units.find((unit) => unit.owner === 1);
  const enemyUnit = world.units.find((unit) => unit.owner === 4);

  assert.equal(canCommandUnit(world, 0, ownerUnit), true);
  assert.equal(canCommandUnit(world, 1, ownerUnit), false, "союзник не управляет чужими войсками");
  assert.equal(canCommandUnit(world, 2, ownerUnit), false, "союзник не управляет чужими войсками");
  assert.equal(canCommandUnit(world, 4, ownerUnit), false, "враг не управляет");
  assert.equal(canCommandUnit(world, 1, allyUnit), true, "владелец управляет своим юнитом");
  assert.equal(canCommandUnit(world, 0, allyUnit), false);
  assert.equal(canCommandUnit(world, 0, enemyUnit), false);
});

test("победа присуждается последней команде с ратушей", () => {
  const world = createDemoWorld(createPresetMap("hex"), { seats: hexSeats() });
  world.buildings = world.buildings.filter(
    (building) => !(building.team === 2 && building.kind === "town")
  );

  tickWorld(world);
  assert.equal(world.result?.winner, 1);
});
