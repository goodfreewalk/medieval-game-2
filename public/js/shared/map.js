import { MAP_W, MAP_H, TERRAIN, TERRAIN_INFO } from "./constants.js";
import { createRng, randomInt } from "./rng.js";

function indexOf(width, x, y) {
  return y * width + x;
}

// Демо-карта для M0: несколько биомов и залежи ресурсов.
// В дальнейшем генератор переедет на целочисленную математику,
// чтобы карта гарантированно совпадала на клиенте и сервере.
export function createMap(width = MAP_W, height = MAP_H, seed = 1337) {
  const rng = createRng(seed);
  const tiles = new Uint8Array(width * height).fill(TERRAIN.GRASS);

  // Вариация травы
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rng() % 5 === 0) {
        tiles[indexOf(width, x, y)] = TERRAIN.GRASS_DARK;
      }
    }
  }

  // Озеро с неровным краем
  const lakeX = width * 0.27;
  const lakeY = height * 0.7;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const wobble = Math.sin(x * 0.55) * 1.6 + Math.cos(y * 0.4) * 1.4;
      const distance = Math.hypot(x - lakeX, y - lakeY);
      if (distance + wobble < 7.5) {
        tiles[indexOf(width, x, y)] = TERRAIN.WATER;
      }
    }
  }

  function blob(cx, cy, radius, type, chance = 100) {
    for (let y = Math.max(0, cy - radius); y <= Math.min(height - 1, cy + radius); y++) {
      for (let x = Math.max(0, cx - radius); x <= Math.min(width - 1, cx + radius); x++) {
        const distance = Math.hypot(x - cx, y - cy);
        if (distance > radius || rng() % 100 >= chance) continue;
        const i = indexOf(width, x, y);
        if (tiles[i] === TERRAIN.WATER || tiles[i] === TERRAIN.GOLD || tiles[i] === TERRAIN.IRON) {
          continue;
        }
        tiles[i] = type;
      }
    }
  }

  for (let i = 0; i < 14; i++) {
    blob(randomInt(rng, width), randomInt(rng, height), 2 + randomInt(rng, 4), TERRAIN.FOREST);
  }
  for (let i = 0; i < 9; i++) {
    blob(randomInt(rng, width), randomInt(rng, height), 1 + randomInt(rng, 3), TERRAIN.DIRT, 80);
  }
  for (let i = 0; i < 6; i++) {
    blob(randomInt(rng, width), randomInt(rng, height), 1 + randomInt(rng, 2), TERRAIN.ROCK);
  }

  // Стартовые площадки без леса и камней
  function clearStart(cx, cy) {
    for (let y = Math.max(0, cy - 5); y <= Math.min(height - 1, cy + 5); y++) {
      for (let x = Math.max(0, cx - 5); x <= Math.min(width - 1, cx + 5); x++) {
        const i = indexOf(width, x, y);
        if (tiles[i] !== TERRAIN.WATER) tiles[i] = TERRAIN.GRASS;
      }
    }
  }
  clearStart(8, 8);
  clearStart(width - 9, height - 9);

  function placeResource(type, count) {
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < 2000) {
      guard++;
      const x = randomInt(rng, width);
      const y = randomInt(rng, height);
      const i = indexOf(width, x, y);
      if (tiles[i] !== TERRAIN.GRASS && tiles[i] !== TERRAIN.GRASS_DARK && tiles[i] !== TERRAIN.DIRT) {
        continue;
      }
      tiles[i] = type;
      placed++;
    }
  }

  // Ягодники рядом со стартовыми площадками — источник еды в раннем матче
  blob(8, 15, 3, TERRAIN.BERRY, 75);
  blob(width - 9, height - 15, 3, TERRAIN.BERRY, 75);
  blob(Math.floor(width / 2), Math.floor(height / 2), 2, TERRAIN.BERRY, 70);

  placeResource(TERRAIN.GOLD, 4);
  placeResource(TERRAIN.IRON, 5);

  return { width, height, seed, tiles };
}

export function isWalkable(map, x, y) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const info = TERRAIN_INFO[map.tiles[indexOf(map.width, x, y)]];
  return Boolean(info && info.walkable);
}
