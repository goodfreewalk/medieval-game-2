#!/usr/bin/env node
// Пост-обработка сырого рендера в игровой спрайт:
// key по цвету угла -> alpha, trim по прозрачности, resize в квадрат.
//
// node C:\AI\tools\process-sprite.mjs --in raw.png --out sprite.png [--size 256]
//   [--key auto|#RRGGBB] [--tolerance 48] [--pad 0] [--fit contain|stretch]
//   [--despill on|off] [--keep-key-preview file.png]
import fs from 'node:fs';
import path from 'node:path';
import { readPng, writePng } from './png.mjs';

function arg(name, def = undefined) {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : def;
}
function num(name, def) {
  const v = arg(name);
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`--${name} должен быть числом, получено "${v}"`);
  return n;
}

const inFile = arg('in');
const outFile = arg('out');
if (!inFile || !outFile) {
  console.error('использование: process-sprite.mjs --in <raw.png> --out <sprite.png> [--size 256] [--key auto|#RRGGBB] [--tolerance 48] [--pad 0] [--fit contain|stretch] [--despill on|off]');
  process.exit(2);
}
const size = num('size', 256);
const tolerance = num('tolerance', 48);
const pad = num('pad', 0);
const fit = arg('fit', 'contain');
const despill = (arg('despill', 'on') || '').toLowerCase() !== 'off';
const keyArg = (arg('key', 'auto') || '').toLowerCase();

if (!fs.existsSync(inFile)) throw new Error(`вход не найден: ${inFile}`);
const img = readPng(inFile);
const { width: w, height: h, data } = img;

function parseKey(spec) {
  if (spec === 'auto') return null;
  const m = /^#?([0-9a-f]{6})$/.exec(spec);
  if (!m) throw new Error(`--key: ожидался auto или #RRGGBB, получено "${spec}"`);
  const v = parseInt(m[1], 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

// Цвет угла: берём 4 угла и выбираем самый частый (рендер почти всегда однотонный фон)
function cornerKey() {
  const pts = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]];
  const counts = new Map();
  for (const [x, y] of pts) {
    const i = (y * w + x) * 4;
    const k = `${data[i]},${data[i + 1]},${data[i + 2]}`;
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const best = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(',').map(Number);
  return best;
}

const key = keyArg === 'auto' ? cornerKey() : parseKey(keyArg);
const tol2 = tolerance * tolerance * 3;

function dist2(i) {
  const o = i * 4;
  const dr = data[o] - key[0];
  const dg = data[o + 1] - key[1];
  const db = data[o + 2] - key[2];
  return dr * dr + dg * dg + db * db;
}

// Фон ищем заливкой от краёв: убираем только связный фон, а не похожие
// на ключ цвета внутри спрайта (кожа, ткань, доспехи). Иначе весь объект
// становится полупрозрачным.
const bg = new Uint8Array(w * h);
const floodTol2 = tol2 * 1.6;
const stack = [];
const pushBg = (x, y) => {
  if (x < 0 || y < 0 || x >= w || y >= h) return;
  const i = y * w + x;
  if (bg[i] || dist2(i) > floodTol2) return;
  bg[i] = 1;
  stack.push(i);
};
for (let x = 0; x < w; x++) { pushBg(x, 0); pushBg(x, h - 1); }
for (let y = 0; y < h; y++) { pushBg(0, y); pushBg(w - 1, y); }
while (stack.length) {
  const i = stack.pop();
  const x = i % w;
  const y = (i / w) | 0;
  pushBg(x - 1, y);
  pushBg(x + 1, y);
  pushBg(x, y - 1);
  pushBg(x, y + 1);
}

// Точное совпадение с ключом убираем и в замкнутых просветах (между ногами).
for (let i = 0; i < w * h; i++) {
  if (dist2(i) <= tol2) bg[i] = 1;
}

const isBg = (x, y) => x >= 0 && y >= 0 && x < w && y < h && bg[y * w + x] === 1;
const opaque = new Uint8Array(w * h);

for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    const i = y * w + x;
    const o = i * 4;
    if (bg[i]) {
      data[o + 3] = 0;
      continue;
    }

    const edge = isBg(x - 1, y) || isBg(x + 1, y) || isBg(x, y - 1) || isBg(x, y + 1);
    if (edge && despill) {
      // Сглаживаем только кромку, а не весь спрайт.
      const t = Math.min(1, Math.max(0, (dist2(i) - tol2) / (tol2 * 3)));
      data[o + 3] = Math.round(255 * Math.max(0.25, t));
      data[o] = Math.max(0, data[o] - key[0] * 0.15);
      data[o + 1] = Math.max(0, data[o + 1] - key[1] * 0.15);
      data[o + 2] = Math.max(0, data[o + 2] - key[2] * 0.15);
    } else {
      data[o + 3] = 255;
    }
    opaque[i] = data[o + 3] > 8 ? 1 : 0;
  }
}

let x0 = w, y0 = h, x1 = -1, y1 = -1, kept = 0;
for (let y = 0; y < h; y++) {
  for (let x = 0; x < w; x++) {
    if (!opaque[y * w + x]) continue;
    kept++;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
}
if (x1 < 0) throw new Error(`после keying не осталось ни одного пиксела (ключ rgb(${key.join(',')}), допуск ${tolerance})`);

x0 = Math.max(0, x0 - pad);
y0 = Math.max(0, y0 - pad);
x1 = Math.min(w - 1, x1 + pad);
y1 = Math.min(h - 1, y1 + pad);
const cw = x1 - x0 + 1, chh = y1 - y0 + 1;

// Bilinear resize с сохранением пропорций (contain) или растяжкой (stretch)
let ow = size, oh = size;
if (fit === 'contain') {
  const s = Math.min(size / cw, size / chh);
  ow = Math.max(1, Math.round(cw * s));
  oh = Math.max(1, Math.round(chh * s));
}
const out = new Uint8Array(size * size * 4);
const sx = cw / ow, sy = chh / oh;
for (let y = 0; y < oh; y++) {
  for (let x = 0; x < ow; x++) {
    const fx = x * sx, fy = y * sy;
    const ix = Math.min(cw - 1, Math.floor(fx)), iy = Math.min(chh - 1, Math.floor(fy));
    const tx = fx - ix, ty = fy - iy;
    const p = (xx, yy) => ((y0 + yy) * w + (x0 + xx)) * 4;
    for (let c = 0; c < 4; c++) {
      const a = data[p(ix, iy) + c], b = data[p(ix + 1, iy) + c];
      const cc = data[p(ix, iy + 1) + c], d = data[p(ix + 1, iy + 1) + c];
      const v = (a * (1 - tx) + b * tx) * (1 - ty) + (cc * (1 - tx) + d * tx) * ty;
      out[((y + (size - oh) / 2 | 0) * size + (x + (size - ow) / 2 | 0)) * 4 + c] = Math.round(v);
    }
  }
}

fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
writePng(outFile, size, size, out);
if (arg('keep-key-preview')) writePng(arg('keep-key-preview'), w, h, data);

console.log(JSON.stringify({
  in: inFile, out: outFile, key: `rgb(${key.join(',')})`, tolerance,
  source: `${w}x${h}`, bbox: `${cw}x${chh}@${x0},${y0}`,
  result: `${size}x${size}`, content: `${ow}x${oh}`,
  opaquePx: kept, opaquePct: +(100 * kept / (w * h)).toFixed(1),
}, null, 0));
