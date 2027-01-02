import { TILE_W, TILE_H, TERRAIN, playerColorValue } from "./shared/constants.js";
import { getUnitWork } from "./shared/world.js";
import { tileToProjected } from "./shared/iso.js";
import {
  SUB,
  UNIT_DEFS,
  BUILDING_DEFS,
  BUILD_PROGRESS_MAX,
  RAID_WAVE_PLAN,
  RAID_WARNING_TICKS,
  canTeamSeeUnit,
  isUnitInForest,
  towerSpacingRadius
} from "./shared/world.js";
import { getArt, getArtBox, getMask, requestArt, requestMask } from "./art.js";
import { GLSceneRenderer } from "./gl-scene.js";
import { ShapeBatch, colorToRgb } from "./shape-batch.js";

const TILE_COLORS = {
  [TERRAIN.GRASS]: ["#6f9b4a", "#74a04e", "#6a9446", "#78a552"],
  [TERRAIN.GRASS_DARK]: ["#5d8640", "#628b44", "#587f3c"],
  [TERRAIN.DIRT]: ["#8a7248", "#90794e", "#846d44"],
  [TERRAIN.WATER]: ["#3d6f86", "#41768e", "#396a80"],
  [TERRAIN.FOREST]: ["#4b7440", "#507a44", "#476d3c"],
  [TERRAIN.ROCK]: ["#7d7b72", "#848278", "#76746b"],
  [TERRAIN.GOLD]: ["#8a7248", "#90794e"],
  [TERRAIN.IRON]: ["#777d75", "#7f857d"],
  [TERRAIN.BERRY]: ["#5f8f4a", "#588547", "#669550"]
};

// Какая текстура лежит под каждым типом местности.
// Лес, камни и руды рисуются поверх обычной земли спрайтами-ресурсами.
// Деревья, за которыми стоят свои юниты, остаются хорошо видимыми,
// но не скрывают юнита полностью.
const OCCLUDING_TREE_ALPHA = 0.6;

const TILE_ART = {
  [TERRAIN.GRASS]: "terrain/grass",
  [TERRAIN.GRASS_DARK]: "terrain/grassDark",
  [TERRAIN.DIRT]: "terrain/dirt",
  [TERRAIN.WATER]: "terrain/water",
  [TERRAIN.FOREST]: "terrain/grass",
  [TERRAIN.ROCK]: "terrain/dirt",
  [TERRAIN.GOLD]: "terrain/dirt",
  [TERRAIN.IRON]: "terrain/dirt",
  [TERRAIN.BERRY]: "terrain/grass"
};

// Последнее направление и позиция юнита для 8-ракурсных листов анимации.
const unitFacing = new Map();
const unitPrevPos = new Map();

// Кэши перекрашенных спрайтов и заранее уменьшенных спрайтов сцены.
// Разрешение кэша привязано к экранному масштабу (DPR×зум): в натуральном
// размере листа одна анимация занимает 48–67 МБ, не влезает в кэш и каждый
// кадр перекрашивается заново через getImageData. Бакеты масштаба дают
// 1:1 с device-пикселями на текущем зуме и в разы меньше работы.
const TINT_BUCKETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 3.5, 4, 5, 6];
let tintBucket = 1;

function makeCanvasCache(limit) {
  return { map: new Map(), bytes: 0, limit };
}
const unitTintCache = makeCanvasCache(24 * 1024 * 1024);
// Дома перекрашиваются один раз и не вытесняются кадрами юнитов.
const buildingTintCache = makeCanvasCache(16 * 1024 * 1024);
const scaledSpriteCache = makeCanvasCache(24 * 1024 * 1024);

// Статистика одного кадра для диагностики (?perf=1).
const renderStats = {
  bucket: 1,
  pixelScale: 1,
  terrainMs: 0,
  buildMs: 0,
  sortMs: 0,
  sceneMs: 0,
  overlayMs: 0,
  vignetteMs: 0,
  visible: 0,
  visibleUnits: 0,
  visibleBuildings: 0,
  visibleTrees: 0,
  visibleResources: 0,
  totalResources: 0,
  totalBuildings: 0,
  totalUnits: 0,
  tintMisses: 0,
  tintMs: 0,
  scaledMisses: 0,
  scaledMs: 0,
  unitCacheEntries: 0,
  unitCacheBytes: 0,
  buildingCacheEntries: 0,
  buildingCacheBytes: 0,
  scaledCacheEntries: 0,
  scaledCacheBytes: 0,
  glActive: 0,
  glUploads: 0,
  glUploadMs: 0,
  glUploadMB: 0,
  glTexMs: 0,
  glMipMs: 0,
  glUploadKey: "",
  glPendingUploads: 0,
  glEvictions: 0,
  glDrawCalls: 0,
  glTextureMB: 0
};

export function getRenderStats() {
  return renderStats;
}

function cacheSet(cache, key, canvas) {
  const bytes = canvas.width * canvas.height * 4;
  const old = cache.map.get(key);
  if (old) {
    cache.bytes -= old.width * old.height * 4;
    cache.map.delete(key);
  }
  cache.map.set(key, canvas);
  cache.bytes += bytes;
  while (cache.bytes > cache.limit && cache.map.size > 1) {
    const oldestKey = cache.map.keys().next().value;
    const oldest = cache.map.get(oldestKey);
    cache.bytes -= oldest.width * oldest.height * 4;
    cache.map.delete(oldestKey);
  }
}

function setRenderPixelScale(pixelScale) {
  let bucket = TINT_BUCKETS[TINT_BUCKETS.length - 1];
  for (const value of TINT_BUCKETS) {
    if (pixelScale <= value + 1e-6) {
      bucket = value;
      break;
    }
  }
  // Кэши не чистим при смене бакета: ключи уже содержат бакет, старые
  // записи вытеснятся LRU. Так зум/пинч не вызывает лавину промахов.
  tintBucket = bucket;
}

// Спрайт по ширине или высоте: рамка непрозрачной части берётся из meta.json.
function spriteLayoutByWidth(key, width) {
  const img = getArt(key);
  const box = getArtBox(key);
  if (!img || !box) return null;
  return { key, img, box, w: width, h: width * (box.ch / box.cw) };
}

function spriteLayoutByHeight(key, height) {
  const img = getArt(key);
  const box = getArtBox(key);
  if (!img || !box) return null;
  return { key, img, box, w: height * (box.cw / box.ch), h: height };
}

function drawSprite(ctx, layout, anchorX, anchorY) {
  if (!layout) return false;
  const { img, box } = layout;
  ctx.imageSmoothingQuality = "low";
  ctx.drawImage(
    img,
    box.x,
    box.y,
    box.cw,
    box.ch,
    anchorX - layout.w / 2,
    anchorY - layout.h,
    layout.w,
    layout.h
  );
  return true;
}

// Заранее уменьшенный спрайт сцены (деревья, ресурсы): масштабируем исходник
// один раз в разрешении под экран, а в кадре рисуем готовый canvas.
function scaledSpriteLayout(key, height) {
  const art = spriteLayoutByHeight(key, height);
  if (!art) return null;
  const { img, box, w, h } = art;
  const cacheKey = `${key}|${Math.round(h * 2) / 2}|${tintBucket}`;
  let canvas = scaledSpriteCache.map.get(cacheKey);
  if (!canvas) {
    const missStart = performance.now();
    const srcW = Math.max(1, Math.round(box.cw));
    const srcH = Math.max(1, Math.round(box.ch));
    const cw = Math.max(1, Math.min(srcW, Math.ceil(w * tintBucket)));
    const ch = Math.max(1, Math.min(srcH, Math.ceil(h * tintBucket)));
    canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const cx = canvas.getContext("2d");
    cx.imageSmoothingEnabled = true;
    cx.imageSmoothingQuality = "high";
    cx.drawImage(img, box.x, box.y, box.cw, box.ch, 0, 0, cw, ch);
    cacheSet(scaledSpriteCache, cacheKey, canvas);
    renderStats.scaledMisses += 1;
    renderStats.scaledMs += performance.now() - missStart;
  }
  return { key, canvas, box, w, h };
}

function drawScaledSprite(ctx, layout, anchorX, anchorY) {
  if (!layout) return false;
  ctx.imageSmoothingQuality = "low";
  ctx.drawImage(
    layout.canvas,
    anchorX - layout.w / 2,
    anchorY - layout.h,
    layout.w,
    layout.h
  );
  return true;
}

function drawGroundShadow(ctx, x, y, rx, ry, alpha = 0.22) {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = "#000";
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function ownerColor(world, owner) {
  const player = world.players.find((item) => item.id === owner);
  return playerColorValue(player?.color);
}

// Проверяет, относится ли пиксель одежды к перекрашиваемой области юнита.
function unitClothPixel(unitType, hue, sat, val) {
  if (unitType === "archer" || unitType === "militia" || unitType === "lightCavalry" || unitType === "horseArcher") {
    return hue > 70 && hue < 190 && sat > 0.12 && val > 0.08;
  }
  if (unitType === "swordsman" || unitType === "knight") {
    return hue > 185 && hue < 265 && sat > 0.30 && val > 0.25;
  }
  if (unitType === "villager") {
    return hue > 10 && hue < 48 && sat > 0.24 && sat < 0.68 && val > 0.18 && val < 0.60;
  }
  return false;
}

// Перекраска фрагмента спрайта в цвет игрока (как командные цвета в AoE).
// Цвет одежды/акцентов накладывается через заранее подготовленную маску
// (grayscale-светотень + альфа области перекраски) и canvas-композитинг:
// никаких getImageData/putImageData в кадре — на телефоне они стоили 30–60 мс
// на каждый новый кадр/направление и были главной причиной подвисаний.
const tintOverlayCanvas = document.createElement("canvas");
const tintOverlayCtx = tintOverlayCanvas.getContext("2d");

function applyMaskTint(cx, mask, color, box, sx, sy, sw, sh, cw, ch) {
  let msx = sx;
  let msy = sy;
  let msw = sw;
  let msh = sh;
  if (box?.frameW > 0 && box.maskFrameW) {
    const frameIndex = Math.round(sx / box.frameW);
    const rowIndex = Math.round(sy / box.frameH);
    msx = frameIndex * box.maskFrameW;
    msy = rowIndex * box.maskFrameH;
    msw = box.maskFrameW;
    msh = box.maskFrameH;
  }
  if (tintOverlayCanvas.width !== cw || tintOverlayCanvas.height !== ch) {
    tintOverlayCanvas.width = cw;
    tintOverlayCanvas.height = ch;
  }
  const ox = tintOverlayCtx;
  ox.globalCompositeOperation = "source-over";
  ox.globalAlpha = 1;
  ox.clearRect(0, 0, cw, ch);
  ox.fillStyle = color;
  ox.fillRect(0, 0, cw, ch);
  // Маска: RGB — светотень (0..255), альфа — где перекрашивать.
  ox.globalCompositeOperation = "multiply";
  ox.imageSmoothingEnabled = true;
  ox.imageSmoothingQuality = "low";
  ox.drawImage(mask, msx, msy, msw, msh, 0, 0, cw, ch);
  ox.globalCompositeOperation = "destination-in";
  ox.drawImage(mask, msx, msy, msw, msh, 0, 0, cw, ch);
  ox.globalCompositeOperation = "source-over";
  // source-atop сохраняет исходную альфу спрайта (включая сглаженные края).
  cx.globalCompositeOperation = "source-atop";
  cx.drawImage(tintOverlayCanvas, 0, 0);
  cx.globalCompositeOperation = "source-over";
}

function tintedCanvas(key, color, sx, sy, sw, sh, dw, dh, strength, selective = false) {
  const img = getArt(key);
  if (!img) return null;
  const cache = key.startsWith("building/") ? buildingTintCache : unitTintCache;
  const srcW = Math.max(1, Math.round(sw));
  const srcH = Math.max(1, Math.round(sh));
  const cw = Math.max(1, Math.min(srcW, Math.ceil(dw * tintBucket)));
  const ch = Math.max(1, Math.min(srcH, Math.ceil(dh * tintBucket)));
  const cacheKey = `${key}|${color}|${sx},${sy},${sw},${sh}|${tintBucket}|${strength}|${selective}`;
  const cached = cache.map.get(cacheKey);
  if (cached) return cached;
  const mask = getMask(key);
  if (!mask) {
    requestMask(key);
    return null;
  }
  const missStart = performance.now();
  const canvas = document.createElement("canvas");
  canvas.width = cw;
  canvas.height = ch;
  const cx = canvas.getContext("2d");
  cx.imageSmoothingEnabled = true;
  cx.imageSmoothingQuality = "high";
  cx.drawImage(img, sx, sy, sw, sh, 0, 0, cw, ch);
  if (selective) {
    applyMaskTint(cx, mask, color, getArtBox(key), sx, sy, sw, sh, cw, ch);
  }
  cacheSet(cache, cacheKey, canvas);
  renderStats.tintMisses += 1;
  renderStats.tintMs += performance.now() - missStart;
  return canvas;
}

function drawTintedSprite(ctx, layout, anchorX, anchorY, color, strength = 0.38, selective = false) {
  if (!layout) return false;
  const { box, w, h } = layout;
  const key = layout.key;
  const canvas = tintedCanvas(
    key,
    color,
    Math.round(box.x),
    Math.round(box.y),
    Math.round(box.cw),
    Math.round(box.ch),
    w,
    h,
    strength,
    selective
  );
  if (!canvas) return drawSprite(ctx, layout, anchorX, anchorY);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, anchorX - w / 2, anchorY - h, w, h);
  return true;
}

// Рисует кадр листа анимации, подкрашивая его цветом владельца.
function drawTintedFrame(
  ctx,
  key,
  color,
  sx,
  sy,
  sw,
  sh,
  dx,
  dy,
  dw,
  dh,
  strength = 0.4,
  selective = false
) {
  const canvas = tintedCanvas(key, color, sx, sy, sw, sh, dw, dh, strength, selective);
  if (canvas) {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, dx, dy, dw, dh);
    return true;
  }
  const sheet = getArt(key);
  if (!sheet) return false;
  ctx.drawImage(sheet, sx, sy, sw, sh, dx, dy, dw, dh);
  return true;
}

function hash2(x, y) {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function shade(hex, amount) {
  const value = parseInt(hex.slice(1), 16);
  const r = Math.round(Math.min(255, Math.max(0, ((value >> 16) & 255) + amount * 255)));
  const g = Math.round(Math.min(255, Math.max(0, ((value >> 8) & 255) + amount * 255)));
  const b = Math.round(Math.min(255, Math.max(0, (value & 255) + amount * 255)));
  return `rgb(${r}, ${g}, ${b})`;
}

function diamondPath(ctx, x, y) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + TILE_W / 2, y + TILE_H / 2);
  ctx.lineTo(x, y + TILE_H);
  ctx.lineTo(x - TILE_W / 2, y + TILE_H / 2);
  ctx.closePath();
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function drawArtTile(ctx, x, y, img, noise) {
  // Текстура квадратная, а тайл — ромб 2:1. Кладём её в габарит ромба,
  // соседние тайлы отражаем, чтобы рисунок не повторялся.
  const centerY = y + TILE_H / 2;
  const flipX = noise >= 0.5;
  const flipY = noise < 0.5;

  ctx.save();
  diamondPath(ctx, x, y);
  ctx.clip();
  ctx.translate(x, centerY);
  ctx.scale(flipX ? -1 : 1, flipY ? -1 : 1);
  ctx.drawImage(img, -TILE_W / 2, -TILE_H / 2, TILE_W, TILE_H);
  ctx.restore();
}

function drawTile(ctx, x, y, tile, noise) {
  const art = getArt(TILE_ART[tile]);
  if (art) {
    drawArtTile(ctx, x, y, art, noise);
    return;
  }

  const colors = TILE_COLORS[tile] || ["#000000"];
  const fill = colors[Math.floor(noise * colors.length)];
  diamondPath(ctx, x, y);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = fill;
  ctx.lineWidth = 1;
  ctx.stroke();

  const centerX = x;
  const centerY = y + TILE_H / 2;

  if (tile === TERRAIN.WATER) {
    ctx.strokeStyle = "rgba(214, 238, 246, 0.22)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(centerX - 14, centerY + 2);
    ctx.quadraticCurveTo(centerX - 6, centerY - 2, centerX + 2, centerY + 2);
    ctx.quadraticCurveTo(centerX + 8, centerY + 5, centerX + 14, centerY + 1);
    ctx.stroke();
  }

  if (tile === TERRAIN.GOLD) {
    ctx.fillStyle = "#e2bd49";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(centerX - 8 + i * 7, centerY + 2 + (i % 2) * 3, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (tile === TERRAIN.IRON) {
    ctx.fillStyle = "#aeb5bb";
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(centerX - 10 + i * 7, centerY - 1 + (i % 2) * 3, 6, 3);
    }
  }

  if (tile === TERRAIN.ROCK) {
    ctx.fillStyle = "rgba(50, 52, 48, 0.25)";
    ctx.beginPath();
    ctx.ellipse(centerX, centerY + 2, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function mapOutlinePath(ctx, map, offsetX) {
  const corners = [
    tileToProjected(0, 0),
    tileToProjected(map.width, 0),
    tileToProjected(map.width, map.height),
    tileToProjected(0, map.height)
  ];
  ctx.beginPath();
  ctx.moveTo(corners[0].x + offsetX, corners[0].y);
  for (let i = 1; i < corners.length; i++) {
    ctx.lineTo(corners[i].x + offsetX, corners[i].y);
  }
  ctx.closePath();
}

// Текстуры уже бесшовные и периодичные: повторяем напрямую, без зеркал,
// чтобы направленные кустики тёмной травы не переворачивались вверх ногами.
const seamlessSources = new WeakMap();
function seamlessSource(img) {
  let canvas = seamlessSources.get(img);
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  canvas.getContext("2d").drawImage(img, 0, 0);
  seamlessSources.set(img, canvas);
  return canvas;
}

// Паттерны terrain кэшируются на контекст: при точечном патче клетки
// пересоздавать их каждый раз не нужно.
const terrainPatterns = new WeakMap();
function terrainPattern(ctx, key, img) {
  let patterns = terrainPatterns.get(ctx);
  if (!patterns) {
    patterns = new Map();
    terrainPatterns.set(ctx, patterns);
  }
  if (patterns.has(key)) return patterns.get(key);
  const pattern = ctx.createPattern(seamlessSource(img), "repeat");
  patterns.set(key, pattern);
  return pattern;
}

const TERRAIN_LAYER_SCALE = 1 / 8;
const TERRAIN_LAYERS = [
  {
    key: "terrain/grassDark",
    color: TILE_COLORS[TERRAIN.GRASS_DARK][0],
    match: (tile) => tile === TERRAIN.GRASS_DARK
  },
  {
    key: "terrain/dirt",
    color: TILE_COLORS[TERRAIN.DIRT][0],
    match: (tile) =>
      tile === TERRAIN.DIRT ||
      tile === TERRAIN.ROCK ||
      tile === TERRAIN.GOLD ||
      tile === TERRAIN.IRON
  },
  {
    key: "terrain/water",
    color: TILE_COLORS[TERRAIN.WATER][0],
    match: (tile) => tile === TERRAIN.WATER
  }
];

// Маска слоя местности в уменьшенном разрешении; при растяжении даёт мягкие края.
function buildTerrainMask(map, width, height, offsetX, match, scale) {
  const mw = Math.max(1, Math.ceil(width * scale));
  const mh = Math.max(1, Math.ceil(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = mw;
  canvas.height = mh;
  const ctx = canvas.getContext("2d");
  const halfW = (TILE_W * scale) / 2;
  const halfH = (TILE_H * scale) / 2;
  const ox = offsetX * scale;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const tile = map.tiles[y * map.width + x];
      if (!match(tile)) continue;
      const point = tileToProjected(x, y);
      const px = point.x * scale + ox;
      const py = point.y * scale;
      ctx.moveTo(px - halfW, py + halfH);
      ctx.lineTo(px, py);
      ctx.lineTo(px + halfW, py + halfH);
      ctx.lineTo(px, py + halfH * 2);
      ctx.closePath();
    }
  }
  ctx.fill();
  return canvas;
}

function bakeTerrain(map) {
  const offsetX = (map.height * TILE_W) / 2;
  const width = ((map.width + map.height) * TILE_W) / 2;
  const height = ((map.width + map.height) * TILE_H) / 2;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  const grassImg = getArt("terrain/grass");
  if (!grassImg) {
    // Процедурный запасной вариант, если текстуры ещё не загрузились.
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const point = tileToProjected(x, y);
        const tile = map.tiles[y * map.width + x];
        drawTile(ctx, point.x + offsetX, point.y, tile, hash2(x, y));
      }
    }
    return { canvas, offsetX, width, height, masks: [] };
  }

  ctx.save();
  mapOutlinePath(ctx, map, offsetX);
  ctx.clip();

  // Трава — сплошной бесшовный фон на всю карту.
  const grassPattern = terrainPattern(ctx, "terrain/grass", grassImg);
  ctx.fillStyle = grassPattern || TILE_COLORS[TERRAIN.GRASS][0];
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // Проблема видимых ромбов решена слоями: регионы земель рисуются
  // сплошной текстурой через смягчённую маску, без швов по клеткам.
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const sctx = scratch.getContext("2d");
  const masks = [];

  for (const layer of TERRAIN_LAYERS) {
    const img = getArt(layer.key);
    if (!img) continue;
    const mask = buildTerrainMask(
      map,
      width,
      height,
      offsetX,
      layer.match,
      TERRAIN_LAYER_SCALE
    );
    masks.push({ key: layer.key, color: layer.color, match: layer.match, mask });
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = "source-over";
    sctx.clearRect(0, 0, width, height);
    const pattern = terrainPattern(sctx, layer.key, img);
    sctx.fillStyle = pattern || layer.color;
    sctx.fillRect(0, 0, width, height);
    sctx.globalCompositeOperation = "destination-in";
    sctx.imageSmoothingEnabled = true;
    sctx.drawImage(mask, 0, 0, width, height);
    sctx.globalCompositeOperation = "source-over";

    ctx.save();
    mapOutlinePath(ctx, map, offsetX);
    ctx.clip();
    ctx.drawImage(scratch, 0, 0);
    ctx.restore();
  }

  return { canvas, offsetX, width, height, masks };
}

// Перерисовать область маски слоя вокруг изменившейся клетки. Маска маленькая
// (1/8 разрешения), поэтому это дёшево и не трогает остальную карту.
function updateTerrainMaskTile(layer, map, tx, ty, offsetX) {
  const mask = layer.mask;
  const mctx = mask.getContext("2d");
  const scale = TERRAIN_LAYER_SCALE;
  const point = tileToProjected(tx, ty);
  const halfW = (TILE_W * scale) / 2;
  const halfH = (TILE_H * scale) / 2;
  const ox = offsetX * scale;
  const mx = point.x * scale + ox;
  const my = point.y * scale;
  const clearX = Math.floor(mx - halfW - 2);
  const clearY = Math.floor(my - 2);
  const clearW = Math.ceil(halfW * 2 + 4);
  const clearH = Math.ceil(halfH * 2 + 4);
  mctx.clearRect(clearX, clearY, clearW, clearH);
  // Перерисовываем только очищенный прямоугольник: иначе края соседних
  // тайлов, уже нарисованные в маске, наложатся второй раз.
  mctx.save();
  mctx.beginPath();
  mctx.rect(clearX, clearY, clearW, clearH);
  mctx.clip();
  mctx.fillStyle = "#fff";
  mctx.beginPath();
  for (let y = Math.max(0, ty - 2); y <= Math.min(map.height - 1, ty + 2); y++) {
    for (let x = Math.max(0, tx - 2); x <= Math.min(map.width - 1, tx + 2); x++) {
      const tile = map.tiles[y * map.width + x];
      if (!layer.match(tile)) continue;
      const projected = tileToProjected(x, y);
      const px = projected.x * scale + ox;
      const py = projected.y * scale;
      mctx.moveTo(px - halfW, py + halfH);
      mctx.lineTo(px, py);
      mctx.lineTo(px + halfW, py + halfH);
      mctx.lineTo(px, py + halfH * 2);
      mctx.closePath();
    }
  }
  mctx.fill();
  mctx.restore();
}

// Точечная перерисовка terrain вокруг клетки: фон травы + слои через маски,
// как в bakeTerrain, но только для небольшого прямоугольника (кратного 8 px,
// чтобы фаза масштабирования масок совпадала с полной сборкой).
function redrawTerrainPatch(terrain, layers, map, width, height, offsetX, tx, ty, scratch) {
  const point = tileToProjected(tx, ty);
  const px = point.x + offsetX;
  const py = point.y;
  const margin = 48;
  const bx = Math.max(0, Math.floor((px - TILE_W / 2 - margin) / 8) * 8);
  const by = Math.max(0, Math.floor((py - margin) / 8) * 8);
  const right = Math.min(width, Math.ceil((px + TILE_W / 2 + margin) / 8) * 8);
  const bottom = Math.min(height, Math.ceil((py + TILE_H + margin) / 8) * 8);
  const bw = right - bx;
  const bh = bottom - by;
  if (bw <= 0 || bh <= 0) return scratch;

  if (scratch.width !== bw || scratch.height !== bh) {
    scratch.width = bw;
    scratch.height = bh;
  }
  const tctx = terrain.getContext("2d");
  const sctx = scratch.getContext("2d");
  const grassImg = getArt("terrain/grass");

  tctx.save();
  tctx.beginPath();
  tctx.rect(bx, by, bw, bh);
  tctx.clip();
  mapOutlinePath(tctx, map, offsetX);
  tctx.clip();

  if (grassImg) {
    tctx.fillStyle =
      terrainPattern(tctx, "terrain/grass", grassImg) || TILE_COLORS[TERRAIN.GRASS][0];
  } else {
    tctx.fillStyle = TILE_COLORS[TERRAIN.GRASS][0];
  }
  tctx.fillRect(bx, by, bw, bh);

  for (const layer of layers) {
    const img = getArt(layer.key);
    if (!img) continue;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = "source-over";
    sctx.clearRect(0, 0, bw, bh);
    const layerPattern = terrainPattern(sctx, layer.key, img);
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, -bx, -by);
    sctx.fillStyle = layerPattern || layer.color;
    sctx.fillRect(bx, by, bw, bh);
    sctx.restore();
    sctx.globalCompositeOperation = "destination-in";
    sctx.imageSmoothingEnabled = true;
    const mask = layer.mask;
    sctx.drawImage(
      mask,
      (bx * mask.width) / width,
      (by * mask.height) / height,
      (bw * mask.width) / width,
      (bh * mask.height) / height,
      0,
      0,
      bw,
      bh
    );
    sctx.globalCompositeOperation = "source-over";
    tctx.drawImage(scratch, 0, 0, bw, bh, bx, by, bw, bh);
  }
  tctx.restore();
  return scratch;
}

function createResourceDrawables(world) {
  const objects = [];

  // Запас каменных жил: размер спрайта зависит от богатства и величины месторождения.
  const stoneClusterSize = new Map();
  let maxStoneAmount = 1;
  for (const node of world.resourceNodes) {
    if (node.type !== "stone" || node.source === "mine") continue;
    if ((node.maxAmount || 0) > maxStoneAmount) maxStoneAmount = node.maxAmount;
    if (stoneClusterSize.has(node.id)) continue;
    const stack = [node];
    const seen = new Set([node.id]);
    const members = [];
    while (stack.length) {
      const current = stack.pop();
      members.push(current);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const neighbor = world.resourceByTile.get((current.ty + dy) * world.map.width + current.tx + dx);
        if (!neighbor || neighbor.type !== "stone" || neighbor.source === "mine" || seen.has(neighbor.id)) continue;
        seen.add(neighbor.id);
        stack.push(neighbor);
      }
    }
    for (const member of members) stoneClusterSize.set(member.id, members.length);
  }

  for (const node of world.resourceNodes) {
    if (node.source === "farm" || node.source === "mine") continue;

    const scale = 0.75 + hash2(node.tx, node.ty) * 0.5;
    const depth = node.tx + node.ty + 0.5;

    if (node.type === "wood") {
      objects.push({
        type: "tree",
        tx: node.tx + 0.5,
        ty: node.ty + 0.5,
        scale,
        depth,
        node
      });
    } else if (node.type === "stone") {
      const cluster = stoneClusterSize.get(node.id) || 1;
      const reserve = Math.min(1, Math.max(0, node.maxAmount || 0) / maxStoneAmount);
      const rockScale =
        (0.84 + Math.min(3, cluster - 1) * 0.055) * (0.88 + 0.12 * reserve);
      objects.push({
        type: "rock",
        tx: node.tx + 0.5,
        ty: node.ty + 0.5,
        scale: rockScale,
        depth,
        node
      });
    } else if (node.type === "food") {
      // У ягодников размер должен быть ровным, иначе поляна выглядит случайной.
      objects.push({
        type: "berry",
        tx: node.tx + 0.5,
        ty: node.ty + 0.5,
        scale: 0.95 + hash2(node.tx, node.ty) * 0.1,
        depth,
        node
      });
    } else if (node.type === "fish") {
      objects.push({
        type: "fish",
        tx: node.tx + 0.5,
        ty: node.ty + 0.5,
        scale,
        depth,
        node
      });
    } else {
      objects.push({
        type: "resource",
        kind: node.type,
        tx: node.tx + 0.5,
        ty: node.ty + 0.5,
        depth,
        node
      });
    }
  }

  return objects;
}

function pointAt(tx, ty, offsetX, lift = 0) {
  const point = tileToProjected(tx, ty);
  return { x: point.x + offsetX, y: point.y - lift };
}

function lift(point, amount) {
  return { x: point.x, y: point.y - amount };
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function drawFlag(ctx, x, y, color, height = 30) {
  ctx.strokeStyle = "#3d2c1c";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - height);
  ctx.stroke();

  ctx.fillStyle = color;
  polygon(
    ctx,
    [
      { x, y: y - height },
      { x: x + 15, y: y - height + 5 },
      { x, y: y - height + 11 }
    ],
    color
  );
}

function drawMine(ctx, object, offsetX) {
  const { tx, ty } = object;
  const center = pointAt(tx + 0.5, ty + 0.5, offsetX);

  // Каменный колодец (без тёмного кружка-тени под зданием).
  ctx.strokeStyle = "#5f4a2f";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(center.x - 9, center.y - 3);
  ctx.lineTo(center.x - 9, center.y - 28);
  ctx.moveTo(center.x + 9, center.y - 3);
  ctx.lineTo(center.x + 9, center.y - 28);
  ctx.stroke();

  ctx.strokeStyle = "#7a5a35";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(center.x - 11, center.y - 28);
  ctx.lineTo(center.x + 11, center.y - 28);
  ctx.stroke();

  // Ворот подъёмника.
  ctx.fillStyle = "#8a643b";
  ctx.beginPath();
  ctx.arc(center.x, center.y - 28, 3.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2a1e12";
  ctx.beginPath();
  ctx.arc(center.x, center.y - 28, 1.1, 0, Math.PI * 2);
  ctx.fill();

  // Колодезная стенка и каменный венец.
  ctx.fillStyle = "#8f8a7c";
  ctx.beginPath();
  ctx.ellipse(center.x, center.y - 4, 12, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#a8a192";
  ctx.beginPath();
  ctx.ellipse(center.x, center.y - 8, 12, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#17140f";
  ctx.beginPath();
  ctx.ellipse(center.x, center.y - 8, 7, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(70, 64, 52, 0.7)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(center.x, center.y - 8, 9.5, 4.8, 0, 0, Math.PI * 2);
  ctx.stroke();

  // Верёвка и ведро.
  ctx.strokeStyle = "#c7b48b";
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(center.x, center.y - 26);
  ctx.lineTo(center.x, center.y - 12);
  ctx.stroke();

  ctx.fillStyle = "#7b5a36";
  ctx.fillRect(center.x - 3, center.y - 12, 6, 5);
  ctx.strokeStyle = "#4b351f";
  ctx.lineWidth = 1;
  ctx.strokeRect(center.x - 3, center.y - 12, 6, 5);
}

// Доля пятна застройки, которую занимает спрайт: у крупных зданий остаётся свободное место внутри клеток.
const BUILDING_ART_SCALE = { town: 0.78, house: 0.76 };

function buildingSprite(building) {
  const key = `building/${building.kind}`;
  const img = getArt(key);
  const box = getArtBox(key);
  if (!img || !box) return null;
  const footprint = (building.w + building.h) * TILE_W / 2;
  // Спрайт чуть уже диагонали пятна, чтобы не накрывать соседние клетки.
  const width = footprint * 0.96 * (BUILDING_ART_SCALE[building.kind] ?? 1);
  return { key, img, box, w: width, h: width * (box.ch / box.cw) };
}

function buildingArtHeight(building) {
  const art = buildingSprite(building);
  if (art) return art.h;
  return building.kind === "town" ? 88 : building.kind === "tower" ? 94 : 56;
}

// Прозрачность строящегося здания: 30% в начале и постепенно до 100% по готовности.
function buildingConstructionAlpha(building) {
  if (building.progress >= BUILD_PROGRESS_MAX) return 1;
  const ratio = Math.max(0, Math.min(1, building.progress / BUILD_PROGRESS_MAX));
  return 0.3 + 0.7 * ratio;
}

// Раскладка спрайта фермы на экране (та же, что в addBuildingToScene).
function farmLayout(building, offsetX) {
  const art = buildingSprite(building);
  if (!art) return null;
  const front = pointAt(building.tx + building.w, building.ty + building.h, offsetX);
  const anchorY = front.y + 6;
  const left = front.x - art.w / 2;
  const top = anchorY - art.h;
  return {
    building,
    art,
    front,
    left,
    top,
    right: left + art.w,
    bottom: anchorY
  };
}

function collectFarmLayouts(world, offsetX) {
  const farms = [];
  for (const building of world.buildings) {
    if (building.kind !== "farm") continue;
    const layout = farmLayout(building, offsetX);
    if (layout) farms.push(layout);
  }
  return farms;
}

function findFarmForUnit(farms, unit) {
  if (!farms.length) return null;
  const tx = Math.floor(unit.x / SUB);
  const ty = Math.floor(unit.y / SUB);
  for (const farm of farms) {
    const b = farm.building;
    if (tx >= b.tx && tx < b.tx + b.w && ty >= b.ty && ty < b.ty + b.h) {
      return farm;
    }
  }
  return null;
}

// Прямоугольник, которым колосья фермы перекрывают нижнюю часть юнита
// (по колено/пояс), в тех же мировых координатах, что и спрайт фермы.
function farmOverlayRect(farm, unit, offsetX) {
  const point = pointAt(unit.x / SUB, unit.y / SUB, offsetX);
  const mounted = MOUNTED_SET.has(unit.type);
  const halfW = mounted ? 26 : 15;
  const coverHeight = mounted ? 18 : 13;
  const feetY = point.y + 3;
  const left = Math.max(farm.left, point.x - halfW);
  const right = Math.min(farm.right, point.x + halfW);
  const top = Math.max(farm.top, feetY - coverHeight);
  const bottom = Math.min(farm.bottom, feetY + 2);
  if (right - left < 1 || bottom - top < 1) return null;
  return { left, top, width: right - left, height: bottom - top };
}

function addFarmCropOverlaySprite(farm, unit, world, sprites, offsetX) {
  const rect = farmOverlayRect(farm, unit, offsetX);
  if (!rect) return;
  const art = farm.art;
  const key = art.key;
  const img = getArt(key);
  const box = getArtBox(key);
  if (!img || !box) return;
  const imgW = img.naturalWidth || box.w;
  const imgH = img.naturalHeight || box.h;
  const uAt = (x) =>
    (box.x + ((x - farm.left) / art.w) * box.cw) / imgW;
  const vAt = (y) =>
    (box.y + ((y - farm.top) / art.h) * box.ch) / imgH;
  sprites.push({
    key,
    useTint: true,
    rule: BUILDING_TINT_RULE,
    color: colorToRgb(ownerColor(world, farm.building.owner)),
    left: rect.left,
    top: rect.top,
    w: rect.width,
    h: rect.height,
    u0: uAt(rect.left),
    u1: uAt(rect.left + rect.width),
    v0: vAt(rect.top),
    v1: vAt(rect.top + rect.height),
    alpha: buildingConstructionAlpha(farm.building)
  });
}

function drawFarmCropOverlay2D(ctx, farm, unit, world, offsetX) {
  const rect = farmOverlayRect(farm, unit, offsetX);
  if (!rect) return;
  const art = farm.art;
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.left, rect.top, rect.width, rect.height);
  ctx.clip();
  ctx.globalAlpha = buildingConstructionAlpha(farm.building);
  drawTintedSprite(
    ctx,
    art,
    farm.front.x,
    farm.front.y + 6,
    ownerColor(world, farm.building.owner),
    1,
    true
  );
  ctx.restore();
}

function drawBuilding(ctx, object, offsetX, color) {
  const { tx, ty, w, h, kind } = object;
  const art = buildingSprite(object);
  if (art) {
    const center = pointAt(tx + w / 2, ty + h / 2, offsetX);
    // Если спрайт меньше пятна — центрируем его основание внутри клеток.
    const artScale = BUILDING_ART_SCALE[kind] ?? 1;
    const front =
      artScale !== 1
        ? { x: center.x, y: center.y + ((w + h) * TILE_H / 4) * artScale }
        : pointAt(tx + w, ty + h, offsetX);
    // Цвет владельца встроен в акцентные элементы здания (флаги, щиты, ткани).
    drawTintedSprite(ctx, art, front.x, front.y + 6, color, 1, true);
    return;
  }

  if (kind === "mine") {
    drawMine(ctx, object, offsetX);
    return;
  }
  const top = pointAt(tx, ty, offsetX);
  const right = pointAt(tx + w, ty, offsetX);
  const bottom = pointAt(tx + w, ty + h, offsetX);
  const left = pointAt(tx, ty + h, offsetX);

  const height = kind === "town" ? 54 : kind === "tower" ? 68 : 34;
  const wall = kind === "town" ? "#c8b184" : kind === "tower" ? "#9a978a" : "#b99a6b";
  const roof = kind === "town" ? "#8b3a2f" : kind === "tower" ? "#4e585d" : "#704a33";

  polygon(ctx, [left, bottom, lift(bottom, height), lift(left, height)], shade(wall, -0.24));
  polygon(ctx, [bottom, right, lift(right, height), lift(bottom, height)], shade(wall, 0.04));

  const topFace = [lift(top, height), lift(right, height), lift(bottom, height), lift(left, height)];
  polygon(ctx, topFace, shade(wall, 0.18));

  const wallMid = midpoint(lift(bottom, height * 0.55), lift(right, height * 0.55));
  ctx.fillStyle = "rgba(38, 30, 20, 0.75)";
  ctx.fillRect(wallMid.x - 3, wallMid.y - 5, 6, 10);

  if (kind !== "tower") {
    ctx.fillStyle = "rgba(245, 208, 116, 0.85)";
    const windowPoint = midpoint(lift(left, height * 0.62), lift(bottom, height * 0.62));
    ctx.fillRect(windowPoint.x - 3, windowPoint.y - 3, 5, 6);
  }

  const center = lift(midpoint(top, bottom), height);
  const roofHeight = kind === "town" ? 34 : kind === "tower" ? 26 : 22;
  const apex = { x: center.x, y: center.y - roofHeight };
  const corners = topFace;
  const roofShades = [-0.12, 0.04, 0.16, -0.2];

  for (let i = 0; i < corners.length; i++) {
    polygon(
      ctx,
      [corners[i], corners[(i + 1) % corners.length], apex],
      shade(roof, roofShades[i])
    );
  }

  if (kind === "town" || kind === "tower") {
    drawFlag(ctx, apex.x, apex.y, color, kind === "town" ? 34 : 28);
  }
}

function drawTree(ctx, object, offsetX, skipShadow = false) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const scale = object.scale;
  const node = object.node;
  const baseY = point.y + 3;
  // Одно крупное дерево на клетку: 2–3× больше прежней сосны.
  const tx = node?.tx ?? 0;
  const ty = node?.ty ?? 0;
  const jitter = 0.94 + hash2(tx * 13 + 1, ty * 17 + 2) * 0.12;
  const height = Math.max(4, Math.round((112 * scale * jitter) / 4) * 4);
  const base = scaledSpriteLayout("resource/tree", height);

  if (base) {
    if (node?.depleted) return;
    // Мягкая тень под кроной, чтобы дерево не выглядело наклейкой на траве.
    if (!skipShadow) {
      ctx.save();
      ctx.fillStyle = "rgba(38, 58, 26, 0.18)";
      ctx.beginPath();
      ctx.ellipse(point.x, baseY + 1, height * 0.3, height * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    const flip = hash2(tx * 7 + 3, ty * 11 + 5) >= 0.5;
    if (flip) {
      ctx.save();
      ctx.translate(point.x * 2, 0);
      ctx.scale(-1, 1);
      drawScaledSprite(ctx, base, point.x, baseY);
      ctx.restore();
    } else {
      drawScaledSprite(ctx, base, point.x, baseY);
    }
    return;
  }

  // Процедурный запасной вариант, если спрайт ещё не загрузился.
  ctx.strokeStyle = "#5a4028";
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.lineTo(point.x, point.y - 16 * scale);
  ctx.stroke();
  ctx.fillStyle = "#3f6b36";
  ctx.beginPath();
  ctx.arc(point.x, point.y - 20 * scale, 10 * scale, 0, Math.PI * 2);
  ctx.arc(point.x, point.y - 28 * scale, 8 * scale, 0, Math.PI * 2);
  ctx.fill();
}

function drawRock(ctx, object, offsetX) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const scale = object.scale;

  const art = scaledSpriteLayout("resource/rock", Math.max(1, Math.round((28 * scale) / 2) * 2));
  if (art) {
    // Низкие кучи камня ставим ближе к переднему краю клетки, иначе они выглядят висящими.
    drawScaledSprite(ctx, art, point.x, point.y + TILE_H / 2 - 1);
    return;
  }

  polygon(
    ctx,
    [
      { x: point.x - 9 * scale, y: point.y },
      { x: point.x - 4 * scale, y: point.y - 12 * scale },
      { x: point.x + 5 * scale, y: point.y - 9 * scale },
      { x: point.x + 9 * scale, y: point.y }
    ],
    "#7e7c73"
  );
  polygon(
    ctx,
    [
      { x: point.x - 4 * scale, y: point.y - 12 * scale },
      { x: point.x + 5 * scale, y: point.y - 9 * scale },
      { x: point.x + 2 * scale, y: point.y - 4 * scale }
    ],
    "#949187"
  );
}

function drawResource(ctx, object, offsetX) {
  const point = pointAt(object.tx, object.ty, offsetX);
  // Золото, железо и камень — низкие спрайты, им нужна опора у переднего края клетки.
  const baseY = point.y + TILE_H / 2 - 1;

  if (object.node?.depleted) {
    ctx.fillStyle = "#666a64";
    for (let index = 0; index < 3; index++) {
      ctx.beginPath();
      ctx.arc(point.x - 6 + index * 6, baseY - 4 - (index % 2) * 2, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }

  const art = scaledSpriteLayout(
    object.kind === "gold" ? "resource/gold" : "resource/iron",
    30
  );
  if (art) {
    drawScaledSprite(ctx, art, point.x, baseY);
    return;
  }

  if (object.kind === "gold") {
    ctx.fillStyle = "#e2bd49";
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(point.x - 7 + i * 5, point.y - 2 - (i % 2) * 3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#f3db87";
    ctx.beginPath();
    ctx.arc(point.x - 2, point.y - 7, 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = "#aab1b7";
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(point.x - 9 + i * 6, point.y - 3 - (i % 2) * 3, 7, 4);
    }
  }
}

function drawFish(ctx, object, offsetX, now = 0) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const scale = object.scale;

  const art = scaledSpriteLayout("resource/fish", Math.max(1, Math.round(6 * scale * 2) / 2));
  if (art) {
    const nodeId = object.node?.id || 0;
    const dir = nodeId % 2 === 1 ? -1 : 1;
    const waterline = point.y + 1;
    const period = 3600;
    const jumpStart = 1000;
    const jumpDuration = 1200;
    const cycle = (now + nodeId * 1370) % period;
    const jumpProgress = (cycle - jumpStart) / jumpDuration;
    const u = Math.max(0, Math.min(1, jumpProgress));
    const jumping = jumpProgress > 0 && jumpProgress < 1;

    // Края клетки: рыба выпрыгивает с одного края и ныряет в другой.
    // Точки выхода и входа ближе к центру клетки, чтобы рыба не ныряла у самого берега.
    const edgeX = 14 * scale * dir;
    const startX = point.x - edgeX;
    const endX = point.x + edgeX;

    const drawRipples = (x, age, duration) => {
      if (age < 0 || age > duration) return;
      const progress = age / duration;
      ctx.save();
      for (let ring = 0; ring < 2; ring++) {
        const p = Math.min(1, progress + ring * 0.18);
        ctx.globalAlpha = (1 - p) * (1 - progress * 0.4) * 0.55;
        ctx.strokeStyle = "rgba(225, 246, 255, 1)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(
          x,
          waterline + 1,
          (3 + p * 7) * scale,
          (1.2 + p * 2.8) * scale,
          0,
          0,
          Math.PI * 2
        );
        ctx.stroke();
      }
      ctx.restore();
    };

    drawRipples(startX, cycle - jumpStart, 520);
    drawRipples(endX, cycle - (jumpStart + jumpDuration), 680);

    // Спокойная рябь на краях клетки, пока рыба ждёт под водой.
    ctx.save();
    for (const x of [startX, endX]) {
      const idle = (now * 0.00045 + x * 0.01 + nodeId * 0.17) % 1;
      ctx.globalAlpha = (1 - idle) * 0.16;
      ctx.strokeStyle = "rgba(220, 245, 255, 1)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(
        x,
        waterline + 1,
        (3 + idle * 6) * scale,
        (1.1 + idle * 2.2) * scale,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
    ctx.restore();

    if (jumping) {
      const jump = Math.sin(Math.PI * u);
      const x = startX + (endX - startX) * u;
      const centerY = waterline + 4 * scale - jump * 13 * scale;
      // Взлёт — нос вверх, нырок — нос вниз.
      const angle = -0.75 + u * 1.5;

      ctx.save();
      // Показываем только часть рыбы над водой: у краёв она скрыта за линией воды.
      ctx.beginPath();
      ctx.rect(point.x - TILE_W / 2 - 8, waterline - 50 * scale, TILE_W + 16, 50 * scale);
      ctx.clip();
      ctx.translate(x, centerY);
      ctx.scale(dir, 1);
      ctx.rotate(angle);
      // Спрайт рыбы нарисован головой влево — разворачиваем по направлению прыжка.
      ctx.scale(-1, 1);
      ctx.imageSmoothingQuality = "low";
      ctx.drawImage(art.canvas, -art.w / 2, -art.h / 2, art.w, art.h);
      ctx.restore();
    }
    return;
  }

  ctx.strokeStyle = "rgba(220, 240, 250, 0.28)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 2, 15 * scale, 6 * scale, 0, 0, Math.PI * 2);
  ctx.stroke();

  for (let index = 0; index < 2; index++) {
    const x = point.x - 5 * scale + index * 10 * scale;
    const y = point.y - 1 + (index % 2) * 3;
    ctx.fillStyle = "rgba(205, 225, 232, 0.85)";
    ctx.beginPath();
    ctx.ellipse(x, y, 5 * scale, 2.2 * scale, 0.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "rgba(160, 190, 200, 0.9)";
    ctx.beginPath();
    ctx.moveTo(x - 5 * scale, y);
    ctx.lineTo(x - 8 * scale, y - 3 * scale);
    ctx.lineTo(x - 8 * scale, y + 3 * scale);
    ctx.closePath();
    ctx.fill();
  }
}

function drawNodeStatus(ctx, object, offsetX) {
  const node = object.node;
  if (!node) return;

  const point = pointAt(object.tx, object.ty, offsetX);

  if (node.tier === "rich" && !node.depleted) {
    ctx.strokeStyle = "rgba(226, 192, 107, 0.75)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(point.x, point.y + 1, 12, 5, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  if (node.depleted && node.source !== "mine") {
    ctx.strokeStyle = "rgba(220, 90, 70, 0.9)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(point.x, point.y + 1, 12, 5, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(240, 200, 120, 0.95)";
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("!", point.x, point.y - 28);
    ctx.textAlign = "start";
    return;
  }

  if (!node.infinite && node.maxAmount > 0 && node.amount / node.maxAmount < 0.3) {
    const ratio = Math.max(0, node.amount / node.maxAmount);
    ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
    ctx.fillRect(point.x - 9, point.y - 24, 18, 3);
    ctx.fillStyle = ratio > 0.15 ? "#d8b44d" : "#c75a4a";
    ctx.fillRect(point.x - 9, point.y - 24, 18 * ratio, 3);
  }
}

function drawRallyMarker(ctx, building, offsetX, color) {
  if (!building.rally) return;
  const point = pointAt(building.rally.x + 0.5, building.rally.y + 0.5, offsetX);

  ctx.strokeStyle = "rgba(255, 255, 255, 0.5)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 2, 9, 4, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = "#3d2c1c";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(point.x, point.y + 2);
  ctx.lineTo(point.x, point.y - 24);
  ctx.stroke();

  ctx.fillStyle = color;
  polygon(
    ctx,
    [
      { x: point.x, y: point.y - 24 },
      { x: point.x + 11, y: point.y - 20 },
      { x: point.x, y: point.y - 16 }
    ],
    color
  );
}

function drawResourceSelection(ctx, node, offsetX, zoom) {
  const point = tileToProjected(node.tx, node.ty);
  diamondPath(ctx, point.x + offsetX, point.y);
  ctx.fillStyle = "rgba(255, 224, 138, 0.13)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 224, 138, 0.95)";
  ctx.lineWidth = 2 / zoom;
  ctx.stroke();
}

function drawTileSelection(ctx, tile, offsetX, zoom) {
  const point = tileToProjected(tile.x, tile.y);
  diamondPath(ctx, point.x + offsetX, point.y);
  ctx.fillStyle = "rgba(255, 224, 138, 0.08)";
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 224, 138, 0.75)";
  ctx.lineWidth = 1.5 / zoom;
  ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawBerry(ctx, object, offsetX, skipShadow = false) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const scale = object.scale;

  const art = scaledSpriteLayout("resource/berry", Math.max(1, Math.round(26 * scale)));
  if (art) {
    if (!skipShadow) {
      ctx.save();
      ctx.fillStyle = "rgba(38, 58, 26, 0.16)";
      ctx.beginPath();
      ctx.ellipse(point.x, point.y + 4, 11 * scale, 4.2 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    drawScaledSprite(ctx, art, point.x, point.y + 3);
    return;
  }

  ctx.fillStyle = "#4f7d3f";
  ctx.beginPath();
  ctx.arc(point.x - 6 * scale, point.y - 5 * scale, 7 * scale, 0, Math.PI * 2);
  ctx.arc(point.x + 5 * scale, point.y - 6 * scale, 8 * scale, 0, Math.PI * 2);
  ctx.arc(point.x, point.y - 12 * scale, 7 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#b84a4a";
  for (let index = 0; index < 5; index++) {
    const angle = (index * 1.7) % (Math.PI * 2);
    const radius = 5 * scale;
    ctx.beginPath();
    ctx.arc(
      point.x + Math.cos(angle) * radius,
      point.y - 7 * scale + Math.sin(angle) * radius * 0.6,
      1.8 * scale,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
}

function drawBuildingProgress(ctx, building, offsetX) {
  const point = pointAt(
    building.tx + building.w / 2,
    building.ty + building.h / 2,
    offsetX
  );
  const width = 40;
  const height = 5;
  const y = point.y - buildingArtHeight(building) - 4;

  ctx.fillStyle = "rgba(0, 0, 0, 0.65)";
  ctx.fillRect(point.x - width / 2, y, width, height);
  ctx.fillStyle = "#7fd05c";
  ctx.fillRect(
    point.x - width / 2,
    y,
    width * (building.progress / BUILD_PROGRESS_MAX),
    height
  );
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.lineWidth = 1;
  ctx.strokeRect(point.x - width / 2, y, width, height);
}

function drawBuildingSelection(ctx, building, offsetX) {
  const top = pointAt(building.tx, building.ty, offsetX);
  const right = pointAt(building.tx + building.w, building.ty, offsetX);
  const bottom = pointAt(building.tx + building.w, building.ty + building.h, offsetX);
  const left = pointAt(building.tx, building.ty + building.h, offsetX);

  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255, 224, 138, 0.95)";
  polygon(ctx, [top, right, bottom, left], null, "rgba(255, 224, 138, 0.95)");
}

// Радиусы выбранной башни: зелёный — минимальное расстояние до других
// башен, красный — радиус атаки. Круг в плоскости тайлов проецируется в
// изометрический эллипс.
function drawTowerRadii(ctx, world, building, offsetX, zoom) {
  if (!building || building.kind !== "tower") return;
  const def = BUILDING_DEFS.tower;
  const center = pointAt(
    building.tx + building.w / 2,
    building.ty + building.h / 2,
    offsetX
  );
  const ring = (radius, stroke, fill) => {
    if (!(radius > 0)) return;
    const rx = (radius * TILE_W) / Math.SQRT2;
    const ry = (radius * TILE_H) / Math.SQRT2;
    ctx.beginPath();
    ctx.ellipse(center.x, center.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2 / zoom;
    ctx.stroke();
  };
  ring(
    def.range || 5,
    "rgba(238, 82, 66, 0.9)",
    "rgba(238, 82, 66, 0.08)"
  );
}

// При постройке башни клетки, запрещённые из-за уже стоящих башен,
// закрашиваются жёлтым (как подсветка запретной зоны).
function towerForbiddenTileSet(world) {
  const radius = towerSpacingRadius(world);
  const forbidden = new Set();
  for (const building of world.buildings) {
    if (building.kind !== "tower") continue;
    for (let dy = -(radius - 1); dy <= radius - 1; dy++) {
      for (let dx = -(radius - 1); dx <= radius - 1; dx++) {
        const x = building.tx + dx;
        const y = building.ty + dy;
        if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) {
          continue;
        }
        forbidden.add(y * world.map.width + x);
      }
    }
  }
  return forbidden;
}

function drawTowerForbiddenTiles(ctx, world, offsetX, zoom) {
  const forbidden = towerForbiddenTileSet(world);
  if (forbidden.size === 0) return;
  ctx.save();
  ctx.lineWidth = 1.2 / zoom;
  for (const key of forbidden) {
    const x = key % world.map.width;
    const y = Math.floor(key / world.map.width);
    const point = tileToProjected(x, y);
    diamondPath(ctx, point.x + offsetX, point.y);
    ctx.fillStyle = "rgba(240, 205, 70, 0.30)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 225, 95, 0.78)";
    ctx.stroke();
  }
  ctx.restore();
}

function drawPlacementGhost(ctx, placement, offsetX, zoom) {
  const fill = placement.valid
    ? "rgba(120, 220, 120, 0.3)"
    : "rgba(220, 90, 70, 0.32)";
  const stroke = placement.valid
    ? "rgba(160, 255, 160, 0.95)"
    : "rgba(255, 120, 100, 0.95)";

  for (let y = placement.ty; y < placement.ty + placement.h; y++) {
    for (let x = placement.tx; x < placement.tx + placement.w; x++) {
      const point = tileToProjected(x, y);
      diamondPath(ctx, point.x + offsetX, point.y);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.lineWidth = 1.5 / zoom;
      ctx.strokeStyle = stroke;
      ctx.stroke();
    }
  }
}

function drawUnit(
  ctx,
  object,
  offsetX,
  selected,
  color,
  now = 0,
  world = null,
  selectedEnemy = false
) {
  const unit = object.unit;
  const point = pointAt(unit.x / SUB, unit.y / SUB, offsetX);
  const def = UNIT_DEFS[unit.type] || {};
  const mounted = ["lightCavalry", "horseArcher", "knight"].includes(unit.type);
  const scale = mounted ? 1.15 : 1;

  if (selected || selectedEnemy) {
    ctx.strokeStyle = selected
      ? "rgba(255, 224, 138, 0.95)"
      : "rgba(255, 107, 90, 0.95)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(point.x, point.y, 9 * scale, 4.5 * scale, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const art = spriteLayoutByHeight(`unit/${unit.type}`, mounted ? 46 : 32);
  const moving =
    Boolean(unit.moving) ||
    (Array.isArray(unit.path) && unit.pathIndex < unit.path.length);
  const taskType =
    typeof unit.task === "string" ? unit.task : unit.task?.type || null;
  const attackTask = taskType === "attack" || (unit.cooldown || 0) > 0;
  const attacking = !moving && attackTask;
  // Атака на ходу: юнит уже в бою (идёт перезарядка) и догоняет/двигается к цели.
  const attackingWalk =
    moving && taskType === "attack" && (unit.cooldown || 0) > 0;

  // Направление по 8 ракурсам: 0 — к камере (вниз), далее по часовой стрелке.
  // Берём дельту интерполированных координат, а не только path (в online
  // snapshot путь не передаётся, есть лишь флаг moving).
  let dir = unitFacing.get(unit.id) ?? 0;
  const prev = unitPrevPos.get(unit.id);
  if (prev) {
    const dx = unit.x - prev.x;
    const dy = unit.y - prev.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.002) {
      const sx = dx - dy;
      const sy = dx + dy;
      if (Math.abs(sx) + Math.abs(sy) > 0.0001) {
        const angle = Math.atan2(sy, sx);
        dir = ((Math.round((Math.PI / 2 - angle) / (Math.PI / 4)) % 8) + 8) % 8;
        unitFacing.set(unit.id, dir);
      }
    }
  }
  unitPrevPos.set(unit.id, { x: unit.x, y: unit.y });

  if (moving && Array.isArray(unit.path) && unit.pathIndex < unit.path.length) {
    const next = unit.path[unit.pathIndex];
    const dx = next.x - unit.x;
    const dy = next.y - unit.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.0001) {
      const sx = dx - dy;
      const sy = dx + dy;
      const angle = Math.atan2(sy, sx);
      dir = ((Math.round((Math.PI / 2 - angle) / (Math.PI / 4)) % 8) + 8) % 8;
      unitFacing.set(unit.id, dir);
    }
  }

  const hasSheet = (name) => {
    const sheetKey = `anim/${unit.type}/${name}`;
    const sheet = getArt(sheetKey);
    if (!sheet) {
      // Листы анимаций грузятся лениво: запрашиваем нужный и пока
      // используем запасной вариант (статичный спрайт/walk).
      if (getArtBox(sheetKey)) requestArt(sheetKey);
      return false;
    }
    const sheetBox = getArtBox(sheetKey);
    if (sheetBox?.maskExt && !getMask(sheetKey)) {
      requestMask(sheetKey);
      return false;
    }
    return Boolean(sheetBox?.frameW > 0);
  };
  // В онлайн-режиме сервер присылает готовое действие, в локальной игре считаем по задаче.
  const work =
    unit.work !== undefined
      ? unit.work
        ? { action: unit.work, x: unit.workX, y: unit.workY }
        : null
      : world
        ? getUnitWork(world, unit)
        : null;

  if (work && !moving && work.x != null && work.y != null) {
    const dx = work.x - unit.x / SUB;
    const dy = work.y - unit.y / SUB;
    if (Math.abs(dx) + Math.abs(dy) > 0.0001) {
      const sx = dx - dy;
      const sy = dx + dy;
      const angle = Math.atan2(sy, sx);
      dir = ((Math.round((Math.PI / 2 - angle) / (Math.PI / 4)) % 8) + 8) % 8;
      unitFacing.set(unit.id, dir);
    }
  }

  const carriage = unit.type === "villager" && (unit.carry || 0) > 0 && hasSheet("carry");
  let animKind = "idle";
  if (attacking) animKind = "attack";
  else if (attackingWalk) animKind = "attack_walk";
  else if (moving) animKind = carriage ? "carry" : "walk";
  else if (work && hasSheet(work.action)) animKind = work.action;
  else if (carriage) animKind = hasSheet("idle_carry") ? "idle_carry" : "carry";
  else animKind = hasSheet("idle") ? "idle" : "walk";
  if (!hasSheet(animKind)) {
    if (animKind === "idle") {
      animKind = hasSheet("walk") ? "walk" : "idle";
    } else if (animKind === "idle_carry") {
      animKind = hasSheet("carry") ? "carry" : "walk";
    } else if (animKind === "attack_walk" && hasSheet("walk")) animKind = "walk";
    else if (hasSheet("attack")) animKind = "attack";
    else animKind = "walk";
  }
  const key = `anim/${unit.type}/${animKind}`;
  const sheet = getArt(key);
  const box = getArtBox(key);
  if (sheet && box?.frameW > 0) {
    const frames = box.frames || 1;
    const fps = box.fps || 8;
    const animated = moving || attacking || Boolean(work);
    const frame = animated
      ? Math.floor(now / (1000 / fps) + unit.id * 0.37) % frames
      : 0;
    const fw = box.frameW;
    const fh = box.frameH;
    // bodyH — эталонная высота тела в кадре: инструмент/оружие могут выступать за неё.
    const bodyH = box.bodyH || fh;
    const targetH = (mounted ? 46 : 32) * (fh / bodyH);
    const targetW = targetH * (fw / fh);
    drawTintedFrame(
      ctx,
      key,
      color,
      frame * fw,
      dir * fh,
      fw,
      fh,
      point.x - targetW / 2,
      point.y + 3 - targetH,
      targetW,
      targetH,
      1,
      unit.type
    );
    return;
  }

  if (art) {
    const bob = moving ? Math.sin(now * 0.02 + unit.id) * 1.2 : 0;
    drawSprite(ctx, art, point.x, point.y + 3 + bob);
    return;
  }

  if (mounted) {
    // Конный юнит: лошадь, ноги и всадник — заметно крупнее пешего.
    ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
    ctx.beginPath();
    ctx.ellipse(point.x, point.y + 2, 10 * scale, 4 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#4d3826";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(point.x - 4, point.y - 2);
    ctx.lineTo(point.x - 6, point.y + 2);
    ctx.moveTo(point.x + 4, point.y - 2);
    ctx.lineTo(point.x + 6, point.y + 2);
    ctx.stroke();

    ctx.fillStyle = "#6f4b2d";
    ctx.beginPath();
    ctx.ellipse(point.x, point.y - 8, 9 * scale, 5 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = "#5a3a22";
    ctx.beginPath();
    ctx.ellipse(point.x + 6 * scale, point.y - 12, 4 * scale, 2.5 * scale, -0.35, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = "#6b5438";
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(point.x + 6 * scale, point.y - 3);
    ctx.lineTo(point.x + 11 * scale, point.y - 28);
    ctx.stroke();
  } else {
    ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
    ctx.beginPath();
    ctx.ellipse(point.x, point.y + 2, 7, 3, 0, 0, Math.PI * 2);
    ctx.fill();

    // Оружие
    ctx.strokeStyle = "#6b5438";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(point.x + 5, point.y - 2);
    ctx.lineTo(point.x + 8, point.y - 26);
    ctx.stroke();
  }

  // Тело
  ctx.fillStyle = def.military ? color : "#8a6b46";
  ctx.beginPath();
  ctx.arc(point.x, point.y - (mounted ? 18 : 10), (mounted ? 7 : 6.5) * scale, 0, Math.PI * 2);
  ctx.fill();

  // Голова
  ctx.fillStyle = "#d9b48c";
  ctx.beginPath();
  ctx.arc(point.x, point.y - (mounted ? 28 : 19), 4.2 * scale, 0, Math.PI * 2);
  ctx.fill();

  const headY = point.y - (mounted ? 29 : 20);
  if (def.military) {
    ctx.fillStyle = "#8d9499";
    ctx.beginPath();
    ctx.arc(point.x, headY, 4.4 * scale, Math.PI, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = "#5b442d";
    ctx.beginPath();
    ctx.arc(point.x, headY - (mounted ? 1 : 1), 4 * scale, Math.PI, Math.PI * 2);
    ctx.fill();
  }
}

function drawPath(ctx, unit, offsetX) {
  if (unit.path.length === 0) return;

  ctx.strokeStyle = "rgba(255, 224, 138, 0.4)";
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();

  const start = pointAt(unit.x / SUB, unit.y / SUB, offsetX);
  ctx.moveTo(start.x, start.y);

  for (let index = unit.pathIndex; index < unit.path.length; index++) {
    const waypoint = unit.path[index];
    const point = pointAt(waypoint.x / SUB, waypoint.y / SUB, offsetX);
    ctx.lineTo(point.x, point.y);
  }

  ctx.stroke();
  ctx.setLineDash([]);
}

function drawMarker(ctx, marker, offsetX, now) {
  const point = pointAt(marker.x / SUB, marker.y / SUB, offsetX);
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.012);
  const color = marker.attack ? "255, 110, 90" : "255, 224, 138";

  ctx.strokeStyle = `rgba(${color}, ${0.35 + pulse * 0.45})`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.ellipse(point.x, point.y, 10 + pulse * 4, 5 + pulse * 2, 0, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = `rgba(${color}, 0.9)`;
  ctx.beginPath();
  ctx.moveTo(point.x, point.y - 4);
  ctx.lineTo(point.x, point.y - 24);
  ctx.stroke();

  polygon(
    ctx,
    [
      { x: point.x, y: point.y - 24 },
      { x: point.x + 10, y: point.y - 20 },
      { x: point.x, y: point.y - 16 }
    ],
    `rgba(${color}, 0.9)`
  );
}

function drawHealthBar(ctx, x, y, width, ratio) {
  const clamped = Math.max(0, Math.min(1, ratio));
  ctx.fillStyle = "rgba(0, 0, 0, 0.7)";
  ctx.fillRect(x - width / 2, y, width, 4);
  ctx.fillStyle = clamped > 0.6 ? "#6fca5a" : clamped > 0.3 ? "#d8b44d" : "#c75a4a";
  ctx.fillRect(x - width / 2, y, width * clamped, 4);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
  ctx.lineWidth = 0.7;
  ctx.strokeRect(x - width / 2, y, width, 4);
}

function drawHealthBars(ctx, world, state, offsetX) {
  for (const unit of world.units) {
    if (unit.hidden) continue;
    if (!canTeamSeeUnit(world, unit, state.localTeam)) continue;
    if (
      unit.hp >= unit.maxHp &&
      !state.selected.has(unit.id) &&
      state.selectedEnemyUnitId !== unit.id
    ) {
      continue;
    }
    const point = pointAt(unit.x / SUB, unit.y / SUB, offsetX);
    const mounted = ["lightCavalry", "horseArcher", "knight"].includes(unit.type);
    drawHealthBar(ctx, point.x, point.y - (mounted ? 50 : 36), 22, unit.hp / unit.maxHp);
  }

  for (const building of world.buildings) {
    if (building.hp >= building.maxHp && state.selectedBuildingId !== building.id) continue;
    const point = pointAt(
      building.tx + building.w / 2,
      building.ty + building.h / 2,
      offsetX
    );
    const bodyHeight = buildingArtHeight(building);
    const width = building.kind === "town" ? 58 : 40;
    drawHealthBar(ctx, point.x, point.y - bodyHeight - 6, width, building.hp / building.maxHp);
  }
}

function drawEffects(ctx, effects, offsetX, world = null) {
  for (const effect of effects) {
    const point = pointAt(effect.x1 / SUB, effect.y1 / SUB, offsetX);
    const target = pointAt(effect.x2 / SUB, effect.y2 / SUB, offsetX);
    const alpha = Math.max(0.15, effect.ttl / 5);

    if (effect.type === "unitDeath") {
      const key = `anim/${effect.unitType}/death`;
      const box = getArtBox(key);
      const sheet = getArt(key);
      if (!sheet) {
        if (box) requestArt(key);
        continue;
      }
      if (box?.maskExt && !getMask(key)) {
        requestMask(key);
        continue;
      }
      if (!box?.frameW) continue;
      const frames = box.frames || 1;
      const progress = 1 - Math.max(0, effect.ttl) / 14;
      const frame = Math.max(0, Math.min(frames - 1, Math.floor(progress * frames)));
      const mounted = ["lightCavalry", "horseArcher", "knight"].includes(effect.unitType);
      const fw = box.frameW;
      const fh = box.frameH;
      const dir = unitFacing.get(effect.unitId) ?? 0;
      const bodyH = box.bodyH || fh;
      const targetH = (mounted ? 46 : 32) * (fh / bodyH);
      const targetW = targetH * (fw / fh);
      const color = world ? ownerColor(world, effect.owner) : "#4f7fc9";
      drawTintedFrame(
        ctx,
        key,
        color,
        frame * fw,
        dir * fh,
        fw,
        fh,
        point.x - targetW / 2,
        point.y + 3 - targetH,
        targetW,
        targetH,
        1,
        effect.unitType
      );
      continue;
    }

    if (effect.type === "firework") {
      const particles = 10;
      const progress = Math.max(0, 9 - effect.ttl);
      const radius = 3 + progress * 3;
      ctx.strokeStyle = `rgba(255, 224, 138, ${Math.max(0.1, effect.ttl / 9)})`;
      ctx.fillStyle = `rgba(255, 246, 200, ${Math.max(0.15, effect.ttl / 9)})`;
      ctx.lineWidth = 1.5;
      for (let index = 0; index < particles; index++) {
        const angle = (Math.PI * 2 * index) / particles + progress * 0.08;
        const x = target.x + Math.cos(angle) * radius;
        const y = target.y - 12 + Math.sin(angle) * radius * 0.7;
        ctx.beginPath();
        ctx.arc(x, y, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(
          target.x + Math.cos(angle) * (radius + 4),
          target.y - 12 + Math.sin(angle) * (radius + 4) * 0.7
        );
        ctx.stroke();
      }
      continue;
    }

    if (effect.type === "arrow") {
      const art = spriteLayoutByHeight("effect/arrow", 14);
      if (art) {
        const progress = 1 - effect.ttl / 5;
        const x = point.x + (target.x - point.x) * progress;
        const y = point.y + (target.y - point.y) * progress - 14;
        const angle = Math.atan2(target.y - point.y, target.x - point.x);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(x, y);
        // Нарисованная стрела смотрит вправо-вверх, то есть под -45°.
        // Переворачиваем на 180°, чтобы наконечник летел вперёд к цели.
        ctx.rotate(angle + Math.PI / 4 + Math.PI);
        drawSprite(ctx, art, 0, 7);
        ctx.restore();
        continue;
      }
      ctx.strokeStyle = `rgba(255, 236, 170, ${alpha})`;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(point.x, point.y - 14);
      ctx.lineTo(target.x, target.y - 12);
      ctx.stroke();
    } else {
      ctx.strokeStyle = `rgba(255, 180, 120, ${alpha})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(target.x, target.y - 10, 7 + (3 - effect.ttl) * 2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function drawSelectionBox(ctx, view, rectangle) {
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.fillStyle = "rgba(255, 224, 138, 0.08)";
  ctx.fillRect(rectangle.x, rectangle.y, rectangle.w, rectangle.h);

  ctx.strokeStyle = "rgba(255, 224, 138, 0.9)";
  ctx.lineWidth = 1;
  ctx.setLineDash([5, 4]);
  ctx.strokeRect(rectangle.x, rectangle.y, rectangle.w, rectangle.h);
  ctx.setLineDash([]);
}

function findOccludingBuildings(world, offsetX, viewerTeam = null) {
  const occluding = new Set();

  for (const building of world.buildings) {
    // Ферма — низкое поле по колено, её не делаем полупрозрачной из-за юнитов.
    if (building.kind === "farm") continue;
    const top = tileToProjected(building.tx, building.ty);
    const right = tileToProjected(building.tx + building.w, building.ty);
    const bottom = tileToProjected(building.tx + building.w, building.ty + building.h);
    const left = tileToProjected(building.tx, building.ty + building.h);

    const bodyHeight = buildingArtHeight(building);
    const minX = Math.min(top.x, right.x, bottom.x, left.x) + offsetX - 8;
    const maxX = Math.max(top.x, right.x, bottom.x, left.x) + offsetX + 8;
    const minY = Math.min(top.y, right.y, bottom.y, left.y) - bodyHeight;
    const maxY = Math.max(top.y, right.y, bottom.y, left.y) + 8;
    const buildingDepth = building.tx + building.w + building.ty + building.h;

    for (const unit of world.units) {
      if (unit.hidden) continue;
      if (!canTeamSeeUnit(world, unit, viewerTeam)) continue;
      const unitDepth = (unit.x + unit.y) / SUB;
      if (unitDepth >= buildingDepth) continue;

      const tileX = Math.floor(unit.x / SUB);
      const tileY = Math.floor(unit.y / SUB);
      if (
        tileX >= building.tx &&
        tileX < building.tx + building.w &&
        tileY >= building.ty &&
        tileY < building.ty + building.h
      ) {
        continue;
      }

      const point = tileToProjected(unit.x / SUB, unit.y / SUB);
      const screenX = point.x + offsetX;
      const mounted = ["lightCavalry", "horseArcher", "knight"].includes(unit.type);
      const bodyTop = point.y - (mounted ? 50 : 34);
      const bodyBottom = point.y + 4;

      if (
        screenX >= minX &&
        screenX <= maxX &&
        bodyBottom >= minY &&
        bodyTop <= maxY
      ) {
        occluding.add(building.id);
        break;
      }
    }
  }

  return occluding;
}

// Юнит в лесу или у его кромки: кроны рядом с ним могут перекрывать спрайт.
function isUnitAtForest(world, unit) {
  if (isUnitInForest(world, unit)) return true;
  const tx = Math.floor(unit.x / SUB);
  const ty = Math.floor(unit.y / SUB);
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = tx + dx;
      const y = ty + dy;
      if (x < 0 || y < 0 || x >= world.map.width || y >= world.map.height) {
        continue;
      }
      if (world.map.tiles[y * world.map.width + x] === TERRAIN.FOREST) {
        return true;
      }
    }
  }
  return false;
}

// Деревья, которые перекрывают своих и союзных юнитов в лесу: такие деревья
// рисуются полупрозрачными (как здания), а дружественные войска остаются видны.
function findOccludingTrees(world, offsetX, viewerTeam = null) {
  const occluding = new Set();
  if (viewerTeam === null || viewerTeam === undefined || viewerTeam < 0) {
    return occluding;
  }
  const friendlyForestUnits = [];
  for (const unit of world.units) {
    if (unit.hidden) continue;
    // Свои и союзники по команде видны сквозь лес; врагов не подсвечиваем.
    if (!canTeamSeeUnit(world, unit, viewerTeam)) continue;
    if (unit.team !== viewerTeam) continue;
    if (!isUnitAtForest(world, unit)) continue;
    const point = tileToProjected(unit.x / SUB, unit.y / SUB);
    const mounted = MOUNTED_SET.has(unit.type);
    friendlyForestUnits.push({
      x: point.x + offsetX,
      y: point.y,
      top: point.y - (mounted ? 50 : 34),
      bottom: point.y + 4,
      depth: (unit.x + unit.y) / SUB
    });
  }
  if (friendlyForestUnits.length === 0) return occluding;

  const box = getArtBox("resource/tree");
  const aspect = box ? box.cw / box.ch : 0.75;
  for (const node of world.resourceNodes) {
    if (node.type !== "wood" || node.depleted) continue;
    const scale = 0.75 + hash2(node.tx, node.ty) * 0.5;
    const jitter = 0.94 + hash2(node.tx * 13 + 1, node.ty * 17 + 2) * 0.12;
    const height = 112 * scale * jitter;
    const width = height * aspect;
    const point = tileToProjected(node.tx + 0.5, node.ty + 0.5);
    const x = point.x + offsetX;
    const baseY = point.y + 3;
    const minX = x - width / 2;
    const maxX = x + width / 2;
    const minY = baseY - height;
    const maxY = baseY;
    const depth = node.tx + node.ty + 0.5;
    for (const unit of friendlyForestUnits) {
      if (unit.depth > depth + 0.75) continue;
      if (
        unit.x >= minX &&
        unit.x <= maxX &&
        unit.bottom >= minY &&
        unit.top <= maxY
      ) {
        occluding.add(node.id);
        break;
      }
    }
  }
  return occluding;
}

export class WorldRenderer {
  constructor(map, world, canvas = null) {
    const baked = bakeTerrain(map);
    this.map = map;
    this.world = world;
    this.terrain = baked.canvas;
    this.offsetX = baked.offsetX;
    this.worldWidth = baked.width;
    this.worldHeight = baked.height;
    this.terrainVersion = world.terrainVersion;
    this.terrainMasks = baked.masks || [];
    this.terrainPatchScratch = null;
    this.resourceDrawables = null;
    this.resourceSignature = "";
    this.drawables = [];
    this.glScene = null;
    this.ctx2d = null;
    this.terrainGlFullDirty = true;
    this.terrainGlDirtyTiles = [];
    if (canvas) {
      try {
        const glScene = new GLSceneRenderer(canvas);
        if (glScene.available) this.glScene = glScene;
      } catch {
        this.glScene = null;
      }
      if (!this.glScene) {
        this.ctx2d = canvas.getContext("2d", { alpha: false });
      }
    }
  }

  rebake() {
    const baked = bakeTerrain(this.map);
    this.terrain = baked.canvas;
    this.offsetX = baked.offsetX;
    this.worldWidth = baked.width;
    this.worldHeight = baked.height;
    this.terrainVersion = this.world.terrainVersion;
    this.terrainMasks = baked.masks || [];
    this.resourceDrawables = null;
    this.resourceSignature = "";
    this.terrainGlFullDirty = true;
    this.terrainGlDirtyTiles.length = 0;
  }

  patchTerrain(tx, ty) {
    if (
      tx < 0 ||
      ty < 0 ||
      tx >= this.map.width ||
      ty >= this.map.height
    ) {
      return;
    }
    // Точечный патч: не пересобираем всю карту (canvas 4096×2048 + маски) на
    // каждую вырубленную клетку. Обновляем только маски рядом с клеткой и
    // перерисовываем небольшой участок terrain; в GPU всё равно перезальём
    // только затронутый чанк.
    if (this.terrainMasks.length > 0) {
      for (const layer of this.terrainMasks) {
        updateTerrainMaskTile(layer, this.map, tx, ty, this.offsetX);
      }
      if (!this.terrainPatchScratch) {
        this.terrainPatchScratch = document.createElement("canvas");
      }
      this.terrainPatchScratch = redrawTerrainPatch(
        this.terrain,
        this.terrainMasks,
        this.map,
        this.worldWidth,
        this.worldHeight,
        this.offsetX,
        tx,
        ty,
        this.terrainPatchScratch
      );
    } else {
      // Ассеты terrain ещё не загрузились: пересобираем процедурную заглушку.
      const baked = bakeTerrain(this.map);
      this.terrain = baked.canvas;
      this.terrainMasks = baked.masks || [];
      this.terrainGlFullDirty = true;
      this.terrainGlDirtyTiles.length = 0;
    }
    this.terrainVersion = this.world.terrainVersion;
    // Убираем из готового списка только исчезнувшие узлы (без полной
    // пересборки createResourceDrawables) и обновляем сигнатуру, чтобы
    // renderGL не пересобирал список заново.
    if (this.resourceDrawables) {
      const width = this.map.width;
      const byTile = this.world.resourceByTile;
      const list = this.resourceDrawables;
      let write = 0;
      for (let index = 0; index < list.length; index++) {
        const item = list[index];
        const node = item.node;
        if (!node) continue;
        if (byTile.get(node.ty * width + node.tx) !== node) continue;
        list[write++] = item;
      }
      list.length = write;
      const nodes = this.world.resourceNodes;
      const firstResource = nodes[0]?.id || 0;
      const lastResource = nodes[nodes.length - 1]?.id || 0;
      this.resourceSignature = `${nodes.length}:${this.world.terrainVersion}:${firstResource}:${lastResource}`;
    } else {
      this.resourceSignature = "";
    }
    if (!this.terrainGlFullDirty) {
      this.terrainGlDirtyTiles.push({ x: tx, y: ty });
    }
  }

  // Настройки уровня графики (размер листов анимаций и бюджет GPU-текстур).
  applyQuality(settings) {
    if (this.glScene) this.glScene.applyQuality(settings);
  }

  // Прогрев базовых текстур в WebGL (в меню/на экране загрузки).
  preloadStep(budgetMs = 4) {
    if (this.glScene) return this.glScene.preloadStep(budgetMs);
    return { done: true, uploaded: 0, doneCount: 0, total: 0 };
  }

  getTextureStatus() {
    if (this.glScene) return this.glScene.getTextureStatus();
    return {
      coreDone: true,
      coreDoneCount: 0,
      coreTotal: 0,
      pending: 0,
      prepared: 0,
      preparing: 0,
      textures: 0
    };
  }

  // Для отладки и e2e: какие здания сейчас считаются перекрытыми юнитами.
  occludingIds() {
    return [...findOccludingBuildings(this.world, this.offsetX)];
  }

  drawHover(ctx, hover, zoom) {
    const point = tileToProjected(hover.x, hover.y);
    const x = point.x + this.offsetX;
    const y = point.y;

    diamondPath(ctx, x, y);
    ctx.fillStyle = "rgba(255, 224, 138, 0.14)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 224, 138, 0.95)";
    ctx.lineWidth = 2 / zoom;
    ctx.stroke();
  }

  render2D(ctx, view, camera, state) {
    const renderStart = performance.now();
    renderStats.terrainMs = 0;
    renderStats.buildMs = 0;
    renderStats.sortMs = 0;
    renderStats.sceneMs = 0;
    renderStats.overlayMs = 0;
    renderStats.vignetteMs = 0;
    renderStats.visible = 0;
    renderStats.visibleUnits = 0;
    renderStats.visibleBuildings = 0;
    renderStats.visibleTrees = 0;
    renderStats.visibleResources = 0;
    renderStats.tintMisses = 0;
    renderStats.tintMs = 0;
    renderStats.scaledMisses = 0;
    renderStats.scaledMs = 0;

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = "#0a0d0b";
    ctx.fillRect(0, 0, view.width, view.height);

    const zoom = camera.zoom;
    setRenderPixelScale(view.dpr * zoom);
    renderStats.pixelScale = view.dpr * zoom;
    renderStats.bucket = tintBucket;
    renderStats.totalResources = this.resourceDrawables ? this.resourceDrawables.length : 0;
    renderStats.totalBuildings = this.world.buildings.length;
    renderStats.totalUnits = this.world.units.length;
    const terrainStart = performance.now();
    const offsetScreenX = view.width / 2 - (camera.x + this.offsetX) * zoom;
    const offsetScreenY = view.height / 2 - camera.y * zoom;

    ctx.setTransform(
      view.dpr * zoom,
      0,
      0,
      view.dpr * zoom,
      view.dpr * offsetScreenX,
      view.dpr * offsetScreenY
    );
    ctx.imageSmoothingEnabled = true;
    // Высокое качество включаем только для юнитов и зданий; terrain и
    // масштабированные спрайты сцены рисуются обычным сглаживанием.
    ctx.imageSmoothingQuality = "low";

    // Рисуем только видимую часть большой изометрической карты.
    const pad = 96;
    const halfW = view.width / (2 * zoom);
    const halfH = view.height / (2 * zoom);
    const centerX = camera.x + this.offsetX;
    const sourceX = Math.max(0, Math.floor(centerX - halfW - pad));
    const sourceY = Math.max(0, Math.floor(camera.y - halfH - pad));
    const sourceRight = Math.min(
      this.terrain.width,
      Math.ceil(centerX + halfW + pad)
    );
    const sourceBottom = Math.min(
      this.terrain.height,
      Math.ceil(camera.y + halfH + pad)
    );
    const sourceW = sourceRight - sourceX;
    const sourceH = sourceBottom - sourceY;
    if (sourceW > 0 && sourceH > 0) {
      ctx.drawImage(
        this.terrain,
        sourceX,
        sourceY,
        sourceW,
        sourceH,
        sourceX,
        sourceY,
        sourceW,
        sourceH
      );
    }
    renderStats.terrainMs = performance.now() - terrainStart;

    for (const unit of this.world.units) {
      if (unit.hidden) continue;
      if (state.selected.has(unit.id)) drawPath(ctx, unit, this.offsetX);
    }

    const buildStart = performance.now();
    const firstResource = this.world.resourceNodes[0]?.id || 0;
    const lastResource =
      this.world.resourceNodes[this.world.resourceNodes.length - 1]?.id || 0;
    const resourceSignature = `${this.world.resourceNodes.length}:${this.world.terrainVersion}:${firstResource}:${lastResource}`;
    if (
      !this.resourceDrawables ||
      resourceSignature !== this.resourceSignature
    ) {
      this.resourceDrawables = createResourceDrawables(this.world);
      this.resourceSignature = resourceSignature;
    }
    renderStats.totalResources = this.resourceDrawables.length;

    // Если юнит находится за зданием, оно становится полупрозрачным (65%),
    // чтобы юнит было видно; стройка плавно проявляется по мере готовности.
    const occluding = findOccludingBuildings(
      this.world,
      this.offsetX,
      state.localTeam
    );
    const occludingTrees = findOccludingTrees(
      this.world,
      this.offsetX,
      state.localTeam
    );
    const drawables = this.drawables;
    drawables.length = 0;
    // Отсечение всего, что за пределами экрана (с запасом под высоту спрайта):
    // на большой карте иначе каждый кадр рисуются сотни невидимых деревьев.
    const viewLeft = centerX - halfW;
    const viewRight = centerX + halfW;
    const viewTop = camera.y - halfH;
    const viewBottom = camera.y + halfH;
    const visibleAt = (x, y, top, side, bottom) =>
      x >= viewLeft - side &&
      x <= viewRight + side &&
      y >= viewTop - top &&
      y <= viewBottom + bottom;
    for (const resource of this.resourceDrawables) {
      const point = tileToProjected(resource.tx, resource.ty);
      const x = point.x + this.offsetX;
      let top = 55;
      let side = 45;
      if (resource.type === "tree") {
        top = 165;
        side = 60;
      } else if (resource.type === "fish") {
        top = 45;
        side = 40;
      }
      if (!visibleAt(x, point.y, top, side, 25)) continue;
      drawables.push(resource);
    }

    for (const building of this.world.buildings) {
      const point = tileToProjected(building.tx + building.w / 2, building.ty + building.h / 2);
      const x = point.x + this.offsetX;
      if (!visibleAt(x, point.y, 165, 110, 55)) continue;
      // Ферма — плоское поле: рисуем её до крестьян, которые ходят по клеткам поля.
      const depth =
        building.kind === "farm"
          ? building.tx + building.ty - 0.5
          : building.tx + building.w + building.ty + building.h;
      drawables.push({
        type: "building",
        ...building,
        depth
      });
    }

    for (const unit of this.world.units) {
      // Крестьяне внутри шахты скрыты, пока не наберут ресурс.
      if (unit.hidden) continue;
      if (!canTeamSeeUnit(this.world, unit, state.localTeam)) continue;
      const point = tileToProjected(unit.x / SUB, unit.y / SUB);
      const x = point.x + this.offsetX;
      if (!visibleAt(x, point.y, 95, 65, 35)) continue;
      drawables.push({
        type: "unit",
        unit,
        // Выбранный юнит рисуем поверх зданий, иначе его скрывает крыша.
        depth: (unit.x + unit.y) / SUB + (state.selected.has(unit.id) ? 10000 : 0)
      });
    }
    renderStats.buildMs = performance.now() - buildStart;

    const sortStart = performance.now();
    drawables.sort((first, second) => first.depth - second.depth);
    renderStats.sortMs = performance.now() - sortStart;
    renderStats.visible = drawables.length;
    for (const object of drawables) {
      if (object.type === "unit") renderStats.visibleUnits += 1;
      else if (object.type === "building") renderStats.visibleBuildings += 1;
      else if (object.type === "tree") renderStats.visibleTrees += 1;
      else renderStats.visibleResources += 1;
    }
    const sceneStart = performance.now();

    const farmLayouts = collectFarmLayouts(this.world, this.offsetX);
    for (const object of drawables) {
      if (object.type === "building") {
        let alpha = buildingConstructionAlpha(object);
        if (occluding.has(object.id)) alpha = Math.min(alpha, 0.65);
        ctx.globalAlpha = alpha;
        drawBuilding(ctx, object, this.offsetX, ownerColor(this.world, object.owner));
        ctx.globalAlpha = 1;
        if (object.progress < BUILD_PROGRESS_MAX) {
          drawBuildingProgress(ctx, object, this.offsetX);
        }
      } else if (object.type === "tree") {
        const treeAlpha = occludingTrees.has(object.node?.id)
          ? OCCLUDING_TREE_ALPHA
          : 1;
        ctx.globalAlpha = treeAlpha;
        drawTree(ctx, object, this.offsetX);
        ctx.globalAlpha = 1;
        drawNodeStatus(ctx, object, this.offsetX);
      } else if (object.type === "rock") {
        drawRock(ctx, object, this.offsetX);
        drawNodeStatus(ctx, object, this.offsetX);
      } else if (object.type === "berry") {
        drawBerry(ctx, object, this.offsetX);
        drawNodeStatus(ctx, object, this.offsetX);
      } else if (object.type === "fish") {
        drawFish(ctx, object, this.offsetX, state.now);
        drawNodeStatus(ctx, object, this.offsetX);
      } else if (object.type === "resource") {
        drawResource(ctx, object, this.offsetX);
        drawNodeStatus(ctx, object, this.offsetX);
      } else if (object.type === "unit") {
        drawUnit(
          ctx,
          object,
          this.offsetX,
          state.selected.has(object.unit.id),
          ownerColor(this.world, object.unit.owner),
          state.now,
          this.world,
          state.selectedEnemyUnitId === object.unit.id
        );
        const farm = findFarmForUnit(farmLayouts, object.unit);
        if (farm) {
          drawFarmCropOverlay2D(
            ctx,
            farm,
            object.unit,
            this.world,
            this.offsetX
          );
        }
      }
    }
    renderStats.sceneMs = performance.now() - sceneStart;
    const overlayStart = performance.now();

    for (const building of this.world.buildings) {
      if (
        building.rally &&
        building.owner === state.localSeat &&
        BUILDING_DEFS[building.kind]?.trains?.length
      ) {
        drawRallyMarker(
          ctx,
          building,
          this.offsetX,
          ownerColor(this.world, building.owner)
        );
      }
    }

    drawHealthBars(ctx, this.world, state, this.offsetX);
    drawEffects(ctx, this.world.effects, this.offsetX, this.world);

    if (state.selectedResourceId) {
      const node = this.world.resourceNodes.find((item) => item.id === state.selectedResourceId);
      if (node) drawResourceSelection(ctx, node, this.offsetX, zoom);
    }

    if (state.selectedTile) {
      drawTileSelection(ctx, state.selectedTile, this.offsetX, zoom);
    }

    if (state.selectedBuildingId) {
      const building = this.world.buildings.find((item) => item.id === state.selectedBuildingId);
      if (building) {
        drawBuildingSelection(ctx, building, this.offsetX);
        drawTowerRadii(ctx, this.world, building, this.offsetX, zoom);
      }
    }

    if (state.placement?.kind === "tower") {
      drawTowerForbiddenTiles(ctx, this.world, this.offsetX, zoom);
    }
    if (state.placement) {
      drawPlacementGhost(ctx, state.placement, this.offsetX, zoom);
    }

    if (state.hover) this.drawHover(ctx, state.hover, zoom);
    if (state.marker) drawMarker(ctx, state.marker, this.offsetX, state.now);
    renderStats.overlayMs = performance.now() - overlayStart;

    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    if (state.selectionRect) drawSelectionBox(ctx, view, state.selectionRect);
    renderStats.vignetteMs = 0;
    renderStats.unitCacheEntries = unitTintCache.map.size;
    renderStats.unitCacheBytes = unitTintCache.bytes;
    renderStats.buildingCacheEntries = buildingTintCache.map.size;
    renderStats.buildingCacheBytes = buildingTintCache.bytes;
    renderStats.scaledCacheEntries = scaledSpriteCache.map.size;
    renderStats.scaledCacheBytes = scaledSpriteCache.bytes;
    renderStats.totalMs = performance.now() - renderStart;
  }

  render(view, camera, state) {
    if (this.glScene && this.glScene.isUsable()) {
      renderStats.glActive = 1;
      this.renderGL(view, camera, state);
      return;
    }
    renderStats.glActive = 0;
    this.render2D(this.ctx2d, view, camera, state);
  }

  // Полностью WebGL2-рендер: terrain, все спрайты (ресурсы/здания/юниты/эффекты)
  // в глубинной сортировке, цветные фигуры UI и виньетка — один canvas без 2D-слоя.
  renderGL(view, camera, state) {
    const renderStart = performance.now();
    renderStats.terrainMs = 0;
    renderStats.buildMs = 0;
    renderStats.sortMs = 0;
    renderStats.sceneMs = 0;
    renderStats.overlayMs = 0;
    renderStats.vignetteMs = 0;
    renderStats.visible = 0;
    renderStats.visibleUnits = 0;
    renderStats.visibleBuildings = 0;
    renderStats.visibleTrees = 0;
    renderStats.visibleResources = 0;
    renderStats.tintMisses = 0;
    renderStats.tintMs = 0;
    renderStats.scaledMisses = 0;
    renderStats.scaledMs = 0;

    const gl = this.glScene;
    const zoom = camera.zoom;
    setRenderPixelScale(view.dpr * zoom);
    renderStats.pixelScale = view.dpr * zoom;
    renderStats.bucket = tintBucket;
    renderStats.totalBuildings = this.world.buildings.length;
    renderStats.totalUnits = this.world.units.length;

    const terrainStart = performance.now();
    if (this.terrainGlFullDirty) {
      gl.setTerrain(this.terrain);
      this.terrainGlFullDirty = false;
      this.terrainGlDirtyTiles.length = 0;
    } else if (this.terrainGlDirtyTiles.length) {
      gl.updateTerrainTiles(this.terrain, this.terrainGlDirtyTiles, this.offsetX);
      this.terrainGlDirtyTiles.length = 0;
    }
    renderStats.terrainMs = performance.now() - terrainStart;

    const buildStart = performance.now();
    const halfW = view.width / (2 * zoom);
    const halfH = view.height / (2 * zoom);
    const centerX = camera.x + this.offsetX;
    const viewLeft = centerX - halfW;
    const viewRight = centerX + halfW;
    const viewTop = camera.y - halfH;
    const viewBottom = camera.y + halfH;
    const visibleAt = (x, y, top, side, bottom) =>
      x >= viewLeft - side &&
      x <= viewRight + side &&
      y >= viewTop - top &&
      y <= viewBottom + bottom;

    const firstResource = this.world.resourceNodes[0]?.id || 0;
    const lastResource =
      this.world.resourceNodes[this.world.resourceNodes.length - 1]?.id || 0;
    const resourceSignature = `${this.world.resourceNodes.length}:${this.world.terrainVersion}:${firstResource}:${lastResource}`;
    if (!this.resourceDrawables || resourceSignature !== this.resourceSignature) {
      this.resourceDrawables = createResourceDrawables(this.world);
      this.resourceSignature = resourceSignature;
    }
    renderStats.totalResources = this.resourceDrawables.length;

    // Переиспользуем массивы между кадрами, чтобы меньше нагружать GC.
    const visibleResources = this.visibleResources || (this.visibleResources = []);
    const visibleBuildings = this.visibleBuildings || (this.visibleBuildings = []);
    const visibleUnits = this.visibleUnits || (this.visibleUnits = []);
    visibleResources.length = 0;
    visibleBuildings.length = 0;
    visibleUnits.length = 0;
    for (const resource of this.resourceDrawables) {
      const point = tileToProjected(resource.tx, resource.ty);
      const x = point.x + this.offsetX;
      let top = 55;
      let side = 45;
      if (resource.type === "tree") {
        top = 165;
        side = 60;
      } else if (resource.type === "fish") {
        top = 45;
        side = 40;
      }
      if (!visibleAt(x, point.y, top, side, 25)) continue;
      visibleResources.push(resource);
    }

    for (const building of this.world.buildings) {
      const point = tileToProjected(
        building.tx + building.w / 2,
        building.ty + building.h / 2
      );
      const x = point.x + this.offsetX;
      if (!visibleAt(x, point.y, 165, 110, 55)) continue;
      const depth =
        building.kind === "farm"
          ? building.tx + building.ty - 0.5
          : building.tx + building.w + building.ty + building.h;
      visibleBuildings.push({ ...building, type: "building", depth });
    }

    for (const unit of this.world.units) {
      if (unit.hidden) continue;
      if (!canTeamSeeUnit(this.world, unit, state.localTeam)) continue;
      const point = tileToProjected(unit.x / SUB, unit.y / SUB);
      const x = point.x + this.offsetX;
      if (!visibleAt(x, point.y, 95, 65, 35)) continue;
      visibleUnits.push({
        type: "unit",
        unit,
        depth:
          (unit.x + unit.y) / SUB +
          (state.selected.has(unit.id) ? 10000 : 0)
      });
    }

    renderStats.visible =
      visibleResources.length + visibleBuildings.length + visibleUnits.length;
    renderStats.visibleUnits = visibleUnits.length;
    renderStats.visibleBuildings = visibleBuildings.length;
    let treeCount = 0;
    for (const resource of visibleResources) {
      if (resource.type === "tree") treeCount += 1;
    }
    renderStats.visibleTrees = treeCount;
    renderStats.visibleResources = visibleResources.length - treeCount;
    renderStats.buildMs = performance.now() - buildStart;

    const sceneStart = performance.now();
    const groundBatch = this.groundBatch || (this.groundBatch = new ShapeBatch());
    const midBatch = this.midBatch || (this.midBatch = new ShapeBatch());
    const uiBatch = this.uiBatch || (this.uiBatch = new ShapeBatch());
    groundBatch.reset();
    midBatch.reset();
    uiBatch.reset();

    const sceneSprites = this.sceneSprites || (this.sceneSprites = []);
    const effectSprites = this.effectSprites || (this.effectSprites = []);
    const entries = this.entries || (this.entries = []);
    sceneSprites.length = 0;
    effectSprites.length = 0;
    entries.length = 0;

    // В «Набегах» заранее греем листы анимаций юнитов следующей волны:
    // Worker готовит их в фоне, пока игрок ещё не видит врага.
    const raids = this.world.mode === "raids" ? this.world.raids : null;
    const nextTick = raids?.nextWaveTick;
    const nextPlan = raids && nextTick != null ? RAID_WAVE_PLAN[raids.wave] : null;
    if (
      nextPlan?.units &&
      nextTick - this.world.tick <= RAID_WARNING_TICKS + 200
    ) {
      for (const type of Object.keys(nextPlan.units)) {
        for (const kind of ["walk", "attack"]) {
          const key = `anim/${type}/${kind}`;
          const box = getArtBox(key);
          if (box) gl.prefetch(key, box);
        }
      }
    }

    for (const unit of this.world.units) {
      if (unit.hidden) continue;
      if (state.selected.has(unit.id)) {
        addPathShapes(groundBatch, unit, this.offsetX);
      }
    }

    for (const resource of visibleResources) entries.push(resource);
    for (const building of visibleBuildings) entries.push(building);
    for (const unitObject of visibleUnits) entries.push(unitObject);
    entries.sort((first, second) => first.depth - second.depth);

    const occluding = findOccludingBuildings(
      this.world,
      this.offsetX,
      state.localTeam
    );
    const occludingTrees = findOccludingTrees(
      this.world,
      this.offsetX,
      state.localTeam
    );
    const farmLayouts = collectFarmLayouts(this.world, this.offsetX);
    for (const item of entries) {
      if (item.type === "unit") {
        addUnitToScene(
          item.unit,
          state.selected.has(item.unit.id),
          state.now,
          this.world,
          this.offsetX,
          sceneSprites,
          groundBatch,
          gl,
          state.selectedEnemyUnitId === item.unit.id
        );
        const farm = findFarmForUnit(farmLayouts, item.unit);
        if (farm) {
          addFarmCropOverlaySprite(
            farm,
            item.unit,
            this.world,
            sceneSprites,
            this.offsetX
          );
        }
      } else if (item.type === "building") {
        addBuildingToScene(
          item,
          this.world,
          occluding,
          this.offsetX,
          sceneSprites,
          groundBatch
        );
      } else if (item.type === "fish") {
        addFishToScene(item, state.now, this.offsetX, sceneSprites, groundBatch);
      } else {
        addResourceToScene(
          item,
          this.offsetX,
          sceneSprites,
          groundBatch,
          occludingTrees
        );
      }
    }

    for (const building of this.world.buildings) {
      if (
        building.rally &&
        building.owner === state.localSeat &&
        BUILDING_DEFS[building.kind]?.trains?.length
      ) {
        addRallyMarkerShapes(
          midBatch,
          building,
          this.offsetX,
          ownerColor(this.world, building.owner)
        );
      }
    }
    addHealthBars(midBatch, this.world, state, this.offsetX);

    for (const building of visibleBuildings) {
      if (building.progress < BUILD_PROGRESS_MAX) {
        addBuildingProgressShapes(uiBatch, building, this.offsetX);
      }
    }
    for (const resource of visibleResources) {
      addNodeStatusShapes(uiBatch, resource, this.offsetX);
    }

    addEffectsGL(
      this.world.effects,
      this.offsetX,
      this.world,
      effectSprites,
      uiBatch,
      gl
    );

    if (state.selectedResourceId) {
      const node = this.world.resourceNodes.find(
        (item) => item.id === state.selectedResourceId
      );
      if (node) addResourceSelectionShapes(uiBatch, node, this.offsetX, zoom);
    }
    if (state.selectedTile) {
      addTileSelectionShapes(uiBatch, state.selectedTile, this.offsetX, zoom);
    }
    if (state.selectedBuildingId) {
      const building = this.world.buildings.find(
        (item) => item.id === state.selectedBuildingId
      );
      if (building) {
        addBuildingSelectionShapes(uiBatch, building, this.offsetX);
        addTowerRadiiShapes(uiBatch, this.world, building, this.offsetX, zoom);
      }
    }
    if (state.placement?.kind === "tower") {
      addTowerForbiddenTilesShapes(uiBatch, this.world, this.offsetX, zoom);
    }
    if (state.placement) {
      addPlacementGhostShapes(uiBatch, state.placement, this.offsetX, zoom);
    }
    if (state.hover) {
      addHoverShapes(uiBatch, state.hover, this.offsetX, zoom);
    }
    if (state.marker) {
      addMarkerShapes(uiBatch, state.marker, this.offsetX, state.now);
    }
    if (state.selectionRect) {
      addSelectionBoxShapes(
        uiBatch,
        view,
        camera,
        this.offsetX,
        zoom,
        state.selectionRect
      );
    }
    renderStats.overlayMs = performance.now() - sceneStart;

    const glStart = performance.now();
    gl.beginFrame(view, camera, this.offsetX);
    gl.drawTerrain(view, camera, this.offsetX);
    gl.drawShapes(groundBatch);
    gl.drawSprites(sceneSprites);
    gl.drawShapes(midBatch);
    gl.drawSprites(effectSprites);
    gl.drawShapes(uiBatch);
    gl.drawVignette();
    renderStats.sceneMs = performance.now() - glStart;
    const glStats = gl.getFrameStats();
    renderStats.glUploads = glStats.uploads;
    renderStats.glUploadMs = glStats.uploadMs;
    renderStats.glUploadMB = glStats.uploadMB;
    renderStats.glTexMs = glStats.texMs;
    renderStats.glMipMs = glStats.mipMs;
    renderStats.glUploadKey = glStats.uploadKey;
    renderStats.glPendingUploads = glStats.pending;
    renderStats.glEvictions = glStats.evictions;
    renderStats.glDrawCalls = glStats.drawCalls;
    renderStats.glTextureMB = glStats.textureMB;

    renderStats.unitCacheEntries = unitTintCache.map.size;
    renderStats.unitCacheBytes = unitTintCache.bytes;
    renderStats.buildingCacheEntries = buildingTintCache.map.size;
    renderStats.buildingCacheBytes = buildingTintCache.bytes;
    renderStats.scaledCacheEntries = scaledSpriteCache.map.size;
    renderStats.scaledCacheBytes = scaledSpriteCache.bytes;
    renderStats.totalMs = performance.now() - renderStart;
  }
}

const MOUNTED_SET = new Set(["lightCavalry", "horseArcher", "knight"]);

// Правила перекраски в фрагментном шейдере (совпадают с unitClothPixel /
// правилами зданий из прежнего 2D-рендера, но без масок и getImageData).
const BUILDING_TINT_RULE = {
  id: "building",
  hueMin: 185,
  hueMax: 265,
  satMin: 0.35,
  satMax: 99,
  valMin: 0.12,
  valMax: 99,
  kScale: 1 / 0.62,
  kMin: 0,
  kMax: 10
};
const TINT_RULE_GREEN = {
  id: "unit-green",
  hueMin: 70,
  hueMax: 190,
  satMin: 0.12,
  satMax: 99,
  valMin: 0.08,
  valMax: 99,
  kScale: 2,
  kMin: 0.28,
  kMax: 1.5
};
const TINT_RULE_STEEL = {
  id: "unit-steel",
  hueMin: 185,
  hueMax: 265,
  satMin: 0.3,
  satMax: 99,
  valMin: 0.25,
  valMax: 99,
  kScale: 2,
  kMin: 0.28,
  kMax: 1.5
};
const TINT_RULE_VILLAGER = {
  id: "unit-villager",
  hueMin: 10,
  hueMax: 48,
  satMin: 0.24,
  satMax: 0.68,
  valMin: 0.18,
  valMax: 0.6,
  kScale: 2,
  kMin: 0.28,
  kMax: 1.5
};

function unitTintRule(unitType) {
  if (
    unitType === "archer" ||
    unitType === "militia" ||
    unitType === "lightCavalry" ||
    unitType === "horseArcher"
  ) {
    return TINT_RULE_GREEN;
  }
  if (unitType === "swordsman" || unitType === "knight") return TINT_RULE_STEEL;
  if (unitType === "villager") return TINT_RULE_VILLAGER;
  return null;
}

function pushSpriteFromBox(sprites, key, dx, dy, height, options = {}) {
  const img = getArt(key);
  const box = getArtBox(key);
  if (!img || !box) return false;
  const imgW = img.naturalWidth || box.w;
  const imgH = img.naturalHeight || box.h;
  const width = options.width ?? height * (box.cw / box.ch);
  let u0 = box.x / imgW;
  let u1 = (box.x + box.cw) / imgW;
  const v0 = box.y / imgH;
  const v1 = (box.y + box.ch) / imgH;
  if (options.flip) {
    const tmp = u0;
    u0 = u1;
    u1 = tmp;
  }
  sprites.push({
    key,
    useTint: false,
    color: [1, 1, 1],
    left: dx,
    top: dy,
    w: width,
    h: height,
    u0,
    u1,
    v0,
    v1,
    alpha: options.alpha === undefined ? 1 : options.alpha
  });
  return true;
}

function pushSheetSprite(
  sprites,
  key,
  colorHex,
  frame,
  dir,
  targetW,
  targetH,
  dx,
  dy,
  alpha = 1,
  rule = null
) {
  const img = getArt(key);
  const box = getArtBox(key);
  if (!box?.frameW) return false;
  // В WebGL лист может быть подготовлен в Worker без декодирования полного
  // исходника в art.js — тогда размеры берём из meta.json.
  const imgW = img?.naturalWidth || box.w;
  const imgH = img?.naturalHeight || box.h;
  const fw = box.frameW;
  const fh = box.frameH;
  sprites.push({
    key,
    useTint: Boolean(rule),
    rule,
    color: colorToRgb(colorHex),
    left: dx,
    top: dy,
    w: targetW,
    h: targetH,
    u0: (frame * fw) / imgW,
    u1: (frame * fw + fw) / imgW,
    v0: (dir * fh) / imgH,
    v1: (dir * fh + fh) / imgH,
    alpha
  });
  return true;
}

function addResourceToScene(
  resource,
  offsetX,
  sprites,
  groundBatch,
  occludingTrees = null
) {
  const point = pointAt(resource.tx, resource.ty, offsetX);
  if (resource.type === "tree") {
    if (resource.node?.depleted) return;
    const scale = resource.scale;
    const tx = resource.node?.tx ?? 0;
    const ty = resource.node?.ty ?? 0;
    const jitter = 0.94 + hash2(tx * 13 + 1, ty * 17 + 2) * 0.12;
    const height = 112 * scale * jitter;
    const baseY = point.y + 3;
    groundBatch.ellipseFill(
      point.x,
      baseY + 1,
      height * 0.3,
      height * 0.1,
      "rgba(38, 58, 26, 0.18)",
      16
    );
    const box = getArtBox("resource/tree");
    if (!box) return;
    const width = height * (box.cw / box.ch);
    const flip = hash2(tx * 7 + 3, ty * 11 + 5) >= 0.5;
    const alpha =
      occludingTrees && resource.node && occludingTrees.has(resource.node.id)
        ? OCCLUDING_TREE_ALPHA
        : 1;
    pushSpriteFromBox(
      sprites,
      "resource/tree",
      point.x - width / 2,
      baseY - height,
      height,
      { flip, alpha }
    );
  } else if (resource.type === "rock") {
    const height = 28 * resource.scale;
    const box = getArtBox("resource/rock");
    if (!box) return;
    const width = height * (box.cw / box.ch);
    pushSpriteFromBox(
      sprites,
      "resource/rock",
      point.x - width / 2,
      point.y + TILE_H / 2 - 1 - height,
      height
    );
  } else if (resource.type === "berry") {
    const height = 26 * resource.scale;
    groundBatch.ellipseFill(
      point.x,
      point.y + 4,
      11 * resource.scale,
      4.2 * resource.scale,
      "rgba(38, 58, 26, 0.16)",
      14
    );
    const box = getArtBox("resource/berry");
    if (!box) return;
    const width = height * (box.cw / box.ch);
    pushSpriteFromBox(
      sprites,
      "resource/berry",
      point.x - width / 2,
      point.y + 3 - height,
      height
    );
  } else if (resource.type === "resource") {
    const key = resource.kind === "gold" ? "resource/gold" : "resource/iron";
    const box = getArtBox(key);
    if (!box) return;
    const height = 30;
    const width = height * (box.cw / box.ch);
    pushSpriteFromBox(
      sprites,
      key,
      point.x - width / 2,
      point.y + TILE_H / 2 - 1 - height,
      height
    );
  }
}

function addFishToScene(resource, now, offsetX, sprites, groundBatch) {
  const point = pointAt(resource.tx, resource.ty, offsetX);
  const scale = resource.scale;
  const nodeId = resource.node?.id || 0;
  const dir = nodeId % 2 === 1 ? -1 : 1;
  const waterline = point.y + 1;
  const period = 3600;
  const jumpStart = 1000;
  const jumpDuration = 1200;
  const cycle = (now + nodeId * 1370) % period;
  const jumpProgress = (cycle - jumpStart) / jumpDuration;
  const u = Math.max(0, Math.min(1, jumpProgress));
  const jumping = jumpProgress > 0 && jumpProgress < 1;
  const edgeX = 14 * scale * dir;
  const startX = point.x - edgeX;
  const endX = point.x + edgeX;

  const addRipples = (x, age, duration) => {
    if (age < 0 || age > duration) return;
    const progress = age / duration;
    for (let ring = 0; ring < 2; ring++) {
      const p = Math.min(1, progress + ring * 0.18);
      const alpha = (1 - p) * (1 - progress * 0.4) * 0.55;
      groundBatch.ellipseStroke(
        x,
        waterline + 1,
        (3 + p * 7) * scale,
        (1.2 + p * 2.8) * scale,
        1,
        `rgba(225, 246, 255, ${alpha})`,
        16
      );
    }
  };
  addRipples(startX, cycle - jumpStart, 520);
  addRipples(endX, cycle - (jumpStart + jumpDuration), 680);
  for (const x of [startX, endX]) {
    const idle = (now * 0.00045 + x * 0.01 + nodeId * 0.17) % 1;
    const alpha = (1 - idle) * 0.16;
    groundBatch.ellipseStroke(
      x,
      waterline + 1,
      (3 + idle * 6) * scale,
      (1.1 + idle * 2.2) * scale,
      1,
      `rgba(220, 245, 255, ${alpha})`,
      16
    );
  }
  if (!jumping) return;
  const img = getArt("resource/fish");
  const box = getArtBox("resource/fish");
  if (!img || !box) return;
  const jump = Math.sin(Math.PI * u);
  const x = startX + (endX - startX) * u;
  const centerY = waterline + 4 * scale - jump * 13 * scale;
  const angle = -0.75 + u * 1.5;
  const height = 6 * scale;
  const width = height * (box.cw / box.ch);
  const hw = width / 2;
  const hh = height / 2;
  const cs = Math.cos(angle);
  const sn = Math.sin(angle);
  const xf = (lu, lv) => {
    const px = -lu;
    const py = lv;
    return {
      x: x + dir * (cs * px - sn * py),
      y: centerY + (sn * px + cs * py)
    };
  };
  const TL = xf(-hw, -hh);
  const TR = xf(hw, -hh);
  const BL = xf(-hw, hh);
  const BR = xf(hw, hh);
  const imgW = img.naturalWidth || box.w;
  const imgH = img.naturalHeight || box.h;
  sprites.push({
    key: "resource/fish",
    useTint: false,
    color: [1, 1, 1],
    corners: [TL.x, TL.y, TR.x, TR.y, BL.x, BL.y, BR.x, BR.y],
    u0: box.x / imgW,
    u1: (box.x + box.cw) / imgW,
    v0: box.y / imgH,
    v1: (box.y + box.ch) / imgH,
    alpha: 1
  });
}

function addBuildingToScene(building, world, occluding, offsetX, sprites, groundBatch) {
  const art = buildingSprite(building);
  const center = pointAt(
    building.tx + building.w / 2,
    building.ty + building.h / 2,
    offsetX
  );
  const artScale = BUILDING_ART_SCALE[building.kind] ?? 1;
  if (!art) return;
  const front =
    artScale !== 1
      ? {
          x: center.x,
          y: center.y + (((building.w + building.h) * TILE_H) / 4) * artScale
        }
      : pointAt(
          building.tx + building.w,
          building.ty + building.h,
          offsetX
        );
  const key = art.key;
  const img = getArt(key);
  const box = getArtBox(key);
  if (!img || !box) return;
  const imgW = img.naturalWidth || box.w;
  const imgH = img.naturalHeight || box.h;
  let alpha = buildingConstructionAlpha(building);
  if (occluding.has(building.id)) alpha = Math.min(alpha, 0.65);
  const anchorY = front.y + 6;
  sprites.push({
    key,
    useTint: true,
    rule: BUILDING_TINT_RULE,
    color: colorToRgb(ownerColor(world, building.owner)),
    left: front.x - art.w / 2,
    top: anchorY - art.h,
    w: art.w,
    h: art.h,
    u0: box.x / imgW,
    u1: (box.x + box.cw) / imgW,
    v0: box.y / imgH,
    v1: (box.y + box.ch) / imgH,
    alpha
  });
}

function resolveUnitForScene(unit, selected, now, world, offsetX, glScene = null) {
  const point = pointAt(unit.x / SUB, unit.y / SUB, offsetX);
  const mounted = MOUNTED_SET.has(unit.type);
  const scale = mounted ? 1.15 : 1;
  const moving =
    Boolean(unit.moving) ||
    (Array.isArray(unit.path) && unit.pathIndex < unit.path.length);
  const taskType =
    typeof unit.task === "string" ? unit.task : unit.task?.type || null;
  const attackTask = taskType === "attack" || (unit.cooldown || 0) > 0;
  const attacking = !moving && attackTask;
  const attackingWalk =
    moving && taskType === "attack" && (unit.cooldown || 0) > 0;

  let dir = unitFacing.get(unit.id) ?? 0;
  const prev = unitPrevPos.get(unit.id);
  if (prev) {
    const dx = unit.x - prev.x;
    const dy = unit.y - prev.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.002) {
      const sx = dx - dy;
      const sy = dx + dy;
      if (Math.abs(sx) + Math.abs(sy) > 0.0001) {
        const angle = Math.atan2(sy, sx);
        dir = ((Math.round((Math.PI / 2 - angle) / (Math.PI / 4)) % 8) + 8) % 8;
        unitFacing.set(unit.id, dir);
      }
    }
  }
  unitPrevPos.set(unit.id, { x: unit.x, y: unit.y });

  if (moving && Array.isArray(unit.path) && unit.pathIndex < unit.path.length) {
    const next = unit.path[unit.pathIndex];
    const dx = next.x - unit.x;
    const dy = next.y - unit.y;
    if (Math.abs(dx) + Math.abs(dy) > 0.0001) {
      const sx = dx - dy;
      const sy = dx + dy;
      const angle = Math.atan2(sy, sx);
      dir = ((Math.round((Math.PI / 2 - angle) / (Math.PI / 4)) % 8) + 8) % 8;
      unitFacing.set(unit.id, dir);
    }
  }

  // Наличие листа в meta.json (без запроса загрузки/текстуры): выбор действия
  // не должен зависеть от того, успела ли текстура загрузиться в GPU, иначе
  // простаивающий юнит может запросить лист атаки вместо ходьбы.
  const sheetExists = (name) => {
    const sheetBox = getArtBox(`anim/${unit.type}/${name}`);
    return Boolean(sheetBox && sheetBox.frameW > 0);
  };

  const work =
    unit.work !== undefined
      ? unit.work
        ? { action: unit.work, x: unit.workX, y: unit.workY }
        : null
      : world
        ? getUnitWork(world, unit)
        : null;
  if (work && !moving && work.x != null && work.y != null) {
    const dx = work.x - unit.x / SUB;
    const dy = work.y - unit.y / SUB;
    if (Math.abs(dx) + Math.abs(dy) > 0.0001) {
      const sx = dx - dy;
      const sy = dx + dy;
      const angle = Math.atan2(sy, sx);
      dir = ((Math.round((Math.PI / 2 - angle) / (Math.PI / 4)) % 8) + 8) % 8;
      unitFacing.set(unit.id, dir);
    }
  }

  const carriage =
    unit.type === "villager" && (unit.carry || 0) > 0 && sheetExists("carry");
  let animKind = "idle";
  if (attacking) animKind = "attack";
  else if (attackingWalk) animKind = "attack_walk";
  else if (moving) animKind = carriage ? "carry" : "walk";
  else if (work && sheetExists(work.action)) animKind = work.action;
  else if (carriage) animKind = sheetExists("idle_carry") ? "idle_carry" : "carry";
  else animKind = sheetExists("idle") ? "idle" : "walk";
  if (!sheetExists(animKind)) {
    if (animKind === "idle") {
      animKind = sheetExists("walk") ? "walk" : "idle";
    } else if (animKind === "idle_carry") {
      animKind = sheetExists("carry") ? "carry" : "walk";
    } else if (animKind === "attack_walk" && sheetExists("walk")) animKind = "walk";
    else if (animKind !== "walk" && sheetExists("attack")) animKind = "attack";
    else animKind = "walk";
  }
  const key = `anim/${unit.type}/${animKind}`;
  const box = getArtBox(key);
  // Крупные листы готовятся сразу в Worker по метаданным (без art.js и без
  // декодирования полного исходника на главном потоке) и грузятся в GPU
  // асинхронно; пока текстура готовится, рисуем статичный спрайт.
  const sheetReady = Boolean(
    box?.frameW > 0 && glScene && glScene.isTextureReady(key, box)
  );
  let frame = 0;
  let targetH = 0;
  let targetW = 0;
  if (sheetReady) {
    const frames = box.frames || 1;
    const fps = box.fps || 8;
    const animated = moving || attacking || Boolean(work);
    frame = animated
      ? Math.floor(now / (1000 / fps) + unit.id * 0.37) % frames
      : 0;
    const fw = box.frameW;
    const fh = box.frameH;
    const bodyH = box.bodyH || fh;
    targetH = (mounted ? 46 : 32) * (fh / bodyH);
    targetW = targetH * (fw / fh);
  }
  const staticArt = spriteLayoutByHeight(`unit/${unit.type}`, mounted ? 46 : 32);
  const bob = moving ? Math.sin(now * 0.02 + unit.id) * 1.2 : 0;
  return {
    point,
    mounted,
    scale,
    dir,
    key,
    box,
    sheetReady,
    frame,
    targetW,
    targetH,
    staticArt,
    bob
  };
}

function addUnitToScene(
  unit,
  selected,
  now,
  world,
  offsetX,
  sprites,
  groundBatch,
  glScene = null,
  selectedEnemy = false
) {
  const info = resolveUnitForScene(unit, selected, now, world, offsetX, glScene);
  if (selected || selectedEnemy) {
    groundBatch.ellipseStroke(
      info.point.x,
      info.point.y,
      9 * info.scale,
      4.5 * info.scale,
      2,
      selected
        ? "rgba(255, 224, 138, 0.95)"
        : "rgba(255, 107, 90, 0.95)",
      24
    );
  }
  const color = ownerColor(world, unit.owner);
  if (info.sheetReady) {
    const added = pushSheetSprite(
      sprites,
      info.key,
      color,
      info.frame,
      info.dir,
      info.targetW,
      info.targetH,
      info.point.x - info.targetW / 2,
      info.point.y + 3 - info.targetH,
      1,
      unitTintRule(unit.type)
    );
    if (added) return;
  }
  if (info.staticArt && info.staticArt.img) {
    const art = info.staticArt;
    const imgW = art.img.naturalWidth || art.box.w;
    const imgH = art.img.naturalHeight || art.box.h;
    sprites.push({
      key: `unit/${unit.type}`,
      useTint: false,
      color: [1, 1, 1],
      left: info.point.x - art.w / 2,
      top: info.point.y + 3 + info.bob - art.h,
      w: art.w,
      h: art.h,
      u0: art.box.x / imgW,
      u1: (art.box.x + art.box.cw) / imgW,
      v0: art.box.y / imgH,
      v1: (art.box.y + art.box.ch) / imgH,
      alpha: 1
    });
  }
}

function addPathShapes(batch, unit, offsetX) {
  if (!Array.isArray(unit.path) || unit.path.length === 0) return;
  const points = [pointAt(unit.x / SUB, unit.y / SUB, offsetX)];
  for (let index = unit.pathIndex; index < unit.path.length; index++) {
    const waypoint = unit.path[index];
    points.push(pointAt(waypoint.x / SUB, waypoint.y / SUB, offsetX));
  }
  batch.dashedPolyline(points, 1.5, 4, 4, "rgba(255, 224, 138, 0.4)");
}

function addHealthBar(batch, x, y, width, ratio) {
  const clamped = Math.max(0, Math.min(1, ratio));
  batch.rect(x - width / 2, y, width, 4, "rgba(0, 0, 0, 0.7)");
  const color =
    clamped > 0.6 ? "#6fca5a" : clamped > 0.3 ? "#d8b44d" : "#c75a4a";
  batch.rect(x - width / 2, y, width * clamped, 4, color);
  batch.rectStroke(x - width / 2, y, width, 4, 0.7, "rgba(255, 255, 255, 0.35)");
}

function addHealthBars(batch, world, state, offsetX) {
  for (const unit of world.units) {
    if (unit.hidden) continue;
    if (!canTeamSeeUnit(world, unit, state.localTeam)) continue;
    if (
      unit.hp >= unit.maxHp &&
      !state.selected.has(unit.id) &&
      state.selectedEnemyUnitId !== unit.id
    ) {
      continue;
    }
    const point = pointAt(unit.x / SUB, unit.y / SUB, offsetX);
    const mounted = MOUNTED_SET.has(unit.type);
    addHealthBar(
      batch,
      point.x,
      point.y - (mounted ? 50 : 36),
      22,
      unit.hp / unit.maxHp
    );
  }
  for (const building of world.buildings) {
    if (building.hp >= building.maxHp && state.selectedBuildingId !== building.id) continue;
    const point = pointAt(
      building.tx + building.w / 2,
      building.ty + building.h / 2,
      offsetX
    );
    const bodyHeight = buildingArtHeight(building);
    const width = building.kind === "town" ? 58 : 40;
    addHealthBar(
      batch,
      point.x,
      point.y - bodyHeight - 6,
      width,
      building.hp / building.maxHp
    );
  }
}

function addRallyMarkerShapes(batch, building, offsetX, color) {
  if (!building.rally) return;
  const point = pointAt(
    building.rally.x + 0.5,
    building.rally.y + 0.5,
    offsetX
  );
  batch.ellipseStroke(point.x, point.y + 2, 9, 4, 1, "rgba(255, 255, 255, 0.5)", 20);
  batch.line(point.x, point.y + 2, point.x, point.y - 24, 2, "#3d2c1c");
  batch.polygon(
    [
      { x: point.x, y: point.y - 24 },
      { x: point.x + 11, y: point.y - 20 },
      { x: point.x, y: point.y - 16 }
    ],
    color
  );
}

function addNodeStatusShapes(batch, object, offsetX) {
  const node = object.node;
  if (!node) return;
  const point = pointAt(object.tx, object.ty, offsetX);
  if (node.tier === "rich" && !node.depleted) {
    batch.ellipseStroke(
      point.x,
      point.y + 1,
      12,
      5,
      1.5,
      "rgba(226, 192, 107, 0.75)",
      24
    );
  }
  if (node.depleted && node.source !== "mine") {
    batch.ellipseStroke(point.x, point.y + 1, 12, 5, 2, "rgba(220, 90, 70, 0.9)", 24);
    const color = "rgba(240, 200, 120, 0.95)";
    batch.rect(point.x - 1.2, point.y - 37, 2.4, 6, color);
    batch.rect(point.x - 1.2, point.y - 29.5, 2.4, 2.6, color);
    return;
  }
  if (!node.infinite && node.maxAmount > 0 && node.amount / node.maxAmount < 0.3) {
    const ratio = Math.max(0, node.amount / node.maxAmount);
    batch.rect(point.x - 9, point.y - 24, 18, 3, "rgba(0, 0, 0, 0.65)");
    batch.rect(
      point.x - 9,
      point.y - 24,
      18 * ratio,
      3,
      ratio > 0.15 ? "#d8b44d" : "#c75a4a"
    );
  }
}

function addBuildingProgressShapes(batch, building, offsetX) {
  const point = pointAt(
    building.tx + building.w / 2,
    building.ty + building.h / 2,
    offsetX
  );
  const width = 40;
  const height = 5;
  const y = point.y - buildingArtHeight(building) - 4;
  batch.rect(point.x - width / 2, y, width, height, "rgba(0, 0, 0, 0.65)");
  batch.rect(
    point.x - width / 2,
    y,
    width * (building.progress / BUILD_PROGRESS_MAX),
    height,
    "#7fd05c"
  );
  batch.rectStroke(
    point.x - width / 2,
    y,
    width,
    height,
    1,
    "rgba(255, 255, 255, 0.45)"
  );
}

function diamondPoints(x, y) {
  return [
    { x, y },
    { x: x + TILE_W / 2, y: y + TILE_H / 2 },
    { x, y: y + TILE_H },
    { x: x - TILE_W / 2, y: y + TILE_H / 2 }
  ];
}

function addResourceSelectionShapes(batch, node, offsetX, zoom) {
  const point = tileToProjected(node.tx, node.ty);
  const points = diamondPoints(point.x + offsetX, point.y);
  batch.polygon(points, "rgba(255, 224, 138, 0.13)");
  batch.polygonStroke(points, 2 / zoom, "rgba(255, 224, 138, 0.95)", true);
}

function addTileSelectionShapes(batch, tile, offsetX, zoom) {
  const point = tileToProjected(tile.x, tile.y);
  const points = diamondPoints(point.x + offsetX, point.y);
  batch.polygon(points, "rgba(255, 224, 138, 0.08)");
  batch.dashedPolyline(
    points,
    1.5 / zoom,
    5 / zoom,
    4 / zoom,
    "rgba(255, 224, 138, 0.75)",
    true
  );
}

function addBuildingSelectionShapes(batch, building, offsetX) {
  const top = pointAt(building.tx, building.ty, offsetX);
  const right = pointAt(building.tx + building.w, building.ty, offsetX);
  const bottom = pointAt(building.tx + building.w, building.ty + building.h, offsetX);
  const left = pointAt(building.tx, building.ty + building.h, offsetX);
  batch.polygonStroke(
    [top, right, bottom, left],
    2,
    "rgba(255, 224, 138, 0.95)",
    true
  );
}

function addTowerRadiiShapes(batch, world, building, offsetX, zoom) {
  if (!building || building.kind !== "tower") return;
  const def = BUILDING_DEFS.tower;
  const center = pointAt(
    building.tx + building.w / 2,
    building.ty + building.h / 2,
    offsetX
  );
  const ring = (radius, stroke, fill) => {
    if (!(radius > 0)) return;
    const rx = (radius * TILE_W) / Math.SQRT2;
    const ry = (radius * TILE_H) / Math.SQRT2;
    batch.ellipseFill(center.x, center.y, rx, ry, fill, 48);
    batch.ellipseStroke(center.x, center.y, rx, ry, 2 / zoom, stroke, 48);
  };
  ring(
    def.range || 5,
    "rgba(238, 82, 66, 0.9)",
    "rgba(238, 82, 66, 0.08)"
  );
}

function addTowerForbiddenTilesShapes(batch, world, offsetX, zoom) {
  const forbidden = towerForbiddenTileSet(world);
  if (forbidden.size === 0) return;
  for (const key of forbidden) {
    const x = key % world.map.width;
    const y = Math.floor(key / world.map.width);
    const point = tileToProjected(x, y);
    const points = diamondPoints(point.x + offsetX, point.y);
    batch.polygon(points, "rgba(240, 205, 70, 0.30)");
    batch.polygonStroke(
      points,
      1.2 / zoom,
      "rgba(255, 225, 95, 0.78)",
      true
    );
  }
}

function addPlacementGhostShapes(batch, placement, offsetX, zoom) {
  const fill = placement.valid
    ? "rgba(120, 220, 120, 0.3)"
    : "rgba(220, 90, 70, 0.32)";
  const stroke = placement.valid
    ? "rgba(160, 255, 160, 0.95)"
    : "rgba(255, 120, 100, 0.95)";
  for (let y = placement.ty; y < placement.ty + placement.h; y++) {
    for (let x = placement.tx; x < placement.tx + placement.w; x++) {
      const point = tileToProjected(x, y);
      const points = diamondPoints(point.x + offsetX, point.y);
      batch.polygon(points, fill);
      batch.polygonStroke(points, 1.5 / zoom, stroke, true);
    }
  }
}

function addHoverShapes(batch, hover, offsetX, zoom) {
  const point = tileToProjected(hover.x, hover.y);
  const points = diamondPoints(point.x + offsetX, point.y);
  batch.polygon(points, "rgba(255, 224, 138, 0.14)");
  batch.polygonStroke(points, 2 / zoom, "rgba(255, 224, 138, 0.95)", true);
}

function addMarkerShapes(batch, marker, offsetX, now) {
  const point = pointAt(marker.x / SUB, marker.y / SUB, offsetX);
  const pulse = 0.5 + 0.5 * Math.sin(now * 0.012);
  const color = marker.attack ? "255, 110, 90" : "255, 224, 138";
  batch.ellipseStroke(
    point.x,
    point.y,
    10 + pulse * 4,
    5 + pulse * 2,
    2,
    `rgba(${color}, ${0.35 + pulse * 0.45})`,
    24
  );
  batch.line(
    point.x,
    point.y - 4,
    point.x,
    point.y - 24,
    2,
    `rgba(${color}, 0.9)`
  );
  batch.polygon(
    [
      { x: point.x, y: point.y - 24 },
      { x: point.x + 10, y: point.y - 20 },
      { x: point.x, y: point.y - 16 }
    ],
    `rgba(${color}, 0.9)`
  );
}

function addSelectionBoxShapes(batch, view, camera, offsetX, zoom, rectangle) {
  const toWorldX = (cssX) =>
    (cssX - view.width / 2) / zoom + camera.x + offsetX;
  const toWorldY = (cssY) => (cssY - view.height / 2) / zoom + camera.y;
  const x0 = toWorldX(rectangle.x);
  const y0 = toWorldY(rectangle.y);
  const x1 = toWorldX(rectangle.x + rectangle.w);
  const y1 = toWorldY(rectangle.y + rectangle.h);
  const width = x1 - x0;
  const height = y1 - y0;
  batch.rect(x0, y0, width, height, "rgba(255, 224, 138, 0.08)");
  batch.dashedRect(
    x0,
    y0,
    width,
    height,
    1 / zoom,
    5 / zoom,
    4 / zoom,
    "rgba(255, 224, 138, 0.9)"
  );
}

function addEffectsGL(effects, offsetX, world, effectSprites, uiBatch, glScene = null) {
  for (const effect of effects) {
    const point = pointAt(effect.x1 / SUB, effect.y1 / SUB, offsetX);
    const target = pointAt(effect.x2 / SUB, effect.y2 / SUB, offsetX);
    const alpha = Math.max(0.15, effect.ttl / 5);

    if (effect.type === "unitDeath") {
      const key = `anim/${effect.unitType}/death`;
      const box = getArtBox(key);
      if (!box?.frameW) continue;
      if (!glScene || !glScene.isTextureReady(key, box)) continue;
      const frames = box.frames || 1;
      const progress = 1 - Math.max(0, effect.ttl) / 14;
      const frame = Math.max(0, Math.min(frames - 1, Math.floor(progress * frames)));
      const mounted = MOUNTED_SET.has(effect.unitType);
      const fw = box.frameW;
      const fh = box.frameH;
      const dir = unitFacing.get(effect.unitId) ?? 0;
      const bodyH = box.bodyH || fh;
      const targetH = (mounted ? 46 : 32) * (fh / bodyH);
      const targetW = targetH * (fw / fh);
      const color = world ? ownerColor(world, effect.owner) : "#4f7fc9";
      pushSheetSprite(
        effectSprites,
        key,
        color,
        frame,
        dir,
        targetW,
        targetH,
        point.x - targetW / 2,
        point.y + 3 - targetH,
        1,
        unitTintRule(effect.unitType)
      );
      continue;
    }

    if (effect.type === "firework") {
      const particles = 10;
      const progress = Math.max(0, 9 - effect.ttl);
      const radius = 3 + progress * 3;
      const stroke = `rgba(255, 224, 138, ${Math.max(0.1, effect.ttl / 9)})`;
      const fill = `rgba(255, 246, 200, ${Math.max(0.15, effect.ttl / 9)})`;
      for (let index = 0; index < particles; index++) {
        const angle = (Math.PI * 2 * index) / particles + progress * 0.08;
        const x = target.x + Math.cos(angle) * radius;
        const y = target.y - 12 + Math.sin(angle) * radius * 0.7;
        uiBatch.ellipseFill(x, y, 1.8, 1.8, fill, 8);
        uiBatch.line(
          x,
          y,
          target.x + Math.cos(angle) * (radius + 4),
          target.y - 12 + Math.sin(angle) * (radius + 4) * 0.7,
          1.5,
          stroke
        );
      }
      continue;
    }

    if (effect.type === "arrow") {
      const art = getArt("effect/arrow");
      const box = getArtBox("effect/arrow");
      if (art && box) {
        const progress = 1 - effect.ttl / 5;
        const x = point.x + (target.x - point.x) * progress;
        const y = point.y + (target.y - point.y) * progress - 14;
        const angle =
          Math.atan2(target.y - point.y, target.x - point.x) +
          Math.PI / 4 +
          Math.PI;
        const height = 14;
        const width = height * (box.cw / box.ch);
        const left = -width / 2;
        const top = 7 - height;
        const right = width / 2;
        const bottom = 7;
        const cs = Math.cos(angle);
        const sn = Math.sin(angle);
        const xf = (lx, ly) => ({
          x: x + cs * lx - sn * ly,
          y: y + sn * lx + cs * ly
        });
        const TL = xf(left, top);
        const TR = xf(right, top);
        const BL = xf(left, bottom);
        const BR = xf(right, bottom);
        const imgW = art.naturalWidth || box.w;
        const imgH = art.naturalHeight || box.h;
        effectSprites.push({
          key: "effect/arrow",
          useTint: false,
          color: [1, 1, 1],
          corners: [TL.x, TL.y, TR.x, TR.y, BL.x, BL.y, BR.x, BR.y],
          u0: box.x / imgW,
          u1: (box.x + box.cw) / imgW,
          v0: box.y / imgH,
          v1: (box.y + box.ch) / imgH,
          alpha
        });
        continue;
      }
      uiBatch.line(
        point.x,
        point.y - 14,
        target.x,
        target.y - 12,
        1.5,
        `rgba(255, 236, 170, ${alpha})`
      );
      continue;
    }

    const radius = 7 + (3 - effect.ttl) * 2;
    uiBatch.ellipseStroke(
      target.x,
      target.y - 10,
      radius,
      radius,
      2,
      `rgba(255, 180, 120, ${alpha})`,
      24
    );
  }
}
