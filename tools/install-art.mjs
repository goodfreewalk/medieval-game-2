#!/usr/bin/env node
// Установка выбранных вариантов графики в игру.
//
// Читает public/variants/picks.json, берёт выбранные кадры из
// public/assets/variants/<стиль>/... , уменьшает до игровых размеров
// и раскладывает в public/assets/aoe1/<тип>/<ассет>.png.
// Рядом пишет meta.json с рамками непрозрачной части — по ним рендер
// ставит спрайты на землю.
//
// node tools/install-art.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPng, writePng } from './lib/png.mjs';
import { allAssets } from './variant-packs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const VARIANTS = path.join(REPO, 'public', 'assets', 'variants');
const PICKS = path.join(REPO, 'public', 'variants', 'picks.json');
const OUT = path.join(REPO, 'public', 'assets', 'aoe1');

const SIZES = {
  terrain: 256,
  resource: 256,
  building: 384,
  unit: 256,
  effect: 128,
  icon: 128
};

function resize(img, size) {
  const out = new Uint8Array(size * size * 4);
  const sx = img.width / size;
  const sy = img.height / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const fx = Math.min(img.width - 1.001, x * sx);
      const fy = Math.min(img.height - 1.001, y * sy);
      const ix = fx | 0;
      const iy = fy | 0;
      const tx = fx - ix;
      const ty = fy - iy;
      const p = (xx, yy) => (yy * img.width + xx) * 4;
      for (let c = 0; c < 4; c++) {
        const a0 = img.data[p(ix, iy) + c];
        const b0 = img.data[p(ix + 1, iy) + c];
        const c0 = img.data[p(ix, iy + 1) + c];
        const d0 = img.data[p(ix + 1, iy + 1) + c];
        out[(y * size + x) * 4 + c] = Math.round(
          (a0 * (1 - tx) + b0 * tx) * (1 - ty) + (c0 * (1 - tx) + d0 * tx) * ty
        );
      }
    }
  }
  return out;
}

// Ключ по фону иногда съедает похожие цвета внутри здания (двор, стены).
// Закрашиваем только замкнутые дырки, не соединённые с внешним фоном.
function fillEnclosed(width, height, data) {
  const count = width * height;
  const open = new Uint8Array(count);
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (open[i] || data[i * 4 + 3] > 8) return;
    open[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }
  while (stack.length) {
    const i = stack.pop();
    const x = i % width;
    const y = (i / width) | 0;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }

  const adjacentOpen = (x, y) => (
    (x > 0 && open[y * width + x - 1]) ||
    (x < width - 1 && open[y * width + x + 1]) ||
    (y > 0 && open[(y - 1) * width + x]) ||
    (y < height - 1 && open[(y + 1) * width + x])
  );

  let filled = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (open[y * width + x]) continue;
      const i = y * width + x;
      if (data[i * 4 + 3] >= 250 || adjacentOpen(x, y)) continue;
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      // Остатки пурпурного ключа не заливаем.
      if (Math.min(r, b) > 70 && Math.min(r, b) - g > 40) continue;
      data[i * 4 + 3] = 255;
      filled++;
    }
  }
  return filled;
}

// У ресурсов модель иногда рисует отдельную плоскую тень под рудой.
// Она делает предмет «висящим» — убираем такие отсоединённые пятна.
function removeDetachedShadow(width, height, data) {
  const count = width * height;
  const seen = new Uint8Array(count);
  const components = [];

  for (let start = 0; start < count; start++) {
    if (seen[start] || data[start * 4 + 3] <= 8) continue;
    const stack = [start];
    seen[start] = 1;
    let area = 0;
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;

    while (stack.length) {
      const i = stack.pop();
      const x = i % width;
      const y = (i / width) | 0;
      area++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      const push = (xx, yy) => {
        if (xx < 0 || yy < 0 || xx >= width || yy >= height) return;
        const j = yy * width + xx;
        if (seen[j] || data[j * 4 + 3] <= 8) return;
        seen[j] = 1;
        stack.push(j);
      };
      push(x - 1, y);
      push(x + 1, y);
      push(x, y - 1);
      push(x, y + 1);
    }

    components.push({
      area,
      x0: minX,
      y0: minY,
      x1: maxX,
      y1: maxY,
      w: maxX - minX + 1,
      h: maxY - minY + 1
    });
  }

  if (components.length < 2) return 0;
  components.sort((a, b) => b.area - a.area);
  const main = components[0];
  const mainCy = (main.y0 + main.y1) / 2;
  let removed = 0;

  for (const part of components.slice(1)) {
    const cy = (part.y0 + part.y1) / 2;
    const flat = part.w > part.h * 1.6;
    const below = cy > mainCy + main.h * 0.25;
    const small = part.area < main.area * 0.3;
    if (!(flat && below && small)) continue;

    for (let y = part.y0; y <= part.y1; y++) {
      for (let x = part.x0; x <= part.x1; x++) {
        data[(y * width + x) * 4 + 3] = 0;
      }
    }
    removed++;
  }
  return removed;
}

function contentBox(width, height, data) {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return { x: 0, y: 0, cw: width, ch: height };
  return { x: x0, y: y0, cw: x1 - x0 + 1, ch: y1 - y0 + 1 };
}

const picks = JSON.parse(fs.readFileSync(PICKS, 'utf8'));
const assets = allAssets();
const meta = {
  style: 'aoe1',
  generatedAt: new Date().toISOString(),
  assets: {}
};

let installed = 0;
for (const [styleId, list] of Object.entries(picks)) {
  for (const asset of assets) {
    const key = `${asset.type}/${asset.id}`;
    const variant = list[key];
    if (!variant) continue;

    const src = path.join(VARIANTS, styleId, asset.type, asset.id, `${variant}.png`);
    if (!fs.existsSync(src)) {
      console.warn(`нет кадра: ${src}`);
      continue;
    }

    const size = SIZES[asset.type] || 256;
    const data = resize(readPng(src), size);
    if (asset.kind !== 'tile') fillEnclosed(size, size, data);
    if (asset.kind === 'sprite' && asset.type === 'resource') {
      removeDetachedShadow(size, size, data);
    }
    const box = asset.kind === 'tile'
      ? { x: 0, y: 0, cw: size, ch: size }
      : contentBox(size, size, data);

    const dest = path.join(OUT, asset.type, `${asset.id}.png`);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    writePng(dest, size, size, data);

    meta.assets[key] = {
      kind: asset.kind,
      style: styleId,
      variant,
      w: size,
      h: size,
      ...box
    };
    installed++;
    console.log(`${key} <- ${styleId}/${variant} (${size}px)`);
  }
}

fs.writeFileSync(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2) + '\n');
console.log(`\nустановлено ассетов: ${installed}`);
console.log(`папка: ${OUT}`);
