import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { MAP_PRESETS, createPresetMap } from "../public/js/shared/maps.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import {
  createDemoWorld,
  spawnUnit,
  tickWorld,
  canPlaceBuilding,
  isTileWalkable,
  applyHelperCommand,
  ensureHelpers,
  canTeamSeeUnit,
  isUnitInForest,
  issueAttack,
  unitCombatPower,
  unitTechCombatModifiers,
  warlordCounts,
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

function buildingsWithWaterInRange(map, world) {
  const bad = [];
  for (const building of world.buildings) {
    for (let y = building.ty - 1; y <= building.ty + building.h; y++) {
      for (let x = building.tx - 1; x <= building.tx + building.w; x++) {
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        if (map.tiles[y * map.width + x] === TERRAIN.WATER) {
          bad.push({ kind: building.kind, tx: building.tx, ty: building.ty, water: [x, y] });
        }
      }
    }
  }
  return bad;
}

function findGrassTiles(world, cx, cy, count, radius = 4) {
  const tiles = [];
  for (let r = 0; r <= radius && tiles.length < count; r++) {
    for (let dy = -r; dy <= r && tiles.length < count; dy++) {
      for (let dx = -r; dx <= r && tiles.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (!isTileWalkable(world, x, y)) continue;
        if (world.map.tiles[y * world.map.width + x] === TERRAIN.FOREST) continue;
        if (world.buildings.some((b) => x >= b.tx && x < b.tx + b.w && y >= b.ty && y < b.ty + b.h)) continue;
        if (tiles.some((tile) => tile.x === x && tile.y === y)) continue;
        tiles.push({ x, y });
      }
    }
  }
  return tiles;
}

test("замечание 160: здание нельзя ставить вплотную к воде (включая диагональ)", () => {
  const { map, world } = blankGrassWorld();
  let spot = null;
  for (let y = 16; y < 30 && !spot; y++) {
    for (let x = 16; x < 30; x++) {
      if (canPlaceBuilding(world, "house", x, y, 0)) {
        spot = { x, y };
        break;
      }
    }
  }
  assert.ok(spot);
  const index = (x, y) => y * map.width + x;
  // Вода прямо вплотную (в том числе по диагонали) запрещает постройку.
  map.tiles[index(spot.x - 1, spot.y - 1)] = TERRAIN.WATER;
  assert.equal(canPlaceBuilding(world, "house", spot.x, spot.y, 0), false);
  map.tiles[index(spot.x - 1, spot.y - 1)] = TERRAIN.GRASS;
  map.tiles[index(spot.x - 1, spot.y)] = TERRAIN.WATER;
  assert.equal(canPlaceBuilding(world, "house", spot.x, spot.y, 0), false);
  // Вода через одну клетку от пятна уже допустима.
  map.tiles[index(spot.x - 1, spot.y)] = TERRAIN.GRASS;
  map.tiles[index(spot.x - 2, spot.y)] = TERRAIN.WATER;
  assert.equal(canPlaceBuilding(world, "house", spot.x, spot.y, 0), true);
});

test("замечание 160: стартовые здания не стоят вплотную к воде на картах", () => {
  for (const preset of MAP_PRESETS) {
    const map = createPresetMap(preset.id);
    const seats = preset.spawns.map((_, index) => ({
      id: index,
      team: index % 2,
      color: "blue",
      name: `P${index + 1}`,
      bot: false
    }));
    const world = createDemoWorld(map, { seats });
    assert.deepEqual(
      buildingsWithWaterInRange(map, world),
      [],
      `${preset.id}: стартовые здания должны иметь отступ от воды`
    );
  }
  // Карта 48×48 seed 7: раньше казарма стояла вплотную к пруду — проверяем сдвиг.
  const map = createMap(48, 48, 7);
  const world = createDemoWorld(map);
  assert.deepEqual(buildingsWithWaterInRange(map, world), []);
});

test("замечание 162: ручные войска военачальника и сила юнитов", () => {
  const { world } = blankGrassWorld();
  const town = world.buildings.find((b) => b.owner === 0 && b.kind === "town");
  const tiles = findGrassTiles(world, town.tx + 4, town.ty + 4, 3);
  const units = tiles.map((tile) => spawnUnit(world, "militia", 0, tile.x, tile.y));
  assert.equal(warlordCounts(world, 0).total, 3);
  assert.ok(applyHelperCommand(world, 0, "warlord", "manual", { delta: 2 }));
  let counts = warlordCounts(world, 0);
  assert.equal(counts.manual, 2);
  assert.equal(counts.auto, 1);
  const manualUnits = units.filter((unit) => unit.manual);
  assert.equal(manualUnits.length, 2);
  assert.ok(manualUnits.every((unit) => !unit.task && unit.path.length === 0));
  assert.ok(applyHelperCommand(world, 0, "warlord", "manual", { delta: -1 }));
  counts = warlordCounts(world, 0);
  assert.equal(counts.manual, 1);
  assert.equal(ensureHelpers(world.players[0]).warlord.accumulate, undefined);

  // Качество юнитов учитывается: тяжёлый рыцарь сильнее мечника и ополчения.
  const a = spawnUnit(world, "archer", 0, 20, 20);
  const m = spawnUnit(world, "militia", 0, 21, 20);
  const s = spawnUnit(world, "swordsman", 0, 22, 20);
  const k = spawnUnit(world, "knight", 0, 23, 20);
  assert.ok(unitCombatPower(world, k) > unitCombatPower(world, s));
  assert.ok(unitCombatPower(world, s) > unitCombatPower(world, m));
  assert.ok(unitCombatPower(world, m) > unitCombatPower(world, a));
  assert.deepEqual(unitTechCombatModifiers(world, 0), { attack: 1, armor: 0, hp: 1 });
});

test("замечание 162: военачальник водит отряды и копит силу под цель", () => {
  const { world } = blankGrassWorld();
  const town0 = world.buildings.find((b) => b.owner === 0 && b.kind === "town");
  const town1 = world.buildings.find((b) => b.owner === 1 && b.kind === "town");
  const ownTiles = findGrassTiles(world, town0.tx + 4, town0.ty + 4, 4);
  const enemyTiles = findGrassTiles(world, town1.tx + 2, town1.ty + 2, 4);

  const own = [
    spawnUnit(world, "militia", 0, ownTiles[0].x, ownTiles[0].y),
    spawnUnit(world, "militia", 0, ownTiles[1].x, ownTiles[1].y)
  ];
  const enemies = enemyTiles.map((tile) => spawnUnit(world, "militia", 1, tile.x, tile.y));
  for (const unit of [...own, ...enemies]) {
    unit.task = null;
    unit.path = [];
  }
  assert.ok(applyHelperCommand(world, 0, "warlord", "settings", { mode: "attack" }));
  for (let tick = 0; tick < 80; tick++) tickWorld(world);
  assert.equal(
    own.some((unit) => unit.task?.type === "attack"),
    false,
    "слабый отряд из 2 ополченцев не должен лезть на 4 ополченцев"
  );

  // Двое рыцарей сильно повышают силу отряда — теперь можно атаковать.
  const knights = [0, 1].map((index) =>
    spawnUnit(world, "knight", 0, ownTiles[2 + index].x, ownTiles[2 + index].y)
  );
  for (const unit of knights) {
    unit.task = null;
    unit.path = [];
  }
  let attackCount = 0;
  for (let tick = 0; tick < 120; tick++) {
    tickWorld(world);
    const army = world.units.filter(
      (unit) => unit.owner === 0 && UNIT_DEFS[unit.type]?.military && !unit.manual
    );
    attackCount = army.filter((unit) => unit.task?.type === "attack").length;
    if (attackCount > 0) break;
  }
  assert.ok(attackCount >= 2, "военачальник должен отправить в бой отряд, а не одиночек");
});

test("замечание 163: юнит в лесу скрыт от врага, свой видит его", () => {
  const { map, world } = blankGrassWorld();
  const forestTile = { x: 20, y: 20 };
  const grassTile = { x: 22, y: 20 };
  map.tiles[forestTile.y * map.width + forestTile.x] = TERRAIN.FOREST;
  const hidden = spawnUnit(world, "archer", 0, forestTile.x, forestTile.y);
  const enemy = spawnUnit(world, "militia", 1, grassTile.x, grassTile.y);
  for (const unit of [hidden, enemy]) {
    unit.task = null;
    unit.path = [];
  }
  assert.equal(isUnitInForest(world, hidden), true);
  assert.equal(canTeamSeeUnit(world, hidden, 0), true);
  assert.equal(canTeamSeeUnit(world, hidden, 1), false);
  assert.equal(canTeamSeeUnit(world, enemy, 0), true);
  assert.equal(issueAttack(world, [enemy.id], "unit", hidden.id), false);
  assert.ok(issueAttack(world, [hidden.id], "unit", enemy.id));
  for (let tick = 0; tick < 20; tick++) tickWorld(world);
  assert.ok(enemy.hp < enemy.maxHp, "скрытый в лесу лучник может стрелять по видимой цели");
  assert.notEqual(enemy.task?.targetId, hidden.id, "враг не должен наводиться на скрытого в лесу");

  // Вышел из леса — снова виден врагу.
  hidden.x = (forestTile.x + 1) * 16 + 8;
  hidden.y = forestTile.y * 16 + 8;
  assert.equal(canTeamSeeUnit(world, hidden, 1), true);
});
