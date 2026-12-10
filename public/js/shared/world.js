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

const RICH_SURFACE_AMOUNT = 400;
const INFINITE_AMOUNT = 1_000_000_000;

export const UNIT_DEFS = Object.freeze({
  villager: {
    name: "Крестьянин",
    speed: 20,
    military: false,
    hp: 25,
    attack: 3,
    armor: 0,
    range: 1,
    cooldown: 30,
    aggro: 6,
    cost: { food: 50 },
    trainTime: 240,
    pop: 1
  },
  militia: {
    name: "Ополченец",
    speed: 20,
    military: true,
    hp: 45,
    attack: 6,
    armor: 1,
    range: 1,
    cooldown: 30,
    aggro: 7,
    cost: { food: 60, wood: 20 },
    trainTime: 300,
    pop: 1
  },
  archer: {
    name: "Лучник",
    speed: 20,
    military: true,
    hp: 35,
    attack: 5,
    armor: 0,
    range: 5,
    cooldown: 40,
    aggro: 7,
    cost: { food: 40, wood: 40 },
    trainTime: 360,
    pop: 1
  },
  swordsman: {
    name: "Мечник",
    speed: 20,
    military: true,
    hp: 65,
    attack: 10,
    armor: 2,
    range: 1,
    cooldown: 30,
    aggro: 7,
    cost: { food: 60, iron: 20 },
    trainTime: 360,
    pop: 1
  },
  lightCavalry: {
    name: "Конный ополченец",
    speed: 30,
    military: true,
    hp: 55,
    attack: 7,
    armor: 1,
    range: 1,
    cooldown: 28,
    aggro: 8,
    cost: { food: 80, gold: 20 },
    trainTime: 360,
    pop: 1
  },
  horseArcher: {
    name: "Конный лучник",
    speed: 30,
    military: true,
    hp: 50,
    attack: 6,
    armor: 0,
    range: 4,
    cooldown: 36,
    aggro: 8,
    cost: { food: 40, wood: 60, gold: 20 },
    trainTime: 420,
    pop: 1
  },
  knight: {
    name: "Тяжёлый рыцарь",
    speed: 28,
    military: true,
    hp: 95,
    attack: 13,
    armor: 3,
    range: 1,
    cooldown: 32,
    aggro: 8,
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
    hp: 2000,
    armor: 0,
    pop: 10,
    dropOff: RESOURCE_KEYS,
    trains: ["villager"]
  },
  house: {
    name: "Дом",
    w: 2,
    h: 2,
    cost: { wood: 30 },
    hp: 600,
    armor: 0,
    pop: 5
  },
  barracks: {
    name: "Казарма",
    w: 2,
    h: 2,
    cost: { wood: 100 },
    hp: 1000,
    armor: 0,
    trains: ["militia", "archer"]
  },
  lumberCamp: {
    name: "Лесопилка",
    w: 2,
    h: 2,
    cost: { wood: 60 },
    hp: 500,
    armor: 0,
    dropOff: ["wood"]
  },
  mill: {
    name: "Мельница",
    w: 2,
    h: 2,
    cost: { wood: 80 },
    hp: 500,
    armor: 0,
    dropOff: ["food"]
  },
  mine: {
    name: "Шахта",
    w: 2,
    h: 2,
    cost: { wood: 75 },
    hp: 600,
    armor: 0,
    requiresTech: "mining",
    dropOff: ["gold", "stone", "iron"]
  },
  farm: {
    name: "Ферма",
    w: 2,
    h: 2,
    cost: { wood: 60 },
    hp: 400,
    armor: 0,
    requiresTech: "farming",
    food: 250
  }
});

export const BUILD_ORDER = ["house", "barracks", "lumberCamp", "mill", "mine", "farm"];

export const TECH_DEFS = Object.freeze({
  mining: {
    name: "Горное дело",
    description: "Открывает шахты на богатых месторождениях 2×2.",
    cost: { wood: 100, stone: 50 },
    time: 400
  },
  farming: {
    name: "Земледелие",
    description: "Открывает строительство ферм.",
    cost: { food: 100, wood: 100 },
    time: 400
  }
});

function buildFormation(count) {
  const side = Math.max(1, Math.ceil(Math.sqrt(count)));
  const start = -Math.floor((side - 1) / 2);
  const offsets = [];

  for (let y = 0; y < side; y++) {
    for (let x = 0; x < side; x++) {
      offsets.push({ x: start + x, y: start + y });
      if (offsets.length >= count) return offsets;
    }
  }

  return offsets;
}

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

export function createEmptyWorld(map) {
  return {
    map,
    blocked: new Uint8Array(map.width * map.height),
    buildings: [],
    units: [],
    resourceNodes: [],
    resourceByTile: new Map(),
    deposits: [],
    effects: [],
    result: null,
    ai: null,
    players: [
      {
        id: 0,
        team: 0,
        resources: { food: 0, wood: 0, gold: 0, stone: 0, iron: 0 },
        techs: { mining: false, farming: false },
        research: null
      },
      {
        id: 1,
        team: 1,
        resources: { food: 0, wood: 0, gold: 0, stone: 0, iron: 0 },
        techs: { mining: false, farming: false },
        research: null
      }
    ],
    nextUnitId: 1,
    nextBuildingId: 1,
    nextResourceId: 1,
    terrainVersion: 0,
    tick: 0
  };
}

function spawnNear(world, type, team, tx, ty) {
  let spot = null;

  for (let radius = 0; radius < 10 && !spot; radius++) {
    for (let dy = -radius; dy <= radius && !spot; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const x = tx + dx;
        const y = ty + dy;
        if (isTileWalkable(world, x, y) && !unitAtTile(world, x, y)) {
          spot = { x, y };
          break;
        }
      }
    }
  }

  if (!spot) return null;
  return spawnUnit(world, type, team, spot.x, spot.y);
}

// Приводит стартовые условия команд к симметричным для онлайна.
// Карта остаётся общей демо-картой, но здания, юниты, лимит и ресурсы равны.
export function prepareArena(world) {
  const extraHouse = world.buildings.find(
    (building) =>
      building.team === 1 &&
      building.kind === "house" &&
      building.tx === world.map.width - 6
  );

  if (extraHouse) {
    destroyBuilding(world, extraHouse);
    world.effects.length = 0;
  }

  const extraMilitia = world.units.find(
    (unit) => unit.team === 1 && unit.type === "militia"
  );
  if (extraMilitia) {
    const index = world.units.indexOf(extraMilitia);
    if (index >= 0) world.units.splice(index, 1);
  }

  const spots = [
    [world.map.width - 10, world.map.height - 9],
    [world.map.width - 11, world.map.height - 9],
    [world.map.width - 12, world.map.height - 9],
    [world.map.width - 9, world.map.height - 9]
  ];

  for (const [x, y] of spots) {
    spawnNear(world, "villager", 1, x, y);
  }

  const resources = { food: 300, wood: 300, gold: 200, stone: 150, iron: 100 };
  world.players[0].resources = { ...resources };
  world.players[1].resources = { ...resources };
  world.result = null;

  return world;
}

export function createDemoWorld(map, options = {}) {
  const playerMultiplier = options.playerResourceMultiplier ?? 1;
  const world = {
    map,
    blocked: new Uint8Array(map.width * map.height),
    buildings: [],
    units: [],
    resourceNodes: [],
    resourceByTile: new Map(),
    deposits: (map.richDeposits || []).map((deposit) => ({
      ...deposit,
      mineBuildingId: null
    })),
    effects: [],
    result: null,
    ai: options.ai
      ? {
          team: 1,
          decisionTimer: 0,
          attackTimer: 0,
          unitToggle: 0,
          truceUntil: options.aiTruceTicks ?? 0
        }
      : null,
    players: [
      {
        id: 0,
        team: 0,
        resources: {
          food: 200 * playerMultiplier,
          wood: 200 * playerMultiplier,
          gold: 100 * playerMultiplier,
          stone: 100 * playerMultiplier,
          iron: 50 * playerMultiplier
        },
        techs: { mining: false, farming: false },
        research: null
      },
      {
        id: 1,
        team: 1,
        resources: { food: 300, wood: 300, gold: 200, stone: 100, iron: 50 },
        techs: { mining: false, farming: false },
        research: null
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
  addPrebuilt("house", map.width - 6, map.height - 13, 1);
  addPrebuilt("barracks", map.width - 13, map.height - 12, 1);

  const richByTile = new Map();
  for (const deposit of world.deposits) {
    for (let y = deposit.ty; y < deposit.ty + deposit.h; y++) {
      for (let x = deposit.tx; x < deposit.tx + deposit.w; x++) {
        richByTile.set(y * map.width + x, deposit);
      }
    }
  }

  // Ресурсные жилы
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const index = y * map.width + x;
      const type = NODE_RESOURCE[map.tiles[index]];
      if (!type) continue;
      if (world.blocked[index]) continue;

      const deposit = richByTile.get(index);
      if (deposit) {
        addResourceNode(world, type, x, y, RICH_SURFACE_AMOUNT, "map", {
          tier: "rich",
          depositId: deposit.id,
          speedMultiplier: 1
        });
      } else {
        addResourceNode(world, type, x, y, NODE_AMOUNT[type], "map");
      }
    }
  }

  for (const site of map.fishSites || []) {
    addResourceNode(world, "fish", site.x, site.y, INFINITE_AMOUNT, "fish", {
      tier: "fish",
      infinite: true,
      speedMultiplier: 0.5,
      resource: "food"
    });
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
    hp: def.hp,
    maxHp: def.hp,
    queue: [],
    rally: null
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
  addResourceNode(world, "food", building.tx, building.ty, BUILDING_DEFS.farm.food, "farm", {
    tier: "farm",
    speedMultiplier: 1.5,
    resource: "food"
  });
}

function activateMineDeposit(world, building) {
  const deposit = world.deposits.find((item) => item.id === building.depositId);
  if (!deposit) return;

  for (const node of [...world.resourceNodes]) {
    if (node.depositId !== deposit.id) continue;
    const index = indexOf(world.map, node.tx, node.ty);
    const position = world.resourceNodes.indexOf(node);
    if (position >= 0) world.resourceNodes.splice(position, 1);
    world.resourceByTile.delete(index);
  }

  addResourceNode(
    world,
    deposit.type,
    building.tx,
    building.ty,
    INFINITE_AMOUNT,
    "mine",
    {
      tier: "mine",
      depositId: deposit.id,
      infinite: true,
      speedMultiplier: 1,
      resource: deposit.type
    }
  );
}

function addResourceNode(world, type, tx, ty, amount, source, options = {}) {
  const index = indexOf(world.map, tx, ty);
  if (world.resourceByTile.has(index)) return null;

  const node = {
    id: world.nextResourceId++,
    type,
    tx,
    ty,
    amount,
    maxAmount: amount,
    source,
    tier: options.tier || "normal",
    depositId: options.depositId || null,
    infinite: Boolean(options.infinite),
    depleted: false,
    speedMultiplier:
      options.speedMultiplier ?? (source === "farm" ? 1.5 : type === "fish" ? 0.5 : 1),
    resource: options.resource || (type === "fish" ? "food" : type)
  };

  world.resourceNodes.push(node);
  world.resourceByTile.set(index, node);

  // Лес, ягоды и рыба проходимы/на воде; рудные жилы и камни перекрывают путь.
  if (
    source !== "farm" &&
    source !== "fish" &&
    (type === "gold" || type === "iron" || type === "stone")
  ) {
    world.blocked[index] = 1;
  }
  return node;
}

function depleteResourceNode(world, node) {
  if (node.infinite) return;

  if (node.tier === "rich") {
    node.depleted = true;
    node.infinite = true;
    node.amount = 0;
    node.speedMultiplier = 0.25;
    return;
  }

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

export function setRally(world, buildingId, tx, ty) {
  const building = buildingById(world, buildingId);
  if (!building) return false;
  if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) return false;
  building.rally = { x: tx, y: ty };
  return true;
}

export function buildingAtTile(world, tx, ty) {
  for (const building of world.buildings) {
    if (tx >= building.tx && tx < building.tx + building.w && ty >= building.ty && ty < building.ty + building.h) {
      return building;
    }
  }
  return null;
}

export function unitNearTile(world, tx, ty, team = null, radius = 1) {
  let best = null;
  let bestDistance = Infinity;

  for (const unit of world.units) {
    if (team !== null && unit.team !== team) continue;
    const tile = unitTile(unit);
    const distance = Math.max(Math.abs(tile.x - tx), Math.abs(tile.y - ty));
    if (distance <= radius && distance < bestDistance) {
      best = unit;
      bestDistance = distance;
    }
  }

  return best;
}

export function getPlayer(world, team) {
  return world.players.find((player) => player.team === team) || null;
}

export function getResources(world, team) {
  return getPlayer(world, team)?.resources || null;
}

export function getPlayerTechs(world, team) {
  return getPlayer(world, team)?.techs || null;
}

export function hasTech(world, team, tech) {
  return Boolean(getPlayer(world, team)?.techs?.[tech]);
}

export function queueResearch(world, team, tech) {
  const player = getPlayer(world, team);
  const def = TECH_DEFS[tech];
  if (!player || !def || player.techs[tech] || player.research) return false;
  if (!canAfford(world, team, def.cost)) return false;
  if (!spend(world, team, def.cost)) return false;
  player.research = { tech, remaining: def.time };
  return true;
}

function tickResearch(world) {
  for (const player of world.players) {
    if (!player.research) continue;
    player.research.remaining -= 1;
    if (player.research.remaining <= 0) {
      player.techs[player.research.tech] = true;
      player.research = null;
    }
  }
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

export function canPlaceBuilding(world, kind, tx, ty, team = 0) {
  const def = BUILDING_DEFS[kind];
  if (!def) return false;
  if (def.requiresTech && !hasTech(world, team, def.requiresTech)) return false;

  if (kind === "mine") {
    const deposit = world.deposits.find(
      (item) => item.tx === tx && item.ty === ty && !item.mineBuildingId
    );
    if (!deposit) return false;
    if (buildingAtTile(world, tx, ty)) return false;
    return true;
  }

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
  if (!def || !canPlaceBuilding(world, kind, tx, ty, team)) return null;
  if (!spend(world, team, def.cost)) return null;

  const building = createBuilding(world, kind, tx, ty, team, 0, false);

  if (kind === "mine") {
    const deposit = world.deposits.find(
      (item) => item.tx === tx && item.ty === ty && !item.mineBuildingId
    );
    if (deposit) {
      deposit.mineBuildingId = building.id;
      building.depositId = deposit.id;
    }
  }

  return building;
}

export function spawnUnit(world, type, team, tx, ty) {
  const def = UNIT_DEFS[type];
  const unit = {
    id: world.nextUnitId++,
    type,
    team,
    x: tx * SUB + SUB / 2,
    y: ty * SUB + SUB / 2,
    hp: def?.hp ?? 25,
    maxHp: def?.hp ?? 25,
    cooldown: 0,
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
  const formation = buildFormation(selected.length);

  selected.forEach((unit, index) => {
    const offset = formation[index] || { x: 0, y: 0 };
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
  if (!node || (!node.infinite && node.amount <= 0)) return false;

  const resourceType = node.resource || node.type;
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

    if (unit.carry > 0 && unit.carryType && unit.carryType !== resourceType) {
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
      unit.carryType = resourceType;
      unit.task = {
        type: "gather",
        resourceId: node.id,
        carryType: resourceType,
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

function nearestEnemyUnit(world, unit, radius) {
  const tile = unitTile(unit);
  let best = null;
  let bestDistance = Infinity;

  for (const other of world.units) {
    if (other.team === unit.team) continue;
    const otherTile = unitTile(other);
    const distance = Math.max(
      Math.abs(otherTile.x - tile.x),
      Math.abs(otherTile.y - tile.y)
    );
    if (distance <= radius && distance < bestDistance) {
      best = other;
      bestDistance = distance;
    }
  }

  return best;
}

function nearestEnemyEntity(world, unit, radius) {
  const enemyUnit = nearestEnemyUnit(world, unit, radius);
  if (enemyUnit) return { kind: "unit", id: enemyUnit.id, entity: enemyUnit };

  const tile = unitTile(unit);
  let best = null;
  let bestDistance = Infinity;

  for (const building of world.buildings) {
    if (building.team === unit.team) continue;
    const bx = Math.max(building.tx, Math.min(building.tx + building.w - 1, tile.x));
    const by = Math.max(building.ty, Math.min(building.ty + building.h - 1, tile.y));
    const distance = Math.max(Math.abs(bx - tile.x), Math.abs(by - tile.y));
    if (distance <= radius && distance < bestDistance) {
      best = building;
      bestDistance = distance;
    }
  }

  return best ? { kind: "building", id: best.id, entity: best } : null;
}

function nearestBuildingTile(unit, building) {
  const tile = unitTile(unit);
  return {
    x: Math.max(building.tx, Math.min(building.tx + building.w - 1, tile.x)),
    y: Math.max(building.ty, Math.min(building.ty + building.h - 1, tile.y))
  };
}

function inAttackRange(unit, target, targetKind) {
  const tile = unitTile(unit);
  const targetTile = targetKind === "unit" ? unitTile(target) : nearestBuildingTile(unit, target);
  const range = UNIT_DEFS[unit.type]?.range ?? 1;
  return (
    Math.max(Math.abs(tile.x - targetTile.x), Math.abs(tile.y - targetTile.y)) <= range
  );
}

function pathToAttackTarget(world, unit, target, targetKind) {
  let adjacent = null;

  if (targetKind === "unit") {
    const tile = unitTile(target);
    adjacent = findAdjacentTile(world, tile.x, tile.y, 1, 1, unit.id);
  } else {
    adjacent = findAdjacentTile(world, target.tx, target.ty, target.w, target.h, unit.id);
  }

  if (!adjacent) return false;
  return moveUnitTo(world, unit, adjacent.x, adjacent.y);
}

function addEffect(world, type, x1, y1, x2, y2) {
  world.effects.push({
    type,
    x1,
    y1,
    x2,
    y2,
    ttl: type === "arrow" ? 5 : 3
  });
}

function destroyUnit(world, unit) {
  const index = world.units.indexOf(unit);
  if (index >= 0) world.units.splice(index, 1);
}

function removeResourceNodeSilently(world, node) {
  const index = indexOf(world.map, node.tx, node.ty);
  const position = world.resourceNodes.findIndex((item) => item.id === node.id);
  if (position >= 0) world.resourceNodes.splice(position, 1);
  world.resourceByTile.delete(index);
}

function destroyBuilding(world, building) {
  const index = world.buildings.indexOf(building);
  if (index < 0) return;
  world.buildings.splice(index, 1);

  const farmNode = world.resourceByTile.get(indexOf(world.map, building.tx, building.ty));
  if (farmNode && farmNode.source === "farm") removeResourceNodeSilently(world, farmNode);

  const deposit =
    building.kind === "mine" && building.depositId
      ? world.deposits.find((item) => item.id === building.depositId)
      : null;
  const mineNode = deposit
    ? world.resourceByTile.get(indexOf(world.map, building.tx, building.ty))
    : null;
  const activatedMine = Boolean(mineNode && mineNode.source === "mine");
  if (activatedMine) removeResourceNodeSilently(world, mineNode);
  if (deposit) deposit.mineBuildingId = null;

  for (let y = building.ty; y < building.ty + building.h; y++) {
    for (let x = building.tx; x < building.tx + building.w; x++) {
      if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) continue;
      const tileIndex = indexOf(world.map, x, y);
      if (!isTileCoveredByBuilding(world, x, y) && !world.resourceByTile.has(tileIndex)) {
        world.blocked[tileIndex] = 0;
      }
    }
  }

  if (activatedMine && deposit) {
    for (let y = deposit.ty; y < deposit.ty + deposit.h; y++) {
      for (let x = deposit.tx; x < deposit.tx + deposit.w; x++) {
        const node = addResourceNode(world, deposit.type, x, y, 0, "map", {
          tier: "rich",
          depositId: deposit.id,
          infinite: true,
          speedMultiplier: 0.25,
          resource: deposit.type
        });
        if (node) node.depleted = true;
      }
    }
  }

  for (const unit of world.units) {
    if (unit.task?.type === "build" && unit.task.buildingId === building.id) {
      unit.task = null;
    }
  }

  addEffect(
    world,
    "hit",
    (building.tx + building.w / 2) * SUB,
    (building.ty + building.h / 2) * SUB,
    (building.tx + building.w / 2) * SUB,
    (building.ty + building.h / 2) * SUB
  );
}

function damageTarget(world, attacker, target, targetKind) {
  const attackDef = UNIT_DEFS[attacker.type];
  const armor =
    targetKind === "unit"
      ? UNIT_DEFS[target.type]?.armor ?? 0
      : BUILDING_DEFS[target.kind]?.armor ?? 0;
  const damage = Math.max(1, (attackDef?.attack ?? 1) - armor);
  target.hp -= damage;
  attacker.cooldown = attackDef?.cooldown ?? 30;

  if (targetKind === "unit") {
    addEffect(
      world,
      attackDef?.range > 1 ? "arrow" : "hit",
      attacker.x,
      attacker.y,
      target.x,
      target.y
    );
  } else {
    const tx = (target.tx + target.w / 2) * SUB;
    const ty = (target.ty + target.h / 2) * SUB;
    addEffect(world, attackDef?.range > 1 ? "arrow" : "hit", attacker.x, attacker.y, tx, ty);
  }

  if (target.hp <= 0) {
    if (targetKind === "unit") destroyUnit(world, target);
    else destroyBuilding(world, target);
    return true;
  }

  return false;
}

export function issueAttack(world, unitIds, targetKind, targetId) {
  const target =
    targetKind === "unit"
      ? world.units.find((unit) => unit.id === targetId)
      : buildingById(world, targetId);
  if (!target) return false;

  const units = world.units.filter(
    (unit) => unitIds.includes(unit.id) && unit.team !== target.team
  );
  let issued = 0;

  for (const unit of units) {
    unit.task = { type: "attack", targetKind, targetId };
    if (inAttackRange(unit, target, targetKind)) {
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      issued++;
    } else if (pathToAttackTarget(world, unit, target, targetKind)) {
      issued++;
    } else {
      unit.task = null;
    }
  }

  return issued > 0;
}

function tickCombat(world) {
  for (const unit of world.units) {
    if (unit.cooldown > 0) unit.cooldown--;
  }

  for (const unit of [...world.units]) {
    if (!world.units.includes(unit)) continue;
    const task = unit.task;

    if (task?.type === "attack") {
      let target =
        task.targetKind === "unit"
          ? world.units.find((item) => item.id === task.targetId)
          : buildingById(world, task.targetId);

      if (!target) {
        unit.task = null;
        continue;
      }

      if (task.targetKind === "building") {
        const defender = nearestEnemyUnit(world, unit, 3);
        if (defender) {
          task.targetKind = "unit";
          task.targetId = defender.id;
          target = defender;
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
        }
      }

      if (inAttackRange(unit, target, task.targetKind)) {
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
        if (unit.cooldown <= 0) {
          const killed = damageTarget(world, unit, target, task.targetKind);
          if (killed) unit.task = null;
        }
      } else if (unit.path.length === 0) {
        if (!pathToAttackTarget(world, unit, target, task.targetKind)) {
          unit.task = null;
        }
      }

      continue;
    }

    if (!unit.task && unit.path.length === 0 && UNIT_DEFS[unit.type]?.military) {
      const enemy = nearestEnemyEntity(world, unit, UNIT_DEFS[unit.type].aggro ?? 7);
      if (enemy) {
        unit.task = { type: "attack", targetKind: enemy.kind, targetId: enemy.id };
        if (!inAttackRange(unit, enemy.entity, enemy.kind)) {
          if (!pathToAttackTarget(world, unit, enemy.entity, enemy.kind)) {
            unit.task = null;
          }
        }
      }
    }
  }
}

function nearestResourceFor(world, unit, types) {
  const tile = unitTile(unit);
  let best = null;
  let bestDistance = Infinity;

  for (const node of world.resourceNodes) {
    if (!types.includes(node.type) || node.amount <= 0) continue;
    const distance = Math.abs(node.tx - tile.x) + Math.abs(node.ty - tile.y);
    if (distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }

  return best;
}

function tickAI(world) {
  const ai = world.ai;
  if (!ai || world.result) return;

  if (ai.attackTimer > 0) ai.attackTimer--;
  ai.decisionTimer++;

  if (ai.decisionTimer < 40) return;
  ai.decisionTimer = 0;

  const team = ai.team;
  const town = world.buildings.find(
    (building) => building.team === team && building.kind === "town" && isBuildingComplete(building)
  );
  const barracks = world.buildings.find(
    (building) => building.team === team && building.kind === "barracks" && isBuildingComplete(building)
  );

  for (const unit of world.units) {
    if (unit.team !== team || unit.type !== "villager" || unit.task || unit.path.length > 0) {
      continue;
    }
    const node = nearestResourceFor(world, unit, ["food", "wood", "gold"]);
    if (node) issueGather(world, [unit.id], node.id);
  }

  const villagers = world.units.filter((unit) => unit.team === team && unit.type === "villager").length;
  if (town && town.queue.length === 0 && villagers < 6) {
    queueUnit(world, town.id, "villager");
  }

  if (barracks && barracks.queue.length === 0) {
    const type = ai.unitToggle % 2 === 0 ? "militia" : "archer";
    ai.unitToggle++;
    queueUnit(world, barracks.id, type);
  }

  const army = world.units.filter(
    (unit) => unit.team === team && UNIT_DEFS[unit.type]?.military
  );

  const enemyTeam = 1 - team;

  if (world.tick >= ai.truceUntil && army.length >= 4 && ai.attackTimer <= 0) {
    const playerTown = world.buildings.find(
      (building) => building.team === enemyTeam && building.kind === "town"
    );
    const playerBuilding = world.buildings.find((building) => building.team === enemyTeam);
    const playerUnit = world.units.find((unit) => unit.team === enemyTeam);
    const target = playerTown || playerBuilding || playerUnit;

    if (target) {
      const targetKind = target.kind ? "building" : "unit";
      issueAttack(world, army.map((unit) => unit.id), targetKind, target.id);
      ai.attackTimer = 600;
    }
  }
}

function tickEffects(world) {
  if (world.effects.length === 0) return;
  for (const effect of world.effects) effect.ttl--;
  world.effects = world.effects.filter((effect) => effect.ttl > 0);
}

function checkResult(world) {
  if (world.result) return;

  const playerTowns = world.buildings.filter(
    (building) => building.team === 0 && building.kind === "town"
  ).length;
  const enemyTowns = world.buildings.filter(
    (building) => building.team === 1 && building.kind === "town"
  ).length;

  if (playerTowns === 0 && enemyTowns === 0) {
    world.result = { winner: null, reason: "Обе ратуши уничтожены" };
  } else if (playerTowns === 0) {
    world.result = { winner: 1, reason: "Ваша ратуша уничтожена" };
  } else if (enemyTowns === 0) {
    world.result = { winner: 0, reason: "Ратуша противника уничтожена" };
  }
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
    if (!node || (!node.infinite && node.amount <= 0)) {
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
    if (!node || (!node.infinite && node.amount <= 0)) {
      if (node) depleteResourceNode(world, node);
      startDropOff(world, unit);
      return;
    }

    const multiplier = node.speedMultiplier ?? 1;
    task.progress =
      (task.progress || 0) + Math.round(GATHER_PER_TICK * 1000 * multiplier);

    while (
      task.progress >= 100000 &&
      unit.carry < CARRY_CAPACITY &&
      (node.infinite || node.amount > 0)
    ) {
      task.progress -= 100000;
      unit.carry += 1;
      task.carry = unit.carry;

      if (!node.infinite) {
        node.amount -= 1;
        if (node.amount <= 0) {
          depleteResourceNode(world, node);
          break;
        }
      }
    }

    if (unit.carry >= CARRY_CAPACITY) {
      startDropOff(world, unit);
      return;
    }

    if (!node.infinite && node.amount <= 0) {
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
      if (building.kind === "mine") activateMineDeposit(world, building);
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

    const unit = spawnUnit(world, item.type, building.team, spawn.x, spawn.y);
    building.queue.shift();

    if (building.rally) {
      const node = resourceAt(world, building.rally.x, building.rally.y);
      if (unit.type === "villager" && node) {
        issueGather(world, [unit.id], node.id);
      } else {
        issueMove(world, [unit.id], building.rally.x, building.rally.y);
      }
    }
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
  if (world.result) return;

  moveUnits(world);
  tickUnitTasks(world);
  tickCombat(world);
  tickConstruction(world);
  tickProduction(world);
  tickResearch(world);
  tickAI(world);
  tickEffects(world);
  separateUnits(world);
  checkResult(world);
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
      `u${unit.id}:${unit.type}:${unit.team}:${unit.x}:${unit.y}:${unit.hp}:${unit.cooldown}:${unit.carry}:${unit.moveCharge}:${unit.task?.type || "-"}:${unit.task?.phase || "-"}:${unit.task?.targetId || "-"}`
    );
  }

  for (const building of world.buildings) {
    parts.push(
      `b${building.id}:${building.kind}:${building.team}:${building.progress}:${building.hp}:${building.queue.length}`
    );
  }

  for (const player of world.players) {
    parts.push(
      `p${player.team}:${player.resources.food}:${player.resources.wood}:${player.resources.gold}:${player.resources.stone}:${player.resources.iron}:${player.techs?.mining ? 1 : 0}:${player.techs?.farming ? 1 : 0}:${player.research?.tech || "-"}:${player.research?.remaining || 0}`
    );
  }

  if (world.ai) {
    parts.push(
      `ai:${world.ai.attackTimer}:${world.ai.decisionTimer}:${world.ai.unitToggle}:${world.ai.truceUntil}`
    );
  }

  if (world.result) {
    parts.push(`result:${world.result.winner}:${world.result.reason}`);
  }

  parts.push(`effects:${world.effects.length}`);

  return checksumBytes(new TextEncoder().encode(parts.join("|")));
}
