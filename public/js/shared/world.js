import { TERRAIN, TERRAIN_INFO } from "./constants.js";
import { findPath, findNearestWalkable, simplifyPath } from "./pathfinding.js";
import { checksumBytes } from "./checksum.js";

// Сетка движения: 16 подтайлов на тайл. Целочисленные координаты
// нужны, чтобы симуляция одинаково считалась на клиенте и сервере.
export const SUB = 16;
export const TICK_MS = 50;

export const CARRY_CAPACITY = 10;
export const GATHER_PER_TICK = 2; // 0.4 ресурса в секунду
export const BUILD_PROGRESS_MAX = 10000;
export const BUILD_PER_BUILDER_TICK = 10; // 2% в секунду на строителя

export const RESOURCE_KEYS = ["food", "wood", "gold", "stone", "iron"];

export const RESOURCE_NAMES = Object.freeze({
  food: "Еда",
  wood: "Дерево",
  gold: "Золото",
  stone: "Камень",
  iron: "Железо"
});

const NODE_RESOURCE = {
  [TERRAIN.FOREST]: "wood",
  [TERRAIN.BERRY]: "food",
  [TERRAIN.GOLD]: "gold",
  [TERRAIN.IRON]: "iron",
  [TERRAIN.ROCK]: "stone"
};

const NODE_AMOUNT = {
  wood: 100,
  food: 150,
  gold: 300,
  iron: 250,
  stone: 150
};

export const UNIT_DEFS = Object.freeze({
  villager: {
    name: "Крестьянин",
    speed: 20,
    military: false,
    cost: { food: 50 },
    trainTime: 240,
    pop: 1
  },
  militia: {
    name: "Ополченец",
    speed: 20,
    military: true,
    cost: { food: 60, wood: 20 },
    trainTime: 300,
    pop: 1
  },
  archer: {
    name: "Лучник",
    speed: 20,
    military: true,
    cost: { food: 40, wood: 40 },
    trainTime: 360,
    pop: 1
  },
  swordsman: {
    name: "Мечник",
    speed: 20,
    military: true,
    cost: { food: 60, iron: 20 },
    trainTime: 360,
    pop: 1
  },
  lightCavalry: {
    name: "Конный ополченец",
    speed: 20,
    military: true,
    cost: { food: 80, gold: 20 },
    trainTime: 360,
    pop: 1
  },
  horseArcher: {
    name: "Конный лучник",
    speed: 20,
    military: true,
    cost: { food: 40, wood: 60, gold: 20 },
    trainTime: 420,
    pop: 1
  },
  knight: {
    name: "Тяжёлый рыцарь",
    speed: 20,
    military: true,
    cost: { food: 60, gold: 75, iron: 40 },
    trainTime: 480,
    pop: 1
  }
});

export const BUILDING_DEFS = Object.freeze({
  town: {
    name: "Ратуша",
    w: 3,
    h: 3,
    cost: {},
    pop: 10,
    dropOff: RESOURCE_KEYS,
    trains: ["villager"]
  },
  house: {
    name: "Дом",
    w: 2,
    h: 2,
    cost: { wood: 30 },
    pop: 5
  },
  barracks: {
    name: "Казарма",
    w: 2,
    h: 2,
    cost: { wood: 100 },
    trains: ["militia", "archer"]
  },
  lumberCamp: {
    name: "Лесопилка",
    w: 2,
    h: 2,
    cost: { wood: 60 },
    dropOff: ["wood"]
  },
  mill: {
    name: "Мельница",
    w: 2,
    h: 2,
    cost: { wood: 80 },
    dropOff: ["food"]
  },
  mine: {
    name: "Шахта",
    w: 2,
    h: 2,
    cost: { wood: 75 },
    dropOff: ["gold", "stone", "iron"]
  },
  farm: {
    name: "Ферма",
    w: 2,
    h: 2,
    cost: { wood: 60 },
    food: 250
  }
});

export const BUILD_ORDER = ["house", "barracks", "lumberCamp", "mill", "mine", "farm"];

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

export function isBuildingComplete(building) {
  return building.progress >= BUILD_PROGRESS_MAX;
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

// Скорость передвижения по клетке в процентах от обычной.
export function terrainSpeedPercent(world, x, y) {
  if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) return 0;
  return TERRAIN_INFO[world.map.tiles[indexOf(world.map, x, y)]]?.speed ?? 100;
}

function isTileCoveredByBuilding(world, x, y) {
  for (const building of world.buildings) {
    if (x >= building.tx && x < building.tx + building.w && y >= building.ty && y < building.ty + building.h) {
      return true;
    }
  }
  return false;
}

function unitAtTile(world, x, y) {
  for (const unit of world.units) {
    const tile = unitTile(unit);
    if (tile.x === x && tile.y === y) return unit;
  }
  return null;
}

function isTileFree(world, x, y) {
  return isTileWalkable(world, x, y) && !unitAtTile(world, x, y);
}

function perimeterTiles(tx, ty, w, h) {
  const tiles = [];
  for (let y = ty - 1; y <= ty + h; y++) {
    for (let x = tx - 1; x <= tx + w; x++) {
      if (x >= tx && x < tx + w && y >= ty && y < ty + h) continue;
      tiles.push({ x, y });
    }
  }
  return tiles;
}

function findAdjacentTile(world, tx, ty, w, h, preferredIndex = 0) {
  const candidates = perimeterTiles(tx, ty, w, h).filter((tile) =>
    isTileFree(world, tile.x, tile.y)
  );
  if (candidates.length === 0) return null;
  return candidates[preferredIndex % candidates.length];
}

export function createDemoWorld(map) {
  const world = {
    map,
    blocked: new Uint8Array(map.width * map.height),
    buildings: [],
    units: [],
    resourceNodes: [],
    resourceByTile: new Map(),
    players: [
      {
        id: 0,
        team: 0,
        resources: { food: 200, wood: 200, gold: 100, stone: 100, iron: 50 }
      },
      {
        id: 1,
        team: 1,
        resources: { food: 200, wood: 200, gold: 100, stone: 100, iron: 50 }
      }
    ],
    nextUnitId: 1,
    nextBuildingId: 1,
    nextResourceId: 1,
    terrainVersion: 0,
    tick: 0
  };

  function addPrebuilt(kind, tx, ty, team) {
    createBuilding(world, kind, tx, ty, team, BUILD_PROGRESS_MAX, true);
  }

  // Своя база
  addPrebuilt("town", 5, 5, 0);
  addPrebuilt("house", 11, 6, 0);
  addPrebuilt("barracks", 10, 12, 0);

  // База противника
  addPrebuilt("town", map.width - 9, map.height - 9, 1);
  addPrebuilt("house", map.width - 13, map.height - 7, 1);

  // Ресурсные жилы
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const type = NODE_RESOURCE[map.tiles[y * map.width + x]];
      if (!type) continue;
      if (world.blocked[y * map.width + x]) continue;
      addResourceNode(world, type, x, y, NODE_AMOUNT[type], "map");
    }
  }

  function addStartingUnit(type, tx, ty, team) {
    const spot = findNearestWalkable(
      map.width,
      map.height,
      (x, y) => isTileFree(world, x, y),
      tx,
      ty,
      12
    ) || { x: tx, y: ty };
    spawnUnit(world, type, team, spot.x, spot.y);
  }

  addStartingUnit("villager", 9, 9, 0);
  addStartingUnit("villager", 10, 9, 0);
  addStartingUnit("villager", 11, 9, 0);
  addStartingUnit("villager", 9, 10, 0);
  addStartingUnit("villager", 10, 10, 0);
  addStartingUnit("villager", 11, 10, 0);
  addStartingUnit("militia", 12, 9, 0);
  addStartingUnit("archer", 12, 10, 0);

  addStartingUnit("villager", map.width - 10, map.height - 10, 1);
  addStartingUnit("villager", map.width - 11, map.height - 10, 1);
  addStartingUnit("militia", map.width - 10, map.height - 11, 1);
  addStartingUnit("militia", map.width - 11, map.height - 11, 1);
  addStartingUnit("archer", map.width - 12, map.height - 10, 1);

  return world;
}

function createBuilding(world, kind, tx, ty, team, progress, prebuilt = false) {
  const def = BUILDING_DEFS[kind];
  const building = {
    id: world.nextBuildingId++,
    kind,
    tx,
    ty,
    w: def.w,
    h: def.h,
    team,
    progress,
    queue: []
  };

  world.buildings.push(building);
  for (let y = ty; y < ty + def.h; y++) {
    for (let x = tx; x < tx + def.w; x++) {
      if (x >= 0 && y >= 0 && x < world.map.width && y < world.map.height) {
        world.blocked[indexOf(world.map, x, y)] = 1;
      }
    }
  }

  if (!prebuilt && kind === "farm" && progress >= BUILD_PROGRESS_MAX) {
    addFarmFood(world, building);
  }

  return building;
}

function addFarmFood(world, building) {
  const index = indexOf(world.map, building.tx, building.ty);
  if (world.resourceByTile.has(index)) return;
  addResourceNode(world, "food", building.tx, building.ty, BUILDING_DEFS.farm.food, "farm");
}

function addResourceNode(world, type, tx, ty, amount, source) {
  const index = indexOf(world.map, tx, ty);
  if (world.resourceByTile.has(index)) return null;

  const node = {
    id: world.nextResourceId++,
    type,
    tx,
    ty,
    amount,
    maxAmount: amount,
    source
  };

  world.resourceNodes.push(node);
  world.resourceByTile.set(index, node);

  // Лес и ягоды проходимы, а рудные жилы и камни перекрывают путь.
  if (source !== "farm" && (type === "gold" || type === "iron" || type === "stone")) {
    world.blocked[index] = 1;
  }
  return node;
}

function depleteResourceNode(world, node) {
  const index = indexOf(world.map, node.tx, node.ty);
  const position = world.resourceNodes.findIndex((item) => item.id === node.id);
  if (position >= 0) world.resourceNodes.splice(position, 1);
  world.resourceByTile.delete(index);

  if (node.source === "farm" || isTileCoveredByBuilding(world, node.tx, node.ty)) return;

  world.blocked[index] = 0;
  world.map.tiles[index] = node.type === "stone" ? TERRAIN.DIRT : TERRAIN.GRASS;
  world.terrainVersion += 1;
}

export function resourceById(world, id) {
  return world.resourceNodes.find((node) => node.id === id) || null;
}

export function resourceAt(world, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) return null;
  return world.resourceByTile.get(indexOf(world.map, tx, ty)) || null;
}

export function buildingById(world, id) {
  return world.buildings.find((building) => building.id === id) || null;
}

export function buildingAtTile(world, tx, ty) {
  for (const building of world.buildings) {
    if (tx >= building.tx && tx < building.tx + building.w && ty >= building.ty && ty < building.ty + building.h) {
      return building;
    }
  }
  return null;
}

export function getPlayer(world, team) {
  return world.players.find((player) => player.team === team) || null;
}

export function getResources(world, team) {
  return getPlayer(world, team)?.resources || null;
}

export function canAfford(world, team, cost) {
  const resources = getResources(world, team);
  if (!resources) return false;
  for (const [key, value] of Object.entries(cost || {})) {
    if ((resources[key] || 0) < value) return false;
  }
  return true;
}

export function spend(world, team, cost) {
  if (!canAfford(world, team, cost)) return false;
  const resources = getResources(world, team);
  for (const [key, value] of Object.entries(cost || {})) {
    resources[key] -= value;
  }
  return true;
}

export function getPopulation(world, team) {
  return world.units.filter((unit) => unit.team === team).length;
}

export function getPopulationCap(world, team) {
  let cap = 0;
  for (const building of world.buildings) {
    if (building.team !== team || !isBuildingComplete(building)) continue;
    cap += BUILDING_DEFS[building.kind]?.pop || 0;
  }
  return cap;
}

export function getQueuedPopulation(world, team) {
  let count = 0;
  for (const building of world.buildings) {
    if (building.team === team) count += building.queue.length;
  }
  return count;
}

export function canPlaceBuilding(world, kind, tx, ty) {
  const def = BUILDING_DEFS[kind];
  if (!def) return false;

  for (let y = ty; y < ty + def.h; y++) {
    for (let x = tx; x < tx + def.w; x++) {
      if (!isTileWalkable(world, x, y)) return false;
      if (resourceAt(world, x, y)) return false;
      if (unitAtTile(world, x, y)) return false;
    }
  }

  return true;
}

export function placeBuilding(world, team, kind, tx, ty) {
  const def = BUILDING_DEFS[kind];
  if (!def || !canPlaceBuilding(world, kind, tx, ty)) return null;
  if (!spend(world, team, def.cost)) return null;
  return createBuilding(world, kind, tx, ty, team, 0, false);
}

export function spawnUnit(world, type, team, tx, ty) {
  const unit = {
    id: world.nextUnitId++,
    type,
    team,
    x: tx * SUB + SUB / 2,
    y: ty * SUB + SUB / 2,
    path: [],
    pathIndex: 0,
    moveCharge: 0,
    task: null,
    carryType: null,
    carry: 0
  };
  world.units.push(unit);
  return unit;
}

function moveUnitTo(world, unit, tx, ty) {
  const start = unitTile(unit);
  if (start.x === tx && start.y === ty) {
    unit.path = [];
    unit.pathIndex = 0;
    return true;
  }

  const walkable = (x, y) => isTileWalkable(world, x, y);
  const path = findPath(world.map.width, world.map.height, walkable, start, { x: tx, y: ty }, {
    maxNodes: world.map.width * world.map.height
  });
  if (!path) return false;

  const simplified = simplifyPath(path, start, world.map.width, world.map.height, walkable);
  unit.path = simplified.map((tile) => ({
    x: tile.x * SUB + SUB / 2,
    y: tile.y * SUB + SUB / 2
  }));
  unit.pathIndex = 0;
  return true;
}

function findDropOff(world, team, type, unit) {
  const tile = unitTile(unit);
  let best = null;
  let bestDistance = Infinity;

  for (const building of world.buildings) {
    if (building.team !== team || !isBuildingComplete(building)) continue;
    const def = BUILDING_DEFS[building.kind];
    if (!def?.dropOff?.includes(type)) continue;

    const centerX = building.tx + building.w / 2;
    const centerY = building.ty + building.h / 2;
    const distance = Math.abs(centerX - tile.x) + Math.abs(centerY - tile.y);

    if (distance < bestDistance || (distance === bestDistance && (!best || building.id < best.id))) {
      best = building;
      bestDistance = distance;
    }
  }

  return best;
}

function pathToDropOff(world, unit, type) {
  const dropOff = findDropOff(world, unit.team, type, unit);
  if (!dropOff) return false;

  const adjacent = findAdjacentTile(
    world,
    dropOff.tx,
    dropOff.ty,
    dropOff.w,
    dropOff.h,
    unit.id
  );
  if (!adjacent) return false;
  if (!moveUnitTo(world, unit, adjacent.x, adjacent.y)) return false;

  if (unit.task) unit.task.dropOffId = dropOff.id;
  return true;
}

function pathToResource(world, unit, node, preferredIndex = 0) {
  const adjacent = findAdjacentTile(world, node.tx, node.ty, 1, 1, preferredIndex);
  if (!adjacent) return false;
  return moveUnitTo(world, unit, adjacent.x, adjacent.y);
}

function isAdjacentToResource(unit, node) {
  const tile = unitTile(unit);
  return (
    Math.abs(tile.x - node.tx) <= 1 &&
    Math.abs(tile.y - node.ty) <= 1 &&
    (tile.x !== node.tx || tile.y !== node.ty)
  );
}

function isAdjacentToBuilding(unit, building) {
  const tile = unitTile(unit);
  const inside =
    tile.x >= building.tx &&
    tile.x < building.tx + building.w &&
    tile.y >= building.ty &&
    tile.y < building.ty + building.h;
  if (inside) return false;

  return (
    tile.x >= building.tx - 1 &&
    tile.x <= building.tx + building.w &&
    tile.y >= building.ty - 1 &&
    tile.y <= building.ty + building.h
  );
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

    unit.task = null;
    if (moveUnitTo(world, unit, destination.x, destination.y)) issued++;
  });

  return issued > 0;
}

export function issueGather(world, unitIds, resourceId) {
  const node = resourceById(world, resourceId);
  if (!node || node.amount <= 0) return false;

  const villagers = world.units
    .filter((unit) => unitIds.includes(unit.id) && unit.type === "villager")
    .sort((first, second) => first.id - second.id);

  let issued = 0;

  villagers.forEach((unit, index) => {
    const adjacent = findAdjacentTile(world, node.tx, node.ty, 1, 1, index);
    if (!adjacent) {
      unit.task = null;
      return;
    }

    if (unit.carry > 0 && unit.carryType && unit.carryType !== node.type) {
      unit.task = {
        type: "gather",
        resourceId: node.id,
        carryType: unit.carryType,
        carry: unit.carry,
        progress: 0,
        phase: "toDropoff",
        dropOffId: null,
        nextResourceId: node.id
      };
      if (!pathToDropOff(world, unit, unit.carryType)) {
        unit.task = null;
        return;
      }
    } else {
      unit.carryType = node.type;
      unit.task = {
        type: "gather",
        resourceId: node.id,
        carryType: node.type,
        carry: unit.carry,
        progress: 0,
        phase: "toResource",
        dropOffId: null,
        nextResourceId: null
      };
      if (!moveUnitTo(world, unit, adjacent.x, adjacent.y)) {
        unit.task = null;
        return;
      }
    }

    issued++;
  });

  return issued > 0;
}

export function issueBuild(world, unitIds, buildingId) {
  const building = buildingById(world, buildingId);
  if (!building || isBuildingComplete(building)) return false;

  const villagers = world.units
    .filter((unit) => unitIds.includes(unit.id) && unit.type === "villager")
    .sort((first, second) => first.id - second.id);

  let issued = 0;

  villagers.forEach((unit, index) => {
    const adjacent = findAdjacentTile(
      world,
      building.tx,
      building.ty,
      building.w,
      building.h,
      index
    );
    if (!adjacent) {
      unit.task = null;
      return;
    }

    unit.task = { type: "build", buildingId: building.id, phase: "toBuild" };
    if (!moveUnitTo(world, unit, adjacent.x, adjacent.y)) {
      unit.task = null;
      return;
    }
    issued++;
  });

  return issued > 0;
}

function startDropOff(world, unit) {
  const task = unit.task;
  if (!task || task.type !== "gather") return;

  if (unit.carry <= 0) {
    const node = resourceById(world, task.resourceId);
    if (node && node.amount > 0) {
      task.phase = "toResource";
      if (!pathToResource(world, unit, node)) unit.task = null;
    } else {
      unit.task = null;
    }
    return;
  }

  task.phase = "toDropoff";
  task.progress = 0;
  if (!pathToDropOff(world, unit, unit.carryType)) unit.task = null;
}

function tickGatherTask(world, unit) {
  const task = unit.task;
  if (!task) return;

  if (task.phase === "toResource") {
    if (unit.path.length > 0) return;

    const node = resourceById(world, task.resourceId);
    if (!node || node.amount <= 0) {
      unit.task = null;
      return;
    }

    if (isAdjacentToResource(unit, node)) {
      task.phase = "gathering";
      task.progress = 0;
      return;
    }

    if (!pathToResource(world, unit, node)) unit.task = null;
    return;
  }

  if (task.phase === "gathering") {
    const node = resourceById(world, task.resourceId);
    if (!node || node.amount <= 0) {
      if (node) depleteResourceNode(world, node);
      startDropOff(world, unit);
      return;
    }

    task.progress += GATHER_PER_TICK;

    while (task.progress >= 100 && unit.carry < CARRY_CAPACITY && node.amount > 0) {
      task.progress -= 100;
      unit.carry += 1;
      task.carry = unit.carry;
      node.amount -= 1;
    }

    if (node.amount <= 0) depleteResourceNode(world, node);

    if (unit.carry >= CARRY_CAPACITY || node.amount <= 0) {
      startDropOff(world, unit);
    }
    return;
  }

  if (task.phase === "toDropoff") {
    if (unit.path.length > 0) return;

    let dropOff = task.dropOffId ? buildingById(world, task.dropOffId) : null;
    if (!dropOff || !isBuildingComplete(dropOff)) {
      if (!pathToDropOff(world, unit, unit.carryType)) {
        unit.task = null;
        return;
      }
      dropOff = buildingById(world, task.dropOffId);
      if (!dropOff) {
        unit.task = null;
        return;
      }
    }

    if (!isAdjacentToBuilding(unit, dropOff)) {
      if (!pathToDropOff(world, unit, unit.carryType)) unit.task = null;
      return;
    }

    const resources = getResources(world, unit.team);
    if (resources) resources[task.carryType] = (resources[task.carryType] || 0) + unit.carry;
    unit.carry = 0;
    task.carry = 0;
    task.progress = 0;

    const next =
      resourceById(world, task.nextResourceId) || resourceById(world, task.resourceId);
    task.nextResourceId = null;

    if (next && next.amount > 0) {
      task.resourceId = next.id;
      task.carryType = next.type;
      task.phase = "toResource";
      if (!pathToResource(world, unit, next)) unit.task = null;
    } else {
      unit.task = null;
    }
  }
}

function tickBuildTask(world, unit) {
  const task = unit.task;
  if (!task || task.type !== "build") return;

  const building = buildingById(world, task.buildingId);
  if (!building || isBuildingComplete(building)) {
    unit.task = null;
    return;
  }

  if (task.phase === "building" && !isAdjacentToBuilding(unit, building)) {
    task.phase = "toBuild";
  }

  if (task.phase === "toBuild") {
    if (unit.path.length > 0) return;

    if (isAdjacentToBuilding(unit, building)) {
      task.phase = "building";
      return;
    }

    const adjacent = findAdjacentTile(
      world,
      building.tx,
      building.ty,
      building.w,
      building.h,
      unit.id
    );
    if (!adjacent || !moveUnitTo(world, unit, adjacent.x, adjacent.y)) {
      unit.task = null;
    }
  }
}

function tickUnitTasks(world) {
  for (const unit of world.units) {
    if (!unit.task) continue;
    if (unit.task.type === "gather") {
      tickGatherTask(world, unit);
    } else if (unit.task.type === "build") {
      tickBuildTask(world, unit);
    }
  }
}

function tickConstruction(world) {
  for (const building of world.buildings) {
    if (isBuildingComplete(building)) continue;

    let builders = 0;
    for (const unit of world.units) {
      if (
        unit.task?.type === "build" &&
        unit.task.buildingId === building.id &&
        unit.task.phase === "building" &&
        isAdjacentToBuilding(unit, building)
      ) {
        builders++;
      }
    }

    if (builders > 0) {
      building.progress = Math.min(
        BUILD_PROGRESS_MAX,
        building.progress + builders * BUILD_PER_BUILDER_TICK
      );
    }

    if (isBuildingComplete(building)) {
      if (building.kind === "farm") addFarmFood(world, building);
      for (const unit of world.units) {
        if (unit.task?.type === "build" && unit.task.buildingId === building.id) {
          unit.task = null;
        }
      }
    }
  }
}

function findSpawnTile(world, building) {
  const candidates = perimeterTiles(building.tx, building.ty, building.w, building.h).filter(
    (tile) => isTileFree(world, tile.x, tile.y)
  );
  if (candidates.length === 0) return null;
  return candidates[building.id % candidates.length];
}

export function queueUnit(world, buildingId, unitType) {
  const building = buildingById(world, buildingId);
  if (!building || !isBuildingComplete(building)) return false;

  const def = BUILDING_DEFS[building.kind];
  const unitDef = UNIT_DEFS[unitType];
  if (!def?.trains?.includes(unitType) || !unitDef) return false;
  if (building.queue.length >= 5) return false;
  if (!canAfford(world, building.team, unitDef.cost)) return false;

  const population = getPopulation(world, building.team);
  const queued = getQueuedPopulation(world, building.team);
  const cap = getPopulationCap(world, building.team);
  if (population + queued >= cap) return false;

  if (!spend(world, building.team, unitDef.cost)) return false;
  building.queue.push({ type: unitType, remaining: unitDef.trainTime });
  return true;
}

function tickProduction(world) {
  for (const building of world.buildings) {
    if (!isBuildingComplete(building) || building.queue.length === 0) continue;

    const item = building.queue[0];
    if (item.remaining > 0) item.remaining -= 1;
    if (item.remaining > 0) continue;

    if (getPopulation(world, building.team) >= getPopulationCap(world, building.team)) {
      continue;
    }

    const spawn = findSpawnTile(world, building);
    if (!spawn) continue;

    spawnUnit(world, item.type, building.team, spawn.x, spawn.y);
    building.queue.shift();
  }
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

function moveUnits(world) {
  for (const unit of world.units) {
    if (unit.path.length === 0) {
      unit.moveCharge = 0;
      continue;
    }

    const tile = unitTile(unit);
    const factor = terrainSpeedPercent(world, tile.x, tile.y);
    const speed = UNIT_DEFS[unit.type]?.speed ?? 20;
    const gain = Math.max(0, Math.round((factor * speed) / 20));

    unit.moveCharge = Math.min(300, (unit.moveCharge || 0) + gain);

    while (unit.moveCharge >= 100 && unit.pathIndex < unit.path.length) {
      const waypoint = unit.path[unit.pathIndex];
      const dx = waypoint.x - unit.x;
      const dy = waypoint.y - unit.y;

      if (dx === 0 && dy === 0) {
        unit.pathIndex++;
        unit.moveCharge -= 100;
        continue;
      }

      const absX = Math.abs(dx);
      const absY = Math.abs(dy);

      if (absX <= 1 && absY <= 1) {
        unit.x = waypoint.x;
        unit.y = waypoint.y;
        unit.pathIndex++;
        unit.moveCharge -= 100;
        continue;
      }

      const stepX = Math.sign(dx);
      const stepY = Math.sign(dy);

      if (canStand(world, unit.x + stepX, unit.y + stepY)) {
        unit.x += stepX;
        unit.y += stepY;
        unit.moveCharge -= 100;
        continue;
      }

      if (canStand(world, unit.x + stepX, unit.y)) {
        unit.x += stepX;
        unit.moveCharge -= 100;
        continue;
      }

      if (canStand(world, unit.x, unit.y + stepY)) {
        unit.y += stepY;
        unit.moveCharge -= 100;
        continue;
      }

      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      break;
    }

    if (unit.pathIndex >= unit.path.length) {
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
    }
  }
}

export function tickWorld(world) {
  moveUnits(world);
  tickUnitTasks(world);
  tickConstruction(world);
  tickProduction(world);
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

export function worldChecksum(world) {
  const parts = [String(world.tick), String(world.terrainVersion)];

  for (const unit of world.units) {
    parts.push(
      `u${unit.id}:${unit.type}:${unit.team}:${unit.x}:${unit.y}:${unit.carry}:${unit.moveCharge}:${unit.task?.phase || "-"}`
    );
  }

  for (const building of world.buildings) {
    parts.push(
      `b${building.id}:${building.kind}:${building.team}:${building.progress}:${building.queue.length}`
    );
  }

  for (const player of world.players) {
    parts.push(
      `p${player.team}:${player.resources.food}:${player.resources.wood}:${player.resources.gold}:${player.resources.stone}:${player.resources.iron}`
    );
  }

  return checksumBytes(new TextEncoder().encode(parts.join("|")));
}
