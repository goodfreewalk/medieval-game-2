import { createMap } from "./map.js";
import { TERRAIN } from "./constants.js";

// Генерация «Приграничья»: обычные 4 старта по углам плюс подготовленный центр
// для «Набегов» (соло — одна база, кооп — две симметричные базы).
const FRONTIER_CAMPS = [
  { x: 40, y: 40 },
  { x: 30, y: 40 },
  { x: 50, y: 40 }
];

const FRONTIER_GENERATION = {
  camps: FRONTIER_CAMPS,
  clearAreas: [
    { x: 35, y: 1, w: 10, h: 5 },
    { x: 35, y: 74, w: 10, h: 5 },
    { x: 1, y: 35, w: 5, h: 10 },
    { x: 74, y: 35, w: 5, h: 10 }
  ],
  campPonds: [
    { x: 26, y: 23, radius: 2.8 },
    { x: 54, y: 23, radius: 2.8 }
  ],
  campBlobs: [
    // Ягодники южнее центральных баз.
    { x: 30, y: 52, radius: 2, type: TERRAIN.BERRY, chance: 90 },
    { x: 40, y: 52, radius: 2, type: TERRAIN.BERRY, chance: 90 },
    { x: 50, y: 52, radius: 2, type: TERRAIN.BERRY, chance: 90 },
    // Лес севернее центральных баз.
    { x: 35, y: 30, radius: 2, type: TERRAIN.FOREST, chance: 100 },
    { x: 45, y: 30, radius: 2, type: TERRAIN.FOREST, chance: 100 },
    // Лес по бокам от центра.
    { x: 19, y: 40, radius: 2, type: TERRAIN.FOREST, chance: 100 },
    { x: 61, y: 40, radius: 2, type: TERRAIN.FOREST, chance: 100 }
  ]
};

// Наборы карт для лобби. maxPlayers задаёт число мест, spawns — стартовые
// площадки. На большой карте можно играть меньшим числом, закрывая места.
export const MAP_PRESETS = Object.freeze([
  {
    id: "duel",
    name: "Перевал",
    width: 64,
    height: 64,
    seed: 20261208,
    maxPlayers: 2,
    spawns: [
      { x: 8, y: 8 },
      { x: 55, y: 55 }
    ]
  },
  {
    id: "quad",
    name: "Четыре замка",
    width: 80,
    height: 80,
    seed: 20261209,
    maxPlayers: 4,
    spawns: [
      { x: 10, y: 10 },
      { x: 69, y: 10 },
      { x: 10, y: 69 },
      { x: 69, y: 69 }
    ]
  },
  {
    id: "frontier",
    name: "Приграничье",
    width: 80,
    height: 80,
    seed: 20261222,
    maxPlayers: 4,
    spawns: [
      { x: 10, y: 10 },
      { x: 69, y: 10 },
      { x: 10, y: 69 },
      { x: 69, y: 69 }
    ],
    // Стартовые площадки режима «Набеги» в центре карты.
    raid: {
      solo: { x: 40, y: 40 },
      coop: [
        { x: 30, y: 40 },
        { x: 50, y: 40 }
      ]
    },
    generation: FRONTIER_GENERATION
  },
  {
    id: "hex",
    name: "Шесть корон",
    width: 96,
    height: 96,
    seed: 20261210,
    maxPlayers: 6,
    spawns: [
      { x: 12, y: 12 },
      { x: 83, y: 12 },
      { x: 12, y: 83 },
      { x: 83, y: 83 },
      { x: 48, y: 10 },
      { x: 48, y: 85 }
    ]
  }
]);

export const DEFAULT_MAP_ID = "duel";

export function getMapPreset(id) {
  return MAP_PRESETS.find((preset) => preset.id === id) || MAP_PRESETS[0];
}

export function createPresetMap(id) {
  const preset = getMapPreset(id);
  const map = createMap(preset.width, preset.height, preset.seed, {
    spawns: preset.spawns,
    maxPlayers: preset.maxPlayers,
    ...(preset.generation || {})
  });
  return {
    ...map,
    id: preset.id,
    name: preset.name,
    maxPlayers: preset.maxPlayers,
    ...(preset.raid ? { raid: preset.raid } : {})
  };
}
