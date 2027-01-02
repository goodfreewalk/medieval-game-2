import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  placeBuilding,
  tickWorld,
  isTileWalkable,
  canPlaceBuilding,
  issueMove,
  issueBuild,
  issueDefend,
  applyHelperCommand,
  warlordCounts,
  warlordSetManualCount,
  getPopulation,
  getPopulationCap,
  SUB,
  UNIT_DEFS
} from "../public/js/shared/world.js";

function blankGrassWorld(seed = 7) {
  const map = createMap(48, 48, seed);
  map.tiles.fill(TERRAIN.GRASS);
  map.fishSites = [];
  map.ponds = [];
  const world = createDemoWorld(map);
  world.ai = null;
  world.units = [];
  return { map, world };
}

function ownTown(world) {
  return world.buildings.find(
    (building) => building.owner === 0 && building.kind === "town"
  );
}

function walkableNear(world, cx, cy, radius = 6) {
  const tiles = [];
  for (let r = 0; r <= radius; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) continue;
        if (!isTileWalkable(world, x, y)) continue;
        if (world.buildings.some((b) => x >= b.tx && x < b.tx + b.w && y >= b.ty && y < b.ty + b.h)) {
          continue;
        }
        tiles.push({ x, y });
      }
    }
  }
  return tiles;
}

test("m73: крестьянин убегает только если враг в пределах 6 клеток, иначе работает", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const player = world.players[0];
  player.resources = { food: 900, wood: 900, gold: 500, stone: 500, iron: 300 };
  // Дом вдали от ратуши и крестьянин на стройке.
  let house = null;
  for (let y = 2; y < 20 && !house; y++) {
    for (let x = 2; x < 20; x++) {
      if (!canPlaceBuilding(world, "house", x, y, 0)) continue;
      house = placeBuilding(world, 0, "house", x, y);
      break;
    }
  }
  assert.ok(house);
  const spot = walkableNear(world, house.tx - 2, house.ty - 2, 3)[0];
  const worker = spawnUnit(world, "villager", 0, spot.x, spot.y);
  assert.ok(issueBuild(world, [worker.id], house.id));
  assert.equal(worker.task?.type, "build");

  // Враг далеко (больше 6 клеток) — крестьянин продолжает работать.
  const farEnemy = spawnUnit(world, "militia", 1, spot.x + 10, spot.y);
  farEnemy.cooldown = 99999;
  farEnemy.task = null;
  world.tick = 0;
  tickWorld(world);
  assert.ok(!worker.defenseMode, "враг далеко — тревоги нет");
  assert.equal(worker.task?.type, "build", "крестьянин работает как обычно");

  // Враг подошёл в пределы 6 клеток — тревога срабатывает.
  const near = walkableNear(world, spot.x, spot.y, 4).find(
    (tile) =>
      Math.max(Math.abs(tile.x - spot.x), Math.abs(tile.y - spot.y)) >= 2 &&
      Math.max(Math.abs(tile.x - spot.x), Math.abs(tile.y - spot.y)) <= 4
  );
  assert.ok(near);
  farEnemy.x = near.x * SUB + SUB / 2;
  farEnemy.y = near.y * SUB + SUB / 2;
  tickWorld(world);
  assert.ok(worker.defenseMode, "враг рядом — крестьянин реагирует");
});

test("m73: управляющий строит дома по линиям/сетке (улицы)", () => {
  const { world } = blankGrassWorld();
  const player = world.players[0];
  player.resources = { food: 9999, wood: 9999, gold: 9999, stone: 9999, iron: 9999 };
  const town = ownTown(world);
  // Создаём большую потребность в домах: много населения и очередей найма.
  const barracks = world.buildings.find(
    (building) => building.owner === 0 && building.kind === "barracks"
  );
  assert.ok(barracks);
  for (let index = 0; index < 9; index++) {
    barracks.queue.push({ type: "archer", remaining: 360 });
  }
  for (let index = 0; index < 9; index++) {
    town.queue.push({ type: "villager", remaining: 240 });
  }
  while (getPopulation(world, 0) < getPopulationCap(world, 0) - 2) {
    spawnUnit(world, "militia", 0, town.tx + 2, town.ty + 2);
  }
  const spots = walkableNear(world, town.tx + 2, town.ty + 2, 5).slice(0, 10);
  for (const tile of spots) spawnUnit(world, "villager", 0, tile.x, tile.y);
  assert.ok(
    applyHelperCommand(world, 0, "manager", "settings", {
      autoHouse: true,
      autoBalance: true
    })
  );
  for (let tick = 0; tick < 1400; tick++) tickWorld(world);
  const houses = world.buildings.filter(
    (building) => building.owner === 0 && building.kind === "house"
  );
  assert.ok(houses.length >= 4, `домов построено: ${houses.length}`);
  // Хотя бы несколько домов стоят в одном ряду/колонке (общая линия краёв).
  const rowCounts = new Map();
  for (const house of houses) {
    rowCounts.set(`y${house.ty}`, (rowCounts.get(`y${house.ty}`) || 0) + 1);
    rowCounts.set(`x${house.tx}`, (rowCounts.get(`x${house.tx}`) || 0) + 1);
  }
  const bestLine = Math.max(...rowCounts.values());
  assert.ok(bestLine >= 3, "дома должны выстраиваться в линию (улицу)");
});

test("m73: отряд обороняет точку в радиусе 6 и не преследует врага вне зоны", () => {
  const { world } = blankGrassWorld();
  const warrior = spawnUnit(world, "militia", 0, 20, 20);
  warrior.cooldown = 0;
  const enemy = spawnUnit(world, "militia", 1, 24, 20);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  assert.ok(issueDefend(world, [warrior.id], { kind: "point", x: 20, y: 20 }));
  world.tick = 0;
  tickWorld(world);
  assert.ok(
    warrior.task?.type === "attack" && warrior.task.targetId === enemy.id,
    "враг в радиусе 6 — воин атакует"
  );

  // Враг уходит далеко за пределы радиуса 6 — погоня прекращается.
  const far = walkableNear(world, 20, 32, 6).find(
    (tile) => Math.max(Math.abs(tile.x - 20), Math.abs(tile.y - 20)) >= 10
  );
  assert.ok(far);
  enemy.x = far.x * SUB + SUB / 2;
  enemy.y = far.y * SUB + SUB / 2;
  enemy.task = null;
  for (let i = 0; i < 4; i++) tickWorld(world);
  assert.ok(
    warrior.task?.type !== "attack",
    "воин не гонится за врагом за пределы зоны обороны"
  );
  for (let i = 0; i < 120; i++) tickWorld(world);
  const tile = { x: Math.floor(warrior.x / SUB), y: Math.floor(warrior.y / SUB) };
  assert.ok(
    Math.max(Math.abs(tile.x - 20), Math.abs(tile.y - 20)) <= 3,
    "воин возвращается к обороняемой точке"
  );
});

test("m73: войска сопровождают выбранного крестьянина", () => {
  const { world } = blankGrassWorld();
  const worker = spawnUnit(world, "villager", 0, 20, 20);
  const warrior = spawnUnit(world, "militia", 0, 20, 26);
  warrior.cooldown = 99999;
  assert.ok(issueDefend(world, [warrior.id], { kind: "unit", id: worker.id }));
  for (let i = 0; i < 100; i++) tickWorld(world);
  let tile = { x: Math.floor(warrior.x / SUB), y: Math.floor(warrior.y / SUB) };
  assert.ok(
    Math.max(Math.abs(tile.x - 20), Math.abs(tile.y - 20)) <= 3,
    "воин подошёл к подопечному крестьянину"
  );
  // Крестьянин переходит на новое место — сопровождение следует за ним.
  assert.ok(issueMove(world, [worker.id], 26, 20));
  for (let i = 0; i < 220; i++) tickWorld(world);
  tile = { x: Math.floor(warrior.x / SUB), y: Math.floor(warrior.y / SUB) };
  const workerTile = {
    x: Math.floor(worker.x / SUB),
    y: Math.floor(worker.y / SUB)
  };
  assert.ok(
    Math.max(
      Math.abs(tile.x - workerTile.x),
      Math.abs(tile.y - workerTile.y)
    ) <= 4,
    "воин следует за переместившимся крестьянином"
  );
});

test("m73: воин на марше не преследует врага далеко и возвращается к цели", () => {
  const { world } = blankGrassWorld();
  const warrior = spawnUnit(world, "militia", 0, 8, 20);
  warrior.cooldown = 0;
  assert.ok(issueMove(world, [warrior.id], 32, 20));
  const enemy = spawnUnit(world, "militia", 1, 12, 20);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 0;
  tickWorld(world);
  assert.ok(
    warrior.task?.type === "attack" && warrior.task.targetId === enemy.id,
    "по пути воин атакует врага"
  );
  // Враг убегает далеко в стороне от маршрута.
  enemy.x = 22 * SUB + SUB / 2;
  enemy.y = 20 * SUB + SUB / 2;
  enemy.task = null;
  for (let i = 0; i < 3; i++) tickWorld(world);
  assert.ok(
    warrior.task?.type !== "attack",
    "далеко врага не преследует, чтобы не сбиться с цели"
  );
  world.units = world.units.filter((unit) => unit.id !== enemy.id);
  for (let i = 0; i < 420; i++) {
    tickWorld(world);
    if (
      Math.floor(warrior.x / SUB) === 32 &&
      Math.floor(warrior.y / SUB) === 20
    ) {
      break;
    }
  }
  assert.equal(Math.floor(warrior.x / SUB), 32);
  assert.equal(Math.floor(warrior.y / SUB), 20);
});

test("m73: «Оборонять» переводит воина в ручные, а «−» снимает с обороны", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const spots = walkableNear(world, town.tx + 2, town.ty + 2, 4).slice(0, 2);
  const first = spawnUnit(world, "militia", 0, spots[0].x, spots[0].y);
  const second = spawnUnit(world, "militia", 0, spots[1].x, spots[1].y);
  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "defend" }));
  assert.equal(warlordCounts(world, 0).manual, 0);
  world.tick = 10;
  tickWorld(world);
  assert.equal(first.manual, false);
  assert.ok(issueDefend(world, [first.id], { kind: "point", x: 20, y: 20 }));
  assert.equal(first.manual, true, "обороняющий воин становится ручным");
  assert.equal(second.manual, false);
  assert.equal(warlordCounts(world, 0).manual, 0, "оборона не входит в ручные");
  assert.equal(warlordCounts(world, 0).defenders, 1);
  assert.ok(first.defendOrder);
  // Военачальник не должен перехватывать ручного защитника.
  world.tick = 20;
  tickWorld(world);
  assert.ok(first.defendOrder, "приказ обороны сохраняется");
  assert.equal(first.manual, true);

  // Уменьшение ручных не снимает с обороны.
  assert.equal(warlordSetManualCount(world, 0, 0), 0);
  assert.ok(first.defendOrder);
  // Отдельная кнопка «−» у войск на обороне снимает с обороны и возвращает военачальнику.
  assert.ok(applyHelperCommand(world, 0, "warlord", "defenders", { delta: -1 }));
  assert.equal(first.manual, false);
  assert.equal(first.defendOrder, null, "снят с обороны");
  assert.equal(warlordCounts(world, 0).manual, 0);
  assert.equal(warlordCounts(world, 0).defenders, 0);
  assert.equal(first.manual || second.manual, false);
  world.tick = 30;
  tickWorld(world);
  assert.equal(first.defendOrder, null);
});

test("m73: военачальник в обороне не уводит войска за пределы селения", () => {
  const { world } = blankGrassWorld();
  const town = ownTown(world);
  const enemyTown = world.buildings.find(
    (building) => building.owner === 1 && building.kind === "town"
  );
  const near = walkableNear(world, town.tx + 2, town.ty + 2, 4).slice(0, 3);
  const squad = near.map((tile) => spawnUnit(world, "militia", 0, tile.x, tile.y));
  for (const unit of squad) unit.cooldown = 99999;
  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "defend" }));
  const enemySpot = walkableNear(world, town.tx + town.w + 2, town.ty + 1, 2)[0];
  const enemy = spawnUnit(world, "militia", 1, enemySpot.x, enemySpot.y);
  enemy.cooldown = 99999;
  enemy.hp = 10000;
  enemy.maxHp = 10000;
  world.tick = 10;
  tickWorld(world);
  assert.ok(
    squad.some((unit) => unit.task?.type === "attack" && unit.task.targetId === enemy.id),
    "враг у селения — отряд выдвигается"
  );

  // Враг убегает к своей ратуше далеко за пределы селения.
  enemy.x = (enemyTown.tx + 2) * SUB + SUB / 2;
  enemy.y = (enemyTown.ty + 2) * SUB + SUB / 2;
  enemy.task = null;
  for (let i = 0; i < 80; i++) {
    world.tick = 10 + i * 10;
    tickWorld(world);
  }
  const townTile = { x: town.tx + 1, y: town.ty + 1 };
  for (const unit of squad) {
    assert.ok(unit.task?.type !== "attack" || unit.task.targetId !== enemy.id);
    const tile = { x: Math.floor(unit.x / SUB), y: Math.floor(unit.y / SUB) };
    assert.ok(
      Math.max(Math.abs(tile.x - townTile.x), Math.abs(tile.y - townTile.y)) <= 14,
      "защитники остаются у селения, а не у вражеской ратуши"
    );
  }
});
