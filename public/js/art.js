// Загрузка установленных игровых ассетов (public/assets/aoe1).
// Модуль общий для клиента: использует только Image и fetch.
// Пока картинки не загрузились, рендер рисует процедурные заглушки.

const BASE = new URL("assets/aoe1/", document.baseURI);

let meta = { assets: {} };
const images = new Map();
const readyCallbacks = [];
let ready = false;

async function load() {
  try {
    const response = await fetch(new URL("meta.json", BASE), { cache: "no-cache" });
    if (response.ok) meta = await response.json();
  } catch {
    meta = { assets: {} };
  }

  const keys = Object.keys(meta.assets || {});
  await Promise.all(keys.map((key) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      images.set(key, img);
      resolve();
    };
    img.onerror = () => resolve();
    img.decoding = "async";
    const ext = meta.assets?.[key]?.ext || "png";
    img.src = new URL(`${key}.${ext}`, BASE).href;
  })));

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

export function isArtReady() {
  return ready;
}

export function onArtReady(callback) {
  if (ready) callback();
  else readyCallbacks.push(callback);
}
