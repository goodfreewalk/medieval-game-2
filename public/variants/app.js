// Страница сравнения вариантов графики.
// Читает ../assets/variants/manifest.json, группирует кадры по стилю,
// типу ассета и самому ассету. Выбор варианта хранится в localStorage.
// Зависимостей нет: чистый JS + Canvas 2D.

const MANIFEST_URL = new URL('../assets/variants/manifest.json', location.href);

const state = {
  manifest: null,
  manifestUrl: MANIFEST_URL,
  styleId: null,
  style: null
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
  lightbox: el('lightbox'),
  lightboxImg: el('lightboxImg'),
  lightboxCaption: el('lightboxCaption'),
  lightboxClose: el('lightboxClose')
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
    return localStorage.getItem(pickKey(style, type, assetId));
  } catch {
    return null;
  }
}

function setPick(style, type, assetId, variantId) {
  try {
    localStorage.setItem(pickKey(style, type, assetId), variantId);
  } catch {
    // приватный режим — просто не сохраняем
  }
}

function resetPicks() {
  for (const group of state.style.groups) {
    for (const asset of group.assets) {
      try {
        localStorage.removeItem(pickKey(state.style, group.type, asset.id));
      } catch {
        // ignore
      }
    }
  }
  render();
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
  const src = imageUrl(variant);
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
  open.title = 'Открыть целиком';
  open.addEventListener('click', (event) => event.stopPropagation());
  caption.append(name, open);

  figure.append(canvas, caption);

  // Двойной клик (на ПК) открывает кадр целиком, как ссылка «↗».
  canvas.addEventListener('dblclick', () => {
    openLightbox(imageUrl(variant), `${asset.name} ${variant.id}`);
  });

  figure.addEventListener('click', () => {
    setPick(style, group.type, asset.id, variant.id);
    for (const other of figure.parentElement.querySelectorAll('.variant')) {
      other.classList.toggle('picked', other === figure);
    }
    renderPicks();
  });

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

// ---------- Лайтбокс ----------

function openLightbox(url, label) {
  dom.lightboxImg.src = url;
  dom.lightboxImg.alt = label;
  dom.lightboxCaption.textContent = label;
  dom.lightbox.hidden = false;
}

function closeLightbox() {
  dom.lightbox.hidden = true;
  dom.lightboxImg.removeAttribute('src');
}

dom.lightboxClose.addEventListener('click', closeLightbox);
dom.lightbox.addEventListener('click', (event) => {
  if (event.target === dom.lightbox) closeLightbox();
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closeLightbox();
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

async function init() {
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

  const requested = new URLSearchParams(location.search).get('style');
  const style = available.find((item) => item.id === requested) || available[0];
  selectStyle(style.id);
}

init();
