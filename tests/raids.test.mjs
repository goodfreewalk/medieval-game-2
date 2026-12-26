import test from "node:test";
import assert from "node:assert/strict";
import { createPresetMap, getMapPreset } from "../public/js/shared/maps.js";
import {
  createDemoWorld,
  spawnUnit,
  tickWorld,
  placeBuilding,
  canPlaceBuilding,
  removeOwnUnit,
  isTileWalkable,
  unitTile,
  UNIT_DEFS,
  RAID_OWNER,
  RAID_TEAM,
  RAID_HUMAN_TEAM,
  RAID_FIRST_WAVE_TICK,
  RAID_WAVE_INTERVAL_TICK,
  RAID_WAVE_PLAN
} from "../public/js/shared/world.js";

function humanSeats(count) {
  return Array.from({ length: count }, (_, index) => ({
    id: index,
    team: 1,
    color: ["blue", "green"][index],
    name: `Игрок ${index + 1}`,
    bot: false
  }));
}

function raidsWorld(count = 1, resourceMultiplier = 1) {
  const map = createPresetMap("frontier");
  const world = createDemoWorld(map, {
    seats: humanSeats(count),
    raids: { playerCount: count }
  });
  if (resourceMultiplier !== 1) {
    for (const player of world.players) {
      if (player.id === RAID_OWNER) continue;
      for (const key of Object.keys(player.resources)) {
        player.resources[key] *= resourceMultiplier;
      }
    }
  }
  return world;
}

function raiderUnits(world) {
  return world.units.filter((unit) => unit.owner === RAID_OWNER);
}

function killRaiders(world) {
  for (const unit of [...raiderUnits(world)]) {
    removeOwnUnit(world, RAID_OWNER, unit.id);
  }
}

test("карта Приграничье подходит и для обычной игры на 4 игроков", () => {
  const preset = getMapPreset("frontier");
  assert.equal(preset.maxPlayers, 4);
  assert.equal(preset.width, 80);
  assert.equal(preset.height, 80);
  assert.equal(preset.spawns.length, 4);
  assert.ok(preset.raid?.solo);
  assert.equal(preset.raid?.coop?.length, 2);

  const map = createPresetMap("frontier");
  const seats = [0, 1, 2, 3].map((slot) => ({
    id: slot,
    team: slot < 2 ? 1 : 2,
    color: ["blue", "red", "green", "yellow"][slot],
    name: `Игрок ${slot + 1}`,
    bot: false
  }));
  const world = createDemoWorld(map, { seats });
  assert.equal(world.mode || "standard", "standard");
  assert.equal(world.raids || null, null);
  assert.equal(world.players.length, 4);
  assert.ok(!world.players.some((player) => player.raider));
  for (const seat of seats) {
    const spawn = preset.spawns[seat.id];
    const town = world.buildings.find(
      (building) => building.owner === seat.id && building.kind === "town"
    );
    assert.ok(town);
    assert.equal(town.tx, spawn.x - 3);
    assert.equal(town.ty, spawn.y - 3);
    assert.equal(world.players.find((player) => player.id === seat.id).age, 0);
  }

  // Центр подготовлен под «Набеги»: площадки проходимы, рядом есть лес и еда.
  for (const camp of [preset.raid.solo, ...preset.raid.coop]) {
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        assert.ok(
          isTileWalkable(world, camp.x + dx, camp.y + dy),
          `центр ${camp.x},${camp.y} должен быть проходим (${camp.x + dx},${camp.y + dy})`
        );
      }
    }
    let wood = 0;
    let food = 0;
    for (const node of world.resourceNodes) {
      const distance = Math.max(Math.abs(node.tx - camp.x), Math.abs(node.ty - camp.y));
      if (distance > 16) continue;
      const type = node.resource || (node.type === "fish" ? "food" : node.type);
      if (type === "wood") wood++;
      else if (type === "food") food++;
    }
    assert.ok(wood >= 15, `рядом с ${camp.x},${camp.y} должен быть лес: ${wood}`);
    assert.ok(food >= 10, `рядом с ${camp.x},${camp.y} должны быть ягодники: ${food}`);
  }
});

test("Набеги: старт в центре, изученные технологии, союзники и набегающие", () => {
  const map = createPresetMap("frontier");
  const solo = raidsWorld(1);
  assert.equal(solo.mode, "raids");
  const soloPlayer = solo.players.find((player) => player.id === 0);
  const soloTown = solo.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  assert.equal(soloPlayer.team, RAID_HUMAN_TEAM);
  assert.equal(soloPlayer.age, 1);
  assert.equal(soloPlayer.techs.castleAge, true);
  assert.equal(soloPlayer.techs.mining, true);
  assert.equal(soloPlayer.techs.farming, true);
  assert.equal(soloTown.tx, map.raid.solo.x - 3);
  assert.equal(soloTown.ty, map.raid.solo.y - 3);

  const raider = solo.players.find((player) => player.raider);
  assert.ok(raider);
  assert.equal(raider.id, RAID_OWNER);
  assert.equal(raider.team, RAID_TEAM);
  assert.equal(raider.color, "red");

  const coop = raidsWorld(2);
  const towns = [0, 1].map((slot) =>
    coop.buildings.find((building) => building.owner === slot && building.kind === "town")
  );
  for (let slot = 0; slot < 2; slot++) {
    const spawn = map.raid.coop[slot];
    assert.equal(towns[slot].tx, spawn.x - 3);
    assert.equal(towns[slot].ty, spawn.y - 3);
    assert.equal(coop.players.find((player) => player.id === slot).team, RAID_HUMAN_TEAM);
  }
  assert.equal(coop.raids.players, 2);
  assert.equal(coop.raids.coopScale, 1.5);
  assert.equal(coop.players.filter((player) => player.raider).length, 1);
});

test("расписание волн: 150 секунд, 1 → 2 соседние стороны, без противоположных", () => {
  const world = raidsWorld(1);
  const raids = world.raids;
  assert.equal(raids.totalWaves, 3);
  assert.deepEqual(
    raids.schedule.map((entry) => entry.tick),
    [
      RAID_FIRST_WAVE_TICK,
      RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK,
      RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK * 2
    ]
  );
  assert.equal(RAID_FIRST_WAVE_TICK, 3000);
  assert.equal(RAID_WAVE_INTERVAL_TICK, 3000);
  assert.equal(raids.schedule[0].sides.length, 1);
  assert.equal(raids.schedule[1].sides.length, 2);
  assert.equal(raids.schedule[2].sides.length, 2);
  const opposite = (a, b) =>
    (a === "north" && b === "south") ||
    (a === "south" && b === "north") ||
    (a === "east" && b === "west") ||
    (a === "west" && b === "east");
  for (const entry of raids.schedule.slice(1)) {
    assert.equal(opposite(entry.sides[0], entry.sides[1]), false);
  }
  assert.deepEqual(
    RAID_WAVE_PLAN.map((plan) => plan.sides),
    raids.schedule.map((entry) => entry.sides)
  );
});

test("волны выходят по таймеру, масштабируются в кооперативе и меняют направления", () => {
  const solo = raidsWorld(1);
  const town = solo.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  town.hp = 1_000_000;
  town.maxHp = 1_000_000;
  let spawnedAt = [];
  let lastCount = 0;
  const endTick = RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK * 2 + 2;
  for (let tick = 0; tick < endTick && !solo.result; tick++) {
    tickWorld(solo);
    const count = raiderUnits(solo).length;
    if (count > lastCount) {
      spawnedAt.push({ tick: solo.tick, wave: solo.raids.wave });
      lastCount = count;
    }
    if (solo.tick < RAID_FIRST_WAVE_TICK - 1) {
      assert.equal(count, 0);
    }
  }
  assert.equal(solo.raids.wave, 3);
  assert.equal(solo.raids.stats.raidersSpawned, 6 + 10 + 12);
  assert.equal(spawnedAt.length, 3);
  // Тик после вызова tickWorld увеличивается на 1, спавн происходит в момент тика волны.
  assert.deepEqual(
    spawnedAt.map((item) => item.tick - 1),
    [
      RAID_FIRST_WAVE_TICK,
      RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK,
      RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK * 2
    ]
  );

  const coop = raidsWorld(2);
  const coopTown = coop.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
  coopTown.hp = 1_000_000;
  coopTown.maxHp = 1_000_000;
  for (let tick = 0; tick < RAID_FIRST_WAVE_TICK + 1 && !coop.result; tick++) {
    tickWorld(coop);
  }
  assert.equal(coop.raids.wave, 1);
  assert.equal(coop.raids.stats.raidersSpawned, 9);
});

test("набегающие идут к ближайшей ратуше, атакуют врагов рядом и меняют цель", () => {
  const world = raidsWorld(2);
  const [town0, town1] = [0, 1].map((slot) =>
    world.buildings.find((building) => building.owner === slot && building.kind === "town")
  );
  for (const town of world.buildings) {
    if (town.kind === "town") {
      town.hp = 1_000_000;
      town.maxHp = 1_000_000;
    }
  }
  while (world.tick < RAID_FIRST_WAVE_TICK) tickWorld(world);
  tickWorld(world);
  const firstRaiders = raiderUnits(world);
  assert.equal(firstRaiders.length, 9);
  const northRaiders = firstRaiders.filter((unit) => unit.raidSide === "north");
  assert.ok(northRaiders.length >= 4);
  for (const unit of firstRaiders) {
    assert.equal(unit.task?.type, "attack");
    assert.equal(unit.task.targetKind, "building");
    const targetId = unit.task.targetId;
    assert.ok(targetId === town0.id || targetId === town1.id);
  }
  // Отряд с севера (x≈40) идёт к ближайшей центральной ратуше.
  const targetTowns = new Set(northRaiders.map((unit) => unit.task.targetId));
  assert.equal(targetTowns.size, 1);

  // Враг в радиусе агрессии переключает набегающего на бойца.
  const raider = firstRaiders[0];
  const rt = unitTile(raider);
  const defender = spawnUnit(world, "militia", 0, rt.x, rt.y + 1);
  for (let i = 0; i < 4; i++) tickWorld(world);
  const updated = world.units.find((unit) => unit.id === raider.id);
  assert.ok(updated);
  assert.equal(updated.task?.type, "attack");
  assert.equal(updated.task.targetKind, "unit");
  assert.equal(updated.task.targetId, defender.id);

  // Если цель-ратуша уничтожена, отряд переключается на следующую цель.
  const buildingBefore = world.buildings.filter(
    (building) => building.team === RAID_HUMAN_TEAM
  ).length;
  removeOwnUnit(world, RAID_OWNER, defender.id);
  const victimTown = town0;
  victimTown.hp = -1;
  // Наносим добивающий удар через урон существующего набегающего: проще убрать ратушу
  // как цель и проверить, что после потери цели отряд получает новую.
  const targetTownId = updated.task.targetId;
  const targetTown = world.buildings.find((building) => building.id === targetTownId);
  if (targetTown && targetTown.kind === "town") {
    targetTown.hp = -1;
    // Удаляем здание тем же путём, что и при разрушении: через атаку набегающего.
    // В тесте достаточно убрать его из мира и дать ИИ выбрать новую цель.
    const index = world.buildings.indexOf(targetTown);
    if (index >= 0) world.buildings.splice(index, 1);
  }
  for (let i = 0; i < 8; i++) tickWorld(world);
  const stillAlive = world.units.find((unit) => unit.id === raider.id) || raiderUnits(world)[0];
  assert.ok(stillAlive);
  if (!world.result) {
    assert.ok(
      world.buildings.some(
        (building) => building.id === stillAlive.task?.targetId
      ) || stillAlive.task?.targetKind === "unit",
      "после потери цели набегающий должен выбрать следующее здание или юнита"
    );
  }
  assert.ok(world.buildings.length <= buildingBefore);
});

test("башни в Набегах можно ставить близко (зазор 1 клетка), в обычной игре — нельзя", () => {
  const placeClosePair = (world) => {
    const town = world.buildings.find(
      (building) => building.owner === 0 && building.kind === "town"
    );
    for (let radius = 2; radius <= 12; radius++) {
      for (let dy = -radius; dy <= radius; dy++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          const tx = town.tx + 1 + dx;
          const ty = town.ty + 1 + dy;
          if (!canPlaceBuilding(world, "tower", tx, ty, 0)) continue;
          const tower = placeBuilding(world, 0, "tower", tx, ty);
          if (!tower) continue;
          // Вторая башня через одну свободную клетку (расстояние 2).
          for (const [ox, oy] of [[2, 0], [0, 2], [-2, 0], [0, -2]]) {
            if (canPlaceBuilding(world, "tower", tx + ox, ty + oy, 0)) {
              return { first: tower, second: { x: tx + ox, y: ty + oy } };
            }
          }
          world.buildings.splice(world.buildings.indexOf(tower), 1);
          for (let y = ty; y < ty + 1; y++) {
            for (let x = tx; x < tx + 1; x++) {
              world.blocked[y * world.map.width + x] = 0;
            }
          }
        }
      }
    }
    return null;
  };

  const raidWorld = raidsWorld(1);
  raidWorld.players[0].resources = { food: 999, wood: 999, gold: 999, stone: 999, iron: 999 };
  const raidPair = placeClosePair(raidWorld);
  assert.ok(raidPair, "в Набегах должна найтись пара башен с зазором 1 клетка");
  const raidSecond = placeBuilding(
    raidWorld,
    0,
    "tower",
    raidPair.second.x,
    raidPair.second.y
  );
  assert.ok(raidSecond, "вторая башня рядом должна ставиться в Набегах");

  const normalMap = createPresetMap("frontier");
  const normalWorld = createDemoWorld(normalMap, { seats: humanSeats(2) });
  normalWorld.players[0].age = 1;
  normalWorld.players[0].techs.castleAge = true;
  normalWorld.players[0].resources = { food: 999, wood: 999, gold: 999, stone: 999, iron: 999 };
  const normalPair = placeClosePair(normalWorld);
  assert.equal(
    normalPair,
    null,
    "в обычной игре башни ближе 8 клеток друг к другу ставить нельзя"
  );
});

test("бонусы за волны, статистика и победа после третьей волны", () => {
  const world = raidsWorld(2, 2);
  const startFood = world.players.filter((player) => player.id !== RAID_OWNER).map((player) => player.resources.food);
  // Держим ратуши неуязвимыми, чтобы проверить именно таймеры, бонусы и победу.
  for (const building of world.buildings) {
    if (building.kind === "town") {
      building.hp = 1_000_000;
      building.maxHp = 1_000_000;
    }
  }
  while (world.tick <= RAID_FIRST_WAVE_TICK) tickWorld(world);
  assert.equal(world.raids.wave, 1);
  assert.equal(raiderUnits(world).length, 9);
  assert.equal(world.raids.stats.raidersAlive, 9);
  assert.equal(world.result, null);
  killRaiders(world);
  tickWorld(world);
  assert.equal(world.raids.stats.wavesCleared, 1);
  assert.equal(world.raids.bonusEvents.length, 1);
  assert.equal(world.raids.bonusEvents[0].wave, 1);
  assert.equal(world.raids.bonusEvents[0].granted, true);
  assert.deepEqual(world.raids.bonusEvents[0].resources, {
    food: 520,
    wood: 390,
    gold: 260,
    stone: 130,
    iron: 65
  });

  while (world.tick <= RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK) tickWorld(world);
  assert.equal(world.raids.wave, 2);
  assert.ok(raiderUnits(world).length > 0);
  killRaiders(world);
  tickWorld(world);
  assert.equal(world.raids.stats.wavesCleared, 2);
  assert.deepEqual(world.raids.bonusEvents.map((event) => event.wave), [1, 2]);
  assert.deepEqual(world.raids.bonusEvents[1].resources, {
    food: 650,
    wood: 520,
    gold: 390,
    stone: 195,
    iron: 65
  });
  assert.equal(world.result, null, "до третьей волны победа не наступает");

  while (world.tick <= RAID_FIRST_WAVE_TICK + RAID_WAVE_INTERVAL_TICK * 2) tickWorld(world);
  assert.equal(world.raids.wave, 3);
  assert.ok(raiderUnits(world).length > 0);
  killRaiders(world);
  tickWorld(world);
  assert.equal(world.result?.winner, RAID_HUMAN_TEAM);
  assert.equal(world.result?.reason, "result.raidsCleared");
  assert.equal(world.raids.stats.wavesCleared, 3);
  assert.equal(world.raids.stats.raidersAlive, 0);
  assert.equal(world.raids.stats.raidersKilled, world.raids.stats.raidersSpawned);

  const bonusFood = world.raids.bonusEvents.reduce(
    (sum, event) => sum + event.resources.food,
    0
  );
  const players = world.players.filter((player) => player.id !== RAID_OWNER);
  players.forEach((player, index) => {
    assert.equal(player.resources.food, startFood[index] + bonusFood);
  });
  assert.ok(world.raids.stats.playerArmyPeak >= 2);
  assert.ok(world.raids.stats.raidersSpawned === 42);
});

test("в Набегах поражение при потере ратуши, победа только после всех волн", () => {
  const world = raidsWorld(1);
  for (let tick = 0; tick < 10000 && !world.result; tick++) tickWorld(world);
  assert.ok(world.result);
  assert.equal(world.result.winner, RAID_TEAM);
  assert.equal(world.result.reason, "result.raidsLost");
  assert.ok(world.raids.stats.raidersSpawned > 0);
  assert.ok(world.raids.stats.playerLosses >= 0);
});
