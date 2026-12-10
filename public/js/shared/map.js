import { MAP_W, MAP_H, TERRAIN, TERRAIN_INFO } from "./constants.js";
import { createRng, randomInt } from "./rng.js";

function indexOf(width, x, y) {
  return y * width + x;
}

function defaultSpawns(width, height) {
  return [
    { x: 8, y: 8 },
    { x: width - 9, y: height - 9 }
  ];
}

// Демо-карта: несколько биомов, залежи ресурсов и стартовые площадки.
// options.spawns задаёт центры баз, options.maxPlayers — масштаб ресурсов.
export function createMap(width = MAP_W, height = MAP_H, seed = 1337, options = {}) {
  const rng = createRng(seed);
  const spawns = options.spawns || defaultSpawns(width, height);
  const maxPlayers = Math.max(2, options.maxPlayers || spawns.length || 2);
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

  // Стартовые площадки без леса и камней.
  function clearStart(cx, cy) {
    for (let y = Math.max(0, cy - 6); y <= Math.min(height - 1, cy + 6); y++) {
      for (let x = Math.max(0, cx - 6); x <= Math.min(width - 1, cx + 6); x++) {
        const i = indexOf(width, x, y);
        if (tiles[i] !== TERRAIN.WATER) tiles[i] = TERRAIN.GRASS;
      }
    }
  }

  for (const spawn of spawns) clearStart(spawn.x, spawn.y);

  // Небольшие пруды рядом с каждой базой: рыбу можно ловить с первых минут.
  function pond(cx, cy, radius) {
    const span = Math.ceil(radius) + 1;
    for (let y = Math.max(0, cy - span); y <= Math.min(height - 1, cy + span); y++) {
      for (let x = Math.max(0, cx - span); x <= Math.min(width - 1, cx + span); x++) {
        const wobble = Math.sin(x * 0.7 + cy) * 0.7 + Math.cos(y * 0.6 + cx) * 0.6;
        if (Math.hypot(x - cx, y - cy) + wobble < radius) {
          tiles[indexOf(width, x, y)] = TERRAIN.WATER;
        }
      }
    }
  }

  const centerX = (width - 1) / 2;
  const centerY = (height - 1) / 2;
  const ponds = [];

  for (const spawn of spawns) {
    let dx = centerX - spawn.x;
    let dy = centerY - spawn.y;
    const length = Math.hypot(dx, dy) || 1;
    dx /= length;
    dy /= length;
    const px = Math.max(4, Math.min(width - 5, Math.round(spawn.x + dx * 10)));
    const py = Math.max(4, Math.min(height - 5, Math.round(spawn.y + dy * 10)));
    pond(px, py, 2.8);
    ponds.push({ x: px, y: py });
  }

  function placeResource(type, count) {
    let placed = 0;
    let guard = 0;
    while (placed < count && guard < 3000) {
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

  // Ягодники и небольшой лес рядом с каждой базой — ранняя экономика.
  for (const spawn of spawns) {
    blob(spawn.x, Math.min(height - 3, spawn.y + 7), 3, TERRAIN.BERRY, 75);
    blob(Math.min(width - 3, spawn.x + 7), spawn.y, 2, TERRAIN.FOREST, 90);
  }
  blob(Math.floor(width / 2), Math.floor(height / 2), 2, TERRAIN.BERRY, 70);

  // Ценные месторождения 2×2: их немного, но на них можно ставить шахту.
  const richDeposits = [];

  function canPlaceRich(tx, ty) {
    for (let y = ty; y < ty + 2; y++) {
      for (let x = tx; x < tx + 2; x++) {
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) return false;
        const tile = tiles[indexOf(width, x, y)];
        if (tile !== TERRAIN.GRASS && tile !== TERRAIN.GRASS_DARK && tile !== TERRAIN.DIRT) {
          return false;
        }
      }
    }

    return spawns.every((spawn) => Math.hypot(tx + 1 - spawn.x, ty + 1 - spawn.y) > 12);
  }

  function placeRichDeposit(type, count) {
    const terrain =
      type === "gold" ? TERRAIN.GOLD : type === "iron" ? TERRAIN.IRON : TERRAIN.ROCK;

    let placed = 0;
    let guard = 0;
    while (placed < count && guard < 3000) {
      guard++;
      const tx = 2 + randomInt(rng, width - 4);
      const ty = 2 + randomInt(rng, height - 4);
      if (!canPlaceRich(tx, ty)) continue;

      for (let y = ty; y < ty + 2; y++) {
        for (let x = tx; x < tx + 2; x++) {
          tiles[indexOf(width, x, y)] = terrain;
        }
      }

      richDeposits.push({
        id: richDeposits.length + 1,
        type,
        tx,
        ty,
        w: 2,
        h: 2
      });
      placed++;
    }
  }

  const richScale = maxPlayers <= 2 ? 1 : maxPlayers <= 4 ? 1.5 : 2;
  placeRichDeposit("gold", Math.round(2 * richScale));
  placeRichDeposit("iron", Math.round(2 * richScale));
  placeRichDeposit("stone", Math.max(1, Math.round(richScale)));

  placeResource(TERRAIN.GOLD, 2 + maxPlayers);
  placeResource(TERRAIN.IRON, 3 + maxPlayers);

  // Рыбные места: вода у берега. Ловят с соседней суши.
  const fishSites = [];
  const fishRegions = ponds.map((site) => ({ cx: site.x, cy: site.y, radius: 7, limit: 5 }));
  fishRegions.push({ cx: Math.floor(lakeX), cy: Math.floor(lakeY), radius: 14, limit: 8 });

  for (const region of fishRegions) {
    let placed = 0;
    for (
      let y = Math.max(0, region.cy - region.radius);
      y <= Math.min(height - 1, region.cy + region.radius) && placed < region.limit;
      y++
    ) {
      for (
        let x = Math.max(0, region.cx - region.radius);
        x <= Math.min(width - 1, region.cx + region.radius) && placed < region.limit;
        x++
      ) {
        if (tiles[indexOf(width, x, y)] !== TERRAIN.WATER) continue;
        let shore = false;
        for (let dy = -1; dy <= 1 && !shore; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
            if (tiles[indexOf(width, nx, ny)] !== TERRAIN.WATER) {
              shore = true;
              break;
            }
          }
        }
        if (shore && rng() % 2 === 0) {
          fishSites.push({ x, y });
          placed++;
        }
      }
    }
  }

  return {
    width,
    height,
    seed,
    tiles,
    spawns,
    maxPlayers,
    ponds,
    richDeposits,
    fishSites
  };
}

export function isWalkable(map, x, y) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const info = TERRAIN_INFO[map.tiles[indexOf(map.width, x, y)]];
  return Boolean(info && info.walkable);
}
