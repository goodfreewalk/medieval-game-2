import { TERRAIN_INFO } from "./constants.js";
import { findPath, findNearestWalkable, simplifyPath } from "./pathfinding.js";
import { checksumBytes } from "./checksum.js";

// Сетка движения: 16 подтайлов на тайл. Целочисленные координаты
// нужны, чтобы симуляция одинаково считалась на клиенте и сервере.
export const SUB = 16;
export const TICK_MS = 50;

export const UNIT_DEFS = Object.freeze({
  villager: { name: "Крестьянин", speed: 20, military: false },
  militia: { name: "Ополченец", speed: 20, military: true },
  archer: { name: "Лучник", speed: 20, military: true },
  swordsman: { name: "Мечник", speed: 20, military: true },
  lightCavalry: { name: "Конный ополченец", speed: 20, military: true },
  horseArcher: { name: "Конный лучник", speed: 20, military: true },
  knight: { name: "Тяжёлый рыцарь", speed: 20, military: true }
});

function buildFormation(count) {
  const offsets = [{ x: 0, y: 0 }];
  for (let radius = 1; offsets.length < count && radius < 12; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        offsets.push({ x: dx, y: dy });
        if (offsets.length >= count) break;
      }
      if (offsets.length >= count) break;
    }
  }
  return offsets;
}

const FORMATION = buildFormation(64);

function indexOf(map, x, y) {
  return y * map.width + x;
}

export function isTileWalkable(world, x, y) {
  const { map } = world;
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const info = TERRAIN_INFO[map.tiles[indexOf(map, x, y)]];
  if (!info || !info.walkable) return false;
  return world.blocked[indexOf(map, x, y)] === 0;
}

export function unitTile(unit) {
  return {
    x: Math.floor(unit.x / SUB),
    y: Math.floor(unit.y / SUB)
  };
}

export function canStand(world, x, y) {
  return isTileWalkable(world, Math.floor(x / SUB), Math.floor(y / SUB));
}

export function createDemoWorld(map) {
  const blocked = new Uint8Array(map.width * map.height);
  const buildings = [];
  const units = [];
  const world = { map, blocked, buildings, units, nextId: 1, tick: 0 };

  function addBuilding(kind, tx, ty, w, h, team = 0) {
    const building = { id: buildings.length + 1, kind, tx, ty, w, h, team };
    buildings.push(building);
    for (let y = ty; y < ty + h; y++) {
      for (let x = tx; x < tx + w; x++) {
        if (x >= 0 && y >= 0 && x < map.width && y < map.height) {
          blocked[indexOf(map, x, y)] = 1;
        }
      }
    }
  }

  function addUnit(type, tx, ty, team) {
    const walkable = (x, y) => isTileWalkable(world, x, y);
    const spot = findNearestWalkable(map.width, map.height, walkable, tx, ty, 12) || {
      x: tx,
      y: ty
    };
    const unit = {
      id: world.nextId++,
      type,
      team,
      x: spot.x * SUB + SUB / 2,
      y: spot.y * SUB + SUB / 2,
      path: [],
      pathIndex: 0
    };
    units.push(unit);
    return unit;
  }

  // Своя база
  addBuilding("town", 5, 5, 3, 3, 0);
  addBuilding("house", 11, 6, 2, 2, 0);
  addBuilding("house", 12, 10, 2, 2, 0);
  addBuilding("house", 6, 12, 2, 2, 0);
  addBuilding("tower", 3, 11, 1, 1, 0);
  addBuilding("barracks", 10, 12, 2, 2, 0);

  // База противника
  addBuilding("town", map.width - 9, map.height - 9, 3, 3, 1);
  addBuilding("house", map.width - 13, map.height - 7, 2, 2, 1);
  addBuilding("house", map.width - 6, map.height - 13, 2, 2, 1);
  addBuilding("tower", map.width - 4, map.height - 6, 1, 1, 1);

  // Стартовый отряд игрока
  addUnit("villager", 9, 9, 0);
  addUnit("villager", 10, 9, 0);
  addUnit("villager", 11, 9, 0);
  addUnit("villager", 9, 10, 0);
  addUnit("villager", 10, 10, 0);
  addUnit("militia", 11, 10, 0);
  addUnit("militia", 12, 9, 0);
  addUnit("archer", 12, 10, 0);

  // Отряд противника
  addUnit("villager", map.width - 10, map.height - 10, 1);
  addUnit("villager", map.width - 11, map.height - 10, 1);
  addUnit("militia", map.width - 10, map.height - 11, 1);
  addUnit("militia", map.width - 11, map.height - 11, 1);
  addUnit("archer", map.width - 12, map.height - 10, 1);

  return world;
}

export function issueMove(world, unitIds, targetTx, targetTy) {
  const selected = world.units
    .filter((unit) => unitIds.includes(unit.id))
    .sort((first, second) => first.id - second.id);

  if (selected.length === 0) return false;

  const walkable = (x, y) => isTileWalkable(world, x, y);
  const goal = findNearestWalkable(world.map.width, world.map.height, walkable, targetTx, targetTy, 10);
  if (!goal) return false;

  let issued = 0;

  selected.forEach((unit, index) => {
    const offset = FORMATION[index] || { x: 0, y: 0 };
    let destination = {
      x: Math.max(0, Math.min(world.map.width - 1, goal.x + offset.x)),
      y: Math.max(0, Math.min(world.map.height - 1, goal.y + offset.y))
    };

    if (!walkable(destination.x, destination.y)) destination = goal;

    const start = unitTile(unit);
    let path = findPath(world.map.width, world.map.height, walkable, start, destination, {
      maxNodes: world.map.width * world.map.height
    });

    if (!path && (destination.x !== goal.x || destination.y !== goal.y)) {
      path = findPath(world.map.width, world.map.height, walkable, start, goal, {
        maxNodes: world.map.width * world.map.height
      });
    }

    if (!path) {
      unit.path = [];
      unit.pathIndex = 0;
      return;
    }

    const simplified = simplifyPath(
      path,
      start,
      world.map.width,
      world.map.height,
      walkable
    );

    unit.path = simplified.map((tile) => ({
      x: tile.x * SUB + SUB / 2,
      y: tile.y * SUB + SUB / 2
    }));
    unit.pathIndex = 0;
    issued++;
  });

  return issued > 0;
}

function separateUnits(world) {
  const minDistance = 10;

  for (let firstIndex = 0; firstIndex < world.units.length; firstIndex++) {
    const first = world.units[firstIndex];
    for (let secondIndex = firstIndex + 1; secondIndex < world.units.length; secondIndex++) {
      const second = world.units[secondIndex];
      const dx = second.x - first.x;
      const dy = second.y - first.y;

      if (Math.abs(dx) >= minDistance || Math.abs(dy) >= minDistance) continue;
      if (dx * dx + dy * dy >= minDistance * minDistance) continue;

      const firstMoving = first.path.length > 0;
      const secondMoving = second.path.length > 0;
      if (firstMoving && secondMoving) continue;
      if (!firstMoving && !secondMoving) continue;

      const stationary = firstMoving ? second : first;
      const other = firstMoving ? first : second;
      let pushX = stationary.x - other.x;
      let pushY = stationary.y - other.y;

      if (Math.abs(pushX) >= Math.abs(pushY)) {
        pushX = Math.sign(pushX) || 1;
        pushY = 0;
      } else {
        pushY = Math.sign(pushY) || 1;
        pushX = 0;
      }

      if (canStand(world, stationary.x + pushX, stationary.y + pushY)) {
        stationary.x += pushX;
        stationary.y += pushY;
      }
    }
  }
}

export function tickWorld(world) {
  for (const unit of world.units) {
    if (unit.path.length === 0) continue;

    const speed = UNIT_DEFS[unit.type]?.speed ?? 20;
    let budget = Math.max(1, Math.round((speed * TICK_MS) / 1000));

    while (budget > 0 && unit.pathIndex < unit.path.length) {
      const waypoint = unit.path[unit.pathIndex];
      const dx = waypoint.x - unit.x;
      const dy = waypoint.y - unit.y;

      if (dx === 0 && dy === 0) {
        unit.pathIndex++;
        continue;
      }

      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (absX <= budget && absY <= budget) {
        unit.x = waypoint.x;
        unit.y = waypoint.y;
        unit.pathIndex++;
        budget -= Math.max(absX, absY);
        continue;
      }

      const stepX = Math.sign(dx) * Math.min(absX, budget);
      const stepY = Math.sign(dy) * Math.min(absY, budget);

      if (canStand(world, unit.x + stepX, unit.y + stepY)) {
        unit.x += stepX;
        unit.y += stepY;
        budget -= Math.max(Math.abs(stepX), Math.abs(stepY));
        continue;
      }

      if (stepX !== 0 && canStand(world, unit.x + stepX, unit.y)) {
        unit.x += stepX;
        budget -= Math.abs(stepX);
        continue;
      }

      if (stepY !== 0 && canStand(world, unit.x, unit.y + stepY)) {
        unit.y += stepY;
        budget -= Math.abs(stepY);
        continue;
      }

      unit.path = [];
      unit.pathIndex = 0;
      break;
    }

    if (unit.pathIndex >= unit.path.length) {
      unit.path = [];
      unit.pathIndex = 0;
    }
  }

  separateUnits(world);
  world.tick++;
}

export function positionsChecksum(world) {
  const bytes = new Uint8Array(world.units.length * 4);
  for (let index = 0; index < world.units.length; index++) {
    const unit = world.units[index];
    bytes[index * 4] = unit.x & 255;
    bytes[index * 4 + 1] = (unit.x >> 8) & 255;
    bytes[index * 4 + 2] = unit.y & 255;
    bytes[index * 4 + 3] = (unit.y >> 8) & 255;
  }
  return checksumBytes(bytes);
}
