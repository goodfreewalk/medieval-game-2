import { TERRAIN, TERRAIN_INFO, PLAYER_COLORS } from "./constants.js";
import {
  findPath,
  findNearestWalkable,
  simplifyPath,
  hasLineOfSight
} from "./pathfinding.js";
import { checksumBytes } from "./checksum.js";

// Сетка движения: 16 подтайлов на тайл. Целочисленные координаты
// нужны, чтобы симуляция одинаково считалась на клиенте и сервере.
export const SUB = 16;
export const TICK_MS = 50;

export const CARRY_CAPACITY = 10;
// Скорость добычи: 3 за тик = 0.6 ресурса в секунду (было 2 — экономика
// не успевала за стройкой и исследованиями, боты и игроки застревали без ресурсов).
export const GATHER_PER_TICK = 3;
export const BUILD_PROGRESS_MAX = 10000;
export const BUILD_PER_BUILDER_TICK = 10; // 2% в секунду на строителя
export const REPAIR_PER_BUILDER_TICK = 3; // ремонт медленнее строительства
export const AUTO_ASSIST_RADIUS = 10;
export const MAX_UNITS_PER_TILE = 5;
export const UNIT_SEPARATION = 10;
export const FOREST_RANGED_DAMAGE_MULTIPLIER = 0.5;
// Ближний бой: удар вплотную (в пределах ~1.25 подтайла), а не через клетку.
export const MELEE_ATTACK_RANGE = 20;
export const ENEMY_TOWN_BUILD_RADIUS = 16;
export const MARKET_LOT = 10;
// Ожидание между сделками отменено (m76); константа оставлена для совместимости.
export const MARKET_COOLDOWN_TICKS = 0;
export const MARKET_MAX_LOTS = 10;
// Минимальное расстояние между башнями в обычной игре (в клетках).
export const TOWER_MIN_DISTANCE = 8;
export function towerSpacingRadius(world) {
  return world?.mode === "raids" ? 2 : TOWER_MIN_DISTANCE;
}
export const MARKET_PRESSURE_MAX = 6;
export const MARKET_DRIFT_INTERVAL = 200;
export const MARKET_MAX_SHIFT = 1;
export const MARKET_PRICES = Object.freeze({
  food: { sell: 2, buy: 4 },
  wood: { sell: 2, buy: 4 },
  stone: { sell: 3, buy: 5 },
  iron: { sell: 5, buy: 9 }
});

function createEmptyMarket() {
  return { food: 0, wood: 0, stone: 0, iron: 0 };
}

function ensureMarket(player) {
  if (!player) return createEmptyMarket();
  if (!player.market || typeof player.market !== "object") {
    player.market = createEmptyMarket();
  }
  for (const resource of Object.keys(MARKET_PRICES)) {
    const value = Number(player.market[resource]);
    player.market[resource] = Number.isFinite(value)
      ? Math.max(-MARKET_PRESSURE_MAX, Math.min(MARKET_PRESSURE_MAX, Math.trunc(value)))
      : 0;
  }
  return player.market;
}

// Текущая цена ресурса за один лот (MARKET_LOT единиц): спрос/предложение
// сдвигают её на небольшую величину, а со временем цена возвращается к базовой.
export function getMarketPrice(world, owner, resource) {
  const base = MARKET_PRICES[resource];
  if (!base) return null;
  const player = getPlayer(world, owner);
  const pressure = player ? ensureMarket(player)[resource] || 0 : 0;
  const shift = Math.max(-MARKET_MAX_SHIFT, Math.min(MARKET_MAX_SHIFT, pressure));
  const sell = Math.max(1, base.sell + shift);
  const buy = Math.max(sell + 1, base.buy + shift);
  return { resource, sell, buy, shift, pressure };
}

// Режим «Набеги»: один игрок или два союзника против трёх волн с краёв карты.
export const RAID_OWNER = 100;
export const RAID_TEAM = 2;
export const RAID_HUMAN_TEAM = 1;
export const RAID_FIRST_WAVE_TICK = 3000; // 150 секунд до первой волны
export const RAID_WAVE_INTERVAL_TICK = 3000; // далее волна каждые 150 секунд
export const RAID_WARNING_TICKS = 400; // предупреждение за 20 секунд
export const RAID_COOP_SCALE = 1.5; // в кооперативе вдвое не умножаем — играть легче
export const RAID_WAVE_PLAN = Object.freeze([
  {
    sides: ["north"],
    units: { militia: 4, archer: 2 }
  },
  {
    sides: ["east", "south"],
    units: { militia: 4, archer: 4, swordsman: 2 }
  },
  {
    sides: ["west", "north"],
    units: { swordsman: 4, archer: 4, lightCavalry: 2, horseArcher: 2 }
  }
]);
// Награда за отбитую волну: удвоена в m50 и ещё +30% в m52.
export const RAID_WAVE_BONUSES = Object.freeze({
  1: Object.freeze({ food: 520, wood: 390, gold: 260, stone: 130, iron: 65 }),
  2: Object.freeze({ food: 650, wood: 520, gold: 390, stone: 195, iron: 65 })
});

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
    requiresTech: "knighthood",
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
  warehouse: {
    name: "Склад",
    w: 2,
    h: 2,
    cost: { wood: 40 },
    hp: 350,
    armor: 0,
    dropOff: RESOURCE_KEYS
  },
  market: {
    name: "Рынок",
    w: 2,
    h: 2,
    cost: { wood: 100, gold: 50 },
    hp: 600,
    armor: 0,
    market: true
  },
  barracks: {
    name: "Казарма",
    w: 3,
    h: 3,
    cost: { wood: 100 },
    hp: 1000,
    armor: 0,
    trains: ["militia", "archer"]
  },
  stable: {
    name: "Конюшня",
    w: 3,
    h: 3,
    cost: { wood: 100, stone: 50 },
    hp: 900,
    armor: 0,
    requiresAge: 1,
    trains: ["lightCavalry", "horseArcher", "knight"]
  },
  tower: {
    name: "Башня",
    w: 1,
    h: 1,
    cost: { wood: 80, stone: 40 },
    hp: 450,
    armor: 1,
    requiresAge: 1,
    tower: true,
    attack: 5,
    range: 5,
    attackCooldown: 50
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
    w: 1,
    h: 1,
    cost: { wood: 75 },
    hp: 600,
    armor: 0,
    requiresTech: "mining"
  },
  farm: {
    name: "Ферма",
    w: 3,
    h: 3,
    cost: { wood: 60 },
    hp: 400,
    armor: 0,
    requiresTech: "farming",
    food: 250
  }
});

export const BUILD_ORDER = [
  "house",
  "warehouse",
  "market",
  "barracks",
  "stable",
  "tower",
  "lumberCamp",
  "mill",
  "mine",
  "farm"
];

export const TECH_DEFS = Object.freeze({
  mining: {
    name: "Горное дело",
    description: "Открывает шахты на рудных клетках.",
    cost: { wood: 100, stone: 50 },
    time: 400,
    building: "town"
  },
  farming: {
    name: "Земледелие",
    description: "Открывает строительство ферм.",
    cost: { food: 100, wood: 100 },
    time: 400,
    building: "town"
  },
  castleAge: {
    name: "Эпоха замков",
    description: "Открывает конюшню и башни.",
    cost: { food: 300, wood: 250, gold: 150 },
    time: 1200,
    building: "town",
    age: 1
  },
  knighthood: {
    name: "Рыцарство",
    description: "Открывает тяжёлого рыцаря в конюшне.",
    cost: { food: 200, gold: 100, iron: 100 },
    time: 1000,
    building: "stable",
    requires: "castleAge"
  },
  hardenedAxes: {
    name: "Закалённые топоры",
    description: "+15% к добыче дерева.",
    cost: { wood: 60, gold: 20 },
    time: 400,
    building: "lumberCamp",
    bonus: { wood: 0.15 }
  },
  sawmill: {
    name: "Пилорама",
    description: "+20% к добыче дерева.",
    cost: { wood: 120, gold: 50 },
    time: 600,
    building: "lumberCamp",
    requires: "hardenedAxes",
    bonus: { wood: 0.2 }
  },
  lumberGuild: {
    name: "Лесная артель",
    description: "+15% к добыче дерева.",
    cost: { wood: 150, gold: 80 },
    time: 800,
    building: "lumberCamp",
    requires: "sawmill",
    bonus: { wood: 0.15 }
  },
  millstones: {
    name: "Жернова",
    description: "+15% к еде с ферм и ягодников.",
    cost: { wood: 60, stone: 30 },
    time: 400,
    building: "mill",
    bonus: { food: 0.15 }
  },
  cropRotation: {
    name: "Севооборот",
    description: "+20% к еде с ферм и ягодников.",
    cost: { wood: 100, food: 50 },
    time: 600,
    building: "mill",
    requires: "millstones",
    bonus: { food: 0.2 }
  },
  millDrive: {
    name: "Мельничный привод",
    description: "+15% к еде с ферм и ягодников.",
    cost: { wood: 150, gold: 60 },
    time: 800,
    building: "mill",
    requires: "cropRotation",
    bonus: { food: 0.15 }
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

// Юнит в лесу: стоит на клетке леса. Такие юниты скрыты от чужих команд,
// но видны своей команде (и противник не видит их в рендере/наведении).
export function isUnitInForest(world, unit) {
  if (!world?.map || !unit) return false;
  const tx = Math.floor(unit.x / SUB);
  const ty = Math.floor(unit.y / SUB);
  if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) {
    return false;
  }
  return world.map.tiles[ty * world.map.width + tx] === TERRAIN.FOREST;
}

// Видит ли команда viewerTeam данного юнита. Свои/союзники видны всегда,
// враги в лесу — нет. Отрицательный/не заданный viewerTeam — наблюдатель.
export function canTeamSeeUnit(world, unit, viewerTeam) {
  if (!unit || unit.hidden) return false;
  if (
    viewerTeam === null ||
    viewerTeam === undefined ||
    viewerTeam < 0
  ) {
    return true;
  }
  if (unit.team === viewerTeam) return true;
  return !isUnitInForest(world, unit);
}

export function canStand(world, x, y, unit = null) {
  const tx = Math.floor(x / SUB);
  const ty = Math.floor(y / SUB);
  if (!isTileWalkable(world, tx, ty)) return false;
  if (!unit) return true;
  return unitCountAtTile(world, tx, ty, unit) < MAX_UNITS_PER_TILE;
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

function unitCountAtTile(world, x, y, except = null) {
  let count = 0;
  for (const unit of world.units) {
    if (unit === except || unit.hidden) continue;
    const tile = unitTile(unit);
    if (tile.x === x && tile.y === y) count++;
  }
  return count;
}

function unitAtTile(world, x, y) {
  for (const unit of world.units) {
    if (unit.hidden) continue;
    const tile = unitTile(unit);
    if (tile.x === x && tile.y === y) return unit;
  }
  return null;
}

function isTileFree(world, x, y) {
  return isTileWalkable(world, x, y) && unitCountAtTile(world, x, y) === 0;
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
  const candidates = perimeterTiles(tx, ty, w, h).filter(
    (tile) =>
      isTileWalkable(world, tile.x, tile.y) &&
      unitCountAtTile(world, tile.x, tile.y) < MAX_UNITS_PER_TILE
  );
  if (candidates.length === 0) return null;
  return candidates[preferredIndex % candidates.length];
}

// Перебирает соседние клетки здания/ресурса, пока не найдёт достижимую по
// пути (здание может быть окружено другими постройками).
function findReachableAdjacentTile(world, unit, tx, ty, w, h, preferredIndex = 0) {
  const candidates = perimeterTiles(tx, ty, w, h).filter(
    (tile) =>
      isTileWalkable(world, tile.x, tile.y) &&
      unitCountAtTile(world, tile.x, tile.y) < MAX_UNITS_PER_TILE
  );
  if (candidates.length === 0) return null;
  for (let offset = 0; offset < candidates.length; offset++) {
    const tile = candidates[(preferredIndex + offset) % candidates.length];
    if (moveUnitTo(world, unit, tile.x, tile.y)) return tile;
  }
  return null;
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
    players: [],
    nextUnitId: 1,
    nextBuildingId: 1,
    nextResourceId: 1,
    terrainVersion: 0,
    terrainChanges: [],
    passiveOwners: new Set(),
    tick: 0,
    assistCursor: 0
  };
}

function defaultSpawnForSeat(map, seatId) {
  const spawns = map.spawns || [
    { x: 8, y: 8 },
    { x: map.width - 9, y: map.height - 9 }
  ];
  return spawns[seatId] || spawns[spawns.length - 1] || { x: 8, y: 8 };
}

function defaultColorForSeat(seatId) {
  return PLAYER_COLORS[seatId % PLAYER_COLORS.length].id;
}

function spawnNear(world, type, owner, tx, ty) {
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
  return spawnUnit(world, type, owner, spot.x, spot.y);
}

// Приводит стартовые условия всех мест к симметричным для онлайна.
export function prepareArena(world) {
  const resources = { food: 300, wood: 300, gold: 200, stone: 150, iron: 100 };
  for (const player of world.players) {
    player.resources = { ...resources };
  }
  world.result = null;
  world.effects.length = 0;
  return world;
}

function normalizeSeats(options) {
  if (Array.isArray(options.seats) && options.seats.length > 0) {
    return options.seats
      .map((seat, index) => ({
        id: Number.isInteger(seat.id) ? seat.id : index,
        team: Number.isInteger(seat.team) ? seat.team : index === 0 ? 0 : 1,
        color: seat.color || defaultColorForSeat(index),
        name: seat.name || `Игрок ${index + 1}`,
        bot: Boolean(seat.bot),
        difficulty: seat.difficulty || "medium"
      }))
      .sort((first, second) => first.id - second.id);
  }

  return [
    {
      id: 0,
      team: 0,
      color: defaultColorForSeat(0),
      name: "Игрок 1",
      bot: false,
      difficulty: "medium"
    },
    {
      id: 1,
      team: 1,
      color: defaultColorForSeat(1),
      name: "Противник",
      bot: Boolean(options.ai),
      difficulty: options.aiDifficulty || "medium"
    }
  ];
}

function createRaiderPlayer() {
  return {
    id: RAID_OWNER,
    team: RAID_TEAM,
    color: "red",
    name: "Набеги",
    bot: true,
    raider: true,
    difficulty: "medium",
    resources: { food: 0, wood: 0, gold: 0, stone: 0, iron: 0 },
    techs: Object.fromEntries(Object.keys(TECH_DEFS).map((tech) => [tech, false])),
    research: null,
    researchQueue: [],
    market: createEmptyMarket(),
    marketCooldown: 0,
    age: 0,
    helpers: null
  };
}

// Стартовая площадка «Набегов»: соло — центр карты, кооп — две симметричные
// центральные площадки из метаданных карты.
export function raidSpawnForSeat(map, seatId, playerCount) {
  const center = { x: Math.floor(map.width / 2), y: Math.floor(map.height / 2) };
  const raid = map.raid || {};
  if (playerCount <= 1) return raid.solo || center;
  if (Array.isArray(raid.coop) && raid.coop.length > 0) {
    return raid.coop[seatId] || raid.coop[raid.coop.length - 1] || center;
  }
  if (raid.solo) return raid.solo;
  return center;
}

export function initRaids(world, options = {}) {
  if (!world.players.some((player) => player.id === RAID_OWNER)) {
    world.players.push(createRaiderPlayer());
  }
  const humanCount =
    Number.isInteger(options.playerCount) && options.playerCount > 0
      ? options.playerCount
      : world.players.filter((player) => !player.bot && !player.raider).length || 1;
  const schedule = RAID_WAVE_PLAN.map((plan, index) => ({
    wave: index + 1,
    tick: RAID_FIRST_WAVE_TICK + index * RAID_WAVE_INTERVAL_TICK,
    sides: [...plan.sides]
  }));
  world.mode = "raids";
  world.raids = {
    owner: RAID_OWNER,
    team: RAID_TEAM,
    humanTeam: RAID_HUMAN_TEAM,
    players: humanCount,
    coopScale: humanCount > 1 ? RAID_COOP_SCALE : 1,
    totalWaves: schedule.length,
    schedule,
    nextWaveTick: schedule[0]?.tick ?? null,
    wave: 0,
    warningWave: 0,
    phase: "prep",
    waves: schedule.map((entry) => ({
      wave: entry.wave,
      spawnTick: entry.tick,
      sides: [...entry.sides],
      spawned: false,
      cleared: false,
      bonusGranted: false,
      total: 0
    })),
    bonusEvents: [],
    stats: {
      playerArmy: 0,
      playerArmyPeak: 0,
      raidersAlive: 0,
      raidersSpawned: 0,
      raidersKilled: 0,
      playerLosses: 0,
      wavesCleared: 0
    }
  };
  for (const player of world.players) {
    if (player.id === RAID_OWNER || player.raider) continue;
    player.team = RAID_HUMAN_TEAM;
    player.age = 1;
    if (!player.techs) player.techs = {};
    player.techs.castleAge = true;
    player.techs.mining = true;
    player.techs.farming = true;
    player.research = null;
    player.researchQueue = [];
  }
  return world.raids;
}

function raidSideTile(world, side, depth, spread) {
  const map = world.map;
  const cx = Math.floor(map.width / 2);
  const cy = Math.floor(map.height / 2);
  if (side === "north") return { x: cx + spread, y: 2 + depth };
  if (side === "south") return { x: cx + spread, y: map.height - 3 - depth };
  if (side === "west") return { x: 2 + depth, y: cy + spread };
  return { x: map.width - 3 - depth, y: cy + spread };
}

function raidSpawnTiles(world, side, count) {
  const tiles = [];
  const used = new Set();
  const offsets = [0];
  for (let distance = 1; distance <= 8; distance++) {
    offsets.push(-distance, distance);
  }
  const tryAdd = (x, y) => {
    if (tiles.length >= count) return;
    if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) return;
    const key = y * world.map.width + x;
    if (used.has(key)) return;
    if (!isTileWalkable(world, x, y)) return;
    used.add(key);
    tiles.push({ x, y });
  };
  for (let depth = 0; depth < 12 && tiles.length < count; depth++) {
    for (const spread of offsets) {
      if (tiles.length >= count) break;
      const tile = raidSideTile(world, side, depth, spread);
      tryAdd(tile.x, tile.y);
    }
  }
  // Если край перекрыт постройками или рельефом — ищем ближайшие проходимые клетки.
  if (tiles.length < count) {
    const anchor = raidSideTile(world, side, 0, 0);
    for (let radius = 1; radius < 24 && tiles.length < count; radius++) {
      for (let dy = -radius; dy <= radius && tiles.length < count; dy++) {
        for (let dx = -radius; dx <= radius && tiles.length < count; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
          tryAdd(anchor.x + dx, anchor.y + dy);
        }
      }
    }
  }
  return tiles;
}

function spawnRaidWave(world) {
  const raids = world.raids;
  const index = raids.wave;
  const plan = RAID_WAVE_PLAN[index];
  const waveState = raids.waves[index];
  if (!plan || !waveState) return;
  const sides = [...plan.sides];
  const buckets = sides.map(() => []);
  let cursor = 0;
  for (const [type, baseCount] of Object.entries(plan.units)) {
    const count = Math.max(1, Math.ceil(baseCount * (raids.coopScale || 1)));
    for (let i = 0; i < count; i++) {
      buckets[cursor % sides.length].push(type);
      cursor++;
    }
  }
  let total = 0;
  for (let sideIndex = 0; sideIndex < sides.length; sideIndex++) {
    const side = sides[sideIndex];
    const unitTypes = buckets[sideIndex];
    if (unitTypes.length === 0) continue;
    const tiles = raidSpawnTiles(world, side, unitTypes.length);
    for (let i = 0; i < unitTypes.length; i++) {
      const tile = tiles[i] || tiles[tiles.length - 1] || {
        x: Math.floor(world.map.width / 2),
        y: Math.floor(world.map.height / 2)
      };
      const unit = spawnUnit(world, unitTypes[i], raids.owner, tile.x, tile.y);
      unit.raidWave = waveState.wave;
      unit.raidSide = side;
      total++;
    }
  }
  waveState.spawned = true;
  waveState.total = total;
  raids.wave = waveState.wave;
  raids.stats.raidersSpawned += total;
}

function raidWaveAlive(world, waveNumber) {
  let count = 0;
  for (const unit of world.units) {
    if (unit.owner === RAID_OWNER && unit.raidWave === waveNumber) count++;
  }
  return count;
}

function grantRaidBonus(world, waveState) {
  const raids = world.raids;
  const bonus = RAID_WAVE_BONUSES[waveState.wave];
  waveState.bonusGranted = true;
  if (!bonus) return;
  let granted = false;
  for (const player of world.players) {
    if (player.id === raids.owner || player.raider || player.bot) continue;
    for (const [key, amount] of Object.entries(bonus)) {
      player.resources[key] = (player.resources[key] || 0) + amount;
    }
    celebrateTransfer(world, player.id);
    granted = true;
  }
  raids.bonusEvents.push({
    wave: waveState.wave,
    tick: world.tick,
    resources: { ...bonus },
    granted
  });
}

function tileDistanceToBuilding(tile, building) {
  const dx = Math.max(building.tx - tile.x, 0, tile.x - (building.tx + building.w - 1));
  const dy = Math.max(building.ty - tile.y, 0, tile.y - (building.ty + building.h - 1));
  return Math.max(dx, dy);
}

function raidAssignTargets(world, raids) {
  for (const unit of world.units) {
    if (unit.owner !== raids.owner) continue;
    const aggro = UNIT_DEFS[unit.type]?.aggro ?? 7;
    const task = unit.task;
    if (task?.type === "attack" && task.targetKind === "unit") {
      const current = world.units.find(
        (item) =>
          item.id === task.targetId &&
          canTeamSeeUnit(world, item, unit.team)
      );
      if (!current) {
        unit.task = null;
      } else {
        const tile = unitTile(unit);
        const targetTile = unitTile(current);
        const distance = Math.max(
          Math.abs(tile.x - targetTile.x),
          Math.abs(tile.y - targetTile.y)
        );
        if (distance > aggro + 3) {
          unit.task = null;
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
        }
      }
    }

    // Враги в радиусе агрессии по пути важнее похода к ратуше.
    const nearby = nearestEnemyUnit(world, unit, aggro);
    if (nearby) {
      if (
        !(
          unit.task?.type === "attack" &&
          unit.task.targetKind === "unit" &&
          unit.task.targetId === nearby.id
        )
      ) {
        issueAttack(world, [unit.id], "unit", nearby.id);
      }
      continue;
    }

    if (unit.task?.type === "attack") {
      const stillValid =
        unit.task.targetKind === "unit"
          ? world.units.some(
              (item) =>
                item.id === unit.task.targetId &&
                canTeamSeeUnit(world, item, unit.team)
            )
          : Boolean(buildingById(world, unit.task.targetId));
      if (stillValid) continue;
      unit.task = null;
    }

    const tile = unitTile(unit);
    const enemyBuildings = world.buildings
      .filter((building) => building.owner !== raids.owner && building.team !== raids.team)
      .sort(
        (first, second) =>
          tileDistanceToBuilding(tile, first) - tileDistanceToBuilding(tile, second) ||
          first.id - second.id
      );
    const towns = enemyBuildings.filter((building) => building.kind === "town");
    let assigned = false;
    for (const town of towns) {
      if (issueAttack(world, [unit.id], "building", town.id)) {
        assigned = true;
        break;
      }
    }
    if (assigned) continue;
    for (const building of enemyBuildings) {
      if (issueAttack(world, [unit.id], "building", building.id)) {
        assigned = true;
        break;
      }
    }
    if (assigned) continue;

    let bestUnit = null;
    let bestDistance = Infinity;
    for (const other of world.units) {
      if (other.team === unit.team) continue;
      if (!canTeamSeeUnit(world, other, unit.team)) continue;
      const otherTile = unitTile(other);
      const distance = Math.max(
        Math.abs(otherTile.x - tile.x),
        Math.abs(otherTile.y - tile.y)
      );
      if (distance < bestDistance) {
        bestUnit = other;
        bestDistance = distance;
      }
    }
    if (bestUnit) issueAttack(world, [unit.id], "unit", bestUnit.id);
  }
}

function tickRaids(world) {
  const raids = world.raids;
  if (!raids) return;
  let spawnedNow = false;
  while (raids.wave < raids.totalWaves) {
    const next = raids.schedule[raids.wave];
    if (!next || world.tick < next.tick) break;
    spawnRaidWave(world);
    spawnedNow = true;
  }
  const next = raids.wave < raids.totalWaves ? raids.schedule[raids.wave] : null;
  raids.nextWaveTick = next ? next.tick : null;
  raids.warningWave =
    next && world.tick >= next.tick - RAID_WARNING_TICKS ? next.wave : 0;

  for (const waveState of raids.waves) {
    if (!waveState.spawned || waveState.cleared) continue;
    if (raidWaveAlive(world, waveState.wave) === 0) {
      waveState.cleared = true;
      raids.stats.wavesCleared += 1;
      if (waveState.wave < raids.totalWaves) grantRaidBonus(world, waveState);
    }
  }

  let playerArmy = 0;
  let raidersAlive = 0;
  for (const unit of world.units) {
    if (unit.owner === raids.owner) {
      raidersAlive++;
    } else if (UNIT_DEFS[unit.type]?.military) {
      playerArmy++;
    }
  }
  raids.stats.playerArmy = playerArmy;
  if (playerArmy > raids.stats.playerArmyPeak) {
    raids.stats.playerArmyPeak = playerArmy;
  }
  raids.stats.raidersAlive = raidersAlive;
  raids.stats.raidersKilled = Math.max(0, raids.stats.raidersSpawned - raidersAlive);
  raids.phase = raids.warningWave
    ? "warning"
    : raidersAlive > 0
      ? "battle"
      : raids.wave > 0
        ? "cleared"
        : "prep";

  if (spawnedNow || world.tick % 4 === 0) {
    raidAssignTargets(world, raids);
  }
}

export function createDemoWorld(map, options = {}) {
  const playerMultiplier = options.playerResourceMultiplier ?? 1;
  const seats = normalizeSeats(options);
  const aiStates = [];

  const world = {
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
    players: [],
    nextUnitId: 1,
    nextBuildingId: 1,
    nextResourceId: 1,
    terrainVersion: 0,
    terrainChanges: [],
    passiveOwners: new Set(),
    tick: 0,
    assistCursor: 0
  };

  const raidMode = Boolean(options.raids);
  const seatSpawns = new Map();
  for (const seat of seats) {
    seatSpawns.set(
      seat.id,
      raidMode
        ? raidSpawnForSeat(map, seat.id, seats.length)
        : defaultSpawnForSeat(map, seat.id)
    );
  }

  for (const seat of seats) {
    world.players.push({
      id: seat.id,
      team: raidMode ? RAID_HUMAN_TEAM : seat.team,
      color: seat.color,
      name: seat.name,
      bot: seat.bot,
      difficulty: seat.difficulty,
      resources: {
        food: 200 * playerMultiplier,
        wood: 200 * playerMultiplier,
        gold: 100 * playerMultiplier,
        stone: 100 * playerMultiplier,
        iron: 50 * playerMultiplier
      },
      techs: Object.fromEntries(Object.keys(TECH_DEFS).map((tech) => [tech, false])),
      research: null,
      researchQueue: [],
      market: createEmptyMarket(),
      marketCooldown: 0,
      age: 0,
      helpers: createHelperSettings()
    });

    if (seat.bot && !raidMode) {
      aiStates.push({
        owner: seat.id,
        team: seat.team,
        difficulty: seat.difficulty,
        decisionTimer: (seat.id * 9) % 30,
        attackTimer: 0,
        unitToggle: 0,
        villagerCursor: 0,
        truceUntil: options.aiTruceTicks ?? 0
      });
    }
  }

  if (aiStates.length > 0) world.ai = aiStates;

  function prebuiltHasWaterClearance(tx, ty, w, h) {
    const { map } = world;
    for (let y = ty - 1; y <= ty + h; y++) {
      for (let x = tx - 1; x <= tx + w; x++) {
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        if (map.tiles[y * map.width + x] === TERRAIN.WATER) return false;
      }
    }
    return true;
  }

  function canPlacePrebuiltAt(kind, tx, ty) {
    const def = BUILDING_DEFS[kind];
    const { map } = world;
    if (!def) return false;
    if (tx < 0 || ty < 0 || tx + def.w > map.width || ty + def.h > map.height) {
      return false;
    }
    if (!prebuiltHasWaterClearance(tx, ty, def.w, def.h)) return false;
    for (let y = ty; y < ty + def.h; y++) {
      for (let x = tx; x < tx + def.w; x++) {
        if (world.blocked[y * map.width + x] !== 0) return false;
        if (map.tiles[y * map.width + x] === TERRAIN.WATER) return false;
      }
    }
    return true;
  }

  // Стартовые здания тоже не ставим вплотную к воде (минимум 1 клетка отступа).
  // Если штатное место у воды — ищем ближайшее подходящее рядом со спавном.
  function addPrebuilt(kind, tx, ty, owner) {
    let spot = { tx, ty };
    if (!canPlacePrebuiltAt(kind, tx, ty)) {
      let best = null;
      for (let radius = 1; radius <= 12 && !best; radius++) {
        for (let dy = -radius; dy <= radius && !best; dy++) {
          for (let dx = -radius; dx <= radius && !best; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
            const nx = tx + dx;
            const ny = ty + dy;
            if (canPlacePrebuiltAt(kind, nx, ny)) best = { tx: nx, ty: ny };
          }
        }
      }
      if (best) spot = best;
    }
    createBuilding(world, kind, spot.tx, spot.ty, owner, BUILD_PROGRESS_MAX, true);
  }

  for (const seat of seats) {
    const spawn = seatSpawns.get(seat.id) || defaultSpawnForSeat(map, seat.id);
    addPrebuilt("town", spawn.x - 3, spawn.y - 3, seat.id);
    addPrebuilt("house", spawn.x + 3, spawn.y - 2, seat.id);
    addPrebuilt("barracks", spawn.x + 2, spawn.y + 4, seat.id);
  }

  // Ресурсные жилы
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const index = y * map.width + x;
      const type = NODE_RESOURCE[map.tiles[index]];
      if (!type) continue;
      if (world.blocked[index]) continue;
      addResourceNode(world, type, x, y, NODE_AMOUNT[type], "map");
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

  function addStartingUnit(type, tx, ty, owner) {
    const spot = findNearestWalkable(
      map.width,
      map.height,
      (x, y) => isTileFree(world, x, y),
      tx,
      ty,
      12
    ) || { x: tx, y: ty };
    spawnUnit(world, type, owner, spot.x, spot.y);
  }

  const startingUnits = [
    ["villager", -1, -1],
    ["villager", 0, -1],
    ["villager", 1, -1],
    ["villager", -1, 0],
    ["villager", 0, 0],
    ["villager", 1, 0],
    ["militia", 2, 0],
    ["archer", 2, 1]
  ];

  for (const seat of seats) {
    const spawn = seatSpawns.get(seat.id) || defaultSpawnForSeat(map, seat.id);
    for (const [type, dx, dy] of startingUnits) {
      addStartingUnit(type, spawn.x + dx, spawn.y + dy, seat.id);
    }
  }

  if (raidMode) {
    const raidOptions = typeof options.raids === "object" ? options.raids : {};
    initRaids(world, { playerCount: seats.length, ...raidOptions });
  }

  return world;
}

function createBuilding(world, kind, tx, ty, owner, progress, prebuilt = false) {
  const def = BUILDING_DEFS[kind];
  const player = getPlayer(world, owner);
  const building = {
    id: world.nextBuildingId++,
    kind,
    owner,
    team: player?.team ?? owner,
    tx,
    ty,
    w: def.w,
    h: def.h,
    progress,
    hp: def.hp,
    maxHp: def.hp,
    queue: [],
    rally: null
  };

  world.buildings.push(building);
  // Шахта строится на рудной клетке, ферма — это проходимое поле, остальные здания перекрывают клетки.
  if (kind !== "mine" && kind !== "farm") {
    for (let y = ty; y < ty + def.h; y++) {
      for (let x = tx; x < tx + def.w; x++) {
        if (x >= 0 && y >= 0 && x < world.map.width && y < world.map.height) {
          world.blocked[indexOf(world.map, x, y)] = 1;
        }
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
  const existing = world.resourceByTile.get(index);
  if (existing) {
    if (existing.source === "farm") {
      existing.infinite = true;
      existing.depleted = false;
      existing.amount = INFINITE_AMOUNT;
      existing.maxAmount = INFINITE_AMOUNT;
      existing.speedMultiplier = 1.5;
    }
    return;
  }
  addResourceNode(world, "food", building.tx, building.ty, INFINITE_AMOUNT, "farm", {
    tier: "farm",
    infinite: true,
    speedMultiplier: 1.5,
    resource: "food"
  });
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

  // Рудные клетки, лес и ягоды проходимы; руда и шахта замедляют движение.
  return node;
}

function depleteResourceNode(world, node) {
  if (node.infinite) return;

  if (node.source === "mine") {
    // Старые сохранения с конечной шахтой тоже переводим в бесконечную с бонусом.
    node.infinite = true;
    node.depleted = false;
    node.amount = INFINITE_AMOUNT;
    node.maxAmount = INFINITE_AMOUNT;
    node.speedMultiplier = 1.5;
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
  if (Array.isArray(world.terrainChanges)) {
    world.terrainChanges.push({ x: node.tx, y: node.ty });
  }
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
  // Точка сбора есть только у зданий, которые производят юнитов.
  if (!BUILDING_DEFS[building.kind]?.trains?.length) return false;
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

export function getPlayer(world, owner) {
  return world.players.find((player) => player.id === owner) || null;
}

export const HELPER_RESOURCES = ["food", "wood", "gold", "stone", "iron"];

export function createHelperSettings() {
  return {
    manager: {
      enabled: false,
      autoBalance: false,
      autoRepair: false,
      autoHouse: false,
      autoEconomy: false,
      autoMilitary: false,
      autoMarket: false,
      reserveBuilders: 0,
      priorities: { food: 1.4, wood: 1.2, gold: 1, stone: 0.8, iron: 0.8 }
    },
    warlord: {
      enabled: false,
      mode: "hold",
      targetPlayer: null,
      defenseRatio: 0.3,
      radius: 9,
      retreat: true,
      replenish: true,
      defenderIds: []
    },
    organizer: {
      override: false
    }
  };
}

export function ensureHelpers(player) {
  const existing = player.helpers;
  // Быстрый путь: настройки уже приведены к актуальному виду.
  if (
    existing?.manager &&
    typeof existing.manager.enabled === "boolean" &&
    typeof existing.manager.autoEconomy === "boolean" &&
    typeof existing.manager.autoMilitary === "boolean" &&
    existing.manager.priorities &&
    existing.warlord &&
    existing.organizer
  ) {
    existing.manager.reserveBuilders = 0;
    if (typeof existing.manager.autoMarket !== "boolean") {
      existing.manager.autoMarket = false;
    }
    return existing;
  }
  const defaults = createHelperSettings();
  if (!player.helpers) player.helpers = defaults;

  const rawManager = player.helpers.manager || {};
  const managerEnabled =
    typeof rawManager.enabled === "boolean"
      ? rawManager.enabled
      : Boolean(
          rawManager.autoBalance ||
            rawManager.autoRepair ||
            rawManager.autoHouse ||
            rawManager.autoEconomy ||
            rawManager.autoMarket
        );
  player.helpers.manager = {
    ...defaults.manager,
    ...rawManager,
    enabled: managerEnabled,
    // Оставлять свободных крестьян больше не нужно — управляющий распределяет всех.
    reserveBuilders: 0,
    priorities: {
      ...defaults.manager.priorities,
      ...(rawManager.priorities || {})
    }
  };
  player.helpers.warlord = {
    ...defaults.warlord,
    ...(player.helpers.warlord || {})
  };
  player.helpers.organizer = {
    ...defaults.organizer,
    ...(player.helpers.organizer || {})
  };
  return player.helpers;
}

function managerEnabled(settings) {
  return Boolean(settings?.manager?.enabled);
}

export function getResources(world, owner) {
  return getPlayer(world, owner)?.resources || null;
}

export function getPlayerTechs(world, owner) {
  return getPlayer(world, owner)?.techs || null;
}

export function hasTech(world, owner, tech) {
  return Boolean(getPlayer(world, owner)?.techs?.[tech]);
}

export function techRequirementsMet(world, owner, tech, includePending = false) {
  const player = getPlayer(world, owner);
  const def = TECH_DEFS[tech];
  if (!player || !def) return false;
  if (def.requires && !player.techs[def.requires]) {
    const pending =
      includePending &&
      (player.research?.tech === def.requires ||
        (Array.isArray(player.researchQueue) &&
          player.researchQueue.includes(def.requires)));
    if (!pending) return false;
  }

  if (tech === "castleAge") {
    const count = (kind) =>
      world.buildings.filter(
        (building) =>
          building.owner === owner &&
          building.kind === kind &&
          isBuildingComplete(building)
      ).length;
    if (count("barracks") < 1) return false;
    if (count("house") < 2) return false;
    if (count("lumberCamp") < 1) return false;
    if (count("mill") < 1) return false;
    if (getPopulation(world, owner) < 20) return false;
  }
  return true;
}

export function queueResearch(world, owner, tech) {
  const player = getPlayer(world, owner);
  const def = TECH_DEFS[tech];
  if (!player || !def || player.techs[tech]) return false;
  if (player.research?.tech === tech) return false;
  if (!Array.isArray(player.researchQueue)) player.researchQueue = [];
  if (player.researchQueue.includes(tech)) return false;
  if (!techRequirementsMet(world, owner, tech, true)) return false;
  if (def.building) {
    const hasBuilding = world.buildings.some(
      (building) =>
        (building.owner ?? building.team) === owner &&
        building.kind === def.building &&
        isBuildingComplete(building)
    );
    if (!hasBuilding) return false;
  }
  if (!canAfford(world, owner, def.cost)) return false;
  if (!spend(world, owner, def.cost)) return false;
  if (!player.research) {
    player.research = { tech, remaining: def.time };
  } else {
    player.researchQueue.push(tech);
  }
  return true;
}

// Отмена изучения технологии: возвращает стоимость и пересчитывает очередь
// (если отменили текущую — сразу запускается следующая из очереди).
export function cancelResearch(world, owner, tech) {
  const player = getPlayer(world, owner);
  const def = TECH_DEFS[tech];
  if (!player || !def) return false;
  const refund = () => {
    for (const [key, value] of Object.entries(def.cost || {})) {
      if (player.resources[key] === undefined) continue;
      player.resources[key] += value;
    }
  };
  if (player.research?.tech === tech) {
    refund();
    player.research = null;
    startNextResearch(player);
    return true;
  }
  if (Array.isArray(player.researchQueue)) {
    const index = player.researchQueue.indexOf(tech);
    if (index >= 0) {
      player.researchQueue.splice(index, 1);
      refund();
      return true;
    }
  }
  return false;
}

export function tradeAtMarket(world, owner, marketId, resource, direction, lots = 1) {
  const player = getPlayer(world, owner);
  const market = buildingById(world, marketId);
  if (!player || !market || market.owner !== owner || market.kind !== "market") return null;
  if (!isBuildingComplete(market)) return null;

  if (!MARKET_PRICES[resource]) return null;
  if (direction !== "buy" && direction !== "sell") return null;
  const rawLots = Number(lots ?? 1);
  if (!Number.isInteger(rawLots)) return null;
  const lotCount = rawLots;
  if (lotCount < 1 || lotCount > MARKET_MAX_LOTS) return null;
  const amount = MARKET_LOT * lotCount;
  const price = getMarketPrice(world, owner, resource);
  const marketState = ensureMarket(player);

  if (direction === "sell") {
    if ((player.resources[resource] || 0) < amount) return null;
    const gold = price.sell * lotCount;
    player.resources[resource] -= amount;
    player.resources.gold = (player.resources.gold || 0) + gold;
    marketState[resource] = Math.max(
      -MARKET_PRESSURE_MAX,
      (marketState[resource] || 0) - lotCount
    );
    const after = getMarketPrice(world, owner, resource);
    return {
      resource,
      direction,
      amount,
      lots: lotCount,
      gold,
      price: price.sell,
      nextSell: after.sell,
      nextBuy: after.buy
    };
  }

  if ((player.resources.gold || 0) < price.buy * lotCount) return null;
  const gold = price.buy * lotCount;
  player.resources.gold -= gold;
  player.resources[resource] = (player.resources[resource] || 0) + amount;
  marketState[resource] = Math.min(
    MARKET_PRESSURE_MAX,
    (marketState[resource] || 0) + lotCount
  );
  const after = getMarketPrice(world, owner, resource);
  return {
    resource,
    direction,
    amount,
    lots: lotCount,
    gold,
    price: price.buy,
    nextSell: after.sell,
    nextBuy: after.buy
  };
}

// Цена постепенно возвращается к базовой, если игрок давно не торговал.
function tickMarket(world) {
  if (world.tick <= 0 || world.tick % MARKET_DRIFT_INTERVAL !== 0) return;
  for (const player of world.players) {
    if (!player.market) continue;
    const market = ensureMarket(player);
    for (const resource of Object.keys(MARKET_PRICES)) {
      const value = market[resource] || 0;
      if (value > 0) market[resource] = value - 1;
      else if (value < 0) market[resource] = value + 1;
    }
  }
}

export function transferResources(world, fromOwner, toOwner, amounts) {  const from = getPlayer(world, fromOwner);
  const to = getPlayer(world, toOwner);
  if (!from || !to || from.id === to.id || from.team !== to.team) return false;
  if (!amounts || typeof amounts !== "object") return false;

  const transfer = {};
  let total = 0;
  for (const key of RESOURCE_KEYS) {
    const value = Number(amounts[key] || 0);
    if (!Number.isFinite(value) || value < 0) return false;
    const rounded = Math.floor(value);
    if (rounded === 0) continue;
    transfer[key] = rounded;
    total += rounded;
  }
  if (total <= 0) return false;
  if (!canAfford(world, from.id, transfer)) return false;

  for (const [key, value] of Object.entries(transfer)) {
    from.resources[key] -= value;
    to.resources[key] += value;
  }
  return true;
}

export function isAllied(world, firstOwner, secondOwner) {
  const first = getPlayer(world, firstOwner);
  const second = getPlayer(world, secondOwner);
  return Boolean(first && second && first.team === second.team);
}

export function canCommandUnit(world, owner, unit) {
  // Союзные войска видны, но управлять ими другой игрок не может.
  return Boolean(unit && unit.owner === owner);
}

function startNextResearch(player) {
  if (!Array.isArray(player.researchQueue)) player.researchQueue = [];
  while (player.researchQueue.length > 0) {
    const tech = player.researchQueue.shift();
    const def = TECH_DEFS[tech];
    if (!tech || !def || player.techs[tech]) continue;
    player.research = { tech, remaining: def.time };
    return;
  }
  player.research = null;
}

function tickResearch(world) {
  for (const player of world.players) {
    if (
      !player.research &&
      Array.isArray(player.researchQueue) &&
      player.researchQueue.length > 0
    ) {
      startNextResearch(player);
    }
    if (!player.research) continue;
    player.research.remaining -= 1;
    if (player.research.remaining <= 0) {
      const tech = player.research.tech;
      player.techs[tech] = true;
      if (TECH_DEFS[tech]?.age) player.age = TECH_DEFS[tech].age;
      player.research = null;
      startNextResearch(player);
    }
  }
}

export function getBuildingCost(world, owner, kind) {
  return { ...(BUILDING_DEFS[kind]?.cost || {}) };
}

export function canAfford(world, owner, cost) {  const resources = getResources(world, owner);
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

export function getPopulation(world, owner) {
  return world.units.filter((unit) => (unit.owner ?? unit.team) === owner).length;
}

export function getPopulationCap(world, owner) {
  let cap = 0;
  for (const building of world.buildings) {
    if ((building.owner ?? building.team) !== owner || !isBuildingComplete(building)) continue;
    cap += BUILDING_DEFS[building.kind]?.pop || 0;
  }
  return cap;
}

export function getQueuedPopulation(world, owner) {
  let count = 0;
  for (const building of world.buildings) {
    if ((building.owner ?? building.team) === owner) count += building.queue.length;
  }
  return count;
}

function distanceToBuilding(x, y, building) {
  const dx = Math.max(building.tx - x, 0, x - (building.tx + building.w - 1));
  const dy = Math.max(building.ty - y, 0, y - (building.ty + building.h - 1));
  return Math.max(dx, dy);
}

function respectsTowerSpacing(world, tx, ty, def) {
  if (def !== BUILDING_DEFS.tower) return true;
  // В «Набегах» башни можно ставить рядом друг с другом (остаётся общий зазор 1 клетка).
  if (world.mode === "raids") return true;
  for (const building of world.buildings) {
    if (building.kind !== "tower") continue;
    const dx = Math.max(
      building.tx - (tx + def.w - 1),
      tx - (building.tx + building.w - 1),
      0
    );
    const dy = Math.max(
      building.ty - (ty + def.h - 1),
      ty - (building.ty + building.h - 1),
      0
    );
    if (Math.max(dx, dy) < TOWER_MIN_DISTANCE) return false;
  }
  return true;
}

function planUnitRelocation(world, owner, tx, ty, def) {
  const inside = (x, y) => x >= tx && x < tx + def.w && y >= ty && y < ty + def.h;
  const units = world.units
    .filter((unit) => inside(unitTile(unit).x, unitTile(unit).y))
    .sort((first, second) => first.id - second.id);
  if (units.length === 0) return [];

  for (const unit of units) {
    if (unit.owner !== owner) return null;
  }

  const reserved = new Set();
  const plan = [];
  for (const unit of units) {
    let spot = null;
    for (let radius = 1; radius <= 6 && !spot; radius++) {
      for (let y = ty - radius; y <= ty + def.h - 1 + radius && !spot; y++) {
        for (let x = tx - radius; x <= tx + def.w - 1 + radius; x++) {
          if (inside(x, y)) continue;
          if (Math.max(Math.abs(x - (tx + (def.w - 1) / 2)), Math.abs(y - (ty + (def.h - 1) / 2))) > radius + 1) {
            continue;
          }
          if (!isTileWalkable(world, x, y)) continue;
          if (buildingAtTile(world, x, y)) continue;
          if (reserved.has(`${x}:${y}`)) continue;
          if (unitCountAtTile(world, x, y) >= MAX_UNITS_PER_TILE) continue;
          spot = { x, y };
          break;
        }
      }
      if (spot) break;
    }
    if (!spot) return null;
    reserved.add(`${spot.x}:${spot.y}`);
    plan.push({ unit, x: spot.x, y: spot.y });
  }
  return plan;
}

function applyUnitRelocation(plan) {
  for (const entry of plan) {
    const unit = entry.unit;
    unit.x = entry.x * SUB + SUB / 2;
    unit.y = entry.y * SUB + SUB / 2;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    unit.task = null;
  }
}

function respectsEnemyTownSpacing(world, tx, ty, def, owner) {  const player = getPlayer(world, owner);
  const team = player?.team ?? owner;
  for (const building of world.buildings) {
    if (building.kind !== "town" || building.team === team) continue;
    const dx = Math.max(
      building.tx - (tx + def.w - 1),
      tx - (building.tx + building.w - 1),
      0
    );
    const dy = Math.max(
      building.ty - (ty + def.h - 1),
      ty - (building.ty + building.h - 1),
      0
    );
    if (Math.max(dx, dy) < ENEMY_TOWN_BUILD_RADIUS) return false;
  }
  return true;
}

function respectsBuildingSpacing(world, kind, tx, ty, def) {  for (const building of world.buildings) {
    let closest = Infinity;
    for (let y = ty; y < ty + def.h; y++) {
      for (let x = tx; x < tx + def.w; x++) {
        closest = Math.min(closest, distanceToBuilding(x, y, building));
      }
    }
    // Ратуша: две пустые клетки, остальные здания: одна пустая клетка.
    const minimum = building.kind === "town" ? 3 : 2;
    if (closest < minimum) return false;
  }
  return true;
}

// Здание должно стоять минимум в одной клетке от воды по всему периметру
// (включая диагонали), иначе у берега выглядит так, будто оно в воде.
function respectsWaterSpacing(world, tx, ty, def) {
  const { map } = world;
  for (let y = ty - 1; y <= ty + def.h; y++) {
    for (let x = tx - 1; x <= tx + def.w; x++) {
      if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
      if (map.tiles[indexOf(map, x, y)] === TERRAIN.WATER) return false;
    }
  }
  return true;
}

function respectsOreSpacing(world, tx, ty, def) {
  for (let y = ty - 1; y <= ty + def.h; y++) {
    for (let x = tx - 1; x <= tx + def.w; x++) {
      const node = resourceAt(world, x, y);
      if (!node) continue;
      if (node.type === "gold" || node.type === "iron" || node.type === "stone") {
        return false;
      }
    }
  }
  return true;
}

// Причина, по которой здание нельзя поставить в клетке (null — можно).
export function buildingPlacementBlocker(world, kind, tx, ty, owner = 0) {
  const def = BUILDING_DEFS[kind];
  if (!def) return "invalid";
  if (
    tx < 0 ||
    ty < 0 ||
    tx + def.w > world.map.width ||
    ty + def.h > world.map.height
  ) {
    return "outside";
  }
  const player = getPlayer(world, owner);
  if (def.requiresAge && (player?.age || 0) < def.requiresAge) return "age";
  if (def.requiresTech && !hasTech(world, owner, def.requiresTech)) return "tech";
  if (kind === "mine") {
    const node = resourceAt(world, tx, ty);
    if (!node) return "mineNoResource";
    if (node.type !== "gold" && node.type !== "iron" && node.type !== "stone") {
      return "mineWrongResource";
    }
    if (node.source === "mine") return "mineExists";
    if (buildingAtTile(world, tx, ty)) return "occupied";
  }
  if (!respectsEnemyTownSpacing(world, tx, ty, def, owner)) return "enemyTown";
  if (!respectsTowerSpacing(world, tx, ty, def)) return "towerSpacing";
  if (!respectsBuildingSpacing(world, kind, tx, ty, def)) return "spacing";
  if (!respectsWaterSpacing(world, tx, ty, def)) return "water";

  if (kind === "mine") {
    return planUnitRelocation(world, owner, tx, ty, def) ? null : "blocked";
  }

  if (!respectsOreSpacing(world, tx, ty, def)) return "oreSpacing";

  for (let y = ty; y < ty + def.h; y++) {
    for (let x = tx; x < tx + def.w; x++) {
      if (!isTileWalkable(world, x, y)) return "notWalkable";
      if (resourceAt(world, x, y)) return "resource";
    }
  }

  return planUnitRelocation(world, owner, tx, ty, def) ? null : "blocked";
}

export function canPlaceBuilding(world, kind, tx, ty, owner = 0) {
  return buildingPlacementBlocker(world, kind, tx, ty, owner) === null;
}

export function placeBuilding(world, owner, kind, tx, ty) {
  const def = BUILDING_DEFS[kind];
  if (!def || !canPlaceBuilding(world, kind, tx, ty, owner)) return null;
  const relocation = planUnitRelocation(world, owner, tx, ty, def);
  if (!relocation) return null;
  if (!spend(world, owner, getBuildingCost(world, owner, kind))) return null;
  applyUnitRelocation(relocation);

  const building = createBuilding(world, kind, tx, ty, owner, 0, false);
  refreshPathsAfterBlocked(world);

  if (kind === "mine") {
    const node = resourceAt(world, tx, ty);
    if (node) {
      const type = node.type;
      building.mineReserve = node.amount;
      removeResourceNodeSilently(world, node);
      addResourceNode(world, type, tx, ty, INFINITE_AMOUNT, "mine", {
        tier: "mine",
        infinite: true,
        speedMultiplier: 1.5,
        resource: type
      });
      building.mineType = type;
    }
  }

  return building;
}

export function spawnUnit(world, type, owner, tx, ty) {
  const def = UNIT_DEFS[type];
  const player = getPlayer(world, owner);
  const unit = {
    id: world.nextUnitId++,
    type,
    owner,
    team: player?.team ?? owner,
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
    carry: 0,
    manual: false
  };
  world.units.push(unit);
  return unit;
}

function refreshPathsAfterBlocked(world) {
  const walkable = (x, y) => isTileWalkable(world, x, y);
  for (const unit of world.units) {
    if (unit.hidden || !unit.path || unit.path.length === 0) continue;
    const blocked = unit.path
      .slice(unit.pathIndex)
      .some(
        (point) =>
          !isTileWalkable(
            world,
            Math.floor(point.x / SUB),
            Math.floor(point.y / SUB)
          )
      );
    // Путь упрощён до поворотных точек: проверяем и отрезок до ближайшей из них,
    // чтобы крестьянин обходил новое здание, не упираясь в него.
    let segmentBlocked = false;
    if (!blocked) {
      const nextPoint = unit.path[unit.pathIndex];
      const start = unitTile(unit);
      const nextTile = {
        x: Math.floor(nextPoint.x / SUB),
        y: Math.floor(nextPoint.y / SUB)
      };
      if (
        nextTile.x !== start.x ||
        nextTile.y !== start.y
      ) {
        segmentBlocked = !hasLineOfSight(
          world.map.width,
          world.map.height,
          walkable,
          start.x,
          start.y,
          nextTile.x,
          nextTile.y
        );
      }
    }
    if (!blocked && !segmentBlocked) continue;
    const finalPoint = unit.path[unit.path.length - 1];
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    if (unit.task?.type === "gather") {
      if (unit.task.phase === "waiting" && unit.task.waitTile) {
        moveUnitTo(world, unit, unit.task.waitTile.x, unit.task.waitTile.y);
      }
    } else if (unit.task?.type === "build") {
      unit.task.phase = "toBuild";
    } else if (finalPoint) {
      const tx = Math.floor(finalPoint.x / SUB);
      const ty = Math.floor(finalPoint.y / SUB);
      if (!moveUnitTo(world, unit, tx, ty)) {
        const goal = findNearestWalkable(
          world.map.width,
          world.map.height,
          (x, y) => isTileWalkable(world, x, y),
          tx,
          ty,
          10
        );
        if (goal) moveUnitTo(world, unit, goal.x, goal.y);
      }
    }
  }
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

function findDropOff(world, owner, type, unit) {
  const tile = unitTile(unit);
  let best = null;
  let bestDistance = Infinity;

  for (const building of world.buildings) {
    if ((building.owner ?? building.team) !== owner || !isBuildingComplete(building)) continue;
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
  const dropOff = findDropOff(world, unit.owner, type, unit);
  if (!dropOff) return false;

  const adjacent = findReachableAdjacentTile(
    world,
    unit,
    dropOff.tx,
    dropOff.ty,
    dropOff.w,
    dropOff.h,
    unit.id
  );
  if (!adjacent) return false;

  if (unit.task) unit.task.dropOffId = dropOff.id;
  return true;
}

// Свободная клетка внутри фермы для прохода/сбора: поле проходимо.
function farmFieldTile(world, farm, unit, preferredIndex = 0, exclude = null) {
  const candidates = [];
  for (let y = farm.ty; y < farm.ty + farm.h; y++) {
    for (let x = farm.tx; x < farm.tx + farm.w; x++) {
      if (!isTileWalkable(world, x, y)) continue;
      if (unitCountAtTile(world, x, y, unit) >= MAX_UNITS_PER_TILE) continue;
      if (exclude && x === exclude.x && y === exclude.y) continue;
      candidates.push({ x, y });
    }
  }
  if (candidates.length === 0) return null;
  return candidates[(unit.id * 3 + preferredIndex) % candidates.length];
}

function pathToResource(world, unit, node, preferredIndex = 0) {
  if (node.source === "farm") {
    const farm = buildingAtTile(world, node.tx, node.ty);
    if (farm && farm.kind === "farm") {
      const target = farmFieldTile(world, farm, unit, preferredIndex);
      if (!target) return false;
      return moveUnitTo(world, unit, target.x, target.y);
    }
  }
  return Boolean(
    findReachableAdjacentTile(
      world,
      unit,
      node.tx,
      node.ty,
      1,
      1,
      preferredIndex
    )
  );
}

function isAdjacentToResource(unit, node) {
  const tile = unitTile(unit);
  return (
    Math.abs(tile.x - node.tx) <= 1 &&
    Math.abs(tile.y - node.ty) <= 1 &&
    (tile.x !== node.tx || tile.y !== node.ty)
  );
}

function isInsideFarm(world, unit, node) {
  const farm = buildingAtTile(world, node.tx, node.ty);
  if (!farm || farm.kind !== "farm") return false;
  const tile = unitTile(unit);
  return (
    tile.x >= farm.tx &&
    tile.x < farm.tx + farm.w &&
    tile.y >= farm.ty &&
    tile.y < farm.ty + farm.h
  );
}

function resourceTypeOfNode(node) {
  if (!node) return null;
  return node.resource || (node.type === "fish" ? "food" : node.type);
}

function gatherCapacity(node) {
  if (!node) return 1;
  // На ферме и в шахте могут работать несколько крестьян параллельно.
  if (node.source === "farm") return 4;
  if (node.source === "mine") return 4;
  return 1;
}

function activeGathererCount(world, resourceId, exceptId = null) {
  let count = 0;
  for (const unit of world.units) {
    if (unit.id === exceptId) continue;
    const task = unit.task;
    if (
      task?.type === "gather" &&
      task.resourceId === resourceId &&
      (task.phase === "toResource" || task.phase === "gathering")
    ) {
      count++;
    }
  }
  return count;
}

function activeGatherer(world, resourceId, exceptId = null) {
  const node = world.resourceNodes.find((item) => item.id === resourceId);
  return activeGathererCount(world, resourceId, exceptId) >= gatherCapacity(node);
}

// Подбирает лучший свободный ресурс нужного типа: ближайший к крестьянину,
// с учётом занятости (распределяем по разным ягодникам/деревьям параллельно).
function chooseGatherNode(world, unit, resourceType, preferredNode = null, planned = null) {
  const tile = unitTile(unit);
  const fixed = preferredNode && (preferredNode.source === "farm" || preferredNode.source === "mine");
  const candidates = fixed
    ? [preferredNode]
    : world.resourceNodes.filter(
        (node) =>
          (node.infinite || node.amount > 0) && resourceTypeOfNode(node) === resourceType
      );
  if (candidates.length === 0) return preferredNode;
  // Уже назначенные в этом же вызове крестьяне сразу получают задачу,
  // поэтому activeGathererCount их учитывает; planned нужен только для оценки.
  const withUsage = candidates.map((node) => ({
    node,
    used: activeGathererCount(world, node.id, unit.id)
  }));
  const free = withUsage.filter((entry) => entry.used < gatherCapacity(entry.node));
  const pool = free.length > 0 ? free : withUsage;
  let best = null;
  let bestScore = Infinity;
  for (const entry of pool) {
    const node = entry.node;
    const distance = Math.abs(node.tx - tile.x) + Math.abs(node.ty - tile.y);
    const speed = node.speedMultiplier ?? 1;
    let score = distance + entry.used * 2 + (1 - speed) * 5;
    if (preferredNode && node.id === preferredNode.id) score -= 3;
    if (score < bestScore || (score === bestScore && best && node.id < best.id)) {
      best = node;
      bestScore = score;
    }
  }
  return best;
}

// Ищет свободное место рядом с ресурсом для ожидающего крестьянина.
function findWaitTile(world, node, unit, preferredIndex = 0) {
  const reserved = new Set();
  for (const other of world.units) {
    if (other === unit) continue;
    const task = other.task;
    if (
      task?.type === "gather" &&
      task.resourceId === node.id &&
      task.waitTile
    ) {
      reserved.add(task.waitTile.y * world.map.width + task.waitTile.x);
    }
  }

  const empty = [];
  const crowded = [];

  for (let radius = 1; radius <= 4; radius++) {
    for (let y = node.ty - radius; y <= node.ty + radius; y++) {
      for (let x = node.tx - radius; x <= node.tx + radius; x++) {
        if (Math.max(Math.abs(x - node.tx), Math.abs(y - node.ty)) !== radius) continue;
        if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) continue;
        if (x === node.tx && y === node.ty) continue;
        if (!isTileWalkable(world, x, y)) continue;

        const index = y * world.map.width + x;
        if (reserved.has(index)) continue;

        const count = unitCountAtTile(world, x, y);
        if (count === 0) {
          empty.push({ x, y });
        } else if (count < MAX_UNITS_PER_TILE) {
          crowded.push({ x, y });
        }
      }
    }
    if (empty.length > 0) break;
  }

  const candidates = empty.length > 0 ? empty : crowded;
  if (candidates.length === 0) return null;
  return candidates[preferredIndex % candidates.length];
}

function queueForResource(world, unit, node) {
  const task = unit.task;
  if (!task) return false;

  if (activeGatherer(world, node.id, unit.id)) {
    const wait = findWaitTile(world, node, unit, unit.id);
    if (!wait || !moveUnitTo(world, unit, wait.x, wait.y)) return false;
    task.phase = "waiting";
    task.waitTile = wait;
    return true;
  }

  task.phase = "toResource";
  task.waitTile = null;
  return pathToResource(world, unit, node);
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

function clearPlayerOrders(unit) {
  unit.defendOrder = null;
  unit.combatResume = null;
  unit.chaseAnchor = null;
}

function issueMoveInternal(world, unitIds, targetTx, targetTy, preserveOrders = false) {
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

    if (!preserveOrders) clearPlayerOrders(unit);
    unit.task = null;
    if (moveUnitTo(world, unit, destination.x, destination.y)) issued++;
  });

  return issued > 0;
}

export function issueMove(world, unitIds, targetTx, targetTy) {
  return issueMoveInternal(world, unitIds, targetTx, targetTy, false);
}

// Приказ «Оборонять»: точка, здание или юнит (крестьянина сопровождают).
export function issueDefend(world, unitIds, target) {
  if (!target) return false;
  const ids = new Set((Array.isArray(unitIds) ? unitIds : []).map(Number));
  const units = world.units
    .filter((unit) => ids.has(unit.id) && isMilitaryUnit(unit))
    .sort((first, second) => first.id - second.id);
  if (units.length === 0) return false;

  let order = null;
  if (target.kind === "building") {
    const building = buildingById(world, target.id ?? target.buildingId);
    if (!building || building.team !== units[0].team) return false;
    order = { kind: "building", buildingId: building.id };
  } else if (target.kind === "unit") {
    const unit = world.units.find((item) => item.id === (target.id ?? target.targetId));
    if (!unit || unit.team !== units[0].team) return false;
    order = { kind: "unit", targetId: unit.id };
  } else {
    const x = Math.floor(Number(target.x ?? target.tx));
    const y = Math.floor(Number(target.y ?? target.ty));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    order = {
      kind: "point",
      x: Math.max(0, Math.min(world.map.width - 1, x)),
      y: Math.max(0, Math.min(world.map.height - 1, y))
    };
  }

  let issued = 0;
  for (const unit of units) {
    clearPlayerOrders(unit);
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    // Обороняющий юнит выводится из управления военачальника в ручные.
    unit.manual = true;
    unit.warlordDefense = false;
    unit.defendOrder = { ...order };
    issued++;
  }
  return issued > 0;
}

export function issueGather(world, unitIds, resourceId) {
  const requested = resourceById(world, resourceId);
  if (!requested || (!requested.infinite && requested.amount <= 0)) return false;

  const resourceType = resourceTypeOfNode(requested);
  const villagers = world.units
    .filter((unit) => unitIds.includes(unit.id) && unit.type === "villager")
    .sort((first, second) => first.id - second.id);

  let issued = 0;

  villagers.forEach((unit, index) => {
    clearPlayerOrders(unit);
    if (
      unit.task?.type === "gather" &&
      unit.task.resourceId === requested.id &&
      (unit.task.phase === "toResource" || unit.task.phase === "gathering")
    ) {
      issued++;
      return;
    }

    const node = chooseGatherNode(world, unit, resourceType, requested);
    if (!node) return;
    const targetType = resourceTypeOfNode(node);

    if (unit.carry > 0 && unit.carryType && unit.carryType !== targetType) {
      unit.task = {
        type: "gather",
        resourceId: node.id,
        carryType: unit.carryType,
        carry: unit.carry,
        progress: 0,
        phase: "toDropoff",
        dropOffId: null,
        nextResourceId: node.id,
        waitTile: null
      };
      if (!pathToDropOff(world, unit, unit.carryType)) {
        unit.task = null;
        return;
      }
      issued++;
      return;
    }

    const used = activeGathererCount(world, node.id, unit.id);
    unit.carryType = targetType;

    if (used < gatherCapacity(node)) {
      unit.task = {
        type: "gather",
        resourceId: node.id,
        carryType: targetType,
        carry: unit.carry,
        progress: 0,
        phase: "toResource",
        dropOffId: null,
        nextResourceId: null,
        waitTile: null,
        slow: false
      };
      if (!pathToResource(world, unit, node, index)) {
        unit.task = null;
        return;
      }
      issued++;
      return;
    }

    const wait = findWaitTile(world, node, unit, index);
    unit.task = {
      type: "gather",
      resourceId: node.id,
      carryType: targetType,
      carry: unit.carry,
      progress: 0,
      phase: "waiting",
      dropOffId: null,
      nextResourceId: null,
      waitTile: wait
    };
    if (!wait || !moveUnitTo(world, unit, wait.x, wait.y)) {
      unit.task = null;
      return;
    }
    issued++;
  });

  return issued > 0;
}

export function issueBuild(world, unitIds, buildingId) {
  const building = buildingById(world, buildingId);
  if (!building) return false;
  if (isBuildingComplete(building) && building.hp >= building.maxHp) return false;

  const villagers = world.units
    .filter((unit) => unitIds.includes(unit.id) && unit.type === "villager")
    .sort((first, second) => first.id - second.id);

  let issued = 0;

  villagers.forEach((unit, index) => {
    clearPlayerOrders(unit);
    if (isAdjacentToBuilding(unit, building)) {
      unit.task = { type: "build", buildingId: building.id, phase: "building" };
      issued++;
      return;
    }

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

function isMilitaryUnit(unit) {
  return Boolean(UNIT_DEFS[unit.type]?.military);
}

function freeUnits(world, owner, military = null) {
  return world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        !unit.manual &&
        !unit.defenseMode &&
        !unit.task &&
        unit.path.length === 0 &&
        (military === null ||
          (military ? isMilitaryUnit(unit) : unit.type === "villager"))
    )
    .sort((first, second) => first.id - second.id);
}

function nearestResourceNode(world, ownerOrUnit, type) {
  const unit =
    ownerOrUnit && typeof ownerOrUnit === "object"
      ? ownerOrUnit
      : world.units.find(
          (item) => item.owner === ownerOrUnit && item.type === "villager"
        );
  const origin = unit ? unitTile(unit) : { x: 0, y: 0 };
  let best = null;
  let bestDistance = Infinity;

  for (const node of world.resourceNodes) {
    if (!node.infinite && node.amount <= 0) continue;
    if (resourceTypeOfNode(node) !== type) continue;
    const distance = Math.max(Math.abs(node.tx - origin.x), Math.abs(node.ty - origin.y));
    if (distance < bestDistance) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

// Динамические потребности экономики: базовые цели по запасам плюс ресурсы
// под ближайшие цели (жильё, ключевые постройки, простой очереди, технология).
export function getResourceNeeds(world, owner) {
  const player = getPlayer(world, owner);
  const targets = { food: 350, wood: 300, gold: 200, stone: 150, iron: 120 };
  const upcoming = { food: 0, wood: 0, gold: 0, stone: 0, iron: 0 };
  if (!player) return { targets, upcoming };

  const addCost = (cost, weight = 1) => {
    if (!cost) return;
    for (const [key, value] of Object.entries(cost)) {
      if (!(key in upcoming)) continue;
      upcoming[key] += Math.max(0, Number(value) || 0) * weight;
    }
  };
  const countOwn = (kind, completeOnly = false) =>
    world.buildings.filter(
      (building) =>
        building.owner === owner &&
        building.kind === kind &&
        (!completeOnly || isBuildingComplete(building))
    ).length;
  const hasComplete = (kind) => countOwn(kind, true) > 0;
  const population = getPopulation(world, owner);
  const queuedPopulation = getQueuedPopulation(world, owner);
  const cap = getPopulationCap(world, owner);

  if (cap <= 0 || population + queuedPopulation + 2 >= cap) {
    addCost(BUILDING_DEFS.house.cost, 0.8);
  }
  if (countOwn("lumberCamp") === 0) addCost(BUILDING_DEFS.lumberCamp.cost, 0.8);
  if (countOwn("mill") === 0) addCost(BUILDING_DEFS.mill.cost, 0.8);
  if (hasTech(world, owner, "farming") && countOwn("farm") === 0) {
    addCost(BUILDING_DEFS.farm.cost, 0.6);
  }
  if (hasTech(world, owner, "mining") && countOwn("mine") === 0) {
    addCost(BUILDING_DEFS.mine.cost, 0.6);
  }

  const town = world.buildings.find(
    (building) =>
      building.owner === owner &&
      building.kind === "town" &&
      isBuildingComplete(building)
  );
  if (town && town.queue.length === 0 && population + queuedPopulation < cap) {
    addCost(UNIT_DEFS.villager.cost, 0.5);
  }
  const barracks = world.buildings.find(
    (building) =>
      building.owner === owner &&
      building.kind === "barracks" &&
      isBuildingComplete(building)
  );
  if (barracks && barracks.queue.length === 0) {
    addCost(UNIT_DEFS.militia.cost, 0.45);
  }

  const pending = new Set();
  if (player.research?.tech) pending.add(player.research.tech);
  for (const tech of player.researchQueue || []) pending.add(tech);
  for (const [tech, def] of Object.entries(TECH_DEFS)) {
    if (player.techs?.[tech] || pending.has(tech)) continue;
    if (def.building && !hasComplete(def.building)) continue;
    if (!techRequirementsMet(world, owner, tech, true)) continue;
    addCost(def.cost, 0.75);
    break;
  }

  return { targets, upcoming };
}

function plannedResourceType(world, owner, priorities, planned) {
  const resources = getResources(world, owner) || {};
  const needs = getResourceNeeds(world, owner);
  let best = null;
  let bestScore = -Infinity;

  for (const type of HELPER_RESOURCES) {
    const hasNode = world.resourceNodes.some(
      (node) =>
        (node.infinite || node.amount > 0) && resourceTypeOfNode(node) === type
    );
    if (!hasNode) continue;
    const amount = resources[type] || 0;
    const target =
      (needs.targets[type] || 200) + (needs.upcoming[type] || 0);
    const shortage = Math.max(0, target - amount) / Math.max(120, target);
    const workers = world.units.filter(
      (unit) =>
        unit.owner === owner &&
        unit.task?.type === "gather" &&
        unitGatherType(world, unit) === type
    ).length;
    const score = (priorities[type] ?? 1) * (0.2 + shortage) - workers * 0.18;
    if (score > bestScore) {
      bestScore = score;
      best = type;
    }
  }
  return best;
}

export function managerDistributeFree(world, owner, maxCount = Infinity) {
  const player = getPlayer(world, owner);
  if (!player) return 0;
  const settings = ensureHelpers(player).manager;
  const free = freeUnits(world, owner, false).slice(0, Math.max(0, maxCount));
  const planned = {};
  let issued = 0;

  for (const unit of free) {
    const type = plannedResourceType(world, owner, settings.priorities, planned);
    if (!type) break;
    const node = chooseGatherNode(world, unit, type, null, planned);
    if (!node) continue;
    if (issueGather(world, [unit.id], node.id)) {
      planned[type] = (planned[type] || 0) + 1;
      issued++;
    }
  }
  return issued;
}

function constructionTargets(world, owner, damagedOnly = false) {
  return world.buildings
    .filter((building) => {
      if (building.owner !== owner) return false;
      if (damagedOnly) return isBuildingComplete(building) && building.hp < building.maxHp;
      return !isBuildingComplete(building) || building.hp < building.maxHp;
    })
    .sort((first, second) => {
      const firstNeed = isBuildingComplete(first)
        ? 1 - first.hp / first.maxHp
        : 1 - first.progress / BUILD_PROGRESS_MAX;
      const secondNeed = isBuildingComplete(second)
        ? 1 - second.hp / second.maxHp
        : 1 - second.progress / BUILD_PROGRESS_MAX;
      return secondNeed - firstNeed;
    });
}

export function managerSendToConstruction(world, owner, maxCount = Infinity, damagedOnly = false) {
  const free = freeUnits(world, owner, false).slice(0, Math.max(0, maxCount));
  const targets = constructionTargets(world, owner, damagedOnly);
  if (targets.length === 0) return 0;
  // Авторемонт: если свободных нет, отвлекаем одного наименее важного
  // добытчика, чтобы критичное здание не осталось повреждённым.
  if (damagedOnly && free.length === 0 && maxCount > 0) {
    const donor = organizerPickLessImportantVillager(world, owner);
    if (
      donor &&
      !donor.manual &&
      !donor.defenseMode &&
      donor.task?.type !== "build"
    ) {
      donor.task = null;
      donor.path = [];
      donor.pathIndex = 0;
      donor.moveCharge = 0;
      donor.hidden = false;
      free.push(donor);
    }
  }
  if (free.length === 0) return 0;

  let issued = 0;
  for (const unit of free) {
    const tile = unitTile(unit);
    const target = targets
      .slice()
      .sort(
        (first, second) =>
          Math.max(Math.abs(first.tx - tile.x), Math.abs(first.ty - tile.y)) -
          Math.max(Math.abs(second.tx - tile.x), Math.abs(second.ty - tile.y))
      )[0];
    if (target && issueBuild(world, [unit.id], target.id)) issued++;
  }
  return issued;
}

function unitGatherType(world, unit) {
  const task = unit?.task;
  if (!task || task.type !== "gather") return null;
  const node = resourceById(world, task.resourceId);
  const type = resourceTypeOfNode(node) || task.carryType || task.resourceType || null;
  return HELPER_RESOURCES.includes(type) ? type : null;
}

export function applyManualControl(world, owner, unitIds, manual) {
  const ids = new Set((Array.isArray(unitIds) ? unitIds : []).map(Number));
  const flag = Boolean(manual);
  let changed = 0;
  for (const unit of world.units) {
    if (unit.owner !== owner || !ids.has(unit.id)) continue;
    if (unit.manual === flag) continue;
    unit.manual = flag;
    unit.warlordDefense = false;
    clearPlayerOrders(unit);
    if (!flag) {
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      unit.hidden = false;
    }
    changed++;
  }
  return changed;
}

export function getUnitGatherType(world, unit) {
  return unitGatherType(world, unit);
}

export function organizerCounts(world, owner) {
  const counts = {
    food: 0,
    wood: 0,
    gold: 0,
    stone: 0,
    iron: 0,
    builders: 0,
    free: 0,
    manual: 0,
    total: 0
  };
  for (const unit of world.units) {
    if (unit.owner !== owner || unit.type !== "villager") continue;
    counts.total++;
    if (unit.manual) {
      counts.manual++;
      continue;
    }
    const taskType = unit.task && typeof unit.task === "object" ? unit.task.type : unit.task;
    if (taskType === "gather") {
      const type =
        unit.task && typeof unit.task === "object"
          ? unitGatherType(world, unit)
          : unit.gatherType || unit.carryType || null;
      if (type && counts[type] !== undefined) counts[type]++;
    } else if (taskType === "build") {
      counts.builders++;
    } else if (!taskType) {
      const idle = Array.isArray(unit.path)
        ? unit.path.length === 0 && !unit.moving
        : !unit.moving;
      if (idle) counts.free++;
    }
  }
  return counts;
}

function assignVillagerToResource(world, unit, type) {
  const node = chooseGatherNode(world, unit, type, null, null);
  if (!node) return false;
  return issueGather(world, [unit.id], node.id);
}

function organizerManualImportance(world, unit, priorities, counts) {
  const task = unit.task;
  const taskType = task && typeof task === "object" ? task.type : task;
  if (!taskType) return { bucket: 0, score: 0 };
  if (taskType === "build") return { bucket: 2, score: 0 };
  if (taskType === "gather") {
    const type = unitGatherType(world, unit) || unit.carryType || "food";
    const priority = priorities[type] ?? 1;
    const count = Math.max(1, counts[type] || 1);
    // Менее важные — крестьяне на низкоприоритетных и переполненных ресурсах,
    // а также ожидающие в очереди.
    let score = priority / count;
    if (task && typeof task === "object" && task.phase === "waiting") score *= 0.5;
    return { bucket: 1, score };
  }
  return { bucket: 1, score: 2 };
}

function organizerPickLessImportantVillager(world, owner) {
  const player = getPlayer(world, owner);
  if (!player) return null;
  const priorities = ensureHelpers(player).manager.priorities || {};
  const candidates = world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        unit.type === "villager" &&
        !unit.manual &&
        !unit.defenseMode
    )
    .sort((first, second) => first.id - second.id);
  if (candidates.length === 0) return null;
  const counts = {};
  for (const unit of candidates) {
    if (!unit.task) continue;
    const type = unitGatherType(world, unit);
    if (type) counts[type] = (counts[type] || 0) + 1;
  }
  let best = null;
  let bestMeta = null;
  for (const unit of candidates) {
    const meta = organizerManualImportance(world, unit, priorities, counts);
    const better =
      !best ||
      meta.bucket < bestMeta.bucket ||
      (meta.bucket === bestMeta.bucket &&
        (meta.score < bestMeta.score - 1e-9 ||
          (Math.abs(meta.score - bestMeta.score) <= 1e-9 && unit.id < best.id)));
    if (better) {
      best = unit;
      bestMeta = meta;
    }
  }
  return best;
}

function organizerPickManualToRelease(world, owner) {
  const candidates = world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        unit.type === "villager" &&
        unit.manual &&
        !unit.defenseMode
    )
    .sort((first, second) => first.id - second.id);
  if (candidates.length === 0) return null;
  const rank = (unit) => {
    const task = unit.task;
    const taskType = task && typeof task === "object" ? task.type : task;
    if (!taskType && (!Array.isArray(unit.path) || unit.path.length === 0)) return 0;
    if (taskType === "build") return 2;
    return 1;
  };
  return [...candidates].sort(
    (first, second) => rank(first) - rank(second) || first.id - second.id
  )[0];
}

function releaseManualVillager(world, owner, unit) {
  unit.manual = false;
  unit.task = null;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moveCharge = 0;
  unit.hidden = false;
  const player = getPlayer(world, owner);
  if (!player) return;
  const priorities = ensureHelpers(player).manager.priorities || {};
  const type = plannedResourceType(world, owner, priorities, {});
  if (type) assignVillagerToResource(world, unit, type);
}

// Меняет число крестьян с ручным управлением: + забирает у управляющего
// наименее важных, − возвращает управляющему и сразу распределяет по ресурсам.
export function organizerSetManualCount(world, owner, target) {
  const counts = organizerCounts(world, owner);
  const goal = Math.max(
    0,
    Math.min(counts.total, Math.floor(Number(target) || 0))
  );
  let changed = 0;
  if (goal > counts.manual) {
    for (let index = counts.manual; index < goal; index++) {
      const unit = organizerPickLessImportantVillager(world, owner);
      if (!unit) break;
      unit.manual = true;
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      unit.hidden = false;
      changed++;
    }
  } else if (goal < counts.manual) {
    for (let index = counts.manual; index > goal; index--) {
      const unit = organizerPickManualToRelease(world, owner);
      if (!unit) break;
      releaseManualVillager(world, owner, unit);
      changed++;
    }
  }
  return changed;
}

export function organizerSetCount(world, owner, type, target) {
  const player = getPlayer(world, owner);
  if (!player || !HELPER_RESOURCES.includes(type)) return false;
  const goal = Math.max(0, Math.min(200, Math.floor(Number(target) || 0)));
  const villagers = world.units
    .filter((unit) => unit.owner === owner && unit.type === "villager" && !unit.manual)
    .sort((first, second) => first.id - second.id);
  const workers = villagers.filter((unit) => unitGatherType(world, unit) === type);
  let delta = goal - workers.length;

  if (delta < 0) {
    const ordered = [...workers].sort((first, second) => {
      const firstWaiting = first.task?.phase === "waiting" ? 0 : 1;
      const secondWaiting = second.task?.phase === "waiting" ? 0 : 1;
      return firstWaiting - secondWaiting || second.id - first.id;
    });
    let changed = 0;
    for (const unit of ordered) {
      if (delta >= 0) break;
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      unit.hidden = false;
      delta++;
      changed++;
    }
    return changed > 0;
  }

  if (delta > 0) {
    const counts = organizerCounts(world, owner);
    const pool = villagers
      .filter((unit) => unit.task?.type !== "build" && unitGatherType(world, unit) !== type)
      .sort((first, second) => {
        const firstFree = !first.task && first.path.length === 0 ? 0 : 1;
        const secondFree = !second.task && second.path.length === 0 ? 0 : 1;
        if (firstFree !== secondFree) return firstFree - secondFree;
        if (firstFree === 1) {
          const firstCount = counts[unitGatherType(world, first)] || 0;
          const secondCount = counts[unitGatherType(world, second)] || 0;
          if (firstCount !== secondCount) return secondCount - firstCount;
        }
        return first.id - second.id;
      });
    let changed = 0;
    for (const unit of pool) {
      if (delta <= 0) break;
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      unit.hidden = false;
      if (!assignVillagerToResource(world, unit, type)) continue;
      delta--;
      changed++;
    }
    return changed > 0;
  }

  return true;
}

export function organizerDistributeAll(world, owner) {
  const player = getPlayer(world, owner);
  if (!player) return 0;
  const settings = ensureHelpers(player);
  const units = world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        unit.type === "villager" &&
        !unit.manual &&
        !unit.defenseMode &&
        unit.task?.type !== "build"
    )
    .sort((first, second) => first.id - second.id);
  for (const unit of units) {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    unit.hidden = false;
  }
  const planned = {};
  let issued = 0;
  for (const unit of units) {
    const type = plannedResourceType(world, owner, settings.manager.priorities, planned);
    if (!type) break;
    const node = chooseGatherNode(world, unit, type, null, planned);
    if (!node) continue;
    if (issueGather(world, [unit.id], node.id)) {
      planned[type] = (planned[type] || 0) + 1;
      issued++;
    }
  }
  return issued;
}

function tryAutoHouse(world, owner) {
  const population = getPopulation(world, owner);
  const cap = getPopulationCap(world, owner);
  const queued = getQueuedPopulation(world, owner);
  const underConstruction = world.buildings.filter(
    (building) =>
      building.owner === owner &&
      building.kind === "house" &&
      !isBuildingComplete(building)
  ).length;

  // Дома нужны под текущее население, очередь найма и небольшой запас.
  const needed = Math.max(0, Math.ceil((population + queued + 2 - cap) / 5));
  const missing = needed - underConstruction;
  if (missing <= 0) return 0;

  const availableBuilders = world.units.filter(
    (unit) =>
      unit.owner === owner &&
      unit.type === "villager" &&
      !unit.manual &&
      !unit.defenseMode &&
      unit.task?.type !== "build"
  ).length;
  if (availableBuilders <= 0) return 0;

  const houseDef = BUILDING_DEFS.house;
  const wood = getResources(world, owner)?.wood || 0;
  const affordable = houseDef.cost?.wood
    ? Math.floor(wood / houseDef.cost.wood)
    : 1;
  // Не больше двух домов за один заход, чтобы не заказывать лишние пачкой.
  let remaining = Math.min(missing, availableBuilders, affordable, 2);
  if (remaining <= 0) return 0;

  const town = world.buildings.find(
    (building) => building.owner === owner && building.kind === "town"
  );
  if (!town) return 0;

  let placed = 0;
  const anchorX = town.tx + Math.floor(town.w / 2);
  const anchorY = town.ty + Math.floor(town.h / 2);
  const candidates = collectBuildSpots(
    world,
    owner,
    "house",
    anchorX,
    anchorY,
    12
  );
  for (const candidate of candidates) {
    if (remaining <= 0) break;
    if (!canPlaceBuilding(world, "house", candidate.tx, candidate.ty, owner)) {
      continue;
    }
    const builders = managerPickBuilders(
      world,
      owner,
      candidate.tx,
      candidate.ty,
      1
    );
    if (builders.length === 0) continue;
    const building = placeBuilding(world, owner, "house", candidate.tx, candidate.ty);
    if (!building) continue;
    issueBuild(world, builders, building.id);
    placed++;
    remaining--;
  }
  return placed;
}

// Авторынок управляющего: продаёт явные излишки и покупает критичный
// дефицит, не опуская золото/запасы ниже разумного минимума.
function managerAutoTrade(world, owner) {
  const player = getPlayer(world, owner);
  if (!player) return 0;
  const market = world.buildings.find(
    (building) =>
      building.owner === owner &&
      building.kind === "market" &&
      isBuildingComplete(building)
  );
  if (!market) return 0;
  const resources = player.resources || {};
  const needs = getResourceNeeds(world, owner);
  const gold = resources.gold || 0;

  const surplus = HELPER_RESOURCES.map((type) => {
    const target = (needs.targets[type] || 0) + (needs.upcoming[type] || 0);
    const extra = (resources[type] || 0) - Math.max(target * 1.5, target + 300);
    return { type, extra };
  })
    .filter(
      (entry) =>
        entry.extra >= MARKET_LOT &&
        getMarketPrice(world, owner, entry.type)?.shift >= 0
    )
    .sort((first, second) => second.extra - first.extra);
  if (surplus.length > 0) {
    const type = surplus[0].type;
    const lots = Math.max(
      1,
      Math.min(MARKET_MAX_LOTS, Math.floor(surplus[0].extra / MARKET_LOT))
    );
    return tradeAtMarket(world, owner, market.id, type, "sell", lots) ? 1 : 0;
  }

  const deficit = HELPER_RESOURCES.map((type) => ({
    type,
    need:
      (needs.targets[type] || 0) +
      (needs.upcoming[type] || 0) -
      (resources[type] || 0)
  }))
    .filter((entry) => entry.need >= MARKET_LOT * 2)
    .sort((first, second) => second.need - first.need);
  if (deficit.length > 0 && gold >= 150) {
    const type = deficit[0].type;
    const price = getMarketPrice(world, owner, type)?.buy || 0;
    if (price > 0) {
      const maxByGold = Math.floor((gold - 100) / price);
      const lots = Math.min(
        MARKET_MAX_LOTS,
        Math.ceil(deficit[0].need / MARKET_LOT),
        maxByGold
      );
      if (lots >= 1 && gold >= price * lots + 50) {
        return tradeAtMarket(world, owner, market.id, type, "buy", lots) ? 1 : 0;
      }
    }
  }
  return 0;
}

function managerPickBuilders(world, owner, tx, ty, count = 2) {
  return world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        unit.type === "villager" &&
        !unit.manual &&
        !unit.defenseMode &&
        unit.task?.type !== "build"
    )
    .sort((first, second) => {
      const firstFree = !first.task && first.path.length === 0 ? 0 : 1;
      const secondFree = !second.task && second.path.length === 0 ? 0 : 1;
      if (firstFree !== secondFree) return firstFree - secondFree;
      const firstTile = unitTile(first);
      const secondTile = unitTile(second);
      const firstDistance = Math.max(
        Math.abs(firstTile.x - tx),
        Math.abs(firstTile.y - ty)
      );
      const secondDistance = Math.max(
        Math.abs(secondTile.x - tx),
        Math.abs(secondTile.y - ty)
      );
      return firstDistance - secondDistance || first.id - second.id;
    })
    .slice(0, count)
    .map((unit) => unit.id);
}

// Бонус за выравнивание с уже стоящими своими зданиями: ряды домов/построек
// вдоль общих линий и через одну улицу образуют параллельные/перпендикулярные улицы.
function buildingAlignmentScore(world, owner, def, tx, ty) {
  let score = 0;
  for (const building of world.buildings) {
    if (building.owner !== owner) continue;
    const xAlign = tx === building.tx || tx + def.w === building.tx + building.w;
    const yAlign = ty === building.ty || ty + def.h === building.ty + building.h;
    if (xAlign) score += 2;
    if (yAlign) score += 2;
    const gapX = Math.max(building.tx - (tx + def.w), tx - (building.tx + building.w), 0);
    const gapY = Math.max(building.ty - (ty + def.h), ty - (building.ty + building.h), 0);
    const overlapX = tx < building.tx + building.w && tx + def.w > building.tx;
    const overlapY = ty < building.ty + building.h && ty + def.h > building.ty;
    if (gapX === 1 && overlapY) score += 2;
    if (gapY === 1 && overlapX) score += 2;
    if (gapX === 1 && yAlign) score += 1;
    if (gapY === 1 && xAlign) score += 1;
    if (building.kind === "town") {
      if ((gapX === 2 && overlapY) || (gapY === 2 && overlapX)) score += 1;
    }
  }
  return score;
}

function collectBuildSpots(world, owner, kind, anchorX, anchorY, maxRadius = 6) {
  const def = BUILDING_DEFS[kind];
  if (!def) return [];
  const centerX = Math.floor((def.w - 1) / 2);
  const centerY = Math.floor((def.h - 1) / 2);
  const candidates = [];
  for (let dy = -maxRadius; dy <= maxRadius; dy++) {
    for (let dx = -maxRadius; dx <= maxRadius; dx++) {
      const distance = Math.max(Math.abs(dx), Math.abs(dy));
      if (distance > maxRadius) continue;
      const tx = anchorX + dx - centerX;
      const ty = anchorY + dy - centerY;
      if (tx < 0 || ty < 0) continue;
      if (tx + def.w > world.map.width || ty + def.h > world.map.height) continue;
      const align = buildingAlignmentScore(world, owner, def, tx, ty);
      candidates.push({
        tx,
        ty,
        distance,
        align,
        score: align * 4 - distance
      });
    }
  }
  candidates.sort(
    (first, second) =>
      second.score - first.score ||
      first.distance - second.distance ||
      first.ty - second.ty ||
      first.tx - second.tx
  );
  return candidates;
}

function managerFindBuildSpot(world, owner, kind, anchorX, anchorY, maxRadius = 6) {
  for (const candidate of collectBuildSpots(
    world,
    owner,
    kind,
    anchorX,
    anchorY,
    maxRadius
  )) {
    if (canPlaceBuilding(world, kind, candidate.tx, candidate.ty, owner)) {
      return { tx: candidate.tx, ty: candidate.ty };
    }
  }
  return null;
}

// Расстояние от ресурсной клетки до ближайшего подходящего склада сбыта.
function managerNearestDropOffGap(world, owner, node, universalOnly = false) {
  const type = resourceTypeOfNode(node);
  let best = Infinity;
  for (const building of world.buildings) {
    if ((building.owner ?? building.team) !== owner) continue;
    const def = BUILDING_DEFS[building.kind];
    if (!def?.dropOff) continue;
    if (universalOnly) {
      if (building.kind !== "town" && building.kind !== "warehouse") continue;
    } else if (!def.dropOff.includes(type)) {
      continue;
    }
    best = Math.min(best, distanceToBuilding(node.tx, node.ty, building));
  }
  return best;
}

function managerNearbyResources(world, node, radius, accept) {
  let count = 0;
  const types = new Set();
  for (const other of world.resourceNodes) {
    if (!other.infinite && other.amount <= 0) continue;
    if (buildingAtTile(world, other.tx, other.ty)) continue;
    if (Math.max(Math.abs(other.tx - node.tx), Math.abs(other.ty - node.ty)) > radius) {
      continue;
    }
    if (!accept(other)) continue;
    count++;
    types.add(resourceTypeOfNode(other));
  }
  return { count, types };
}

// Подбирает место под рабочий/складской домик только если рядом с ресурсами
// есть реальная выгода: ресурсы далеко от существующих складов сбыта, рядом
// достаточно ресурсов, а новая постройка заметно сократит дорогу.
function managerFindDropOffPlan(world, owner, kind, anchor, options) {
  const def = BUILDING_DEFS[kind];
  if (!def) return null;
  const candidates = [];
  for (const node of world.resourceNodes) {
    if (!node.infinite && node.amount <= 0) continue;
    if (!options.accept(node)) continue;
    if (buildingAtTile(world, node.tx, node.ty)) continue;
    const existingGap = managerNearestDropOffGap(world, owner, node, false);
    if (!Number.isFinite(existingGap) || existingGap < options.minExistingGap) continue;
    const clusterAccept = options.clusterAccept || options.accept;
    const stats = managerNearbyResources(world, node, 5, clusterAccept);
    if (stats.count < options.minCluster) continue;
    if (
      options.minDistinctTypes &&
      stats.types.size < options.minDistinctTypes
    ) {
      continue;
    }
    const approxGain = existingGap - 1.5;
    if (approxGain < options.minGain) continue;
    const distAnchor = Math.max(
      Math.abs(node.tx - anchor.x),
      Math.abs(node.ty - anchor.y)
    );
    // Выбираем ближайший к базе выгодный массив, а не самый дальний.
    const score =
      Math.min(stats.count, 10) * 1.2 +
      Math.min(existingGap, 16) * 0.6 -
      distAnchor * 1.5;
    candidates.push({ node, existingGap, stats, score });
  }
  candidates.sort((first, second) => second.score - first.score || first.node.id - second.node.id);
  for (const candidate of candidates.slice(0, 24)) {
    const spot = managerFindBuildSpot(
      world,
      owner,
      kind,
      candidate.node.tx,
      candidate.node.ty,
      options.maxRadius ?? 5
    );
    if (!spot) continue;
    const proposedGap = distanceToBuilding(candidate.node.tx, candidate.node.ty, {
      tx: spot.tx,
      ty: spot.ty,
      w: def.w,
      h: def.h
    });
    const gain = candidate.existingGap - proposedGap;
    if (gain < options.minGain) continue;
    return { spot, node: candidate.node, gain };
  }
  return null;
}

function managerPickMineSpot(world, owner, anchor) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of world.resourceNodes) {
    if (node.source !== "map") continue;
    if (!["gold", "iron", "stone"].includes(node.type)) continue;
    if (!node.infinite && node.amount <= 0) continue;
    if (buildingAtTile(world, node.tx, node.ty)) continue;
    if (!canPlaceBuilding(world, "mine", node.tx, node.ty, owner)) continue;
    const distance = Math.max(
      Math.abs(node.tx - anchor.x),
      Math.abs(node.ty - anchor.y)
    );
    if (
      distance < bestDistance ||
      (distance === bestDistance && best && node.id < best.id)
    ) {
      best = node;
      bestDistance = distance;
    }
  }
  return best ? { tx: best.tx, ty: best.ty } : null;
}

// Первая мельница нужна для доступа к технологиям мельницы, поэтому строится
// рядом с едой (даже если ратуша недалеко), если мельниц вообще ещё нет.
function managerFindMillSpot(world, owner, anchor) {
  const isFoodNode = (node) =>
    resourceTypeOfNode(node) === "food" &&
    node.source !== "farm" &&
    node.source !== "mine";
  const candidates = [];
  for (const node of world.resourceNodes) {
    if (!node.infinite && node.amount <= 0) continue;
    if (!isFoodNode(node)) continue;
    if (buildingAtTile(world, node.tx, node.ty)) continue;
    const stats = managerNearbyResources(world, node, 5, isFoodNode);
    const distance = Math.max(
      Math.abs(node.tx - anchor.x),
      Math.abs(node.ty - anchor.y)
    );
    const score = -distance + Math.min(stats.count, 8) * 0.75;
    candidates.push({ node, score });
  }
  candidates.sort((first, second) => second.score - first.score || first.node.id - second.node.id);
  for (const candidate of candidates.slice(0, 12)) {
    const spot = managerFindBuildSpot(
      world,
      owner,
      "mill",
      candidate.node.tx,
      candidate.node.ty,
      6
    );
    if (spot) return spot;
  }
  return null;
}

function managerFindFarmSpot(world, owner, anchor) {
  const nearTown = managerFindBuildSpot(world, owner, "farm", anchor.x, anchor.y, 9);
  if (nearTown) return nearTown;
  let bestNode = null;
  let bestDistance = Infinity;
  for (const node of world.resourceNodes) {
    if (!node.infinite && node.amount <= 0) continue;
    const type = resourceTypeOfNode(node);
    if (type !== "food" || node.source === "farm" || node.source === "mine") continue;
    const distance = Math.max(
      Math.abs(node.tx - anchor.x),
      Math.abs(node.ty - anchor.y)
    );
    if (distance < bestDistance) {
      bestNode = node;
      bestDistance = distance;
    }
  }
  return bestNode
    ? managerFindBuildSpot(world, owner, "farm", bestNode.tx, bestNode.ty, 6)
    : null;
}

// «Строить другие хоз. постройки»: умный и экономный управляющий.
// Одна лесопилка на лесной массив, мельница/склад только при реальной выгоде
// (далеко от существующих складов сбыта и достаточно ресурсов рядом),
// ферма и шахта — по числу крестьян; военные постройки не строятся.
function tryManagerEconomy(world, owner) {
  const player = getPlayer(world, owner);
  if (!player) return false;
  const town = world.buildings.find(
    (building) => building.owner === owner && building.kind === "town"
  );
  if (!town) return false;
  const villagers = world.units.filter(
    (unit) => unit.owner === owner && unit.type === "villager"
  ).length;
  if (villagers < 4) return false;

  const anchor = {
    x: town.tx + Math.floor(town.w / 2),
    y: town.ty + Math.floor(town.h / 2)
  };
  const countKind = (kind) =>
    world.buildings.filter(
      (building) => building.owner === owner && building.kind === kind
    ).length;
  const resources = getResources(world, owner) || {};
  const canBuild = (kind) => {
    const def = BUILDING_DEFS[kind];
    if (!def || !canAfford(world, owner, def.cost || {})) return false;
    const woodCost = def.cost?.wood || 0;
    // Не тратим последние ресурсы: оставляем небольшой запас на другие нужды.
    return woodCost === 0 || (resources.wood || 0) >= woodCost + 20;
  };
  const isWoodNode = (node) =>
    node.source === "map" && resourceTypeOfNode(node) === "wood";
  const isDropOffResourceNode = (node) =>
    node.source !== "farm" && node.source !== "mine";

  const plans = [];
  if (villagers >= 4 && countKind("lumberCamp") === 0) {
    plans.push({
      kind: "lumberCamp",
      findSpot: () =>
        managerFindDropOffPlan(world, owner, "lumberCamp", anchor, {
          accept: isWoodNode,
          minExistingGap: 4,
          minGain: 3,
          minCluster: 4,
          maxRadius: 5
        })?.spot || null
    });
  }
  // Мельница — только одна и только если мельниц ещё нет (нужна для технологий).
  if (villagers >= 4 && countKind("mill") === 0) {
    plans.push({
      kind: "mill",
      findSpot: () => managerFindMillSpot(world, owner, anchor)
    });
  }
  if (hasTech(world, owner, "farming") && villagers >= 5) {
    const target = 1 + (villagers >= 10 ? 1 : 0);
    if (countKind("farm") < target) {
      plans.push({
        kind: "farm",
        findSpot: () => managerFindFarmSpot(world, owner, anchor)
      });
    }
  }
  if (hasTech(world, owner, "mining") && villagers >= 5) {
    const target = 1 + (villagers >= 11 ? 1 : 0);
    if (countKind("mine") < target) {
      plans.push({
        kind: "mine",
        findSpot: () => managerPickMineSpot(world, owner, anchor)
      });
    }
  }
  // Когда мельница уже есть (или для других ресурсов) дополнительный склад
  // дешевле и универсальнее: строим его у далёкой группы ресурсов, если выгодно.
  if (villagers >= 5 && countKind("warehouse") === 0) {
    plans.push({
      kind: "warehouse",
      findSpot: () =>
        managerFindDropOffPlan(world, owner, "warehouse", anchor, {
          accept: isDropOffResourceNode,
          clusterAccept: isDropOffResourceNode,
          minExistingGap: 12,
          minGain: 8,
          minCluster: 3,
          maxRadius: 5
        })?.spot || null
    });
  }

  for (const plan of plans) {
    if (!canBuild(plan.kind)) continue;
    const spot = plan.findSpot();
    if (!spot) continue;
    const builders = managerPickBuilders(world, owner, spot.tx, spot.ty, 2);
    if (builders.length === 0) continue;
    const building = placeBuilding(world, owner, plan.kind, spot.tx, spot.ty);
    if (!building) continue;
    issueBuild(world, builders, building.id);
    return true;
  }
  return false;
}

// Направления вероятных атак для башен: вражеские ратуши, стороны набегов
// или ближайшие видимые враги. Башни ставятся в эту сторону, а не кругом.
function managerMilitaryDirections(world, owner, town, player) {
  const centerX = town.tx + town.w / 2;
  const centerY = town.ty + town.h / 2;
  const directions = [];
  const addDirection = (angle) => {
    if (!Number.isFinite(angle)) return;
    const duplicate = directions.some((existing) => {
      const diff = Math.atan2(Math.sin(angle - existing), Math.cos(angle - existing));
      return Math.abs(diff) < 0.25;
    });
    if (!duplicate) directions.push(angle);
  };

  const enemyTowns = world.buildings
    .filter((building) => building.kind === "town" && building.team !== player.team)
    .sort(
      (first, second) =>
        Math.hypot(
          first.tx + first.w / 2 - centerX,
          first.ty + first.h / 2 - centerY
        ) -
          Math.hypot(
            second.tx + second.w / 2 - centerX,
            second.ty + second.h / 2 - centerY
          ) || first.id - second.id
    );
  for (const enemyTown of enemyTowns.slice(0, 3)) {
    addDirection(
      Math.atan2(
        enemyTown.ty + enemyTown.h / 2 - centerY,
        enemyTown.tx + enemyTown.w / 2 - centerX
      )
    );
  }

  if (world.mode === "raids" && world.raids) {
    const sides = new Set();
    for (const wave of world.raids.waves || []) {
      for (const side of wave.sides || []) sides.add(side);
    }
    for (const side of sides) {
      const tile = raidSideTile(world, side, 0, 0);
      addDirection(Math.atan2(tile.y - centerY, tile.x - centerX));
    }
  }

  if (directions.length === 0) {
    let nearest = null;
    let bestDistance = Infinity;
    for (const unit of world.units) {
      if (unit.team === player.team) continue;
      if (!canTeamSeeUnit(world, unit, player.team)) continue;
      const tile = unitTile(unit);
      const distance = Math.hypot(tile.x - centerX, tile.y - centerY);
      if (distance < bestDistance) {
        bestDistance = distance;
        nearest = tile;
      }
    }
    if (nearest) {
      addDirection(Math.atan2(nearest.y - centerY, nearest.x - centerX));
    }
  }

  if (directions.length === 0) addDirection(-Math.PI / 2);
  return directions;
}

function managerFindTowerSpot(world, owner, town, angle) {
  const centerX = town.tx + town.w / 2;
  const centerY = town.ty + town.h / 2;
  const offsets = [0, 0.25, -0.25, 0.5, -0.5];
  const radii = [7, 6, 8, 9, 10, 11, 5];
  for (const offset of offsets) {
    const direction = angle + offset;
    for (const radius of radii) {
      const tx = Math.round(centerX + Math.cos(direction) * radius);
      const ty = Math.round(centerY + Math.sin(direction) * radius);
      if (canPlaceBuilding(world, "tower", tx, ty, owner)) return { tx, ty };
    }
  }
  return null;
}

// «Строить военные постройки»: экономно, без спама казарм/конюшен,
// башни — в сторону вероятного подхода врага, с запасом ресурсов на экономику.
function tryManagerMilitary(world, owner) {
  const player = getPlayer(world, owner);
  if (!player) return false;
  const town = world.buildings.find(
    (building) => building.owner === owner && building.kind === "town"
  );
  if (!town) return false;
  const villagers = world.units.filter(
    (unit) => unit.owner === owner && unit.type === "villager"
  ).length;
  if (villagers < 4) return false;

  const age = player.age || 0;
  const countKind = (kind) =>
    world.buildings.filter(
      (building) => building.owner === owner && building.kind === kind
    ).length;
  const resources = getResources(world, owner) || {};
  const canBuildMilitary = (kind) => {
    const def = BUILDING_DEFS[kind];
    if (!def) return false;
    if (!canAfford(world, owner, def.cost || {})) return false;
    const woodCost = def.cost?.wood || 0;
    const stoneCost = def.cost?.stone || 0;
    // Не тратим последние ресурсы, нужные на экономику и оборону.
    if ((resources.wood || 0) < woodCost + 50) return false;
    if (stoneCost > 0 && (resources.stone || 0) < stoneCost + 15) return false;
    return true;
  };
  const center = {
    x: town.tx + Math.floor(town.w / 2),
    y: town.ty + Math.floor(town.h / 2)
  };

  const plans = [];
  const desiredBarracks = age >= 1 && villagers >= 12 ? 2 : 1;
  if (countKind("barracks") < desiredBarracks) {
    plans.push({
      kind: "barracks",
      findSpot: () => managerFindBuildSpot(world, owner, "barracks", center.x, center.y, 10)
    });
  }
  if (age >= 1 && countKind("stable") < 1) {
    plans.push({
      kind: "stable",
      findSpot: () => managerFindBuildSpot(world, owner, "stable", center.x, center.y, 10)
    });
  }
  if (age >= 1) {
    const desiredTowers = villagers >= 18 ? 3 : villagers >= 10 ? 2 : 1;
    const towerCount = countKind("tower");
    if (towerCount < desiredTowers) {
      const directions = managerMilitaryDirections(world, owner, town, player);
      plans.push({
        kind: "tower",
        findSpot: () => {
          for (let attempt = 0; attempt < directions.length; attempt++) {
            const angle = directions[(towerCount + attempt) % directions.length];
            const spot = managerFindTowerSpot(world, owner, town, angle);
            if (spot) return spot;
          }
          return null;
        }
      });
    }
  }

  for (const plan of plans) {
    if (!canBuildMilitary(plan.kind)) continue;
    const spot = plan.findSpot();
    if (!spot) continue;
    const def = BUILDING_DEFS[plan.kind];
    const builders = managerPickBuilders(
      world,
      owner,
      spot.tx + Math.floor((def.w - 1) / 2),
      spot.ty + Math.floor((def.h - 1) / 2),
      plan.kind === "tower" ? 1 : 2
    );
    if (builders.length === 0) continue;
    const building = placeBuilding(world, owner, plan.kind, spot.tx, spot.ty);
    if (!building) continue;
    issueBuild(world, builders, building.id);
    return true;
  }
  return false;
}

// Приоритет целей для военных: 1) военные юниты, 2) крестьяне, 3) башни,
// 4) здания, производящие войска, 5) остальные здания/цели.
export function targetPriority(kind, entity) {
  if (kind === "unit") {
    const def = UNIT_DEFS[entity?.type];
    if (def?.military) return 1;
    if (entity?.type === "villager") return 2;
    return 5;
  }
  if (entity?.kind === "tower") return 3;
  const def = BUILDING_DEFS[entity?.kind];
  if (def?.trains?.some((type) => UNIT_DEFS[type]?.military)) return 4;
  return 5;
}

function betterPriorityTarget(candidate, best) {
  if (!best) return true;
  if (candidate.priority !== best.priority) return candidate.priority < best.priority;
  if (candidate.distance !== best.distance) return candidate.distance < best.distance;
  if (candidate.entity.id !== best.entity.id) return candidate.entity.id < best.entity.id;
  return candidate.kind < best.kind;
}

function nearestEnemy(world, team, tx, ty, maxRadius = Infinity) {
  let best = null;

  for (const unit of world.units) {
    if (unit.team === team) continue;
    if (!canTeamSeeUnit(world, unit, team)) continue;
    const tile = unitTile(unit);
    const distance = Math.max(Math.abs(tile.x - tx), Math.abs(tile.y - ty));
    if (distance > maxRadius) continue;
    const candidate = {
      kind: "unit",
      entity: unit,
      distance,
      priority: targetPriority("unit", unit)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  }

  for (const building of world.buildings) {
    if (building.team === team) continue;
    const dx = Math.max(building.tx - tx, 0, tx - (building.tx + building.w - 1));
    const dy = Math.max(building.ty - ty, 0, ty - (building.ty + building.h - 1));
    const distance = Math.max(dx, dy);
    if (distance > maxRadius) continue;
    const candidate = {
      kind: "building",
      entity: building,
      distance,
      priority: targetPriority("building", building)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  }

  return best;
}

// Множители боевых характеристик от технологий (задел на будущее).
// Когда появятся технологии атаки/защиты, подключать их сюда.
export function unitTechCombatModifiers(world, owner) {
  return { attack: 1, armor: 0, hp: 1 };
}

export function unitCombatStats(world, unit) {
  const def = UNIT_DEFS[unit.type] || {};
  const mods = unitTechCombatModifiers(world, unit.owner);
  const baseHp = def.hp || 1;
  return {
    attack: (def.attack || 0) * mods.attack,
    armor: Math.max(0, (def.armor || 0) + mods.armor),
    hp: baseHp * mods.hp,
    range: def.range || 1,
    cooldown: Math.max(1, def.cooldown || 30)
  };
}

// Оценка боевой силы юнита: качество (атака/DPS, здоровье, броня, дальность)
// и текущее здоровье. Тяжёлая конница получает заметно больший вес, чем
// ополчение, поэтому отряд из меньшего числа сильных юнитов может быть
// признан достаточным для атаки.
export function unitCombatPower(world, unit) {
  const stats = unitCombatStats(world, unit);
  const dps = (stats.attack * 20) / stats.cooldown;
  const durability = stats.hp * (1 + stats.armor * 0.12);
  const rangeBonus = stats.range > 1 ? 1.15 : 1;
  const maxHp = unit.maxHp || stats.hp || 1;
  const healthRatio = Math.max(0.2, Math.min(1, (unit.hp ?? maxHp) / maxHp));
  return Math.round(dps * durability * rangeBonus * healthRatio * 100) / 100;
}

export function warlordCounts(world, owner) {
  let total = 0;
  let manual = 0;
  let defenders = 0;
  for (const unit of world.units) {
    if (unit.owner !== owner || !isMilitaryUnit(unit)) continue;
    total++;
    // Обороняющие объекты бойцы — отдельная категория, не входят в ручные.
    if (unit.defendOrder) {
      defenders++;
      continue;
    }
    if (unit.manual) manual++;
  }
  return { total, manual, defenders, auto: total - manual - defenders };
}

function warlordPickForManual(world, owner) {
  const candidates = world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        isMilitaryUnit(unit) &&
        !unit.manual &&
        !unit.defendOrder
    )
    .sort((first, second) => {
      const firstBusy = first.task || first.path.length > 0 ? 1 : 0;
      const secondBusy = second.task || second.path.length > 0 ? 1 : 0;
      return firstBusy - secondBusy || first.id - second.id;
    });
  return candidates[0] || null;
}

function warlordPickManualToRelease(world, owner) {
  const rank = (unit) => (unit.task || unit.path.length > 0 ? 1 : 0);
  const candidates = world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        isMilitaryUnit(unit) &&
        unit.manual &&
        !unit.defendOrder
    )
    .sort(
      (first, second) =>
        rank(first) - rank(second) || first.id - second.id
    );
  return candidates[0] || null;
}

function warlordPickDefenderToRelease(world, owner) {
  const candidates = world.units
    .filter(
      (unit) =>
        unit.owner === owner && isMilitaryUnit(unit) && Boolean(unit.defendOrder)
    )
    .sort((first, second) => {
      const firstBusy = first.task || first.path.length > 0 ? 1 : 0;
      const secondBusy = second.task || second.path.length > 0 ? 1 : 0;
      return firstBusy - secondBusy || second.id - first.id;
    });
  return candidates[0] || null;
}

// Меняет число военных с ручным управлением (аналог organizerSetManualCount):
// + забирает у военачальника бойцов, − возвращает их военачальнику.
// Переводит всех военных владельца в ручной режим или возвращает военачальнику.
function warlordSetAllManual(world, owner, manual) {
  const flag = Boolean(manual);
  for (const unit of world.units) {
    if (unit.owner !== owner || !isMilitaryUnit(unit)) continue;
    if (unit.manual === flag) continue;
    unit.manual = flag;
    unit.warlordDefense = false;
    clearPlayerOrders(unit);
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
  }
}

export function warlordSetManualCount(world, owner, target) {
  const counts = warlordCounts(world, owner);
  const maxManual = Math.max(0, counts.total - counts.defenders);
  const goal = Math.max(0, Math.min(maxManual, Math.floor(Number(target) || 0)));
  let changed = 0;
  if (goal > counts.manual) {
    for (let index = counts.manual; index < goal; index++) {
      const unit = warlordPickForManual(world, owner);
      if (!unit) break;
      clearPlayerOrders(unit);
      unit.manual = true;
      unit.warlordDefense = false;
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      changed++;
    }
  } else if (goal < counts.manual) {
    for (let index = counts.manual; index > goal; index--) {
      const unit = warlordPickManualToRelease(world, owner);
      if (!unit) break;
      clearPlayerOrders(unit);
      unit.manual = false;
      unit.warlordDefense = false;
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      changed++;
    }
  }
  return changed;
}

// Снимает обороняющихся бойцов с обороны и возвращает их военачальнику.
export function warlordSetDefenderCount(world, owner, target) {
  const counts = warlordCounts(world, owner);
  const goal = Math.max(
    0,
    Math.min(counts.defenders, Math.floor(Number(target) || 0))
  );
  let changed = 0;
  for (let index = counts.defenders; index > goal; index--) {
    const unit = warlordPickDefenderToRelease(world, owner);
    if (!unit) break;
    clearPlayerOrders(unit);
    unit.manual = false;
    unit.warlordDefense = false;
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    unit.hidden = false;
    changed++;
  }
  return changed;
}

function isUnitIdle(unit) {
  return !unit.task && (!Array.isArray(unit.path) || unit.path.length === 0);
}

function groupCenter(units) {
  if (!units || units.length === 0) return null;
  let x = 0;
  let y = 0;
  for (const unit of units) {
    const tile = unitTile(unit);
    x += tile.x;
    y += tile.y;
  }
  return {
    x: Math.round(x / units.length),
    y: Math.round(y / units.length)
  };
}

// Делит бойцов на отряды по 2–3 (не оставляет одиночек, если всего >= 2).
function splitSquads(units, maxSize = 3) {
  const list = [...units];
  if (list.length === 0) return [];
  if (list.length === 1) return [list];
  const groups = [];
  let index = 0;
  while (index < list.length) {
    const remaining = list.length - index;
    let size = Math.min(maxSize, remaining);
    if (remaining - size === 1) size -= 1;
    if (size < 2) size = remaining;
    groups.push(list.slice(index, index + size));
    index += size;
  }
  return groups;
}

function warLordDistanceToTarget(tile, target, targetKind) {
  if (targetKind === "unit") {
    const targetTile = unitTile(target);
    return Math.max(
      Math.abs(targetTile.x - tile.x),
      Math.abs(targetTile.y - tile.y)
    );
  }
  return tileDistanceToBuilding(tile, target);
}

function warlordTarget(world, player, settings, center) {
  if (settings.targetPlayer !== null) {
    const targetPlayer = world.players.find(
      (item) => item.id === settings.targetPlayer && item.team !== player.team
    );
    if (targetPlayer) {
      let best = null;
      const consider = (kind, entity, distance) => {
        const candidate = {
          kind,
          entity,
          distance,
          priority: targetPriority(kind, entity)
        };
        if (betterPriorityTarget(candidate, best)) best = candidate;
      };
      for (const building of world.buildings) {
        if (building.team !== targetPlayer.team) continue;
        const cx = building.tx + building.w / 2;
        const cy = building.ty + building.h / 2;
        consider(
          "building",
          building,
          Math.abs(cx - center.x) + Math.abs(cy - center.y)
        );
      }
      for (const unit of world.units) {
        if (unit.team !== targetPlayer.team) continue;
        if (!canTeamSeeUnit(world, unit, player.team)) continue;
        const tile = unitTile(unit);
        consider(
          "unit",
          unit,
          Math.abs(tile.x - center.x) + Math.abs(tile.y - center.y)
        );
      }
      if (best) return { kind: best.kind, entity: best.entity };
    }
  }
  const near = nearestEnemy(world, player.team, center.x, center.y);
  return near ? { kind: near.kind, entity: near.entity } : null;
}

// Оценка силы врага вокруг цели: видимые вражеские юниты в радиусе 8 клеток
// плюс вражеские башни, которые могут достать цель. Скрытые в лесу враги
// (и свои скрытые войска) не учитываются как видимые цели.
function warlordEnemyStrength(world, team, target, targetKind) {
  const targetTeam = target.team;
  let power = 0;
  const targetTile =
    targetKind === "unit"
      ? unitTile(target)
      : {
          x: Math.round(target.tx + target.w / 2),
          y: Math.round(target.ty + target.h / 2)
        };
  for (const unit of world.units) {
    if (unit.team === team || unit.team !== targetTeam) continue;
    if (!canTeamSeeUnit(world, unit, team)) continue;
    const tile = unitTile(unit);
    if (warLordDistanceToTarget(tile, target, targetKind) <= 8) {
      power += unitCombatPower(world, unit);
    }
  }
  for (const building of world.buildings) {
    if (building.kind !== "tower" || !isBuildingComplete(building)) continue;
    if (building.team === team || building.team !== targetTeam) continue;
    const center = {
      x: Math.round(building.tx + building.w / 2),
      y: Math.round(building.ty + building.h / 2)
    };
    const distance = Math.max(
      Math.abs(center.x - targetTile.x),
      Math.abs(center.y - targetTile.y)
    );
    if (distance <= 6) power += 160;
  }
  return power;
}

function orderWarlordAttack(world, units, targetKind, targetId) {
  const idle = units.filter(isUnitIdle);
  if (idle.length === 0) return false;
  const minGroup = units.length >= 2 ? 2 : 1;
  const sameTarget = units.some(
    (unit) =>
      unit.task?.type === "attack" &&
      unit.task.targetKind === targetKind &&
      unit.task.targetId === targetId
  );
  if (idle.length < minGroup && !(idle.length >= 1 && sameTarget)) {
    return false;
  }
  return issueAttack(
    world,
    idle.map((unit) => unit.id),
    targetKind,
    targetId
  );
}

function orderWarlordMoveToPoint(world, units, point, spreadLimit = 2) {
  const idle = units.filter(isUnitIdle);
  if (idle.length === 0) return false;
  const minGroup = units.length >= 2 ? 2 : 1;
  if (idle.length < minGroup) return false;
  let moved = false;
  for (const squad of splitSquads(idle, 3)) {
    if (squad.length === 1 && units.length >= 2) continue;
    const far = squad.some((unit) => {
      const tile = unitTile(unit);
      return (
        Math.max(Math.abs(tile.x - point.x), Math.abs(tile.y - point.y)) >
        spreadLimit
      );
    });
    if (!far) continue;
    if (issueMove(world, squad.map((unit) => unit.id), point.x, point.y)) {
      moved = true;
    }
  }
  return moved;
}

function defensePost(world, town, baseAngle, radius, index) {
  const centerX = town.tx + town.w / 2;
  const centerY = town.ty + town.h / 2;
  const group = index % 3;
  const withinGroup = Math.floor(index / 3) % 3;
  const angle =
    baseAngle +
    (group - 1) * 0.55 +
    (withinGroup - 1) * 0.16;
  const distance = radius + Math.floor(index / 9) * 0.8;
  return {
    x: Math.max(1, Math.min(world.map.width - 2, Math.round(centerX + Math.cos(angle) * distance))),
    y: Math.max(1, Math.min(world.map.height - 2, Math.round(centerY + Math.sin(angle) * distance)))
  };
}

const DEFENSE_THREAT_RADIUS = 6;

// Ищет угрозу по всей территории: видимые враги, которые атакуют наши войска
// или постройки либо подошли к ним (дальние лагеря, шахты, фермы, крестьяне).
function findDefenseThreat(world, player, base, settings) {
  const ownBuildings = world.buildings.filter((building) => building.team === player.team);
  const ownUnits = world.units.filter(
    (unit) => unit.team === player.team && !unit.hidden
  );
  let best = null;
  const better = (candidate, current) => {
    if (!current) return true;
    if (candidate.priority !== current.priority) {
      return candidate.priority < current.priority;
    }
    if (candidate.attackedImportant !== current.attackedImportant) {
      return candidate.attackedImportant;
    }
    if (candidate.attackedUs !== current.attackedUs) {
      return candidate.attackedUs;
    }
    if (candidate.distance !== current.distance) {
      return candidate.distance < current.distance;
    }
    return candidate.entity.id < current.entity.id;
  };

  for (const enemy of world.units) {
    if (enemy.team === player.team) continue;
    if (!canTeamSeeUnit(world, enemy, player.team)) continue;
    const attackTask = enemy.task?.type === "attack" ? enemy.task : null;
    if (!UNIT_DEFS[enemy.type]?.military && !attackTask) continue;
    let attackedUs = false;
    let attackedImportant = false;
    if (attackTask) {
      if (attackTask.targetKind === "unit") {
        const target = world.units.find((unit) => unit.id === attackTask.targetId);
        attackedUs = Boolean(target && target.team === player.team);
        attackedImportant = Boolean(
          attackedUs && target.type === "villager"
        );
      } else {
        const target = buildingById(world, attackTask.targetId);
        attackedUs = Boolean(target && target.team === player.team);
        attackedImportant = Boolean(
          attackedUs &&
            ["town", "barracks", "stable", "tower", "lumberCamp", "mill"].includes(
              target.kind
            )
        );
      }
    } else {
      attackedImportant = false;
    }
    const tile = unitTile(enemy);
    // Оборона не тянется за пределы своей территории (около своих строений).
    if (!tileWithinOwnTerritory(world, player.team, tile, WARLORD_DEFENSE_LEASH)) {
      continue;
    }
    let minDistance = Infinity;
    for (const building of ownBuildings) {
      const dx = Math.max(building.tx - tile.x, 0, tile.x - (building.tx + building.w - 1));
      const dy = Math.max(building.ty - tile.y, 0, tile.y - (building.ty + building.h - 1));
      minDistance = Math.min(minDistance, Math.max(dx, dy));
      if (minDistance === 0) break;
    }
    if (minDistance > DEFENSE_THREAT_RADIUS) {
      for (const unit of ownUnits) {
        const other = unitTile(unit);
        minDistance = Math.min(
          minDistance,
          Math.max(Math.abs(other.x - tile.x), Math.abs(other.y - tile.y))
        );
        if (minDistance <= DEFENSE_THREAT_RADIUS) break;
      }
    }
    const nearBase =
      Math.max(Math.abs(tile.x - base.x), Math.abs(tile.y - base.y)) <=
      settings.radius;
    if (!attackedUs && !nearBase && minDistance > DEFENSE_THREAT_RADIUS) continue;
    const distance = Math.min(
      minDistance,
      Math.max(Math.abs(tile.x - base.x), Math.abs(tile.y - base.y))
    );
    const candidate = {
      kind: "unit",
      entity: enemy,
      priority: targetPriority("unit", enemy),
      attackedUs,
      attackedImportant,
      distance
    };
    if (better(candidate, best)) best = candidate;
  }
  return best;
}

function tickWarlord(world, player) {
  const settings = ensureHelpers(player).warlord;
  if (!settings.enabled || settings.mode === "hold") return;

  const town = world.buildings.find(
    (building) => building.owner === player.id && building.kind === "town"
  );
  if (!town) return;
  const base = {
    x: town.tx + town.w,
    y: town.ty + Math.floor(town.h / 2)
  };

  const army = world.units
    .filter(
      (unit) =>
        unit.owner === player.id &&
        isMilitaryUnit(unit) &&
        !unit.manual &&
        !unit.defendOrder
    )
    .sort((first, second) => first.id - second.id);
  if (army.length === 0) return;

  let defenders = [];
  let attackers = [];
  if (settings.mode === "attack") {
    defenders = [];
    attackers = army;
    settings.defenderIds = [];
  } else if (settings.mode === "split" || settings.mode === "split50") {
    const defenseRatio =
      settings.mode === "split50" ? 0.5 : settings.defenseRatio ?? 0.3;
    let count =
      army.length >= 3
        ? Math.max(
            1,
            Math.min(
              army.length - 1,
              Math.floor(army.length * defenseRatio)
            )
          )
        : 0;
    // Отряды минимум по 2 бойца: если на оборону пришёлся бы один,
    // при достаточной армии выделяем двух, иначе всех отправляем в атаку.
    if (count === 1) count = army.length >= 4 ? 2 : 0;
    if (count > 0 && army.length - count < 2) {
      count = army.length >= 4 ? army.length - 2 : 0;
    }
    const armyIds = new Set(army.map((unit) => unit.id));
    let defenderIds = (settings.defenderIds || []).filter((id) =>
      armyIds.has(id)
    );
    if (settings.replenish || defenderIds.length === 0) {
      defenderIds = defenderIds.slice(0, count);
      for (const unit of army) {
        if (defenderIds.length >= count) break;
        if (!defenderIds.includes(unit.id)) defenderIds.push(unit.id);
      }
    }
    settings.defenderIds = defenderIds;
    const defenderSet = new Set(defenderIds);
    defenders = army.filter((unit) => defenderSet.has(unit.id));
    attackers = army.filter((unit) => !defenderSet.has(unit.id));
  } else {
    defenders = army;
    settings.defenderIds = [];
  }
  const defenderIdSet = new Set(defenders.map((unit) => unit.id));
  for (const unit of army) {
    unit.warlordDefense = defenderIdSet.has(unit.id);
  }

  const threat = findDefenseThreat(world, player, base, settings);
  const enemyTown = world.buildings
    .filter((building) => building.kind === "town" && building.team !== player.team)
    .sort(
      (first, second) =>
        Math.abs(first.tx - town.tx) + Math.abs(first.ty - town.ty) -
        (Math.abs(second.tx - town.tx) + Math.abs(second.ty - town.ty))
    )[0];
  const townCenterX = town.tx + town.w / 2;
  const townCenterY = town.ty + town.h / 2;
  const baseAngle = enemyTown
    ? Math.atan2(
        enemyTown.ty + enemyTown.h / 2 - townCenterY,
        enemyTown.tx + enemyTown.w / 2 - townCenterX
      )
    : -Math.PI / 2;
  const defenseRadius = Math.max(6, settings.radius - 1);

  if (defenders.length > 0) {
    if (threat) {
      // Отражаем врага ближайшим отрядом, даже если цель далеко от ратуши.
      const threatTile = unitTile(threat.entity);
      const squads = splitSquads(defenders, 3).sort((first, second) => {
        const distance = (squad) =>
          Math.min(
            ...squad.map((unit) => {
              const tile = unitTile(unit);
              return Math.max(
                Math.abs(tile.x - threatTile.x),
                Math.abs(tile.y - threatTile.y)
              );
            })
          );
        return distance(first) - distance(second) || first[0].id - second[0].id;
      });
      for (const squad of squads) {
        if (squad.length === 1 && defenders.length >= 2) continue;
        if (orderWarlordAttack(world, squad, threat.kind, threat.entity.id)) {
          break;
        }
      }
    } else {
      // Угроз нет — возвращаем отряды на оборонительные позиции.
      for (const unit of defenders) {
        if (unit.task?.type === "attack") {
          unit.task = null;
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
        }
      }
      // Держим позиции группами по 2–3 бойца.
      const squads = splitSquads(defenders, 3);
      squads.forEach((squad, squadIndex) => {
        const idle = squad.filter(isUnitIdle);
        if (idle.length === 0) return;
        const minGroup = squad.length >= 2 ? 2 : 1;
        if (idle.length < minGroup) return;
        const post = defensePost(
          world,
          town,
          baseAngle,
          defenseRadius,
          squadIndex
        );
        const far = idle.some((unit) => {
          const tile = unitTile(unit);
          return (
            Math.max(
              Math.abs(tile.x - post.x),
              Math.abs(tile.y - post.y)
            ) > 1
          );
        });
        if (far) {
          issueMove(
            world,
            idle.map((unit) => unit.id),
            post.x,
            post.y
          );
        }
      });
    }
  }

  if (attackers.length === 0) return;

  const averageHp =
    attackers.reduce((sum, unit) => sum + unit.hp / unit.maxHp, 0) /
    attackers.length;
  if (settings.retreat && averageHp < 0.3) {
    // Отводим весь отряд к базе, не оставляя одиночек. Если отряд уже
    // отступает (у всех есть путь), не пересчитываем маршрут каждый тик.
    const anyAttacking = attackers.some((unit) => unit.task?.type === "attack");
    const anyMoving = attackers.some((unit) => unit.path.length > 0);
    if (anyAttacking || !anyMoving) {
      issueMove(
        world,
        attackers.map((unit) => unit.id),
        base.x,
        base.y
      );
    }
    return;
  }

  const attackCenter = groupCenter(attackers) || base;
  const target = warlordTarget(world, player, settings, attackCenter);
  if (!target) return;

  const engaged = attackers.some((unit) => unit.task?.type === "attack");
  if (engaged) {
    if (settings.retreat) {
      const engagedPower = attackers.reduce(
        (sum, unit) => sum + unitCombatPower(world, unit),
        0
      );
      const engagedEnemyPower = warlordEnemyStrength(
        world,
        player.team,
        target.entity,
        target.kind
      );
      if (engagedPower < engagedEnemyPower * 0.55) {
        issueMove(
          world,
          attackers.map((unit) => unit.id),
          base.x,
          base.y
        );
        return;
      }
    }
    // Бой уже идёт: свободные бойцы присоединяются к отряду (без одиночек).
    orderWarlordAttack(world, attackers, target.kind, target.entity.id);
    return;
  }

  const ourPower = attackers.reduce(
    (sum, unit) => sum + unitCombatPower(world, unit),
    0
  );
  const enemyPower = warlordEnemyStrength(
    world,
    player.team,
    target.entity,
    target.kind
  );
  const minGroup = Math.min(2, attackers.length);
  const spreadLimit = attackers.length <= 3 ? 2 : 3;
  const spread = attackers.reduce((max, unit) => {
    const tile = unitTile(unit);
    return Math.max(
      max,
      Math.max(
        Math.abs(tile.x - attackCenter.x),
        Math.abs(tile.y - attackCenter.y)
      )
    );
  }, 0);
  const strongEnough = ourPower >= enemyPower * 1.15;

  if (
    attackers.length >= minGroup &&
    strongEnough &&
    spread <= spreadLimit
  ) {
    issueAttack(
      world,
      attackers.map((unit) => unit.id),
      target.kind,
      target.entity.id
    );
    return;
  }

  // Копим силы и собираем отряд у его центра (группами, не по одному).
  orderWarlordMoveToPoint(world, attackers, attackCenter, spreadLimit);
}

export function applyHelperCommand(world, owner, helper, action, payload = {}) {
  const player = getPlayer(world, owner);
  if (!player) return false;
  const settings = ensureHelpers(player);

  if (helper === "manager") {
    if (action === "distribute") return managerDistributeFree(world, owner) > 0;
    if (action === "construction") {
      return managerSendToConstruction(world, owner) > 0;
    }
    if (action === "settings") {
      const manager = payload || {};
      if (typeof manager.enabled === "boolean") settings.manager.enabled = manager.enabled;
      for (const key of ["autoBalance", "autoRepair", "autoHouse", "autoEconomy", "autoMilitary", "autoMarket"]) {
        if (typeof manager[key] === "boolean") settings.manager[key] = manager[key];
      }
      // Согласованность: управляющий включён ровно тогда, когда включён хотя бы
      // один его авто-режим; явное выключение сбрасывает и авто-флаги.
      const anyAuto =
        settings.manager.autoBalance ||
        settings.manager.autoRepair ||
        settings.manager.autoHouse ||
        settings.manager.autoEconomy ||
        settings.manager.autoMilitary ||
        settings.manager.autoMarket;
      if (manager.enabled === false) {
        settings.manager.autoBalance = false;
        settings.manager.autoRepair = false;
        settings.manager.autoHouse = false;
        settings.manager.autoEconomy = false;
        settings.manager.autoMilitary = false;
        settings.manager.autoMarket = false;
        settings.manager.enabled = false;
      } else if (anyAuto) {
        settings.manager.enabled = true;
      } else if (manager.enabled === true) {
        settings.manager.autoBalance = true;
        settings.manager.enabled = true;
      } else {
        settings.manager.enabled = false;
      }
      // Старые сохранения/клиенты могли передавать reserveBuilders — не используем.
      settings.manager.reserveBuilders = 0;
      if (manager.priorities && typeof manager.priorities === "object") {
        for (const type of HELPER_RESOURCES) {
          const value = Number(manager.priorities[type]);
          if (Number.isFinite(value)) {
            settings.manager.priorities[type] = Math.max(0, Math.min(2, value));
          }
        }
      }
      return true;
    }
  }

  if (helper === "warlord" && action === "settings") {
    const warlord = payload || {};
    const wasEnabled = Boolean(settings.warlord.enabled);
    const requestedDisable = warlord.enabled === false || warlord.mode === "hold";
    if (typeof warlord.enabled === "boolean") settings.warlord.enabled = warlord.enabled;
    if (["hold", "defend", "attack", "split", "split50"].includes(warlord.mode)) {
      settings.warlord.mode = warlord.mode;
      settings.warlord.enabled = warlord.mode !== "hold";
      settings.warlord.defenderIds = [];
    }
    if (warlord.enabled === true && settings.warlord.mode === "hold") {
      settings.warlord.mode = "defend";
    }
    if (warlord.targetPlayer === null || Number.isInteger(warlord.targetPlayer)) {
      settings.warlord.targetPlayer = warlord.targetPlayer;
    }
    if (typeof warlord.retreat === "boolean") settings.warlord.retreat = warlord.retreat;
    if (typeof warlord.replenish === "boolean") settings.warlord.replenish = warlord.replenish;
    if (!settings.warlord.enabled || settings.warlord.mode === "attack") {
      for (const unit of world.units) {
        if (unit.owner === owner && isMilitaryUnit(unit)) {
          unit.warlordDefense = false;
        }
      }
    }
    if (requestedDisable || !settings.warlord.enabled) {
      // Отключили военачальника — все войска переходят на ручное управление.
      if (requestedDisable || wasEnabled) {
        settings.warlord.enabled = false;
        warlordSetAllManual(world, owner, true);
      }
    } else if (!wasEnabled) {
      // Включили военачальника (или выбрали режим) — войска снова под его управлением.
      settings.warlord.enabled = true;
      warlordSetAllManual(world, owner, false);
    }
    return true;
  }

  if (helper === "warlord" && action === "manual") {
    const payloadObject = payload || {};
    const current = warlordCounts(world, owner).manual;
    let target;
    if (payloadObject.target !== undefined && Number.isFinite(Number(payloadObject.target))) {
      target = Number(payloadObject.target);
    } else {
      const delta = Number(payloadObject.delta);
      if (!Number.isFinite(delta)) return false;
      target = current + Math.trunc(delta);
    }
    return warlordSetManualCount(world, owner, target) > 0;
  }

  if (helper === "warlord" && action === "defenders") {
    const payloadObject = payload || {};
    const current = warlordCounts(world, owner).defenders;
    let target;
    if (payloadObject.target !== undefined && Number.isFinite(Number(payloadObject.target))) {
      target = Number(payloadObject.target);
    } else {
      const delta = Number(payloadObject.delta);
      if (!Number.isFinite(delta)) return false;
      // Увеличивать обороняющихся «+» нельзя: цель задаётся приказом «Оборонять».
      if (Math.trunc(delta) >= 0) return false;
      target = current + Math.trunc(delta);
    }
    return warlordSetDefenderCount(world, owner, target) > 0;
  }

  if (helper === "organizer") {
    if (action === "setCount") {
      const type = payload?.resource;
      const count = Number(payload?.count);
      if (!HELPER_RESOURCES.includes(type) || !Number.isFinite(count)) return false;
      const changed = organizerSetCount(world, owner, type, count);
      settings.organizer.override = true;
      return changed;
    }
    if (action === "auto") {
      settings.organizer.override = false;
      organizerDistributeAll(world, owner);
      return true;
    }
    if (action === "manual") {
      const payloadObject = payload || {};
      const current = organizerCounts(world, owner).manual;
      let target;
      if (payloadObject.target !== undefined && Number.isFinite(Number(payloadObject.target))) {
        target = Number(payloadObject.target);
      } else {
        const delta = Number(payloadObject.delta);
        if (!Number.isFinite(delta)) return false;
        target = current + Math.trunc(delta);
      }
      return organizerSetManualCount(world, owner, target) > 0;
    }
    return false;
  }

  return false;
}

export function tickHelpers(world) {
  if (world.tick % 10 !== 0) return;

  for (const player of world.players) {
    if (player.bot || world.passiveOwners?.has?.(player.id)) continue;
    const settings = ensureHelpers(player);
    const manager = settings.manager;
    // Ручное распределение органайзера приоритетнее управляющего.
    const activeManager = managerEnabled(settings) && !settings.organizer.override;

    if (activeManager && world.tick % 30 === 0) {
      if (manager.autoRepair) {
        managerSendToConstruction(world, player.id, Infinity, true);
      }
      // reserveBuilders больше не учитываем: все не-ручные крестьяне работают,
      // даже если отдельный переключатель автобаланса выключен.
      managerDistributeFree(world, player.id);
    }
    if (activeManager && manager.autoHouse && world.tick % 60 === 0) {
      tryAutoHouse(world, player.id);
    }
    if (activeManager && manager.autoEconomy && world.tick % 90 === 0) {
      tryManagerEconomy(world, player.id);
    }
    if (activeManager && manager.autoMilitary && world.tick % 90 === 0) {
      tryManagerMilitary(world, player.id);
    }
    if (activeManager && manager.autoMarket && world.tick % 90 === 0) {
      managerAutoTrade(world, player.id);
    }

    if (settings.warlord.enabled) tickWarlord(world, player);
  }
}

const VILLAGER_THREAT_RADIUS = 6;
// Крестьяне защищают селение только в этих границах и не преследуют врага дальше.
export const VILLAGE_DEFENSE_RADIUS = 8;

function isTowerBuilder(world, unit) {
  if (unit?.task?.type !== "build") return false;
  const building = buildingById(world, unit.task.buildingId);
  return Boolean(
    building &&
      building.kind === "tower" &&
      building.team === unit.team
  );
}

function enemyAttacksTeam(world, enemy, team) {
  return Boolean(enemyAttackTargetTile(world, enemy, team));
}

function enemyAttackTargetTile(world, enemy, team) {
  const task = enemy?.task;
  if (task?.type !== "attack") return null;
  if (task.targetKind === "unit") {
    const target = world.units.find((unit) => unit.id === task.targetId);
    if (!target || target.team !== team) return null;
    return unitTile(target);
  }
  const target = buildingById(world, task.targetId);
  if (!target || target.team !== team) return null;
  return {
    x: Math.round(target.tx + (target.w - 1) / 2),
    y: Math.round(target.ty + (target.h - 1) / 2)
  };
}

function tileInSettlement(townCenter, tile) {
  return (
    Math.max(
      Math.abs(tile.x - townCenter.x),
      Math.abs(tile.y - townCenter.y)
    ) <= VILLAGE_DEFENSE_RADIUS
  );
}

function villagerDefenseCenters(world, unit) {
  const centers = [unitTile(unit)];
  const resume = unit.defenseResume;
  if (resume) {
    if (resume.type === "gather") {
      const node = resourceById(world, resume.resourceId);
      if (node) centers.push({ x: node.tx, y: node.ty });
    } else if (resume.type === "build") {
      const building = buildingById(world, resume.buildingId);
      if (building) centers.push(entityTile("building", building));
    } else if (resume.type === "move") {
      centers.push({ x: resume.x, y: resume.y });
    }
  }
  return centers;
}

// Угроза для конкретного крестьянина ограничена зоной видимости 6 клеток:
// враг дальше не заставляет его бросать работу и бежать к ратуше.
function villagerLocalThreat(world, player, unit) {
  const centers = villagerDefenseCenters(world, unit);
  for (const enemy of world.units) {
    if (enemy.team === player.team) continue;
    const military = Boolean(UNIT_DEFS[enemy.type]?.military);
    const attackTile = enemyAttackTargetTile(world, enemy, player.team);
    const visible = canTeamSeeUnit(world, enemy, player.team);
    if (!attackTile && !(visible && military)) continue;
    const enemyTile = unitTile(enemy);
    for (const center of centers) {
      if (
        visible &&
        military &&
        tileDistanceToTile(center, enemyTile) <= VILLAGER_THREAT_RADIUS
      ) {
        return true;
      }
      if (
        attackTile &&
        tileDistanceToTile(center, attackTile) <= VILLAGER_THREAT_RADIUS
      ) {
        return true;
      }
    }
  }
  return false;
}

// Цель для отряда крестьян: только враг в границах селения (не гонимся за
// убегающими в своё селение). Атакующий нас враг виден для отпора даже в лесу.
function findVillagerGroupEnemy(world, team, townCenter) {
  let best = null;
  for (const enemy of world.units) {
    if (enemy.team === team) continue;
    const hostile =
      UNIT_DEFS[enemy.type]?.military || enemy.task?.type === "attack";
    if (!hostile) continue;
    if (!canTeamSeeUnit(world, enemy, team)) continue;
    const tile = unitTile(enemy);
    if (!tileInSettlement(townCenter, tile)) continue;
    const candidate = {
      kind: "unit",
      entity: enemy,
      distance: Math.max(
        Math.abs(tile.x - townCenter.x),
        Math.abs(tile.y - townCenter.y)
      ),
      priority: targetPriority("unit", enemy)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  }
  return best ? best.entity : null;
}

function beginVillagerDefense(world, unit) {
  const task = unit.task;
  let resume = null;
  if (task?.type === "gather" && task.resourceId != null) {
    resume = { type: "gather", resourceId: task.resourceId };
  } else if (task?.type === "build" && task.buildingId != null) {
    resume = { type: "build", buildingId: task.buildingId };
  } else if (!task && unit.path.length > 0) {
    const finalPoint = unit.path[unit.path.length - 1];
    resume = {
      type: "move",
      x: Math.floor(finalPoint.x / SUB),
      y: Math.floor(finalPoint.y / SUB)
    };
  }
  unit.defenseResume = resume;
  unit.task = null;
  unit.path = [];
  unit.pathIndex = 0;
  unit.moveCharge = 0;
  unit.hidden = false;
}

function recoverVillagerDefense(world, unit) {
  const resume = unit.defenseResume || null;
  // Останавливаем оборонный приказ/путь (в том числе если tickCombat уже
  // обнулил задачу атаки после смерти цели, а путь остался).
  if (
    !unit.task ||
    unit.task.type === "flee" ||
    unit.task.type === "attack"
  ) {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
  }
  unit.defenseMode = null;
  unit.defenseResume = null;
  if (!resume) return;
  // Возвращаем к прерванной работе и ручных, и не-ручных крестьян (manual не
  // меняется). Если работа больше невозможна (здание разрушено/достроено,
  // ресурс исчерпан), issue* вернёт false — крестьянин останется на месте.
  if (resume.type === "gather") {
    issueGather(world, [unit.id], resume.resourceId);
  } else if (resume.type === "build") {
    issueBuild(world, [unit.id], resume.buildingId);
  } else if (resume.type === "move") {
    issueMove(world, [unit.id], resume.x, resume.y);
  }
}

function villagerFightTargetValid(world, unit, townCenter) {
  const task = unit.task;
  if (task?.type !== "attack" || task.targetKind !== "unit") return false;
  const target = world.units.find((item) => item.id === task.targetId);
  if (!target || target.team === unit.team) return false;
  if (!canTeamSeeUnit(world, target, unit.team)) return false;
  const tile = unitTile(target);
  const selfTile = unitTile(unit);
  // В границах селения — отпор/помощь соседям; вне селения — только
  // немедленная самозащита от напавшего рядом (без погони по карте).
  return (
    Math.max(
      Math.abs(tile.x - townCenter.x),
      Math.abs(tile.y - townCenter.y)
    ) <=
      VILLAGE_DEFENSE_RADIUS + 3 ||
    Math.max(
      Math.abs(tile.x - selfTile.x),
      Math.abs(tile.y - selfTile.y)
    ) <= 6
  );
}

function startVillagerFlee(world, unit, point) {
  if (unit.task?.type === "attack") {
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
  }
  if (unit.path.length > 0) return;
  if (unit.task?.type === "flee") {
    unit.task = null;
    return;
  }
  const issued = issueMove(world, [unit.id], point.x, point.y);
  unit.task = issued ? { type: "flee" } : null;
}

function holdVillagerNearTown(unit) {
  if (unit.task?.type === "flee") unit.task = null;
  if (unit.task?.type === "attack" || unit.path.length > 0) {
    if (unit.task?.type !== "attack") return;
    unit.task = null;
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
  }
}

// Крестьяне (включая ручных): при угрозе бросают работу и уходят к ратуше/
// под защиту воинов; если защитников рядом нет — собираются у ратуши и
// атакуют врага отрядом (2–3 — минимум, можно большим) в границах селения,
// не преследуя убегающего врага. Строители башен не убегают и не отбиваются.
function tickVillagerDefense(world) {
  for (const player of world.players) {
    if (player.bot || player.raider) continue;
    const villagers = world.units.filter(
      (unit) => unit.owner === player.id && unit.type === "villager"
    );
    if (villagers.length === 0) continue;
    const town = world.buildings.find(
      (building) => building.owner === player.id && building.kind === "town"
    );
    const gatherPoint = town
      ? {
          x: town.tx + Math.floor(town.w / 2),
          y: town.ty + Math.floor(town.h / 2)
        }
      : (() => {
          const base = world.buildings.find((building) => building.owner === player.id);
          return base
            ? {
                x: base.tx + Math.floor(base.w / 2),
                y: base.ty + Math.floor(base.h / 2)
              }
            : null;
        })();
    if (!gatherPoint) continue;
    const townCenter = town
      ? {
          x: town.tx + (town.w - 1) / 2,
          y: town.ty + (town.h - 1) / 2
        }
      : { x: gatherPoint.x, y: gatherPoint.y };
    const nearTown = (unit) => {
      if (town) return tileDistanceToBuilding(unitTile(unit), town) <= 3;
      const tile = unitTile(unit);
      return (
        Math.max(
          Math.abs(tile.x - gatherPoint.x),
          Math.abs(tile.y - gatherPoint.y)
        ) <= 4
      );
    };
    const inSettlement = (unit) => tileInSettlement(townCenter, unitTile(unit));
    const hasDefender = town
      ? world.units.some((unit) => {
          if (unit.team !== player.team || unit.hidden) return false;
          if (!UNIT_DEFS[unit.type]?.military) return false;
          return tileDistanceToBuilding(unitTile(unit), town) <= 12;
        })
      : world.units.some(
          (unit) =>
            unit.team === player.team &&
            !unit.hidden &&
            UNIT_DEFS[unit.type]?.military
        );
    for (const unit of villagers) {
      if (isTowerBuilder(world, unit)) {
        // Строители/ремонтники башен остаются на стройке даже под атакой.
        unit.defenseMode = null;
        unit.defenseResume = null;
        continue;
      }
      const localThreat = villagerLocalThreat(world, player, unit);
      const keepFighting =
        Boolean(unit.defenseMode) &&
        villagerFightTargetValid(world, unit, townCenter);
      if (!localThreat && !keepFighting) {
        if (unit.defenseMode) recoverVillagerDefense(world, unit);
        continue;
      }
      if (!unit.defenseMode) {
        beginVillagerDefense(world, unit);
        unit.defenseMode = "alert";
      }
    }

    const defending = villagers.filter(
      (unit) => unit.defenseMode && !isTowerBuilder(world, unit)
    );
    if (defending.length === 0) continue;
    const groupTarget = town
      ? findVillagerGroupEnemy(world, player.team, townCenter)
      : null;

    if (hasDefender) {
      for (const unit of defending) {
        // Атакованный крестьянин (и соседи, пришедшие на помощь) продолжает
        // отбиваться от напавшего, а не убегает и не стоит.
        if (villagerFightTargetValid(world, unit, townCenter)) {
          unit.defenseMode = "fight";
          continue;
        }
        if (unit.task?.type === "attack") {
          unit.task = null;
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
        }
        unit.defenseMode = "flee";
        if (nearTown(unit)) {
          holdVillagerNearTown(unit);
        } else {
          startVillagerFlee(world, unit, gatherPoint);
        }
      }
      continue;
    }

    // Защитников рядом нет — собираемся у ратуши и атакуем отрядом
    // в границах селения (не преследуем врага за его пределами).
    const nearUnits = [];
    for (const unit of defending) {
      if (unit.task?.type === "attack") {
        if (villagerFightTargetValid(world, unit, townCenter)) {
          unit.defenseMode = "fight";
          continue;
        }
        unit.task = null;
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
      }
      if (!inSettlement(unit)) {
        // Ушли слишком далеко от ратуши — возвращаем в селение.
        unit.defenseMode = "group";
        const issued = issueMove(world, [unit.id], gatherPoint.x, gatherPoint.y);
        unit.task = issued ? { type: "flee" } : null;
        continue;
      }
      if (!nearTown(unit)) {
        unit.defenseMode = "group";
        if (unit.path.length === 0) {
          const issued = issueMove(world, [unit.id], gatherPoint.x, gatherPoint.y);
          unit.task = issued ? { type: "flee" } : null;
        }
        continue;
      }
      // У ратуши: останавливаемся и ждём отряд.
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      unit.defenseMode = "group";
      nearUnits.push(unit);
    }

    if (!groupTarget) continue;
    const minGroup = defending.length >= 2 ? 2 : 1;
    if (nearUnits.length < minGroup) continue;
    // Атакуем всем собравшимся отрядом: 2–3 — минимум, большим отрядом можно.
    const issued = issueAttack(
      world,
      nearUnits.map((unit) => unit.id),
      "unit",
      groupTarget.id
    );
    if (!issued) continue;
    for (const unit of nearUnits) {
      if (unit.task?.type === "attack") unit.defenseMode = "fight";
    }
  }
}

function nearestEnemyUnit(world, unit, radius) {
  const tile = unitTile(unit);
  let best = null;

  for (const other of world.units) {
    if (other.team === unit.team) continue;
    if (!canTeamSeeUnit(world, other, unit.team)) continue;
    const otherTile = unitTile(other);
    const distance = Math.max(
      Math.abs(otherTile.x - tile.x),
      Math.abs(otherTile.y - tile.y)
    );
    if (distance > radius) continue;
    const candidate = {
      kind: "unit",
      entity: other,
      distance,
      priority: targetPriority("unit", other)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  }

  return best ? best.entity : null;
}

function nearestEnemyEntity(world, unit, radius, exclude = null, accept = null) {
  const tile = unitTile(unit);
  let best = null;
  const consider = (kind, entity, distance) => {
    if (distance > radius) return;
    if (exclude && exclude.kind === kind && exclude.id === entity.id) return;
    if (accept && !accept(kind, entity, distance)) return;
    const candidate = {
      kind,
      entity,
      distance,
      priority: targetPriority(kind, entity)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  };

  for (const other of world.units) {
    if (other.team === unit.team) continue;
    if (!canTeamSeeUnit(world, other, unit.team)) continue;
    const otherTile = unitTile(other);
    consider(
      "unit",
      other,
      Math.max(Math.abs(otherTile.x - tile.x), Math.abs(otherTile.y - tile.y))
    );
  }

  for (const building of world.buildings) {
    if (building.team === unit.team) continue;
    const bx = Math.max(building.tx, Math.min(building.tx + building.w - 1, tile.x));
    const by = Math.max(building.ty, Math.min(building.ty + building.h - 1, tile.y));
    consider(
      "building",
      building,
      Math.max(Math.abs(bx - tile.x), Math.abs(by - tile.y))
    );
  }

  return best
    ? { kind: best.kind, id: best.entity.id, entity: best.entity, priority: best.priority }
    : null;
}

function nearestBuildingTile(unit, building) {
  const tile = unitTile(unit);
  return {
    x: Math.max(building.tx, Math.min(building.tx + building.w - 1, tile.x)),
    y: Math.max(building.ty, Math.min(building.ty + building.h - 1, tile.y))
  };
}

function inAttackRange(unit, target, targetKind) {
  const range = UNIT_DEFS[unit.type]?.range ?? 1;
  if (range > 1) {
    const tile = unitTile(unit);
    const targetTile =
      targetKind === "unit" ? unitTile(target) : nearestBuildingTile(unit, target);
    return (
      Math.max(Math.abs(tile.x - targetTile.x), Math.abs(tile.y - targetTile.y)) <= range
    );
  }

  if (targetKind === "unit") {
    const dx = Math.abs(unit.x - target.x);
    const dy = Math.abs(unit.y - target.y);
    return Math.max(dx, dy) <= MELEE_ATTACK_RANGE;
  }
  // Ближний бой по зданию: расстояние в подтайлах до прямоугольника здания.
  const left = target.tx * SUB;
  const top = target.ty * SUB;
  const right = (target.tx + target.w) * SUB - 1;
  const bottom = (target.ty + target.h) * SUB - 1;
  const dx = Math.max(left - unit.x, 0, unit.x - right);
  const dy = Math.max(top - unit.y, 0, unit.y - bottom);
  return Math.max(dx, dy) <= MELEE_ATTACK_RANGE;
}

function pathToAttackTarget(world, unit, target, targetKind) {
  let adjacent = null;

  if (targetKind === "unit") {
    const tile = unitTile(target);
    const range = UNIT_DEFS[unit.type]?.range ?? 1;
    // Ближний бой: подходим вплотную (в клетку цели, если там есть место),
    // чтобы удар не приходился через край соседней клетки.
    if (
      range <= 1 &&
      unitCountAtTile(world, tile.x, tile.y, unit) < MAX_UNITS_PER_TILE &&
      moveUnitTo(world, unit, tile.x, tile.y)
    ) {
      return true;
    }
    adjacent = findReachableAdjacentTile(
      world,
      unit,
      tile.x,
      tile.y,
      1,
      1,
      unit.id
    );
  } else {
    adjacent = findReachableAdjacentTile(
      world,
      unit,
      target.tx,
      target.ty,
      target.w,
      target.h,
      unit.id
    );
  }

  return Boolean(adjacent);
}

function addEffect(world, type, x1, y1, x2, y2) {
  world.effects.push({
    type,
    x1,
    y1,
    x2,
    y2,
    ttl: type === "arrow" ? 5 : type === "firework" ? 9 : 3
  });
}

export function celebrateTransfer(world, owner) {
  const town = world.buildings.find(
    (building) => building.owner === owner && building.kind === "town"
  );
  if (!town) return;
  const x = (town.tx + town.w / 2) * SUB;
  const y = (town.ty + town.h / 2) * SUB;
  addEffect(world, "firework", x, y, x, y);
}

function destroyUnit(world, unit) {
  const index = world.units.indexOf(unit);
  if (index >= 0) world.units.splice(index, 1);
  if (
    world.raids &&
    unit.owner !== RAID_OWNER &&
    UNIT_DEFS[unit.type]?.military
  ) {
    world.raids.stats.playerLosses = (world.raids.stats.playerLosses || 0) + 1;
  }
  // Эффект смерти: лист анимации проигрывается один раз поверх мира.
  world.effects.push({
    type: "unitDeath",
    unitId: unit.id,
    unitType: unit.type,
    owner: unit.owner,
    x1: unit.x,
    y1: unit.y,
    x2: unit.x,
    y2: unit.y,
    ttl: 14
  });
}

// Что юнит делает прямо сейчас (для выбора анимации). Возвращает действие и точку цели.
export function getUnitWork(world, unit) {
  const task = unit?.task;
  if (!task || typeof task !== "object") return null;
  if (Array.isArray(unit.path) && unit.path.length > 0) return null;

  if (task.type === "build" && task.phase === "building") {
    const building = buildingById(world, task.buildingId);
    if (!building) return null;
    return {
      action: "axe",
      x: building.tx + building.w / 2,
      y: building.ty + building.h / 2
    };
  }

  if (task.type === "gather" && task.phase === "gathering") {
    const node = resourceById(world, task.resourceId);
    if (!node) return null;
    if (node.source === "mine") return null;
    let action = "pickaxe";
    if (node.source === "fish") action = "fish";
    else if (node.type === "food") action = "harvest";
    else if (node.type === "wood") action = "axe";
    if (node.source === "farm") {
      const farm = buildingAtTile(world, node.tx, node.ty);
      if (farm && farm.kind === "farm") {
        return {
          action,
          x: farm.tx + farm.w / 2,
          y: farm.ty + farm.h / 2
        };
      }
    }
    return { action, x: node.tx + 0.5, y: node.ty + 0.5 };
  }

  return null;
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

  let mineNode = null;
  let mineType = null;

  if (building.kind === "mine") {
    mineNode = world.resourceByTile.get(indexOf(world.map, building.tx, building.ty)) || null;
    if (mineNode && mineNode.source === "mine") {
      mineType = mineNode.type || building.mineType;
      removeResourceNodeSilently(world, mineNode);
    }
  }

  for (let y = building.ty; y < building.ty + building.h; y++) {
    for (let x = building.tx; x < building.tx + building.w; x++) {
      if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) continue;
      const tileIndex = indexOf(world.map, x, y);
      if (!isTileCoveredByBuilding(world, x, y) && !world.resourceByTile.has(tileIndex)) {
        world.blocked[tileIndex] = 0;
      }
    }
  }

  if (building.kind === "mine" && mineNode) {
    // После сноса шахты на клетке снова остаётся обычная рудная жила.
    const type = mineType || building.mineType || "stone";
    const reserve = building.mineReserve ?? NODE_AMOUNT[type] ?? 150;
    addResourceNode(world, type, building.tx, building.ty, reserve, "map");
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

export function removeOwnUnit(world, owner, unitId) {
  const unit = world.units.find((item) => item.id === unitId && item.owner === owner);
  if (!unit) return false;
  destroyUnit(world, unit);
  return true;
}

export function removeOwnBuilding(world, owner, buildingId) {
  const building = buildingById(world, buildingId);
  if (!building || building.owner !== owner) return false;
  const cost = getBuildingCost(world, owner, building.kind);
  const resources = getResources(world, owner);
  if (resources) {
    for (const [key, value] of Object.entries(cost)) {
      resources[key] = (resources[key] || 0) + Math.floor(value * 0.5);
    }
  }
  destroyBuilding(world, building);
  return true;
}

export function removePlayerAssets(world, owner) {  const units = world.units.filter((unit) => unit.owner === owner);
  for (const unit of units) destroyUnit(world, unit);

  const buildings = world.buildings.filter((building) => building.owner === owner);
  for (const building of buildings) destroyBuilding(world, building);

  world.players = world.players.filter((player) => player.id !== owner);
  if (Array.isArray(world.ai)) {
    world.ai = world.ai.filter((ai) => ai.owner !== owner);
    if (world.ai.length === 0) world.ai = null;
  }
  world.passiveOwners?.delete(owner);
}

function damageTarget(world, attacker, target, targetKind) {
  const attackDef = UNIT_DEFS[attacker.type];
  const armor =
    targetKind === "unit"
      ? UNIT_DEFS[target.type]?.armor ?? 0
      : BUILDING_DEFS[target.kind]?.armor ?? 0;
  let damage = Math.max(1, (attackDef?.attack ?? 1) - armor);
  if (targetKind === "unit" && (attackDef?.range ?? 1) > 1) {
    const attackerTile = unitTile(attacker);
    const targetTile = unitTile(target);
    const distance = Math.max(
      Math.abs(attackerTile.x - targetTile.x),
      Math.abs(attackerTile.y - targetTile.y)
    );
    const targetIndex = targetTile.y * world.map.width + targetTile.x;
    if (distance > 1 && world.map.tiles[targetIndex] === TERRAIN.FOREST) {
      damage = Math.max(1, Math.round(damage * FOREST_RANGED_DAMAGE_MULTIPLIER));
    }
  }
  target.hp -= damage;
  attacker.cooldown = attackDef?.cooldown ?? 30;
  if (
    targetKind === "unit" &&
    attacker.id != null &&
    target.team !== attacker.team
  ) {
    // Сигнал тревоги: атакованный и ближайшие свои сразу отвечают врагу.
    const tile = unitTile(target);
    if (!Array.isArray(world.combatAlerts)) world.combatAlerts = [];
    world.combatAlerts.push({
      victimId: target.id,
      victimTeam: target.team,
      victimX: tile.x,
      victimY: tile.y,
      attackerId: attacker.id,
      attackerTeam: attacker.team,
      tick: world.tick
    });
  }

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
    if (
      targetKind === "unit" &&
      !canTeamSeeUnit(world, target, unit.team)
    ) {
      continue;
    }
    clearPlayerOrders(unit);
    unit.defendOrder = null;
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

function towerTarget(world, tower, range) {
  const towerTile = unitTile({ x: (tower.tx + tower.w / 2) * SUB, y: (tower.ty + tower.h / 2) * SUB });
  let bestUnit = null;
  let bestDistance = Infinity;

  for (const unit of world.units) {
    if (unit.team === tower.team) continue;
    if (!canTeamSeeUnit(world, unit, tower.team)) continue;
    const tile = unitTile(unit);
    const distance = Math.max(
      Math.abs(tile.x - towerTile.x),
      Math.abs(tile.y - towerTile.y)
    );
    if (distance <= range && distance < bestDistance) {
      bestUnit = { kind: "unit", entity: unit, distance };
      bestDistance = distance;
    }
  }
  if (bestUnit) return bestUnit;

  for (const building of world.buildings) {
    if (building === tower || building.team === tower.team) continue;
    const dx = Math.max(
      building.tx - (tower.tx + tower.w - 1),
      tower.tx - (building.tx + building.w - 1),
      0
    );
    const dy = Math.max(
      building.ty - (tower.ty + tower.h - 1),
      tower.ty - (building.ty + building.h - 1),
      0
    );
    const distance = Math.max(dx, dy);
    if (distance <= range && distance < bestDistance) {
      bestUnit = { kind: "building", entity: building, distance };
      bestDistance = distance;
    }
  }
  return bestUnit;
}

function tickTowers(world) {
  // Итерируем по копии: damageTarget может удалить здание из world.buildings.
  for (const tower of [...world.buildings]) {
    if (tower.kind !== "tower" || !isBuildingComplete(tower)) continue;
    const def = BUILDING_DEFS.tower;
    if ((tower.towerCooldown || 0) > 0) {
      tower.towerCooldown -= 1;
      continue;
    }

    const target = towerTarget(world, tower, def.range || 5);
    if (!target) continue;

    const attacker = {
      type: "archer",
      team: tower.team,
      x: (tower.tx + tower.w / 2) * SUB,
      y: (tower.ty + tower.h / 2) * SUB,
      cooldown: 0
    };
    damageTarget(world, attacker, target.entity, target.kind);
    tower.towerCooldown = def.attackCooldown || 50;
  }
}

function tickCombat(world) {
  for (const unit of world.units) {
    if (unit.cooldown > 0) unit.cooldown--;
  }

  for (const unit of [...world.units]) {
    if (!world.units.includes(unit) || unit.hidden) continue;
    const task = unit.task;

    if (task?.type === "attack") {
      let target =
        task.targetKind === "unit"
          ? world.units.find((item) => item.id === task.targetId && !item.hidden)
          : buildingById(world, task.targetId);

      if (!target) {
        unit.task = null;
        continue;
      }
      if (
        task.targetKind === "unit" &&
        !canTeamSeeUnit(world, target, unit.team)
      ) {
        unit.task = null;
        continue;
      }

      // Марш с боем: далеко от точки перехвата врага не преследуем,
      // возвращаемся к прежнему маршруту.
      if (unit.chaseAnchor) {
        const anchor = unit.chaseAnchor;
        const targetTile = entityTile(task.targetKind, target);
        const selfTile = unitTile(unit);
        if (
          tileDistanceToTile(anchor, targetTile) > MARCH_CHASE_RADIUS ||
          tileDistanceToTile(anchor, selfTile) > MARCH_CHASE_RADIUS + 1
        ) {
          unit.task = null;
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
          continue;
        }
      }

      // Оборона военачальника: не уходим за границу своей территории.
      if (unit.warlordDefense) {
        const targetTile = entityTile(task.targetKind, target);
        if (
          !tileWithinOwnTerritory(
            world,
            unit.team,
            targetTile,
            WARLORD_DEFENSE_LEASH
          )
        ) {
          unit.task = null;
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
          continue;
        }
      }

      // Если рядом появилась более приоритетная цель (военный, крестьянин,
      // башня, военная постройка) — переключаемся на неё.
      const currentPriority = targetPriority(task.targetKind, target);
      const candidate = nearestEnemyEntity(world, unit, 3, {
        kind: task.targetKind,
        id: target.id
      });
      if (candidate && candidate.priority < currentPriority) {
        task.targetKind = candidate.kind;
        task.targetId = candidate.id;
        target = candidate.entity;
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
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

    if (
      !unit.task &&
      !unit.defendOrder &&
      UNIT_DEFS[unit.type]?.military
    ) {
      let enemy = nearestEnemyEntity(world, unit, UNIT_DEFS[unit.type].aggro ?? 7);
      if (
        enemy &&
        unit.warlordDefense &&
        !tileWithinOwnTerritory(
          world,
          unit.team,
          entityTile(enemy.kind, enemy.entity),
          WARLORD_DEFENSE_LEASH
        )
      ) {
        enemy = nearestEnemyEntity(
          world,
          unit,
          UNIT_DEFS[unit.type].aggro ?? 7,
          null,
          (kind, entity) =>
            tileWithinOwnTerritory(
              world,
              unit.team,
              entityTile(kind, entity),
              WARLORD_DEFENSE_LEASH
            )
        );
      }
      if (enemy) {
        // Идущий воин при виде врага останавливается и вступает в бой,
        // запомнив прежний маршрут, чтобы вернуться к нему после боя.
        if (unit.path.length > 0) saveMilitaryOrder(world, unit);
        unit.task = { type: "attack", targetKind: enemy.kind, targetId: enemy.id };
        if (inAttackRange(unit, enemy.entity, enemy.kind)) {
          unit.path = [];
          unit.pathIndex = 0;
          unit.moveCharge = 0;
        } else if (!pathToAttackTarget(world, unit, enemy.entity, enemy.kind)) {
          unit.task = null;
        }
      }
    }
  }
}

const MARCH_CHASE_RADIUS = 4;
const DEFEND_ORDER_RADIUS = 6;
const WARLORD_DEFENSE_LEASH = 10;

function entityTile(kind, entity) {
  if (kind === "unit") return unitTile(entity);
  return {
    x: Math.round(entity.tx + (entity.w - 1) / 2),
    y: Math.round(entity.ty + (entity.h - 1) / 2)
  };
}

function tileDistanceToTile(first, second) {
  return Math.max(
    Math.abs(first.x - second.x),
    Math.abs(first.y - second.y)
  );
}

function tileWithinOwnTerritory(world, team, tile, radius) {
  for (const building of world.buildings) {
    if (building.team !== team) continue;
    const dx = Math.max(building.tx - tile.x, 0, tile.x - (building.tx + building.w - 1));
    const dy = Math.max(building.ty - tile.y, 0, tile.y - (building.ty + building.h - 1));
    if (Math.max(dx, dy) <= radius) return true;
  }
  return false;
}

function defendAnchor(world, unit) {
  const order = unit.defendOrder;
  if (!order) return null;
  if (order.kind === "point") {
    return { kind: "point", tile: { x: order.x, y: order.y } };
  }
  if (order.kind === "unit") {
    const target = world.units.find((item) => item.id === order.targetId);
    if (!target) return null;
    return { kind: "unit", target, tile: unitTile(target) };
  }
  if (order.kind === "building") {
    const target = buildingById(world, order.buildingId);
    if (!target) return null;
    return { kind: "building", target, tile: entityTile("building", target) };
  }
  return null;
}

function nearestEnemyAroundTile(world, unit, centerTile, radius) {
  const unitTilePos = unitTile(unit);
  let best = null;
  const consider = (kind, entity, tile) => {
    if (tileDistanceToTile(centerTile, tile) > radius) return;
    const candidate = {
      kind,
      entity,
      distance: tileDistanceToTile(unitTilePos, tile),
      priority: targetPriority(kind, entity)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  };
  for (const other of world.units) {
    if (other.team === unit.team) continue;
    if (!canTeamSeeUnit(world, other, unit.team)) continue;
    consider("unit", other, unitTile(other));
  }
  for (const building of world.buildings) {
    if (building.team === unit.team) continue;
    consider("building", building, entityTile("building", building));
  }
  return best
    ? { kind: best.kind, id: best.entity.id, entity: best.entity }
    : null;
}

// Сопровождение/охрана точки, здания или подопечного крестьянина.
function tickDefendOrders(world) {
  for (const unit of world.units) {
    if (!unit.defendOrder || !isMilitaryUnit(unit) || unit.hidden) continue;
    const anchor = defendAnchor(world, unit);
    if (!anchor) {
      unit.defendOrder = null;
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      continue;
    }
    if (unit.task?.type === "attack") {
      const task = unit.task;
      const target =
        task.targetKind === "unit"
          ? world.units.find((item) => item.id === task.targetId)
          : buildingById(world, task.targetId);
      if (target) {
        const targetTile = entityTile(task.targetKind, target);
        const unitTilePos = unitTile(unit);
        if (
          tileDistanceToTile(anchor.tile, targetTile) <= DEFEND_ORDER_RADIUS &&
          tileDistanceToTile(anchor.tile, unitTilePos) <= DEFEND_ORDER_RADIUS + 1
        ) {
          continue;
        }
      }
      unit.task = null;
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
    }
    if (unit.task && unit.task.type !== "attack") {
      unit.task = null;
    }

    const enemy = nearestEnemyAroundTile(
      world,
      unit,
      anchor.tile,
      DEFEND_ORDER_RADIUS
    );
    if (enemy) {
      unit.task = { type: "attack", targetKind: enemy.kind, targetId: enemy.id };
      if (inAttackRange(unit, enemy.entity, enemy.kind)) {
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
      } else if (!pathToAttackTarget(world, unit, enemy.entity, enemy.kind)) {
        unit.task = null;
      }
      continue;
    }

    if (unit.path.length > 0) continue;
    const unitTilePos = unitTile(unit);
    if (anchor.kind === "unit") {
      const targetTile = unitTile(anchor.target);
      if (tileDistanceToTile(unitTilePos, targetTile) > 3) {
        issueMoveInternal(
          world,
          [unit.id],
          targetTile.x,
          targetTile.y,
          true
        );
      }
    } else if (anchor.kind === "building") {
      const target = anchor.target;
      const goal = {
        x: Math.floor(target.tx + target.w / 2),
        y: Math.floor(target.ty + target.h / 2)
      };
      if (tileDistanceToTile(unitTilePos, goal) > 3) {
        issueMoveInternal(world, [unit.id], goal.x, goal.y, true);
      }
    } else {
      if (tileDistanceToTile(unitTilePos, anchor.tile) > 2) {
        issueMoveInternal(
          world,
          [unit.id],
          anchor.tile.x,
          anchor.tile.y,
          true
        );
      }
    }
  }
}

// Запоминает прерванный приказ воина (маршрут или атаку), чтобы вернуться к нему.
function saveMilitaryOrder(world, unit) {
  if (unit.combatResume) return;
  const order = {};
  if (unit.task?.type === "attack" && unit.task.targetKind && unit.task.targetId != null) {
    order.task = {
      type: "attack",
      targetKind: unit.task.targetKind,
      targetId: unit.task.targetId
    };
  } else if (unit.task?.type === "gather" && unit.task.resourceId != null) {
    order.task = { type: "gather", resourceId: unit.task.resourceId };
  } else if (unit.task?.type === "build" && unit.task.buildingId != null) {
    order.task = { type: "build", buildingId: unit.task.buildingId };
  }
  if (!order.task && unit.path.length > 0) {
    const finalPoint = unit.path[unit.path.length - 1];
    order.move = {
      x: Math.floor(finalPoint.x / SUB),
      y: Math.floor(finalPoint.y / SUB)
    };
    if (!unit.chaseAnchor) {
      const tile = unitTile(unit);
      unit.chaseAnchor = { x: tile.x, y: tile.y };
    }
  }
  unit.combatResume = order;
}

function orderCounterAttack(world, unit, attacker) {
  if (!attacker || attacker.team === unit.team) return false;
  if (!world.units.includes(attacker)) return false;
  unit.hidden = false;
  unit.task = { type: "attack", targetKind: "unit", targetId: attacker.id };
  if (inAttackRange(unit, attacker, "unit")) {
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    return true;
  }
  if (pathToAttackTarget(world, unit, attacker, "unit")) return true;
  unit.task = null;
  return false;
}

const ALLY_DEFEND_RADIUS = 6;

// Обрабатывает сигналы нападения: атакованный юнит (даже крестьянин) и
// ближайшие свои юниты сразу бросаются в ответную атаку на напавшего.
function tickCombatResponse(world) {
  const alerts = world.combatAlerts;
  if (!Array.isArray(alerts) || alerts.length === 0) return;
  world.combatAlerts = [];

  for (const alert of alerts) {
    const attacker = world.units.find((unit) => unit.id === alert.attackerId);
    if (!attacker || attacker.team === alert.victimTeam) continue;
    // Скрытый в лесу враг остаётся невидимым целью (правило скрытности).
    if (!canTeamSeeUnit(world, attacker, alert.victimTeam)) continue;
    const victim = world.units.find((unit) => unit.id === alert.victimId) || null;
    const center = victim
      ? unitTile(victim)
      : { x: alert.victimX, y: alert.victimY };

    const candidates = [];
    for (const unit of world.units) {
      if (unit.team !== alert.victimTeam) continue;
      if (isTowerBuilder(world, unit)) continue;
      const isVictim = unit.id === alert.victimId;
      if (!isVictim) {
        const military = Boolean(UNIT_DEFS[unit.type]?.military);
        if (!military && unit.type !== "villager") continue;
        const tile = unitTile(unit);
        const distance = Math.max(
          Math.abs(tile.x - center.x),
          Math.abs(tile.y - center.y)
        );
        if (distance > ALLY_DEFEND_RADIUS) continue;
      }
      if (
        unit.task?.type === "attack" &&
        unit.task.targetKind === "unit" &&
        unit.task.targetId === attacker.id
      ) {
        continue;
      }
      const tile = unitTile(unit);
      candidates.push({
        unit,
        distance: Math.max(
          Math.abs(tile.x - center.x),
          Math.abs(tile.y - center.y)
        ),
        isVictim
      });
    }
    candidates.sort(
      (first, second) =>
        Number(second.isVictim) - Number(first.isVictim) ||
        first.distance - second.distance ||
        first.unit.id - second.unit.id
    );

    for (const { unit } of candidates) {
      if (unit.type === "villager") {
        if (!unit.defenseMode) {
          beginVillagerDefense(world, unit);
        } else if (unit.task?.type !== "attack") {
          unit.hidden = false;
        }
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
        unit.defenseMode = "fight";
        orderCounterAttack(world, unit, attacker);
      } else {
        if (!unit.defendOrder) saveMilitaryOrder(world, unit);
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
        orderCounterAttack(world, unit, attacker);
      }
    }
  }
}

// Возвращает воинов к прерванному маршруту/атаке, когда бой закончился.
function tickResumeOrders(world) {
  for (const unit of world.units) {
    if (!unit.combatResume) continue;
    if (unit.task || unit.path.length > 0) continue;
    if (UNIT_DEFS[unit.type]?.military) {
      const enemy = nearestEnemyEntity(
        world,
        unit,
        UNIT_DEFS[unit.type].aggro ?? 7
      );
      if (enemy) continue;
    }
    const resume = unit.combatResume;
    unit.combatResume = null;
    unit.chaseAnchor = null;
    if (resume.task?.type === "attack") {
      const target =
        resume.task.targetKind === "unit"
          ? world.units.find((item) => item.id === resume.task.targetId)
          : buildingById(world, resume.task.targetId);
      if (target && target.team !== unit.team) {
        issueAttack(world, [unit.id], resume.task.targetKind, resume.task.targetId);
      }
    } else if (resume.task?.type === "gather") {
      issueGather(world, [unit.id], resume.task.resourceId);
    } else if (resume.task?.type === "build") {
      issueBuild(world, [unit.id], resume.task.buildingId);
    }
    if (!unit.task && unit.path.length === 0 && resume.move) {
      issueMove(world, [unit.id], resume.move.x, resume.move.y);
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

const AI_DIFFICULTY = {
  easy: {
    decisionTicks: 60,
    maxVillagers: 9,
    armySize: 6,
    attackCooldown: 900,
    unitCycle: ["militia", "militia", "archer"],
    priorities: { food: 1.3, wood: 1.1, gold: 0.8, stone: 0.5, iron: 0.4 }
  },
  medium: {
    decisionTicks: 35,
    maxVillagers: 12,
    armySize: 4,
    attackCooldown: 600,
    unitCycle: ["militia", "archer"],
    priorities: { food: 1.25, wood: 1.35, gold: 0.95, stone: 0.75, iron: 0.65 }
  },
  hard: {
    decisionTicks: 22,
    maxVillagers: 14,
    armySize: 3,
    attackCooldown: 420,
    unitCycle: ["archer", "militia", "archer"],
    priorities: { food: 1.25, wood: 1.3, gold: 1, stone: 0.85, iron: 0.8 }
  }
};

function aiNearestNode(world, owner, type, anchor, maxRadius = Infinity) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of world.resourceNodes) {
    if (!node.infinite && node.amount <= 0) continue;
    if (type && resourceTypeOfNode(node) !== type) continue;
    const distance = Math.max(Math.abs(node.tx - anchor.x), Math.abs(node.ty - anchor.y));
    if (distance > maxRadius) continue;
    if (
      distance < bestDistance ||
      (distance === bestDistance && best && node.id < best.id)
    ) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

function aiNearestOre(world, owner, anchor) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of world.resourceNodes) {
    if (node.source !== "map") continue;
    if (!["gold", "iron", "stone"].includes(node.type)) continue;
    if (!node.infinite && node.amount <= 0) continue;
    const distance = Math.max(Math.abs(node.tx - anchor.x), Math.abs(node.ty - anchor.y));
    if (
      distance < bestDistance ||
      (distance === bestDistance && best && node.id < best.id)
    ) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

function aiFindBuildSpot(world, owner, kind, anchorX, anchorY, maxRadius = 10) {
  for (const candidate of collectBuildSpots(
    world,
    owner,
    kind,
    anchorX,
    anchorY,
    maxRadius
  )) {
    if (canPlaceBuilding(world, kind, candidate.tx, candidate.ty, owner)) {
      return { tx: candidate.tx, ty: candidate.ty };
    }
  }
  return null;
}

function aiPickBuilders(world, owner, tx, ty, count = 2) {
  return world.units
    .filter(
      (unit) =>
        unit.owner === owner &&
        unit.type === "villager" &&
        !unit.manual &&
        unit.task?.type !== "build"
    )
    .sort((first, second) => {
      const firstFree = !first.task && first.path.length === 0 ? 0 : 1;
      const secondFree = !second.task && second.path.length === 0 ? 0 : 1;
      if (firstFree !== secondFree) return firstFree - secondFree;
      const firstTile = unitTile(first);
      const secondTile = unitTile(second);
      const firstDistance = Math.abs(firstTile.x - tx) + Math.abs(firstTile.y - ty);
      const secondDistance = Math.abs(secondTile.x - tx) + Math.abs(secondTile.y - ty);
      return firstDistance - secondDistance || first.id - second.id;
    })
    .slice(0, count)
    .map((unit) => unit.id);
}

function aiTryBuild(world, ai, player, town, config, saveMode = false) {
  const center = { x: town.tx + Math.floor(town.w / 2), y: town.ty + Math.floor(town.h / 2) };
  const count = (kind) =>
    world.buildings.filter((building) => building.owner === ai.owner && building.kind === kind).length;
  const complete = (kind) =>
    world.buildings.some(
      (building) =>
        building.owner === ai.owner &&
        building.kind === kind &&
        isBuildingComplete(building)
    );
  const villagers = world.units.filter(
    (unit) => unit.owner === ai.owner && unit.type === "villager"
  ).length;
  const population = getPopulation(world, ai.owner);
  const cap = getPopulationCap(world, ai.owner);
  const queued = getQueuedPopulation(world, ai.owner);
  const farming = hasTech(world, ai.owner, "farming");
  const mining = hasTech(world, ai.owner, "mining");
  const age = player.age || 0;

  const plans = [];
  // Второй дом нужен, чтобы достичь 20 населения для эпохи замков;
  // дальше дома строим только по мере реального заполнения лимита.
  if (age < 1 ? count("house") < 2 : population + queued + 2 >= cap) {
    plans.push({ kind: "house", anchor: center, radius: 8 });
  }
  const woodNode = aiNearestNode(world, ai.owner, "wood", center);
  if (count("lumberCamp") === 0) {
    plans.push({
      kind: "lumberCamp",
      anchor: woodNode ? { x: woodNode.tx, y: woodNode.ty } : center,
      radius: 7
    });
  }
  const foodNode = aiNearestNode(world, ai.owner, "food", center);
  if (count("mill") === 0) {
    plans.push({
      kind: "mill",
      anchor: foodNode ? { x: foodNode.tx, y: foodNode.ty } : center,
      radius: 7
    });
  }
  // Склад — только после лесопилки и мельницы, чтобы не сорвать базовую экономику.
  if (villagers >= 5 && count("lumberCamp") > 0 && count("mill") > 0 && count("warehouse") === 0) {
    plans.push({ kind: "warehouse", anchor: center, radius: 8 });
  }
  if (age >= 1 && villagers >= 6 && count("warehouse") > 0 && count("market") === 0) {
    plans.push({ kind: "market", anchor: center, radius: 12 });
  }
  if (farming && count("farm") === 0) {
    plans.push({ kind: "farm", anchor: center, radius: 9 });
  }
  if (mining && count("mine") === 0) {
    const ore = aiNearestOre(world, ai.owner, center);
    if (ore) plans.push({ kind: "mine", mineNode: ore });
  }
  if (age >= 1 && count("stable") === 0) {
    plans.push({ kind: "stable", anchor: center, radius: 10 });
  }
  if (age >= 1 && count("tower") === 0 && villagers >= 6) {
    plans.push({ kind: "tower", anchor: center, radius: 6 });
  }
  if (villagers >= 7 && count("lumberCamp") < 2) {
    plans.push({
      kind: "lumberCamp",
      anchor: woodNode ? { x: woodNode.tx, y: woodNode.ty } : center,
      radius: 10
    });
  }
  if (villagers >= 8 && farming && count("farm") < 2) {
    plans.push({ kind: "farm", anchor: center, radius: 11 });
  }
  if (villagers >= 9 && mining && count("mine") < 2) {
    const ore = aiNearestOre(world, ai.owner, center);
    if (ore) plans.push({ kind: "mine", mineNode: ore });
  }
  if (villagers >= 7 && count("house") < 2 && population + queued + 1 >= cap) {
    plans.push({ kind: "house", anchor: center, radius: 8 });
  }

  for (const plan of plans) {
    // Копим на исследование: не тратим ресурсы на необязательные постройки.
    if (saveMode && plan.kind !== "house" && plan.kind !== "market") continue;
    if (!canAfford(world, ai.owner, BUILDING_DEFS[plan.kind]?.cost || {})) continue;
    let spot = null;
    if (plan.kind === "mine") {
      const node = plan.mineNode;
      if (!node || !resourceAt(world, node.tx, node.ty)) continue;
      if (!canPlaceBuilding(world, "mine", node.tx, node.ty, ai.owner)) continue;
      spot = { tx: node.tx, ty: node.ty };
    } else {
      spot = aiFindBuildSpot(
        world,
        ai.owner,
        plan.kind,
        plan.anchor.x,
        plan.anchor.y,
        plan.radius
      );
    }
    if (!spot) continue;
    const builders = aiPickBuilders(
      world,
      ai.owner,
      spot.tx + Math.floor((BUILDING_DEFS[plan.kind].w - 1) / 2),
      spot.ty + Math.floor((BUILDING_DEFS[plan.kind].h - 1) / 2),
      2
    );
    if (builders.length === 0) continue;
    const building = placeBuilding(world, ai.owner, plan.kind, spot.tx, spot.ty);
    if (!building) continue;
    issueBuild(world, builders, building.id);
    return true;
  }
  return false;
}

// Следующая цель исследований бота: сначала экономика и эпоха, затем бонусы.
// Бот умеет ставить технологии в очередь (не больше двух ожидающих).
function aiNextTech(world, ai, player) {
  if (!player) return null;
  const pending = new Set();
  if (player.research?.tech) pending.add(player.research.tech);
  for (const tech of player.researchQueue || []) pending.add(tech);
  if (pending.size >= 3) return null;
  const ready = (tech) =>
    Boolean(TECH_DEFS[tech]) && !player.techs?.[tech] && !pending.has(tech);
  const hasEconomy =
    world.buildings.some(
      (building) => building.owner === ai.owner && building.kind === "lumberCamp"
    ) &&
    world.buildings.some(
      (building) => building.owner === ai.owner && building.kind === "mill"
    );
  const complete = (kind) =>
    world.buildings.some(
      (building) =>
        building.owner === ai.owner &&
        building.kind === kind &&
        isBuildingComplete(building)
    );
  if ((player.age || 0) < 1) {
    if (hasEconomy && ready("mining")) return "mining";
    if (hasEconomy && ready("farming")) return "farming";
    if (ready("castleAge") && techRequirementsMet(world, ai.owner, "castleAge")) {
      return "castleAge";
    }
    return null;
  }
  if (complete("stable") && ready("knighthood")) return "knighthood";
  if (complete("lumberCamp") && ready("hardenedAxes")) return "hardenedAxes";
  if (complete("lumberCamp") && ready("sawmill")) return "sawmill";
  if (complete("lumberCamp") && ready("lumberGuild")) return "lumberGuild";
  if (complete("mill") && ready("millstones")) return "millstones";
  if (complete("mill") && ready("cropRotation")) return "cropRotation";
  if (complete("mill") && ready("millDrive")) return "millDrive";
  return null;
}

function aiTryResearch(world, ai, player) {
  if ((player.researchQueue?.length || 0) >= 2) return false;
  const tech = aiNextTech(world, ai, player);
  const def = tech ? TECH_DEFS[tech] : null;
  if (!def || player.techs?.[tech]) return false;
  if (!techRequirementsMet(world, ai.owner, tech, true)) return false;
  if (!canAfford(world, ai.owner, def.cost)) return false;
  return queueResearch(world, ai.owner, tech);
}

function nearestEnemyTarget(world, ai, from) {
  let best = null;
  const consider = (kind, entity, distance) => {
    const candidate = {
      kind,
      entity,
      distance,
      priority: targetPriority(kind, entity)
    };
    if (betterPriorityTarget(candidate, best)) best = candidate;
  };

  for (const building of world.buildings) {
    if (building.team === ai.team) continue;
    const distance =
      Math.abs(building.tx + building.w / 2 - from.x) +
      Math.abs(building.ty + building.h / 2 - from.y) -
      (building.kind === "town" ? 4 : 0);
    consider("building", building, distance);
  }

  for (const unit of world.units) {
    if (unit.team === ai.team) continue;
    if (!canTeamSeeUnit(world, unit, ai.team)) continue;
    const tile = unitTile(unit);
    const distance = Math.abs(tile.x - from.x) + Math.abs(tile.y - from.y);
    consider("unit", unit, distance);
  }

  return best ? { kind: best.kind, entity: best.entity } : null;
}

function aiNextResourceType(world, owner, priorities, planned) {
  return plannedResourceType(world, owner, priorities, planned);
}

function rebalanceAIWorkers(world, ai, player, config) {
  const villagers = world.units
    .filter(
      (unit) =>
        unit.owner === ai.owner &&
        unit.type === "villager" &&
        !unit.manual &&
        unit.task?.type !== "build"
    )
    .sort((first, second) => first.id - second.id);
  if (villagers.length === 0) return;
  const desired = {};
  const planned = {};
  for (let index = 0; index < villagers.length; index++) {
    const type = aiNextResourceType(world, ai.owner, config.priorities, planned);
    if (!type) break;
    planned[type] = (planned[type] || 0) + 1;
    desired[type] = (desired[type] || 0) + 1;
  }
  const counts = {};
  for (const unit of villagers) {
    const type = unitGatherType(world, unit);
    if (type) counts[type] = (counts[type] || 0) + 1;
  }
  for (const type of HELPER_RESOURCES) {
    let need = (desired[type] || 0) - (counts[type] || 0);
    while (need > 0) {
      let donorType = null;
      let donorExcess = 0;
      for (const other of HELPER_RESOURCES) {
        if (other === type) continue;
        const excess = (counts[other] || 0) - (desired[other] || 0);
        if (excess > donorExcess) {
          donorExcess = excess;
          donorType = other;
        }
      }
      if (!donorType) break;
      const donor = [...villagers]
        .reverse()
        .find((unit) => unitGatherType(world, unit) === donorType);
      if (!donor) break;
      donor.task = null;
      donor.path = [];
      donor.pathIndex = 0;
      donor.moveCharge = 0;
      donor.hidden = false;
      if (!assignVillagerToResource(world, donor, type)) break;
      counts[donorType]--;
      counts[type] = (counts[type] || 0) + 1;
      need--;
    }
  }
}

const AI_DEFENSE_RADIUS = 10;

// Ищет видимого врага рядом со своими зданиями/крестьянами; приоритет —
// тот, кто уже атакует наши объекты.
function aiFindThreat(world, ai, town) {
  const ownUnits = world.units.filter(
    (unit) => unit.team === ai.team && !unit.hidden
  );
  const ownBuildings = world.buildings.filter(
    (building) => building.team === ai.team
  );
  const townTile = {
    x: Math.round(town.tx + town.w / 2),
    y: Math.round(town.ty + town.h / 2)
  };
  let best = null;
  let bestScore = Infinity;
  for (const enemy of world.units) {
    if (enemy.team === ai.team) continue;
    if (!UNIT_DEFS[enemy.type]?.military && enemy.task?.type !== "attack") {
      continue;
    }
    if (!canTeamSeeUnit(world, enemy, ai.team)) continue;
    const tile = unitTile(enemy);
    let minDistance = Infinity;
    for (const building of ownBuildings) {
      minDistance = Math.min(
        minDistance,
        distanceToBuilding(tile.x, tile.y, building)
      );
      if (minDistance <= 1) break;
    }
    if (minDistance > 3) {
      for (const unit of ownUnits) {
        const other = unitTile(unit);
        minDistance = Math.min(
          minDistance,
          Math.max(Math.abs(other.x - tile.x), Math.abs(other.y - tile.y))
        );
        if (minDistance <= 3) break;
      }
    }
    if (minDistance > AI_DEFENSE_RADIUS) continue;
    const attacked = enemyAttacksTeam(world, enemy, ai.team);
    const townDistance = Math.max(
      Math.abs(tile.x - townTile.x),
      Math.abs(tile.y - townTile.y)
    );
    const score =
      (attacked ? 0 : 25) + minDistance * 2 + Math.max(0, townDistance - 8);
    if (!best || score < bestScore) {
      best = enemy;
      bestScore = score;
    }
  }
  return best;
}

function aiEnemyPowerNear(world, ai, threat) {
  if (!threat) return 0;
  const tile = unitTile(threat);
  let power = 0;
  for (const unit of world.units) {
    if (unit.team === ai.team) continue;
    if (!UNIT_DEFS[unit.type]?.military) continue;
    if (!canTeamSeeUnit(world, unit, ai.team)) continue;
    const other = unitTile(unit);
    if (
      Math.max(Math.abs(other.x - tile.x), Math.abs(other.y - tile.y)) <= 6
    ) {
      power += unitCombatPower(world, unit);
    }
  }
  for (const building of world.buildings) {
    if (
      building.kind !== "tower" ||
      !isBuildingComplete(building) ||
      building.team === ai.team ||
      building.team !== threat.team
    ) {
      continue;
    }
    const center = {
      x: Math.round(building.tx + building.w / 2),
      y: Math.round(building.ty + building.h / 2)
    };
    if (
      Math.max(
        Math.abs(center.x - tile.x),
        Math.abs(center.y - tile.y)
      ) <= 6
    ) {
      power += 160;
    }
  }
  return power;
}

// Подбор состава армии под видимого противника: против лучников больше
// ближнего боя, иначе — смесь ополчения и лучников.
function aiBarracksCycle(world, ai, config) {
  const enemies = world.units.filter(
    (unit) =>
      unit.team !== ai.team &&
      UNIT_DEFS[unit.type]?.military &&
      canTeamSeeUnit(world, unit, ai.team)
  );
  if (enemies.length >= 2) {
    const ranged = enemies.filter(
      (unit) => (UNIT_DEFS[unit.type]?.range || 1) > 1
    ).length;
    if (ranged * 2 >= enemies.length) {
      return ["militia", "militia", "archer"];
    }
  }
  return config.unitCycle;
}

// ИИ чинит повреждённые здания, если у них нет строителей.
function aiRepairDamaged(world, ai) {
  const damaged = world.buildings
    .filter(
      (building) =>
        building.owner === ai.owner &&
        isBuildingComplete(building) &&
        building.hp < building.maxHp
    )
    .sort(
      (first, second) =>
        first.hp / first.maxHp - second.hp / second.maxHp ||
        first.id - second.id
    );
  for (const building of damaged) {
    const already = world.units.some(
      (unit) =>
        unit.owner === ai.owner &&
        unit.task?.type === "build" &&
        unit.task.buildingId === building.id
    );
    if (already) continue;
    const builders = aiPickBuilders(
      world,
      ai.owner,
      building.tx + Math.floor((building.w - 1) / 2),
      building.ty + Math.floor((building.h - 1) / 2),
      1
    );
    if (builders.length === 0) continue;
    if (issueBuild(world, builders, building.id)) return true;
  }
  return false;
}

// ИИ пользуется рынком: продаёт явные излишки и покупает критичный дефицит.
function aiTryTrade(world, ai, player) {
  const market = world.buildings.find(
    (building) =>
      building.owner === ai.owner &&
      building.kind === "market" &&
      isBuildingComplete(building)
  );
  if (!market) return 0;
  const resources = player.resources || {};
  const needs = getResourceNeeds(world, ai.owner);
  const gold = resources.gold || 0;

  const surplus = HELPER_RESOURCES.map((type) => ({
    type,
    target: (needs.targets[type] || 0) + (needs.upcoming[type] || 0),
    amount: resources[type] || 0
  }))
    .filter(
      (entry) =>
        entry.amount > Math.max(entry.target * 2, entry.target + 400) &&
        getMarketPrice(world, ai.owner, entry.type)?.shift >= 0
    )
    .sort(
      (first, second) =>
        second.amount - second.target - (first.amount - first.target)
    );
  if (surplus.length > 0 && gold < 350) {
    const entry = surplus[0];
    const lots = Math.max(
      1,
      Math.min(
        MARKET_MAX_LOTS,
        Math.floor((entry.amount - entry.target * 1.5) / MARKET_LOT)
      )
    );
    return tradeAtMarket(world, ai.owner, market.id, entry.type, "sell", lots)
      ? 1
      : 0;
  }

  const deficit = HELPER_RESOURCES.map((type) => ({
    type,
    need:
      (needs.targets[type] || 0) +
      (needs.upcoming[type] || 0) -
      (resources[type] || 0)
  }))
    .filter((entry) => entry.need >= MARKET_LOT * 2)
    .sort((first, second) => second.need - first.need);
  if (deficit.length > 0 && gold >= 200) {
    const entry = deficit[0];
    const price = getMarketPrice(world, ai.owner, entry.type)?.buy || 0;
    if (price > 0) {
      const maxByGold = Math.floor((gold - 120) / price);
      const lots = Math.min(
        MARKET_MAX_LOTS,
        Math.ceil(entry.need / MARKET_LOT),
        maxByGold
      );
      if (lots >= 1 && gold >= price * lots + 100) {
        return tradeAtMarket(world, ai.owner, market.id, entry.type, "buy", lots)
          ? 1
          : 0;
      }
    }
  }
  return 0;
}

function tickAI(world) {
  if (!Array.isArray(world.ai) || world.ai.length === 0 || world.result) return;

  for (const ai of world.ai) {
    const config = AI_DIFFICULTY[ai.difficulty] || AI_DIFFICULTY.medium;

    if (ai.attackTimer > 0) ai.attackTimer--;
    ai.decisionTimer++;
    if (ai.decisionTimer < config.decisionTicks) continue;
    ai.decisionTimer = 0;

    const player = getPlayer(world, ai.owner);
    if (!player) continue;
    const town = world.buildings.find(
      (building) =>
        building.owner === ai.owner &&
        building.kind === "town" &&
        isBuildingComplete(building)
    );
    if (!town) continue;

    const barracks = world.buildings.find(
      (building) =>
        building.owner === ai.owner &&
        building.kind === "barracks" &&
        isBuildingComplete(building)
    );
    const stable = world.buildings.find(
      (building) =>
        building.owner === ai.owner &&
        building.kind === "stable" &&
        isBuildingComplete(building)
    );

    const idleVillagers = world.units.filter(
      (unit) =>
        unit.owner === ai.owner &&
        unit.type === "villager" &&
        !unit.manual &&
        !unit.task &&
        unit.path.length === 0
    );
    if (idleVillagers.length > 0) {
      const start = (ai.villagerCursor || 0) % idleVillagers.length;
      const batch = Math.min(5, idleVillagers.length);
      const planned = {};
      for (let index = 0; index < batch; index++) {
        const unit = idleVillagers[(start + index) % idleVillagers.length];
        if (unit.task) continue;
        const type = plannedResourceType(world, ai.owner, config.priorities, planned);
        if (!type) break;
        const node = chooseGatherNode(world, unit, type, null, planned);
        if (!node) continue;
        if (issueGather(world, [unit.id], node.id)) {
          planned[type] = (planned[type] || 0) + 1;
        }
      }
      ai.villagerCursor = start + batch;
    }

    const villagers = world.units.filter(
      (unit) => unit.owner === ai.owner && unit.type === "villager"
    ).length;
    if (town.queue.length === 0 && villagers < config.maxVillagers) {
      queueUnit(world, town.id, "villager");
    }

    // Перераспределяем крестьян редко: частая смена задач сбрасывает путь и сбор.
    ai.rebalanceTimer = (ai.rebalanceTimer || 0) - 1;
    if (ai.rebalanceTimer <= 0) {
      rebalanceAIWorkers(world, ai, player, config);
      ai.rebalanceTimer = 18;
    }
    const aiBuildingCount = (kind) =>
      world.buildings.filter(
        (building) => building.owner === ai.owner && building.kind === kind
      ).length;
    const hasWoodEconomy = aiBuildingCount("lumberCamp") >= 1;
    const hasBasicEconomy =
      hasWoodEconomy &&
      aiBuildingCount("mill") >= 1 &&
      aiBuildingCount("warehouse") >= 1;
    // Пока базовая экономика не заложена, строим её; затем копим на исследования.
    const nextTech = aiNextTech(world, ai, player);
    const savingForTech = Boolean(
      nextTech &&
        aiBuildingCount("mill") >= 1 &&
        !canAfford(world, ai.owner, TECH_DEFS[nextTech]?.cost || {})
    );
    aiTryResearch(world, ai, player);
    const holdForTech = savingForTech && !player.research;
    aiTryBuild(world, ai, player, town, config, holdForTech);
    aiRepairDamaged(world, ai);
    aiTryTrade(world, ai, player);

    const army = world.units.filter(
      (unit) =>
        unit.owner === ai.owner &&
        UNIT_DEFS[unit.type]?.military &&
        !unit.manual
    );
    const aiAge = player.age || 0;
    const resources = player.resources || {};
    const canSpendOnArmy =
      aiAge >= 1 &&
      (resources.food || 0) >= 150 &&
      (resources.wood || 0) >= 100 &&
      (resources.gold || 0) >= 50;
    const population = getPopulation(world, ai.owner);
    const queued = getQueuedPopulation(world, ai.owner);
    const militaryQueued = Math.max(0, queued - town.queue.length);
    // Сначала горное дело и земледелие, и только потом набор армии под эпоху замков.
    const economyTechsReady = Boolean(player.techs?.mining && player.techs?.farming);
    const growingTowardAge =
      aiAge < 1 &&
      hasBasicEconomy &&
      economyTechsReady &&
      population + queued < Math.min(getPopulationCap(world, ai.owner), 20);
    if (
      barracks &&
      barracks.queue.length === 0 &&
      ((hasWoodEconomy && army.length + militaryQueued < config.armySize) ||
        growingTowardAge ||
        (aiAge >= 1 && army.length + militaryQueued < config.armySize + 4 && canSpendOnArmy))
    ) {
      const cycle = aiBarracksCycle(world, ai, config);
      for (let attempt = 0; attempt < cycle.length; attempt++) {
        const type = cycle[ai.unitToggle % cycle.length];
        ai.unitToggle++;
        if (queueUnit(world, barracks.id, type)) break;
      }
    }
    if (
      stable &&
      stable.queue.length === 0 &&
      aiAge >= 1 &&
      army.length < config.armySize + 5 &&
      canSpendOnArmy
    ) {
      const stableCycle = ["lightCavalry", "horseArcher", "knight"];
      for (let attempt = 0; attempt < stableCycle.length; attempt++) {
        const type = stableCycle[(ai.unitToggle || 0) % stableCycle.length];
        ai.unitToggle++;
        if (queueUnit(world, stable.id, type)) break;
      }
    }

    // Реакция на угрозу: если враг рядом со своими зданиями/крестьянами,
    // стягиваем армию на защиту (или отходим к ратуше, если сил мало).
    const threat = aiFindThreat(world, ai, town);
    let retreating = false;
    if (threat && army.length > 0) {
      const threatTile = unitTile(threat);
      const ownPower = army.reduce(
        (sum, unit) => sum + unitCombatPower(world, unit),
        0
      );
      const enemyPower = aiEnemyPowerNear(world, ai, threat);
      const townTile = {
        x: town.tx + Math.floor(town.w / 2),
        y: town.ty + Math.floor(town.h / 2)
      };
      if (ownPower >= enemyPower * 0.8 || army.length >= 2) {
        issueAttack(
          world,
          army.map((unit) => unit.id),
          "unit",
          threat.id
        );
      } else {
        const anyNear = army.some((unit) => {
          const tile = unitTile(unit);
          return (
            Math.max(
              Math.abs(tile.x - threatTile.x),
              Math.abs(tile.y - threatTile.y)
            ) <= 2
          );
        });
        if (!anyNear) {
          issueMove(world, army.map((unit) => unit.id), townTile.x, townTile.y);
        }
      }
      ai.attackTimer = Math.max(ai.attackTimer, 80);
    }

    // Потрёпанная армия отступает к ратуше вместо самоубийственного штурма.
    const armyHp =
      army.length > 0
        ? army.reduce(
            (sum, unit) =>
              sum + Math.max(0, Math.min(1, (unit.hp || 0) / (unit.maxHp || 1))),
            0
          ) / army.length
        : 1;
    const anyAttacking = army.some((unit) => unit.task?.type === "attack");
    if (anyAttacking && armyHp < 0.35) {
      issueMove(
        world,
        army.map((unit) => unit.id),
        town.tx + Math.floor(town.w / 2),
        town.ty + Math.floor(town.h / 2)
      );
      ai.attackTimer = Math.max(ai.attackTimer, 120);
      retreating = true;
    }

    // До эпохи замков бот делает только один пробный набег, чтобы не терять
    // армию в постоянных атаках и успевать развиваться.
    const canAttack = aiAge >= 1 || (ai.attacks || 0) === 0;
    if (
      canAttack &&
      !threat &&
      !retreating &&
      world.tick >= ai.truceUntil &&
      army.length >= config.armySize &&
      ai.attackTimer <= 0
    ) {
      const target = nearestEnemyTarget(world, ai, {
        x: town.tx + town.w / 2,
        y: town.ty + town.h / 2
      });
      if (target) {
        const ownPower = army.reduce(
          (sum, unit) => sum + unitCombatPower(world, unit),
          0
        );
        const enemyPower = warlordEnemyStrength(
          world,
          ai.team,
          target.entity,
          target.kind
        );
        const targetTile =
          target.kind === "unit"
            ? unitTile(target.entity)
            : {
                x: Math.round(target.entity.tx + target.entity.w / 2),
                y: Math.round(target.entity.ty + target.entity.h / 2)
              };
        const coveredByTowers =
          target.kind === "building" &&
          world.buildings.some((building) => {
            if (
              building.kind !== "tower" ||
              !isBuildingComplete(building) ||
              building.team === ai.team ||
              building.team !== target.entity.team
            ) {
              return false;
            }
            const center = {
              x: Math.round(building.tx + building.w / 2),
              y: Math.round(building.ty + building.h / 2)
            };
            return (
              Math.max(
                Math.abs(center.x - targetTile.x),
                Math.abs(center.y - targetTile.y)
              ) <= 6
            );
          });
        if (!(coveredByTowers && ownPower < enemyPower * 1.25)) {
          issueAttack(
            world,
            army.map((unit) => unit.id),
            target.kind,
            target.entity.id
          );
          ai.attacks = (ai.attacks || 0) + 1;
          ai.attackTimer = config.attackCooldown;
        }
      }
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

  if (world.mode === "raids" && world.raids) {
    const raids = world.raids;
    const humanTownAlive = world.buildings.some(
      (building) =>
        building.kind === "town" &&
        building.owner !== raids.owner &&
        building.team !== raids.team
    );
    if (!humanTownAlive) {
      world.result = { winner: raids.team, reason: "result.raidsLost" };
      return;
    }
    const allWavesSpawned = raids.wave >= raids.totalWaves;
    const raidersAlive = world.units.some((unit) => unit.owner === raids.owner);
    if (allWavesSpawned && !raidersAlive) {
      world.result = { winner: raids.humanTeam, reason: "result.raidsCleared" };
    }
    return;
  }

  const townsByTeam = new Map();
  for (const building of world.buildings) {
    if (building.kind !== "town") continue;
    townsByTeam.set(building.team, (townsByTeam.get(building.team) || 0) + 1);
  }

  const teams = [...new Set(world.players.map((player) => player.team))];
  const alive = teams.filter((team) => (townsByTeam.get(team) || 0) > 0);

  if (alive.length === 0) {
    world.result = { winner: null, reason: "result.allTowns" };
  } else if (alive.length === 1) {
    world.result = { winner: alive[0], reason: "result.lastTown" };
  }
}

function startDropOff(world, unit) {
  const task = unit.task;
  if (!task || task.type !== "gather") return;

  // Крестьянин выходит из шахты или с поля и идёт относить добычу.
  unit.hidden = false;
  task.slow = false;

  if (unit.carry <= 0) {
    let node = resourceById(world, task.resourceId);
    if (!node || (!node.infinite && node.amount <= 0)) {
      node = chooseGatherNode(world, unit, task.carryType || unit.carryType, null);
      task.resourceId = node?.id ?? task.resourceId;
    }
    if (node && (node.infinite || node.amount > 0)) {
      if (!queueForResource(world, unit, node)) unit.task = null;
    } else {
      unit.task = null;
    }
    return;
  }

  task.phase = "toDropoff";
  task.progress = 0;
  if (!pathToDropOff(world, unit, unit.carryType)) unit.task = null;
}

export function resourceGatherBonus(world, owner, node) {
  const player = getPlayer(world, owner);
  if (!player || !node) return 0;
  let bonus = 0;
  for (const [tech, def] of Object.entries(TECH_DEFS)) {
    if (!player.techs?.[tech] || !def.bonus) continue;
    if (node.type === "wood" && def.bonus.wood) bonus += def.bonus.wood;
    if (node.type === "food" && node.source !== "fish" && def.bonus.food) {
      bonus += def.bonus.food;
    }
  }
  return bonus;
}

function tickGatherTask(world, unit) {
  const task = unit.task;
  if (!task) return;
  if (task.phase === "waiting") {
    if (unit.path.length > 0) return;

    const node = resourceById(world, task.resourceId);
    if (!node || (!node.infinite && node.amount <= 0)) {
      unit.task = null;
      unit.hidden = false;
      return;
    }

    if (activeGatherer(world, node.id, unit.id)) return;
    task.phase = "toResource";
    task.waitTile = null;
    return;
  }

  if (task.phase === "toResource") {
    if (unit.path.length > 0) return;

    const node = resourceById(world, task.resourceId);
    if (!node || (!node.infinite && node.amount <= 0)) {
      unit.task = null;
      unit.hidden = false;
      return;
    }

    if (node.source === "farm") {
      if (isInsideFarm(world, unit, node)) {
        task.phase = "gathering";
        task.progress = 0;
        task.slow = true;
        task.wanderCount = 0;
        unit.hidden = false;
        return;
      }
      if (!pathToResource(world, unit, node)) unit.task = null;
      return;
    }

    if (node.source === "mine") {
      if (isAdjacentToResource(unit, node)) {
        // Крестьянин заходит в шахту и скрывается внутри, пока набирает ресурс.
        task.phase = "gathering";
        task.progress = 0;
        task.slow = false;
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
        unit.hidden = true;
        return;
      }
      if (!pathToResource(world, unit, node)) unit.task = null;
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
      const carryType = task.carryType || unit.carryType || resourceTypeOfNode(node);
      if (node) depleteResourceNode(world, node);
      unit.hidden = false;
      if (!task.nextResourceId && carryType) {
        const alt = chooseGatherNode(world, unit, carryType, null);
        if (alt) task.nextResourceId = alt.id;
      }
      startDropOff(world, unit);
      return;
    }

    let farmWalking = false;
    if (node.source === "farm") {
      task.slow = true;
      unit.hidden = false;
      // Крестьянин неспешно обходит поле: идёт до места, затем останавливается и собирает урожай.
      if (unit.path.length === 0) {
        task.harvestTicks = (task.harvestTicks || 0) + 1;
        if (task.harvestTicks >= 40) {
          task.harvestTicks = 0;
          const farm = buildingAtTile(world, node.tx, node.ty);
          if (farm && farm.kind === "farm") {
            task.wanderCount = (task.wanderCount || 0) + 1;
            const next = farmFieldTile(world, farm, unit, task.wanderCount, unitTile(unit));
            if (next && moveUnitTo(world, unit, next.x, next.y)) {
              farmWalking = true;
            }
          }
        }
      } else {
        farmWalking = true;
      }
    } else if (node.source === "mine") {
      task.slow = false;
      unit.hidden = true;
      if (unit.path.length > 0) {
        unit.path = [];
        unit.pathIndex = 0;
        unit.moveCharge = 0;
      }
    } else {
      task.slow = false;
    }

    if (!farmWalking) {
      const multiplier =
        (node.speedMultiplier ?? 1) * (1 + resourceGatherBonus(world, unit.owner, node));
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

    const resources = getResources(world, unit.owner);
    if (resources) resources[task.carryType] = (resources[task.carryType] || 0) + unit.carry;
    unit.carry = 0;
    task.carry = 0;
    task.progress = 0;
    unit.hidden = false;
    task.slow = false;

    const next =
      resourceById(world, task.nextResourceId) || resourceById(world, task.resourceId);
    task.nextResourceId = null;

    if (next && (next.infinite || next.amount > 0)) {
      const nextType = resourceTypeOfNode(next);
      const replacement =
        next.source === "farm" || next.source === "mine"
          ? next
          : chooseGatherNode(world, unit, nextType, next);
      task.resourceId = (replacement || next).id;
      task.carryType = nextType;
      task.waitTile = null;
      task.phase = "toResource";
      if (!queueForResource(world, unit, replacement || next)) unit.task = null;
    } else {
      unit.task = null;
    }
  }
}

function tickBuildTask(world, unit) {
  const task = unit.task;
  if (!task || task.type !== "build") return;

  const building = buildingById(world, task.buildingId);
  if (!building || (isBuildingComplete(building) && building.hp >= building.maxHp)) {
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

    const adjacent = findReachableAdjacentTile(
      world,
      unit,
      building.tx,
      building.ty,
      building.w,
      building.h,
      unit.id
    );
    if (!adjacent) {
      unit.task = null;
    }
  }
}

function tickUnitTasks(world) {
  for (const unit of world.units) {
    if (unit.hidden) {
      const task = unit.task;
      const node = task?.type === "gather" ? resourceById(world, task.resourceId) : null;
      if (!task || task.type !== "gather" || node?.source !== "mine") {
        unit.hidden = false;
      }
    }
    if (!unit.task) continue;
    if (unit.task.type === "gather") {
      tickGatherTask(world, unit);
    } else if (unit.task.type === "build") {
      tickBuildTask(world, unit);
    }
  }
}

function nearestNodeNearTile(world, type, tx, ty, maxRadius = Infinity) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of world.resourceNodes) {
    if (!node.infinite && node.amount <= 0) continue;
    if (type && resourceTypeOfNode(node) !== type) continue;
    const distance = Math.max(Math.abs(node.tx - tx), Math.abs(node.ty - ty));
    if (distance > maxRadius) continue;
    if (
      distance < bestDistance ||
      (distance === bestDistance && best && node.id < best.id)
    ) {
      best = node;
      bestDistance = distance;
    }
  }
  return best;
}

function autoAssignBuilders(world, building, builders) {
  const player = getPlayer(world, building.owner);
  if (!player) return;
  const settings = ensureHelpers(player);
  // Если авто-балансировка управляющего включена — он сам распределит освободившихся.
  if (managerEnabled(settings) && settings.manager.autoBalance && !settings.organizer.override) {
    return;
  }

  const workers = builders
    .filter(
      (unit) =>
        unit.type === "villager" &&
        !unit.manual &&
        !unit.defenseMode &&
        !unit.task &&
        unit.path.length === 0 &&
        !unit.hidden
    )
    .sort((first, second) => first.id - second.id);
  if (workers.length === 0) return;

  for (const unit of workers) {
    let node = null;
    if (building.kind === "mine" || building.kind === "farm") {
      const nodeAtBuilding = resourceAt(world, building.tx, building.ty);
      if (
        nodeAtBuilding &&
        ((building.kind === "mine" && nodeAtBuilding.source === "mine") ||
          (building.kind === "farm" && nodeAtBuilding.source === "farm"))
      ) {
        node = nodeAtBuilding;
      }
    } else if (building.kind === "lumberCamp") {
      node = nearestNodeNearTile(world, "wood", building.tx, building.ty, 12);
    } else if (building.kind === "mill") {
      node = nearestNodeNearTile(world, "food", building.tx, building.ty, 12);
    } else if (building.kind === "warehouse") {
      node = nearestNodeNearTile(world, null, building.tx, building.ty, 10);
    }
    if (node) issueGather(world, [unit.id], node.id);
  }
}

function tickConstruction(world) {
  for (const building of world.buildings) {
    const wasComplete = isBuildingComplete(building);
    const damaged = building.hp < building.maxHp;
    if (wasComplete && !damaged) continue;

    let builders = 0;
    const builderUnits = [];
    for (const unit of world.units) {
      if (unit.task?.type === "build" && unit.task.buildingId === building.id) {
        builderUnits.push(unit);
      }
      if (
        unit.task?.type === "build" &&
        unit.task.buildingId === building.id &&
        unit.task.phase === "building" &&
        isAdjacentToBuilding(unit, building)
      ) {
        builders++;
      }
    }

    if (builders === 0) continue;

    if (!wasComplete) {
      building.progress = Math.min(
        BUILD_PROGRESS_MAX,
        building.progress + builders * BUILD_PER_BUILDER_TICK
      );
    } else {
      building.hp = Math.min(
        building.maxHp,
        building.hp + builders * REPAIR_PER_BUILDER_TICK
      );
    }

    const complete = isBuildingComplete(building);
    const repaired = building.hp >= building.maxHp;
    if (complete && !wasComplete) {
      if (building.kind === "farm") addFarmFood(world, building);
    }

    if ((complete && !wasComplete) || (complete && repaired)) {
      for (const unit of builderUnits) {
        if (unit.task?.type === "build" && unit.task.buildingId === building.id) {
          unit.task = null;
        }
      }
      if (complete && !wasComplete) {
        autoAssignBuilders(world, building, builderUnits);
      }
    }
  }
}

function tickAutoAssist(world) {
  if (world.tick % 5 !== 0) return;

  const idle = world.units.filter(
    (unit) =>
      unit.type === "villager" &&
      !unit.manual &&
      !unit.defenseMode &&
      !unit.task &&
      unit.path.length === 0 &&
      !(world.passiveOwners?.has?.(unit.owner))
  );
  if (idle.length === 0) return;

  const start = (world.assistCursor || 0) % idle.length;
  world.assistCursor = start + 4;

  for (let index = 0; index < Math.min(4, idle.length); index++) {
    const unit = idle[(start + index) % idle.length];
    if (unit.task) continue;
    const tile = unitTile(unit);
    let best = null;
    let bestDistance = Infinity;

    for (const building of world.buildings) {
      if ((building.owner ?? building.team) !== unit.owner) continue;
      const needsWork =
        !isBuildingComplete(building) || building.hp < building.maxHp;
      if (!needsWork) continue;
      const bx = Math.max(building.tx, Math.min(building.tx + building.w - 1, tile.x));
      const by = Math.max(building.ty, Math.min(building.ty + building.h - 1, tile.y));
      const distance = Math.max(Math.abs(bx - tile.x), Math.abs(by - tile.y));
      if (distance <= AUTO_ASSIST_RADIUS && distance < bestDistance) {
        best = building;
        bestDistance = distance;
      }
    }

    if (best) issueBuild(world, [unit.id], best.id);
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
  if (unitDef.requiresTech && !hasTech(world, building.owner, unitDef.requiresTech)) {
    return false;
  }
  const queuedOfType = building.queue.filter((item) => item.type === unitType).length;
  if (queuedOfType >= 9) return false;
  if (!canAfford(world, building.owner, unitDef.cost)) return false;

  const population = getPopulation(world, building.owner);
  const queued = getQueuedPopulation(world, building.owner);
  const cap = getPopulationCap(world, building.owner);
  if (population + queued >= cap) return false;

  if (!spend(world, building.owner, unitDef.cost)) return false;
  building.queue.push({ type: unitType, remaining: unitDef.trainTime });
  return true;
}

export function cancelQueueUnit(world, buildingId, unitType) {
  const building = buildingById(world, buildingId);
  if (!building) return false;
  const unitDef = UNIT_DEFS[unitType];
  if (!unitDef) return false;

  let position = -1;
  for (let index = building.queue.length - 1; index >= 0; index--) {
    if (building.queue[index].type === unitType) {
      position = index;
      break;
    }
  }
  if (position < 0) return false;

  building.queue.splice(position, 1);
  const player = getPlayer(world, building.owner);
  if (player) {
    for (const [key, value] of Object.entries(unitDef.cost || {})) {
      player.resources[key] = (player.resources[key] || 0) + value;
    }
  }
  return true;
}

function tickProduction(world) {
  for (const building of world.buildings) {
    if (!isBuildingComplete(building) || building.queue.length === 0) continue;

    const item = building.queue[0];
    if (item.remaining > 0) item.remaining -= 1;
    if (item.remaining > 0) continue;

    if (getPopulation(world, building.owner) >= getPopulationCap(world, building.owner)) {
      continue;
    }

    const spawn = findSpawnTile(world, building);
    if (!spawn) continue;

    const unit = spawnUnit(world, item.type, building.owner, spawn.x, spawn.y);
    building.queue.shift();

    if (building.rally) {
      const node = resourceAt(world, building.rally.x, building.rally.y);
      const rallyBuilding = buildingAtTile(world, building.rally.x, building.rally.y);
      if (
        unit.type === "villager" &&
        rallyBuilding &&
        rallyBuilding.team === unit.team &&
        (!isBuildingComplete(rallyBuilding) || rallyBuilding.hp < rallyBuilding.maxHp)
      ) {
        issueBuild(world, [unit.id], rallyBuilding.id);
      } else if (unit.type === "villager" && node) {
        issueGather(world, [unit.id], node.id);
      } else {
        issueMove(world, [unit.id], building.rally.x, building.rally.y);
      }
    }
  }
}

function separateUnits(world) {
  const minDistance = UNIT_SEPARATION;

  for (let firstIndex = 0; firstIndex < world.units.length; firstIndex++) {
    const first = world.units[firstIndex];
    if (first.hidden) continue;
    for (let secondIndex = firstIndex + 1; secondIndex < world.units.length; secondIndex++) {
      const second = world.units[secondIndex];
      if (second.hidden) continue;
      const dx = second.x - first.x;
      const dy = second.y - first.y;

      if (Math.abs(dx) >= minDistance || Math.abs(dy) >= minDistance) continue;
      if (dx * dx + dy * dy >= minDistance * minDistance) continue;

      const firstMoving = first.path.length > 0;
      const secondMoving = second.path.length > 0;
      if (firstMoving && secondMoving) continue;

      let stationary;
      let other;
      if (firstMoving) {
        stationary = second;
        other = first;
      } else if (secondMoving) {
        stationary = first;
        other = second;
      } else if (first.id > second.id) {
        stationary = first;
        other = second;
      } else {
        stationary = second;
        other = first;
      }

      let pushX = stationary.x - other.x;
      let pushY = stationary.y - other.y;

      if (Math.abs(pushX) >= Math.abs(pushY)) {
        pushX = Math.sign(pushX) || 1;
        pushY = 0;
      } else {
        pushY = Math.sign(pushY) || 1;
        pushX = 0;
      }

      if (canStand(world, stationary.x + pushX, stationary.y + pushY, stationary)) {
        stationary.x += pushX;
        stationary.y += pushY;
      }
    }
  }
}

function moveUnits(world) {
  for (const unit of world.units) {
    if (unit.hidden) {
      const task = unit.task;
      const node = task?.type === "gather" ? resourceById(world, task.resourceId) : null;
      if (!task || task.type !== "gather" || node?.source !== "mine") {
        unit.hidden = false;
      }
    }
    if (unit.hidden) {
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      continue;
    }
    if (unit.path.length === 0) {
      unit.moveCharge = 0;
      unit.stuckTicks = 0;
      unit.pathNoProgressTicks = 0;
      continue;
    }

    const startX = unit.x;
    const startY = unit.y;
    const startIndex = unit.pathIndex;
    const startWaypoint = unit.path[unit.pathIndex] || null;
    const startDistance = startWaypoint
      ? Math.abs(startWaypoint.x - startX) + Math.abs(startWaypoint.y - startY)
      : 0;
    const tile = unitTile(unit);
    const factor = terrainSpeedPercent(world, tile.x, tile.y);
    const speed = UNIT_DEFS[unit.type]?.speed ?? 20;
    // Крестьяне на ферме обходят поле медленным шагом.
    const slowFactor = unit.task?.type === "gather" && unit.task.slow ? 0.5 : 1;
    const gain = Math.max(0, Math.round((factor * speed * slowFactor) / 20));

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

      if (canStand(world, unit.x + stepX, unit.y + stepY, unit)) {
        unit.x += stepX;
        unit.y += stepY;
        unit.moveCharge -= 100;
        continue;
      }

      if (stepX !== 0 && canStand(world, unit.x + stepX, unit.y, unit)) {
        unit.x += stepX;
        unit.moveCharge -= 100;
        continue;
      }

      if (stepY !== 0 && canStand(world, unit.x, unit.y + stepY, unit)) {
        unit.y += stepY;
        unit.moveCharge -= 100;
        continue;
      }

      // Клетка проходима, но занята юнитами: ждём, путь не сбрасываем.
      const nextX = Math.floor((unit.x + stepX) / SUB);
      const nextY = Math.floor((unit.y + stepY) / SUB);
      if (isTileWalkable(world, nextX, nextY)) {
        unit.moveCharge = 0;
        break;
      }

      // Препятствие (новое здание/рельеф): путь недействителен — перестраиваем.
      const finalPoint = unit.path[unit.path.length - 1];
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      if (unit.task?.type === "build") {
        unit.task.phase = "toBuild";
      } else if (!unit.task?.type && finalPoint) {
        const tx = Math.floor(finalPoint.x / SUB);
        const ty = Math.floor(finalPoint.y / SUB);
        if (!moveUnitTo(world, unit, tx, ty)) {
          const goal = findNearestWalkable(
            world.map.width,
            world.map.height,
            (x, y) => isTileWalkable(world, x, y),
            tx,
            ty,
            10
          );
          if (goal) moveUnitTo(world, unit, goal.x, goal.y);
        }
      }
      break;
    }

    if (unit.pathIndex >= unit.path.length) {
      unit.path = [];
      unit.pathIndex = 0;
      unit.moveCharge = 0;
      unit.stuckTicks = 0;
      unit.pathNoProgressTicks = 0;
      continue;
    }

    // Защита от застревания и кружения у зданий/углов: если юнит не
    // продвигается к текущей точке маршрута, выравниваем его по центру
    // клетки и перестраиваем путь (задача сама запросит новый маршрут).
    const waypoint = unit.path[unit.pathIndex] || null;
    let progressed = unit.x !== startX || unit.y !== startY;
    if (progressed && waypoint && startWaypoint === waypoint) {
      const distance =
        Math.abs(waypoint.x - unit.x) + Math.abs(waypoint.y - unit.y);
      progressed = distance < startDistance || unit.pathIndex > startIndex;
    }
    if (progressed) {
      unit.stuckTicks = 0;
      unit.pathNoProgressTicks = 0;
      continue;
    }
    unit.stuckTicks = (unit.stuckTicks || 0) + 1;
    unit.pathNoProgressTicks = (unit.pathNoProgressTicks || 0) + 1;
    if (unit.stuckTicks < 8 && unit.pathNoProgressTicks < 14) continue;

    unit.stuckTicks = 0;
    unit.pathNoProgressTicks = 0;
    const stalledTile = unitTile(unit);
    const centerX = stalledTile.x * SUB + SUB / 2;
    const centerY = stalledTile.y * SUB + SUB / 2;
    if (canStand(world, centerX, centerY, unit)) {
      unit.x = centerX;
      unit.y = centerY;
    }
    const finalPoint = unit.path[unit.path.length - 1];
    unit.path = [];
    unit.pathIndex = 0;
    unit.moveCharge = 0;
    if (unit.task?.type === "build") {
      unit.task.phase = "toBuild";
    } else if (unit.task?.type === "gather" || unit.task?.type === "attack") {
      // tickGatherTask / tickCombat перестроят маршрут в этом же тике.
    } else if (finalPoint) {
      const tx = Math.floor(finalPoint.x / SUB);
      const ty = Math.floor(finalPoint.y / SUB);
      if (!moveUnitTo(world, unit, tx, ty)) {
        const goal = findNearestWalkable(
          world.map.width,
          world.map.height,
          (x, y) => isTileWalkable(world, x, y),
          tx,
          ty,
          10
        );
        if (goal) moveUnitTo(world, unit, goal.x, goal.y);
      }
    }
  }
}

function normalizeInfiniteResourceNodes(world) {
  for (const node of world.resourceNodes) {
    if (node.source !== "farm" && node.source !== "mine") continue;
    if (
      !node.infinite ||
      node.depleted ||
      node.amount !== INFINITE_AMOUNT ||
      node.maxAmount !== INFINITE_AMOUNT ||
      node.speedMultiplier !== 1.5
    ) {
      node.infinite = true;
      node.depleted = false;
      node.amount = INFINITE_AMOUNT;
      node.maxAmount = INFINITE_AMOUNT;
      node.speedMultiplier = 1.5;
    }
  }
}

export function tickWorld(world) {
  if (world.result) return;

  normalizeInfiniteResourceNodes(world);

  for (const player of world.players) {
    if ((player.marketCooldown || 0) > 0) player.marketCooldown -= 1;
  }
  tickMarket(world);

  moveUnits(world);
  tickUnitTasks(world);
  tickCombat(world);
  tickCombatResponse(world);
  tickDefendOrders(world);
  tickTowers(world);
  tickVillagerDefense(world);
  tickResumeOrders(world);
  tickConstruction(world);
  tickProduction(world);
  tickAutoAssist(world);
  tickResearch(world);
  tickAI(world);
  tickHelpers(world);
  if (world.mode === "raids") tickRaids(world);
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
    const defendSignature = unit.defendOrder
      ? `${unit.defendOrder.kind}:${
          unit.defendOrder.buildingId ??
          unit.defendOrder.targetId ??
          `${unit.defendOrder.x},${unit.defendOrder.y}`
        }`
      : "-";
    parts.push(
      `u${unit.id}:${unit.type}:${unit.owner}:${unit.team}:${unit.x}:${unit.y}:${unit.hp}:${unit.cooldown}:${unit.carry}:${unit.moveCharge}:${unit.manual ? 1 : 0}:${unit.task?.type || "-"}:${unit.task?.phase || "-"}:${unit.task?.targetId || "-"}:${defendSignature}`
    );
  }

  for (const building of world.buildings) {
    parts.push(
      `b${building.id}:${building.kind}:${building.owner}:${building.team}:${building.progress}:${building.hp}:${building.queue.length}`
    );
  }

  for (const player of world.players) {
    const techSignature = Object.keys(TECH_DEFS)
      .map((tech) => (player.techs?.[tech] ? 1 : 0))
      .join("");
    const market = player.market || {};
    const marketSignature = Object.keys(MARKET_PRICES)
      .map((resource) => market[resource] || 0)
      .join(",");
    parts.push(
      `p${player.id}:${player.team}:${player.color}:${player.resources.food}:${player.resources.wood}:${player.resources.gold}:${player.resources.stone}:${player.resources.iron}:${techSignature}:${player.research?.tech || "-"}:${player.research?.remaining || 0}:${
        Array.isArray(player.researchQueue) && player.researchQueue.length > 0
          ? player.researchQueue.join(",")
          : "-"
      }:${player.marketCooldown || 0}:${marketSignature}:${player.age || 0}`
    );
  }

  if (Array.isArray(world.ai)) {
    for (const ai of world.ai) {
      parts.push(
        `ai${ai.owner}:${ai.team}:${ai.difficulty}:${ai.attackTimer}:${ai.decisionTimer}:${ai.unitToggle}:${ai.truceUntil}:${ai.attacks || 0}`
      );
    }
  }

  if (world.mode === "raids" && world.raids) {
    const raids = world.raids;
    parts.push(
      `raids:${raids.wave}:${raids.nextWaveTick ?? "-"}:${raids.stats.raidersSpawned}:${raids.stats.raidersKilled}:${raids.stats.wavesCleared}:${raids.bonusEvents.length}`
    );
  }

  if (world.result) {
    parts.push(`result:${world.result.winner}:${world.result.reason}`);
  }

  parts.push(`effects:${world.effects.length}`);

  return checksumBytes(new TextEncoder().encode(parts.join("|")));
}
