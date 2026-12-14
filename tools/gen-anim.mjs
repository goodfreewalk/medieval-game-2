#!/usr/bin/env node
// Генерация пилота: три стиля, статичные ассеты и покадровые анимации
// через FLUX.2 klein 9B. Кадры анимации делаются редактированием
// базового спрайта персонажа: сохраняется лицо, броня и оружие,
// меняется только поза.
//
// node tools/gen-anim.mjs [--style classic] [--only unit/militia/walk,resource/iron]
//   [--what statics|bases|anim|all] [--force] [--dry-run] [--keep-raw] [--list]
//
// База:     public/assets/anim/<стиль>/base/<юнит>.png
// Статика:  public/assets/anim/<стиль>/static/<тип>/<ассет>.png
// Анимация: public/assets/anim/<стиль>/anim/<юнит>/<действие>/f1..f4.png
// Манифест: public/assets/anim/manifest.json
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MODELS, ensureComfy, render, download, uploadImage, fluxEditGraph } from './comfy.mjs';
import { readPng, writePng } from './lib/png.mjs';
import { borderKey, keyBackground, contentBox, crop, placeBottom, resizeSquare } from './lib/keyer.mjs';
import {
  STYLES,
  STATICS,
  BASE_UNITS,
  ANIMATIONS,
  FRAME,
  staticPrompt,
  staticNegative,
  basePrompt,
  baseNegative,
  framePrompt,
  frameNegative
} from './anim-packs.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const OUT = path.join(REPO, 'public', 'assets', 'anim');
const MANIFEST = path.join(OUT, 'manifest.json');
const CACHE = path.join(REPO, '.gen-cache', 'anim');

const EDIT_STEPS = 6;
const EDIT_CFG = 4.0;

function arg(name, def = null) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const next = process.argv[i + 1];
  return next !== undefined && !next.startsWith('--') ? next : 'on';
}

const styleFilter = arg('style');
const onlyArg = arg('only');
const onlySet = onlyArg
  ? new Set(String(onlyArg).split(',').map((item) => item.trim()).filter(Boolean))
  : null;
const what = arg('what', 'all');
const salt = arg('salt', '');
const force = process.argv.includes('--force');
const dryRun = process.argv.includes('--dry-run');
const keepRaw = process.argv.includes('--keep-raw');

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function matches(asset) {
  if (!onlySet) return true;
  return (
    onlySet.has(asset.key) ||
    onlySet.has(asset.id) ||
    onlySet.has(`${asset.type}/${asset.id}`) ||
    onlySet.has(`${asset.unit}/${asset.action}`) ||
    onlySet.has(asset.unit)
  );
}

function basePath(style, unit) {
  return path.join(OUT, style.id, 'base', `${unit.id}.png`);
}

function staticPath(style, asset) {
  return path.join(OUT, style.id, 'static', asset.type, `${asset.id}.png`);
}

function framePath(style, animation, index) {
  return path.join(OUT, style.id, 'anim', animation.unit, animation.action, `f${index}.png`);
}

function optionsFor(style, key, steps = null) {
  const preset = MODELS[style.model];
  return {
    preset,
    opts: {
      size: 1024,
      steps: steps ?? preset.steps,
      cfg: preset.cfg,
      seed: (style.seed + (hash(key + salt) % 100000)) >>> 0,
      sampler: preset.sampler,
      scheduler: preset.scheduler,
      prefix: `anim_${style.id}_${key.replace(/\//g, '_')}`,
      unet: preset.unet,
      clip: preset.clip
    }
  };
}

async function generateBase(style, unit) {
  const out = basePath(style, unit);
  if (fs.existsSync(out) && !force) return 'skip';

  const positive = basePrompt(style, unit);
  const negative = baseNegative(style);
  if (dryRun) {
    console.log(`  [dry] ${style.id} base ${unit.id}\n      ${positive}`);
    return 'dry';
  }

  const { preset, opts } = optionsFor(style, `base/${unit.id}`);
  const { files, elapsedMs } = await render(preset.graph(positive, negative, opts));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await download(files[0], out);
  console.log(`  + ${style.id} base ${unit.id} — ${Math.round(elapsedMs / 1000)} с`);
  return 'ok';
}

async function generateStatic(style, asset) {
  const out = staticPath(style, asset);
  if (fs.existsSync(out) && !force) return 'skip';

  const positive = staticPrompt(style, asset);
  const negative = staticNegative(style, asset);
  if (dryRun) {
    console.log(`  [dry] ${style.id} static ${asset.key}\n      ${positive}`);
    return 'dry';
  }

  const { preset, opts } = optionsFor(style, `static/${asset.key}`);
  const { files, elapsedMs } = await render(preset.graph(positive, negative, opts));
  const raw = path.join(CACHE, `${style.id}-static-${asset.type}-${asset.id}.png`);
  await download(files[0], raw);

  const img = readPng(raw);
  if (asset.kind === 'tile') {
    writePng(out, FRAME, FRAME, resizeSquare(img, FRAME));
  } else {
    const sourceKey = borderKey(img.width, img.height, img.data);
    const keyed = keyBackground(img.width, img.height, img.data, 46, sourceKey);
    const box = contentBox(img.width, img.height, keyed.data);
    if (!box) throw new Error(`пустой спрайт: ${asset.key}`);
    const content = crop(keyed, box);
    const scale = Math.min(232 / content.height, 240 / content.width);
    const placed = placeBottom(content, FRAME, scale, FRAME - 12);
    writePng(out, FRAME, FRAME, placed);
  }

  if (!keepRaw) fs.rmSync(raw, { force: true });
  console.log(`  + ${style.id} static ${asset.key} — ${Math.round(elapsedMs / 1000)} с`);
  return 'ok';
}

const uploads = new Map();

async function referenceFor(style, animation) {
  const unit = BASE_UNITS.find((item) => item.id === animation.unit);
  if (!unit) throw new Error(`нет базового юнита: ${animation.unit}`);

  const file = basePath(style, unit);
  if (!fs.existsSync(file)) {
    await generateBase(style, unit);
    if (!fs.existsSync(file)) throw new Error(`не удалось создать базу ${style.id}/${unit.id}`);
  }

  const cacheKey = `${style.id}/${unit.id}`;
  if (!uploads.has(cacheKey)) {
    uploads.set(cacheKey, await uploadImage(file));
  }
  return { unit, ref: uploads.get(cacheKey) };
}

async function generateAnimation(style, animation) {
  const frames = [1, 2, 3, 4].map((index) => framePath(style, animation, index));
  if (!force && frames.every((file) => fs.existsSync(file))) return 'skip';

  if (dryRun) {
    console.log(`  [dry] ${style.id} anim ${animation.key}`);
    animation.frames.forEach((pose, index) => {
      console.log(`      f${index + 1}: ${framePrompt(style, { subject: '' }, animation, pose)}`);
    });
    return 'dry';
  }

  const { unit, ref } = await referenceFor(style, animation);
  const contents = [];
  const raws = [];
  const t0 = Date.now();

  for (let index = 0; index < animation.frames.length; index++) {
    const pose = animation.frames[index];
    const positive = framePrompt(style, unit, animation, pose);
    const negative = frameNegative(style, animation);
    const { opts } = optionsFor(style, `anim/${animation.key}/${index}`, EDIT_STEPS);

    const raw = path.join(CACHE, `${style.id}-anim-${animation.unit}-${animation.action}-f${index + 1}.png`);
    raws.push(raw);

    const graph = fluxEditGraph(positive, negative, {
      ...opts,
      ref,
      cfg: EDIT_CFG,
      width: 1024,
      height: 1024
    });

    const { files } = await render(graph);
    await download(files[0], raw);

    const img = readPng(raw);
    const sourceKey = borderKey(img.width, img.height, img.data);
    const keyed = keyBackground(img.width, img.height, img.data, 46, sourceKey);
    const box = contentBox(img.width, img.height, keyed.data);
    if (!box) throw new Error(`пустой кадр ${index + 1}: ${animation.key}`);
    contents.push(crop(keyed, box));
    console.log(`    ${style.id}/${animation.key} f${index + 1} — ${Math.round((Date.now() - t0) / 1000)} с`);
  }

  let maxH = 1;
  let maxW = 1;
  for (const content of contents) {
    maxH = Math.max(maxH, content.height);
    maxW = Math.max(maxW, content.width);
  }
  const scale = Math.min(224 / maxH, 240 / maxW);

  contents.forEach((content, index) => {
    const placed = placeBottom(content, FRAME, scale, FRAME - 12);
    fs.mkdirSync(path.dirname(frames[index]), { recursive: true });
    writePng(frames[index], FRAME, FRAME, placed);
  });

  if (!keepRaw) {
    for (const raw of raws) fs.rmSync(raw, { force: true });
  }
  console.log(`  + ${style.id} anim ${animation.key} — ${Math.round((Date.now() - t0) / 1000)} с`);
  return 'ok';
}

function buildManifest() {
  const styles = STYLES.map((style) => {
    const bases = BASE_UNITS.filter((unit) => fs.existsSync(basePath(style, unit)))
      .map((unit) => ({
        id: unit.id,
        name: unit.name,
        path: `./${style.id}/base/${unit.id}.png`
      }));

    const statics = STATICS.filter((asset) => fs.existsSync(staticPath(style, asset)))
      .map((asset) => ({
        key: asset.key,
        name: asset.name,
        type: asset.type,
        id: asset.id,
        kind: asset.kind,
        path: `./${style.id}/static/${asset.type}/${asset.id}.png`
      }));

    const animations = ANIMATIONS.map((animation) => {
      const list = [1, 2, 3, 4].map(
        (index) => `./${style.id}/anim/${animation.unit}/${animation.action}/f${index}.png`
      );
      const exists = list.every((rel) => fs.existsSync(path.join(OUT, rel)));
      if (!exists) return null;
      return {
        key: animation.key,
        name: animation.name,
        unit: animation.unit,
        action: animation.action,
        fps: animation.fps,
        frames: list
      };
    }).filter(Boolean);

    return {
      id: style.id,
      name: style.name,
      note: style.note,
      model: MODELS[style.model]?.label || style.model,
      pixel: !!style.pixel,
      bases,
      statics,
      animations
    };
  });

  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(MANIFEST, JSON.stringify({
    generatedAt: new Date().toISOString(),
    note: 'Сгенерировано tools/gen-anim.mjs',
    styles
  }, null, 2) + '\n');
}

const styles = STYLES.filter((style) => !styleFilter || style.id === styleFilter);
if (!styles.length) {
  console.error(`нет стиля "${styleFilter}"; доступно: ${STYLES.map((style) => style.id).join(', ')}`);
  process.exit(2);
}

if (process.argv.includes('--list')) {
  console.log('Базы:');
  for (const unit of BASE_UNITS) console.log(`  ${unit.id}`);
  console.log('Статика:');
  for (const asset of STATICS) console.log(`  ${asset.key}`);
  console.log('Анимации:');
  for (const animation of ANIMATIONS) console.log(`  ${animation.key}`);
  process.exit(0);
}

let ok = 0;
let skip = 0;
let fail = 0;

for (const style of styles) {
  console.log(`\n=== ${style.id} — ${style.name} ===`);

  if (what === 'bases' || what === 'all') {
    for (const unit of BASE_UNITS.filter(matches)) {
      if (!dryRun) await ensureComfy();
      try {
        const status = await generateBase(style, unit);
        if (status === 'ok') ok++;
        else if (status === 'skip') skip++;
      } catch (error) {
        fail++;
        console.error(`  ! ${style.id} base ${unit.id}: ${error.message}`);
      }
      buildManifest();
    }
  }

  if (what === 'statics' || what === 'all') {
    for (const asset of STATICS.filter(matches)) {
      if (!dryRun) await ensureComfy();
      try {
        const status = await generateStatic(style, asset);
        if (status === 'ok') ok++;
        else if (status === 'skip') skip++;
      } catch (error) {
        fail++;
        console.error(`  ! ${style.id} static ${asset.key}: ${error.message}`);
      }
      buildManifest();
    }
  }

  if (what === 'anim' || what === 'all') {
    for (const animation of ANIMATIONS.filter(matches)) {
      if (!dryRun) await ensureComfy();
      try {
        const status = await generateAnimation(style, animation);
        if (status === 'ok') ok++;
        else if (status === 'skip') skip++;
      } catch (error) {
        fail++;
        console.error(`  ! ${style.id} anim ${animation.key}: ${error.message}`);
      }
      buildManifest();
    }
  }
}

buildManifest();
console.log(`\nготово: ${ok}, пропущено: ${skip}, ошибок: ${fail}`);
console.log(`манифест: ${MANIFEST}`);
console.log('предпросмотр: node tools/variants-server.mjs -> /anim/');
