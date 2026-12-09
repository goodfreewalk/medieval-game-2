// Базовые размеры и типы мира.
// Модуль общий для клиента и сервера: без DOM и Node-специфичных API.
export const TILE_W = 64;
export const TILE_H = 32;
export const MAP_W = 64;
export const MAP_H = 64;

export const TERRAIN = Object.freeze({
  GRASS: 0,
  GRASS_DARK: 1,
  DIRT: 2,
  WATER: 3,
  FOREST: 4,
  ROCK: 5,
  GOLD: 6,
  IRON: 7,
  BERRY: 8
});

export const TERRAIN_INFO = Object.freeze({
  [TERRAIN.GRASS]: { name: "Трава", color: "#6f9b4a", walkable: true, speed: 100 },
  [TERRAIN.GRASS_DARK]: { name: "Тёмная трава", color: "#5d8640", walkable: true, speed: 100 },
  [TERRAIN.DIRT]: { name: "Земля", color: "#8a7248", walkable: true, speed: 100 },
  [TERRAIN.WATER]: { name: "Вода", color: "#3d6f86", walkable: false, speed: 0 },
  [TERRAIN.FOREST]: { name: "Лес", color: "#4b7440", walkable: true, speed: 50 },
  [TERRAIN.ROCK]: { name: "Камни", color: "#7d7b72", walkable: true, speed: 90 },
  [TERRAIN.GOLD]: { name: "Золото", color: "#b99a3f", walkable: true, speed: 100 },
  [TERRAIN.IRON]: { name: "Железо", color: "#6f7780", walkable: true, speed: 100 },
  [TERRAIN.BERRY]: { name: "Ягоды", color: "#5f8f4a", walkable: true, speed: 75 }
});
