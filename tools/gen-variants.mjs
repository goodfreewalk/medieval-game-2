#!/usr/bin/env node
// Генерация вариантов графики для предпросмотра.
//
// node tools/gen-variants.mjs [--style aoe1] [--only grass,tree,town,villager]
//   [--variants 5] [--force] [--dry-run] [--keep-raw]
//   [--tile-size 512] [--sprite-size 512] [--icon-size 256]
//
// Результат: public/assets/variants/<style>/<type>/<asset>/v1..vN.png
// Манифест: public/assets/variants/manifest.json (обновляется после каждого ассета).
// Страница предпросмотра: tools/variants-server.mjs -> /variants/
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MODELS, ensureComfy, render, download } from './comfy.mjs';
import { readPng, writePng } from './lib/png.mjs';
import { STYLE_PACKS, ASSET_GROUPS, allAssets, buildPrompt, buildNegative } from './variant-packs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT_ROOT = path.join(REPO, 'public', 'assets', 'variants');
const MANIFEST = path.join(OUT_ROOT, 'manifest.json');
const CACHE = path.join(REPO, '.gen-cache');

function arg(name, def = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const next = process.argv[i + 1];
  return next !== undefined && !next.startsWith('--') ? next : 'on';
}

const styleFilter = arg('style');
const onlyArg = arg('only');
const onlySet = onlyArg
  ? new Set(String(onlyArg).split(',').map((s) => s.trim()).filter(Boolean))
  : null;
const variants = Math.max(1, Number(arg('variants', 5)) || 5);
const force = process.argv.includes('--force');
const dryRun = process.argv.includes('--dry-run');
const keepRaw = process.argv.includes('--keep-raw');
const tileSize = Number(arg('tile-size', 512)) || 512;
const spriteSize = Number(arg('sprite-size', 512)) || 512;
const iconSize = Number(arg('icon-size', 256)) || 256;

// ---------- Утилиты ----------

// FNV-1a: стабильный seed из идентификатора ассета.
function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function cropImage(img, fraction) {
  if (!fraction) return img;
  const ix = Math.round(img.width * fraction);
  const iy = Math.round(img.height * fraction);
  const w = img.width - ix * 2;
  const h = img.height - iy * 2;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const src = ((y + iy) * img.width + ix) * 4;
    data.set(img.data.subarray(src, src + w * 4), y * w * 4);
  }
  return { width: w, height: h, data };
}

function resizeSquare(img, size) {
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

function variantPath(style, asset, index) {
  return path.join(OUT_ROOT, style.id, asset.type, asset.id, `v${index}.png`);
}

// Уменьшенная копия для сетки: телефон не тянет десятки полноразмерных PNG.
function makeThumb(file) {
  const img = readPng(file);
  const size = 160;
  const data = resizeSquare(img, size);
  const thumb = file.replace(/\.png$/, '.thumb.png');
  writePng(thumb, size, size, data);
  return thumb;
}

function recordSeed(style, asset, index, seed) {
  const file = path.join(OUT_ROOT, style.id, asset.type, asset.id, 'meta.json');
  let meta = { seeds: {} };
  if (fs.existsSync(file)) {
    try {
      meta = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      meta = { seeds: {} };
    }
  }
  meta.seeds = meta.seeds || {};
  meta.seeds[`v${index}`] = seed;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(meta, null, 2) + '\n');
}

// ---------- Пост-обработка ----------

function processTile(raw, out) {
  const img = cropImage(readPng(raw), 0.02);
  const data = resizeSquare(img, tileSize);
  writePng(out, tileSize, tileSize, data);
}

// Убираем остатки пурпурного фона по краям спрайта: иначе на траве
// и на шахматном фоне видна розовая кайма.
function cleanupMagenta(file) {
  const img = readPng(file);
  let changed = false;
  for (let i = 0; i < img.data.length; i += 4) {
    const r = img.data[i];
    const g = img.data[i + 1];
    const b = img.data[i + 2];
    if (Math.min(r, b) > 70 && Math.min(r, b) - g > 40) {
      img.data[i + 3] = 0;
      changed = true;
    }
  }
  if (changed) writePng(file, img.width, img.height, img.data);
}

function processSprite(raw, out, style, size) {
  const result = spawnSync(process.execPath, [
    path.join(HERE, 'lib', 'process-sprite.mjs'),
    '--in', raw,
    '--out', out,
    '--size', String(size),
    '--key', 'auto',
    '--tolerance', String(style.tolerance ?? 46),
    '--despill', 'on',
    '--fit', 'contain'
  ], { encoding: 'utf8' });
  if (result.status !== 0) {
    throw new Error(`process-sprite: ${(result.stderr || result.stdout || '').trim().slice(0, 500)}`);
  }
  cleanupMagenta(out);
}

// ---------- Манифест ----------

function buildManifest() {
  const styles = STYLE_PACKS.map((style) => {
    const groups = [];
    for (const group of ASSET_GROUPS) {
      const assets = [];
      for (const asset of group.assets) {
        const dir = path.join(OUT_ROOT, style.id, group.type, asset.id);
        if (!fs.existsSync(dir)) continue;
        const files = fs.readdirSync(dir)
          .filter((file) => /^v\d+\.png$/.test(file))
          .sort((a, b) => Number(a.slice(1, -4)) - Number(b.slice(1, -4)));
        if (!files.length) continue;

        let seeds = {};
        const metaFile = path.join(dir, 'meta.json');
        if (fs.existsSync(metaFile)) {
          try {
            seeds = JSON.parse(fs.readFileSync(metaFile, 'utf8')).seeds || {};
          } catch {
            seeds = {};
          }
        }

        assets.push({
          id: asset.id,
          name: asset.name,
          kind: asset.kind,
          variants: files.map((file) => {
            const id = file.slice(0, -4);
            const thumbFile = `${id}.thumb.png`;
            return {
              id,
              path: `./${style.id}/${group.type}/${asset.id}/${file}`,
              thumb: fs.existsSync(path.join(dir, thumbFile))
                ? `./${style.id}/${group.type}/${asset.id}/${thumbFile}`
                : null,
              seed: seeds[id] ?? null
            };
          })
        });
      }
      if (assets.length) groups.push({ type: group.type, name: group.name, assets });
    }

    const ready = groups.reduce(
      (sum, group) => sum + group.assets.reduce((n, asset) => n + asset.variants.length, 0),
      0
    );

    return {
      id: style.id,
      name: style.name,
      note: style.note,
      model: MODELS[style.model]?.label || style.model,
      pixel: !!style.pixel,
      groups,
      ready
    };
  });

  fs.mkdirSync(OUT_ROOT, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify({
    generatedAt: new Date().toISOString(),
    note: 'Сгенерировано tools/gen-variants.mjs',
    styles
  }, null, 2) + '\n');
}

// ---------- Генерация ----------

async function generateOne(style, asset, index) {
  const out = variantPath(style, asset, index);
  if (fs.existsSync(out) && !force) return 'skip';

  const seed = (style.seed + (hash(asset.id) % 100000) + index * 7919) >>> 0;
  const positive = buildPrompt(style, asset);
  const negative = buildNegative(style, asset);

  if (dryRun) {
    console.log(`  [dry] ${style.id}/${asset.type}/${asset.id}/v${index} seed ${seed}\n      ${positive}`);
    return 'dry';
  }

  const preset = MODELS[style.model];
  if (!preset) throw new Error(`нет модели "${style.model}" в tools/comfy.mjs`);

  const opts = {
    size: 1024,
    steps: preset.steps,
    cfg: preset.cfg,
    seed,
    sampler: preset.sampler,
    scheduler: preset.scheduler,
    prefix: `variant_${style.id}_${asset.type}_${asset.id}_v${index}`
  };

  const t0 = Date.now();
  const { files, elapsedMs } = await render(preset.graph(positive, negative, opts));
  const raw = path.join(CACHE, `${style.id}-${asset.type}-${asset.id}-v${index}.raw.png`);
  await download(files[0], raw);

  if (asset.kind === 'tile') processTile(raw, out);
  else processSprite(raw, out, style, asset.kind === 'icon' ? iconSize : spriteSize);
  makeThumb(out);

  if (!keepRaw) fs.rmSync(raw, { force: true });
  recordSeed(style, asset, index, seed);
  console.log(
    `  + ${style.id}/${asset.type}/${asset.id}/v${index} — ${Math.round(elapsedMs / 1000)} с генерации, ` +
    `${((Date.now() - t0) / 1000).toFixed(1)} с всего`
  );
  return 'ok';
}

function matchesOnly(asset) {
  if (!onlySet) return true;
  return onlySet.has(asset.id) || onlySet.has(`${asset.type}/${asset.id}`);
}

const styles = STYLE_PACKS.filter((style) => !styleFilter || style.id === styleFilter);
if (!styles.length) {
  console.error(`нет стиля "${styleFilter}"; доступно: ${STYLE_PACKS.map((s) => s.id).join(', ')}`);
  process.exit(2);
}

if (process.argv.includes('--list')) {
  for (const style of styles) {
    console.log(`\n${style.id} — ${style.name}`);
    for (const asset of allAssets()) {
      if (matchesOnly(asset)) console.log(`  ${asset.type}/${asset.id}  (${asset.name})`);
    }
  }
  process.exit(0);
}

// Быстро доделать миниатюры для уже сгенерированных кадров и обновить манифест.
if (process.argv.includes('--thumbs')) {
  let made = 0;
  let total = 0;
  for (const style of styles) {
    for (const asset of allAssets()) {
      const dir = path.join(OUT_ROOT, style.id, asset.type, asset.id);
      if (!fs.existsSync(dir)) continue;
      for (const file of fs.readdirSync(dir)) {
        if (!/^v\d+\.png$/.test(file)) continue;
        total++;
        const thumb = path.join(dir, file.replace(/\.png$/, '.thumb.png'));
        if (!fs.existsSync(thumb) || force) {
          makeThumb(path.join(dir, file));
          made++;
        }
      }
    }
  }
  buildManifest();
  console.log(`миниатюры: ${made} новых из ${total} кадров`);
  process.exit(0);
}

let totalOk = 0;
let totalSkip = 0;
let totalFail = 0;

for (const style of styles) {
  console.log(`\n=== ${style.id} — ${style.name} ===`);
  const assets = allAssets().filter(matchesOnly);
  if (!assets.length) {
    console.error(`  нет ассетов по фильтру "${onlyArg}"`);
    process.exit(2);
  }

  for (const asset of assets) {
    for (let index = 1; index <= variants; index++) {
      if (!dryRun) await ensureComfy();
      try {
        const status = await generateOne(style, asset, index);
        if (status === 'ok') totalOk++;
        else if (status === 'skip') totalSkip++;
      } catch (error) {
        totalFail++;
        console.error(`  ! ${style.id}/${asset.type}/${asset.id}/v${index}: ${error.message}`);
      }
    }
    buildManifest();
  }
}

buildManifest();
console.log(`\nготово: ${totalOk}, пропущено: ${totalSkip}, ошибок: ${totalFail}`);
console.log(`манифест: ${MANIFEST}`);
console.log('предпросмотр: node tools/variants-server.mjs');
