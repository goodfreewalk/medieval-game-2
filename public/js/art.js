// Загрузка установленных игровых ассетов (public/assets/aoe1).
// Модуль общий для клиента: использует только Image и fetch.
// Пока картинки не загрузились, рендер рисует процедурные заглушки.

const BASE = new URL("assets/aoe1/", document.baseURI);

let meta = { assets: {} };
const images = new Map();
const pending = new Map();
const failed = new Set();
const masks = new Map();
const pendingMasks = new Map();
const failedMasks = new Set();
const readyCallbacks = [];
let ready = false;

function decodeThen(img, finish) {
  if (img.decode) {
    img.decode().then(finish, finish);
  } else {
    finish();
  }
}

function loadImage(key) {
  if (images.has(key)) return Promise.resolve(images.get(key));
  if (failed.has(key)) return Promise.resolve(null);
  if (pending.has(key)) return pending.get(key);
  const box = meta.assets?.[key];
  if (!box) return Promise.resolve(null);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      decodeThen(img, () => {
        images.set(key, img);
        pending.delete(key);
        resolve(img);
      });
    };
    img.onerror = () => {
      failed.add(key);
      pending.delete(key);
      resolve(null);
    };
    const ext = box.ext || "png";
    img.src = new URL(`${key}.${ext}`, BASE).href;
  });
  pending.set(key, promise);
  return promise;
}

function loadMask(key) {
  if (masks.has(key)) return Promise.resolve(masks.get(key));
  if (failedMasks.has(key)) return Promise.resolve(null);
  if (pendingMasks.has(key)) return pendingMasks.get(key);
  const box = meta.assets?.[key];
  const ext = box?.maskExt;
  if (!ext) return Promise.resolve(null);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      decodeThen(img, () => {
        masks.set(key, img);
        pendingMasks.delete(key);
        resolve(img);
      });
    };
    img.onerror = () => {
      failedMasks.add(key);
      pendingMasks.delete(key);
      resolve(null);
    };
    img.src = new URL(`${key}_mask.${ext}`, BASE).href;
  });
  pendingMasks.set(key, promise);
  return promise;
}

async function load() {
  try {
    const response = await fetch(new URL("meta.json", BASE), { cache: "no-cache" });
    if (response.ok) meta = await response.json();
  } catch {
    meta = { assets: {} };
  }

  // Сразу грузим только базовые ассеты: terrain, ресурсы, здания, статичные
  // спрайты. Листы анимаций (anim/...) тяжёлые (в сумме ~1 ГБ декодированных
  // пикселей), поэтому догружаем их лениво по первому использованию.
  const keys = Object.keys(meta.assets || {});
  const coreKeys = keys.filter((key) => !key.startsWith("anim/"));
  await Promise.all(
    coreKeys.map((key) => Promise.all([loadImage(key), loadMask(key)]))
  );

  ready = true;
  for (const callback of readyCallbacks.splice(0)) callback();
}

export const artReady = load();

export function getArt(key) {
  return images.get(key) || null;
}

export function getArtBox(key) {
  return meta.assets?.[key] || null;
}

// URL исходника по метаданным: позволяет крупным листам анимаций сразу
// готовиться в Worker, не декодируя полный исходник на главном потоке.
export function getArtUrl(key) {
  const box = meta.assets?.[key];
  if (!box) return null;
  const ext = box.ext || "png";
  return new URL(`${key}.${ext}`, BASE).href;
}

// Ключи базовых ассетов (всё, кроме ленивых листов анимаций и иконок):
// их можно заранее загрузить в GPU, чтобы новые здания/ресурсы не давали
// задержек при первом появлении на карте.
export function getCoreAssetKeys() {
  return Object.keys(meta.assets || {}).filter(
    (key) => !key.startsWith("anim/") && !key.startsWith("icon/")
  );
}

export function getMask(key) {
  return masks.get(key) || null;
}

// Запросить ленивую загрузку ассета (например, листа анимации) и его маски.
export function requestArt(key) {
  if (ready && !meta.assets?.[key]) return Promise.resolve(null);
  return loadImage(key);
}

export function requestMask(key) {
  return loadMask(key);
}

export function isArtReady() {
  return ready;
}

export function onArtReady(callback) {
  if (ready) callback();
  else readyCallbacks.push(callback);
}

// Статистика загрузки для диагностики производительности (?perf=1).
export function getArtStats() {
  const keys = Object.keys(meta.assets || {});
  const animTotal = keys.filter((key) => key.startsWith("anim/")).length;
  let animLoaded = 0;
  for (const [key, img] of images) {
    if (key.startsWith("anim/") && img) animLoaded += 1;
  }
  return {
    loaded: images.size,
    animLoaded,
    animTotal,
    masksLoaded: masks.size,
    pending: pending.size + pendingMasks.size,
    failed: failed.size + failedMasks.size
  };
}
