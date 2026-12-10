import { createMap } from "./map.js";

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
    maxPlayers: preset.maxPlayers
  });
  return {
    ...map,
    id: preset.id,
    name: preset.name,
    maxPlayers: preset.maxPlayers
  };
}
