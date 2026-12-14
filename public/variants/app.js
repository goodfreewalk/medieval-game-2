// Страница сравнения вариантов графики.
// Читает ../assets/variants/manifest.json, группирует кадры по стилю,
// типу ассета и самому ассету. Тап по кадру открывает полноэкранный
// просмотр с листанием внутри группы и отметкой выбранного варианта.
// Зависимостей нет: чистый JS + Canvas 2D.

const MANIFEST_URL = new URL('../assets/variants/manifest.json', location.href);
const DEFAULTS_URL = new URL('picks.json', location.href);

const state = {
  manifest: null,
  manifestUrl: MANIFEST_URL,
  styleId: null,
  style: null,
  // Выбранные кадры, присланные владельцем: используются, если в браузере
  // ещё ничего не отмечено. Формат: { aoe1: { "terrain/grass": "v5" } }.
  defaults: {},
  viewer: { items: [], index: 0 }
};

const imageCache = new Map();

const el = (id) => document.getElementById(id);
const dom = {
  nav: el('styleNav'),
  status: el('status'),
  content: el('content'),
  picks: el('picks'),
  picksTitle: el('picksTitle'),
  picksText: el('picksText'),
  copyPicks: el('copyPicks'),
  resetPicks: el('resetPicks'),
  viewer: el('viewer'),
  viewerName: el('viewerName'),
  viewerMeta: el('viewerMeta'),
  viewerStage: el('viewerStage'),
  viewerImg: el('viewerImg'),
  viewerCounter: el('viewerCounter'),
  viewerPrev: el('viewerPrev'),
  viewerNext: el('viewerNext'),
  viewerMark: el('viewerMark'),
  viewerClose: el('viewerClose')
};

// ---------- Картинки ----------

function loadImage(url) {
  if (!url) return Promise.resolve(null);
  if (imageCache.has(url)) return imageCache.get(url);
  const promise = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
  imageCache.set(url, promise);
  return promise;
}

function imageUrl(variant) {
  return new URL(variant.path, state.manifestUrl).href;
}

// Для сетки берём миниатюру, полноразмерный кадр грузится только в просмотре.
function thumbUrl(variant) {
  if (!variant.thumb) return imageUrl(variant);
  return new URL(variant.thumb, state.manifestUrl).href;
}

function grassVariant(style) {
  const terrain = style.groups.find((group) => group.type === 'terrain');
  const grass = terrain?.assets.find((asset) => asset.id === 'grass');
  return grass?.variants?.[0] || null;
}

// ---------- Выбор ----------

function pickKey(style, type, assetId) {
  return `variant-pick:${style.id}:${type}:${assetId}`;
}

function getPick(style, type, assetId) {
  try {
    const stored = localStorage.getItem(pickKey(style, type, assetId));
    if (stored) return stored;
  } catch {
    // приватный режим — работаем без сохранения
  }
  return state.defaults?.[style.id]?.[`${type}/${assetId}`] || null;
}

function setPick(style, type, assetId, variantId) {
  try {
    localStorage.setItem(pickKey(style, type, assetId), variantId);
  } catch {
    // ignore
  }
}

function resetPicks() {
  if (!state.style) return;
  for (const group of state.style.groups) {
    for (const asset of group.assets) {
      try {
        localStorage.removeItem(pickKey(state.style, group.type, asset.id));
      } catch {
        // ignore
      }
    }
  }
  // Сбрасываем и предварительные выборы из picks.json, иначе они вернутся.
  state.defaults = {};
  refreshGridPicks();
  renderPicks();
  updateViewerMark();
  if (!dom.viewer.hidden) renderViewer();
}

function refreshGridPicks() {
  if (!state.style) return;
  for (const figure of dom.content.querySelectorAll('.variant[data-asset]')) {
    const [type, assetId] = figure.dataset.asset.split('/');
    const picked = getPick(state.style, type, assetId);
    figure.classList.toggle('picked', picked === figure.dataset.variant);
  }
}

// ---------- Отрисовка превью ----------

const PREVIEW_W = 184;
const PREVIEW_H = 122;

function diamondPath(ctx, cx, cy, rx, ry) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function setupCanvas(canvas) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(PREVIEW_W * dpr);
  canvas.height = Math.round(PREVIEW_H * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, PREVIEW_W, PREVIEW_H);
  return ctx;
}

function drawGrassBase(ctx, grass, cx, cy, rx, ry) {
  ctx.save();
  diamondPath(ctx, cx, cy, rx, ry);
  ctx.clip();
  if (grass) {
    ctx.drawImage(grass, cx - rx, cy - ry, rx * 2, ry * 2);
  } else {
    ctx.fillStyle = '#5f8f45';
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  }
  ctx.restore();

  ctx.save();
  diamondPath(ctx, cx, cy, rx, ry);
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.stroke();
  ctx.restore();
}

function drawTile(ctx, img) {
  const cx = PREVIEW_W / 2;
  const cy = PREVIEW_H / 2 + 6;
  const rx = PREVIEW_W * 0.45;
  const ry = rx / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.5)';
  ctx.shadowBlur = 10;
  ctx.shadowOffsetY = 5;
  diamondPath(ctx, cx, cy, rx, ry);
  ctx.fillStyle = '#26301f';
  ctx.fill();
  ctx.restore();

  ctx.save();
  diamondPath(ctx, cx, cy, rx, ry);
  ctx.clip();
  ctx.drawImage(img, cx - rx, cy - ry, rx * 2, ry * 2);
  ctx.restore();

  ctx.save();
  diamondPath(ctx, cx, cy, rx, ry);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.6)';
  ctx.stroke();
  ctx.restore();
}

function drawSprite(ctx, img, grass) {
  const cx = PREVIEW_W / 2;
  const cy = PREVIEW_H / 2 + 22;
  const rx = PREVIEW_W * 0.34;
  const ry = rx / 2;

  drawGrassBase(ctx, grass, cx, cy, rx, ry);

  // Мягкая тень под объектом, чтобы он не «висел» в воздухе.
  ctx.save();
  ctx.globalAlpha = 0.28;
  ctx.fillStyle = '#000';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 2, rx * 0.5, ry * 0.4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const maxH = PREVIEW_H * 0.82;
  const maxW = PREVIEW_W * 0.72;
  const scale = Math.min(maxW / img.width, maxH / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, cx - dw / 2, cy + ry * 0.5 - dh, dw, dh);
}

function drawIcon(ctx, img) {
  const size = 96;
  const x = (PREVIEW_W - size) / 2;
  const y = (PREVIEW_H - size) / 2;

  ctx.save();
  roundRect(ctx, x, y, size, size, 14);
  ctx.fillStyle = '#2a241b';
  ctx.fill();
  ctx.strokeStyle = 'rgba(214, 183, 122, 0.35)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.clip();

  const scale = Math.min((size * 0.8) / img.width, (size * 0.8) / img.height);
  const dw = img.width * scale;
  const dh = img.height * scale;
  ctx.drawImage(img, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
  ctx.restore();
}

async function drawVariant(canvas, style, asset, variant) {
  const src = thumbUrl(variant);
  const grass = asset.kind === 'sprite' ? grassVariant(style) : null;
  const [content, grassImg] = await Promise.all([
    loadImage(src),
    grass ? loadImage(imageUrl(grass)) : Promise.resolve(null)
  ]);
  if (!content || !canvas.isConnected) return;

  const ctx = setupCanvas(canvas);
  if (asset.kind === 'tile') drawTile(ctx, content);
  else if (asset.kind === 'icon') drawIcon(ctx, content);
  else drawSprite(ctx, content, grassImg);
}

// ---------- Разметка ----------

function showStatus(text, isError = false) {
  dom.status.textContent = text;
  dom.status.classList.toggle('error', isError);
  dom.status.hidden = !text;
}

function makeVariant(style, group, asset, variant) {
  const figure = document.createElement('figure');
  figure.className = 'variant';
  figure.dataset.asset = `${group.type}/${asset.id}`;
  figure.dataset.variant = variant.id;
  if (getPick(style, group.type, asset.id) === variant.id) figure.classList.add('picked');

  const canvas = document.createElement('canvas');
  canvas.className = 'preview';
  canvas.setAttribute('aria-label', `${asset.name} ${variant.id}`);

  const caption = document.createElement('figcaption');
  const name = document.createElement('span');
  name.className = 'vname';
  name.textContent = variant.id;
  const open = document.createElement('a');
  open.className = 'open';
  open.textContent = '↗';
  open.href = imageUrl(variant);
  open.target = '_blank';
  open.rel = 'noopener';
  open.title = 'Открыть файл целиком';
  open.addEventListener('click', (event) => event.stopPropagation());
  caption.append(name, open);

  figure.append(canvas, caption);

  figure.addEventListener('click', () => openViewer(group, asset, variant));
  drawVariant(canvas, style, asset, variant);
  return figure;
}

function makeAsset(style, group, asset) {
  const article = document.createElement('article');
  article.className = 'asset';

  const head = document.createElement('header');
  head.className = 'asset-head';
  const title = document.createElement('h3');
  title.textContent = asset.name;
  const code = document.createElement('code');
  code.textContent = `${group.type}/${asset.id}`;
  head.append(title, code);

  const row = document.createElement('div');
  row.className = 'variants';
  for (const variant of asset.variants) row.appendChild(makeVariant(style, group, asset, variant));

  article.append(head, row);
  return article;
}

function renderStyle(style) {
  dom.content.innerHTML = '';
  const intro = document.createElement('p');
  intro.className = 'style-note';
  const count = style.groups.reduce(
    (sum, group) => sum + group.assets.reduce((n, asset) => n + asset.variants.length, 0),
    0
  );
  intro.textContent = `${style.note} · ${count} кадров · ${style.model}`;
  dom.content.appendChild(intro);

  for (const group of style.groups) {
    const section = document.createElement('section');
    section.className = 'group';
    const heading = document.createElement('h2');
    heading.textContent = group.name;
    section.appendChild(heading);
    for (const asset of group.assets) section.appendChild(makeAsset(style, group, asset));
    dom.content.appendChild(section);
  }
}

function renderNav() {
  dom.nav.innerHTML = '';
  for (const style of state.manifest.styles) {
    if (!style.ready) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'style-tab';
    button.textContent = style.name;
    button.title = style.note;
    button.classList.toggle('active', style.id === state.styleId);
    button.addEventListener('click', () => selectStyle(style.id));
    dom.nav.appendChild(button);
  }
}

function renderPicks() {
  if (!state.style) {
    dom.picks.hidden = true;
    return;
  }

  const lines = [];
  for (const group of state.style.groups) {
    for (const asset of group.assets) {
      const picked = getPick(state.style, group.type, asset.id);
      if (picked) lines.push(`${asset.name} (${group.type}/${asset.id}) — ${picked}`);
    }
  }

  dom.picks.hidden = lines.length === 0;
  dom.picksTitle.textContent = `Выбрано: ${lines.length}`;
  dom.picksText.textContent = lines.join('\n');
}

function selectStyle(id) {
  const style = state.manifest.styles.find((item) => item.id === id);
  if (!style) return;
  state.styleId = id;
  state.style = style;

  try {
    const params = new URLSearchParams(location.search);
    params.set('style', id);
    history.replaceState(null, '', `${location.pathname}?${params.toString()}`);
  } catch {
    // ignore
  }

  renderNav();
  renderStyle(style);
  renderPicks();
  showStatus('');
}

// ---------- Полноэкранный просмотр ----------

function openViewer(group, asset, variant) {
  const items = [];
  for (const item of group.assets) {
    for (const v of item.variants) items.push({ group, asset: item, variant: v });
  }

  const index = items.findIndex(
    (item) => item.asset.id === asset.id && item.variant.id === variant.id
  );
  state.viewer.items = items;
  state.viewer.index = index < 0 ? 0 : index;

  dom.viewer.hidden = false;
  document.body.classList.add('viewer-open');
  renderViewer();
  dom.viewerMark.focus({ preventScroll: true });
}

function closeViewer() {
  dom.viewer.hidden = true;
  document.body.classList.remove('viewer-open');
  dom.viewerImg.removeAttribute('src');
  syncViewerUrl(null);
}

// Ссылку на открытый кадр можно сохранить или переслать.
function syncViewerUrl(item) {
  try {
    const params = new URLSearchParams(location.search);
    if (item) {
      params.set('asset', `${item.group.type}/${item.asset.id}`);
      params.set('v', item.variant.id);
    } else {
      params.delete('asset');
      params.delete('v');
    }
    const query = params.toString();
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}`);
  } catch {
    // ignore
  }
}

function stepViewer(delta) {
  const total = state.viewer.items.length;
  if (!total) return;
  state.viewer.index = (state.viewer.index + delta + total) % total;
  renderViewer();
}

function currentViewerItem() {
  return state.viewer.items[state.viewer.index] || null;
}

function updateViewerMark() {
  const item = currentViewerItem();
  if (!item || !state.style) return;
  const picked = getPick(state.style, item.group.type, item.asset.id);
  const isPicked = picked === item.variant.id;
  dom.viewerMark.classList.toggle('active', isPicked);
  dom.viewerMark.textContent = isPicked ? 'Выбрано ✓' : 'Выбрать этот';
}

function renderViewer() {
  const item = currentViewerItem();
  if (!item) return;

  dom.viewerImg.src = imageUrl(item.variant);
  dom.viewerImg.alt = `${item.asset.name} ${item.variant.id}`;
  dom.viewerName.textContent = `${item.asset.name} · ${item.variant.id}`;
  dom.viewerMeta.textContent = `${item.group.name} · ${item.group.type}/${item.asset.id}`;
  dom.viewerCounter.textContent = `${state.viewer.index + 1} / ${state.viewer.items.length}`;
  updateViewerMark();
  syncViewerUrl(item);
}

function markViewerItem() {
  const item = currentViewerItem();
  if (!item || !state.style) return;
  setPick(state.style, item.group.type, item.asset.id, item.variant.id);
  refreshGridPicks();
  renderPicks();
  updateViewerMark();
}

dom.viewerClose.addEventListener('click', closeViewer);
dom.viewerPrev.addEventListener('click', () => stepViewer(-1));
dom.viewerNext.addEventListener('click', () => stepViewer(1));
dom.viewerMark.addEventListener('click', markViewerItem);

// Свайп по картинке: листаем кадры внутри группы.
let touchStart = null;
dom.viewerStage.addEventListener('touchstart', (event) => {
  if (event.touches.length !== 1) return;
  touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
}, { passive: true });

dom.viewerStage.addEventListener('touchend', (event) => {
  if (!touchStart) return;
  const touch = event.changedTouches[0];
  const dx = touch.clientX - touchStart.x;
  const dy = touch.clientY - touchStart.y;
  touchStart = null;
  if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.2) {
    stepViewer(dx < 0 ? 1 : -1);
  }
}, { passive: true });

document.addEventListener('keydown', (event) => {
  if (dom.viewer.hidden) return;
  if (event.key === 'Escape') closeViewer();
  else if (event.key === 'ArrowLeft') stepViewer(-1);
  else if (event.key === 'ArrowRight') stepViewer(1);
  else if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    markViewerItem();
  }
});

// ---------- Копирование выбора ----------

async function copyPicks() {
  const text = dom.picksText.textContent || '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    dom.copyPicks.textContent = 'Скопировано';
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand('copy');
      dom.copyPicks.textContent = 'Скопировано';
    } catch {
      dom.copyPicks.textContent = 'Не вышло';
    }
    area.remove();
  }
  setTimeout(() => { dom.copyPicks.textContent = 'Скопировать'; }, 1800);
}

dom.copyPicks.addEventListener('click', copyPicks);
dom.resetPicks.addEventListener('click', resetPicks);

// ---------- Старт ----------

async function loadDefaults() {
  try {
    const response = await fetch(`${DEFAULTS_URL.href}?t=${Date.now()}`);
    if (!response.ok) return;
    state.defaults = await response.json();
  } catch {
    state.defaults = {};
  }
}

async function init() {
  await loadDefaults();

  try {
    const response = await fetch(`${MANIFEST_URL.href}?t=${Date.now()}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.manifest = await response.json();
  } catch (error) {
    showStatus(
      `Не удалось загрузить manifest.json: ${error.message}. ` +
      'Сгенерируйте кадры: node tools/gen-variants.mjs',
      true
    );
    return;
  }

  const available = state.manifest.styles.filter((style) => style.ready > 0);
  if (!available.length) {
    showStatus(
      'Пока нет сгенерированных вариантов. Запустите: ' +
      'node tools/gen-variants.mjs --only grass,tree,town,militia',
      true
    );
    return;
  }

  const params = new URLSearchParams(location.search);
  const requested = params.get('style');
  const style = available.find((item) => item.id === requested) || available[0];
  selectStyle(style.id);

  // Прямая ссылка на кадр: ?asset=terrain/grass&v=v5
  const assetKey = params.get('asset');
  if (!assetKey) return;
  const [type, assetId] = assetKey.split('/');
  const group = style.groups.find((item) => item.type === type);
  const asset = group?.assets.find((item) => item.id === assetId);
  const variant = asset?.variants.find((item) => item.id === params.get('v')) || asset?.variants[0];
  if (group && asset && variant) openViewer(group, asset, variant);
}

init();
