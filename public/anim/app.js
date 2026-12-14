// Предпросмотр покадровых анимаций в трёх стилях.
// Читает ../assets/anim/manifest.json, проигрывает кадры и показывает статику.

const MANIFEST_URL = new URL('../assets/anim/manifest.json', location.href);
const PICK_KEY = 'anim-style';

const el = (id) => document.getElementById(id);
const dom = {
  nav: el('styleNav'),
  status: el('status'),
  styleView: el('styleView'),
  compareView: el('compareView'),
  compareBtn: el('compareBtn'),
  picks: el('picks'),
  picksTitle: el('picksTitle'),
  copyPick: el('copyPick')
};

const state = {
  manifest: null,
  styleId: null,
  style: null,
  compare: false,
  players: []
};

const imageCache = new Map();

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

function imageUrl(rel) {
  return new URL(rel, MANIFEST_URL).href;
}

function showStatus(text, isError = false) {
  dom.status.textContent = text;
  dom.status.classList.toggle('error', isError);
  dom.status.hidden = !text;
}

// ---------- Плеер кадров ----------

function createPlayer(style, animation, compact = false) {
  const canvas = document.createElement('canvas');
  const wrap = document.createElement('div');
  wrap.className = compact ? 'compare-col' : 'player-canvas-wrap';
  wrap.appendChild(canvas);

  const player = {
    style,
    animation,
    canvas,
    ctx: canvas.getContext('2d'),
    images: [],
    index: 0,
    playing: true,
    fps: animation.fps,
    acc: 0,
    dirty: true,
    dots: []
  };

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(256 * dpr);
  canvas.height = Math.round(256 * dpr);
  player.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  player.draw = () => {
    const ctx = player.ctx;
    ctx.clearRect(0, 0, 256, 256);
    ctx.imageSmoothingEnabled = !style.pixel;
    const img = player.images[player.index];
    if (img) ctx.drawImage(img, 0, 0, 256, 256);
    player.dirty = false;
  };
  player.updateDots = () => {
    player.dots.forEach((dot, index) => dot.classList.toggle('active', index === player.index));
  };

  Promise.all(animation.frames.map((rel) => loadImage(imageUrl(rel)))).then((images) => {
    player.images = images;
    player.draw();
    player.updateDots();
  });

  state.players.push(player);

  if (compact) {
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = style.name;
    const col = document.createElement('div');
    col.append(name, canvas);
    return col;
  }

  const card = document.createElement('article');
  card.className = 'anim-card';

  const head = document.createElement('header');
  head.className = 'anim-head';
  const title = document.createElement('h3');
  title.textContent = animation.name;
  const meta = document.createElement('span');
  meta.textContent = `${animation.unit}/${animation.action}`;
  head.append(title, meta);

  const row = document.createElement('div');
  row.className = 'player';

  const side = document.createElement('div');
  side.className = 'player-side';

  const controls = document.createElement('div');
  controls.className = 'player-controls';
  const playBtn = document.createElement('button');
  playBtn.type = 'button';
  playBtn.className = 'play';
  playBtn.textContent = '⏸';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.textContent = '‹';
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.textContent = '›';
  const fpsNote = document.createElement('span');
  fpsNote.className = 'player-note';
  fpsNote.textContent = `${animation.fps} кадр/с`;

  const dots = document.createElement('div');
  dots.className = 'frame-dots';
  animation.frames.forEach((_, index) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.textContent = String(index + 1);
    dot.addEventListener('click', () => {
      player.playing = false;
      player.index = index;
      playBtn.textContent = '▶';
      player.draw();
      player.updateDots();
    });
    dots.appendChild(dot);
    player.dots.push(dot);
  });

  playBtn.addEventListener('click', () => {
    player.playing = !player.playing;
    playBtn.textContent = player.playing ? '⏸' : '▶';
  });
  prevBtn.addEventListener('click', () => {
    player.playing = false;
    playBtn.textContent = '▶';
    player.index = (player.index - 1 + player.images.length) % player.images.length;
    player.draw();
    player.updateDots();
  });
  nextBtn.addEventListener('click', () => {
    player.playing = false;
    playBtn.textContent = '▶';
    player.index = (player.index + 1) % player.images.length;
    player.draw();
    player.updateDots();
  });

  controls.append(playBtn, prevBtn, nextBtn, fpsNote);
  side.append(controls, dots);

  row.append(wrap, side);
  card.append(head, row);
  return card;
}

function tick(now) {
  const dt = Math.min(120, now - tick.last);
  tick.last = now;
  for (const player of state.players) {
    if (!player.playing || !player.images.length) continue;
    player.acc += dt;
    const step = 1000 / player.fps;
    let changed = false;
    while (player.acc >= step) {
      player.acc -= step;
      player.index = (player.index + 1) % player.images.length;
      changed = true;
    }
    if (changed) {
      player.draw();
      player.updateDots();
    }
  }
  requestAnimationFrame(tick);
}
tick.last = performance.now();
requestAnimationFrame(tick);

// ---------- Статика ----------

function diamondPath(ctx, cx, cy, rx, ry) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
}

async function drawStatic(canvas, style, asset, grass) {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(184 * dpr);
  canvas.height = Math.round(122 * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, 184, 122);
  ctx.imageSmoothingEnabled = !style.pixel;

  const [image, grassImage] = await Promise.all([
    loadImage(imageUrl(asset.path)),
    grass ? loadImage(imageUrl(grass.path)) : Promise.resolve(null)
  ]);
  if (!image) return;

  const cx = 184 / 2;
  const cy = 122 / 2 + 6;
  const rx = 80;
  const ry = 40;

  if (asset.kind === 'tile') {
    ctx.save();
    diamondPath(ctx, cx, cy, rx, ry);
    ctx.clip();
    ctx.drawImage(image, cx - rx, cy - ry, rx * 2, ry * 2);
    ctx.restore();
    ctx.save();
    diamondPath(ctx, cx, cy, rx, ry);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.55)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  diamondPath(ctx, cx, cy, rx * 0.72, ry * 0.72);
  ctx.clip();
  if (grassImage) ctx.drawImage(grassImage, cx - rx * 0.72, cy - ry * 0.72, rx * 1.44, ry * 1.44);
  else {
    ctx.fillStyle = '#5f8f45';
    ctx.fillRect(cx - rx, cy - ry, rx * 2, ry * 2);
  }
  ctx.restore();

  ctx.save();
  diamondPath(ctx, cx, cy, rx * 0.72, ry * 0.72);
  ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.restore();

  // Спрайт уже вписан в 256×256 с нижним краем на 244.
  const scale = 160 / 256;
  const dw = 160;
  const dh = 160;
  const dx = cx - dw / 2;
  const dy = cy + 10 - 244 * scale;
  ctx.drawImage(image, dx, dy, dw, dh);
}

function makeStaticCard(style, asset, grass) {
  const card = document.createElement('article');
  card.className = 'static-card';
  const canvas = document.createElement('canvas');
  const label = document.createElement('div');
  label.className = 'label';
  const name = document.createElement('span');
  name.textContent = asset.name;
  const kind = document.createElement('span');
  kind.textContent = asset.kind;
  label.append(name, kind);
  card.append(canvas, label);
  drawStatic(canvas, style, asset, grass);
  return card;
}

function makeStaticCompact(style, asset, grass) {
  const col = document.createElement('div');
  col.className = 'compare-col';
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = style.name;
  const canvas = document.createElement('canvas');
  col.append(name, canvas);
  drawStatic(canvas, style, asset, grass);
  return col;
}

// ---------- Разметка ----------

function renderNav() {
  dom.nav.innerHTML = '';
  for (const style of state.manifest.styles) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'style-tab';
    button.textContent = style.name;
    button.title = style.note;
    button.classList.toggle('active', !state.compare && style.id === state.styleId);
    button.addEventListener('click', () => {
      state.compare = false;
      dom.compareBtn.classList.remove('active');
      selectStyle(style.id);
    });
    dom.nav.appendChild(button);
  }
}

function renderStyle(style) {
  dom.styleView.innerHTML = '';
  state.players = [];

  const intro = document.createElement('p');
  intro.className = 'status';
  intro.textContent = `${style.note} · ${style.model}`;
  dom.styleView.appendChild(intro);

  const pickBtn = document.createElement('button');
  pickBtn.type = 'button';
  pickBtn.className = 'btn';
  pickBtn.textContent = 'Этот стиль';
  pickBtn.addEventListener('click', () => pickStyle(style));
  dom.styleView.appendChild(pickBtn);

  const animTitle = document.createElement('h2');
  animTitle.className = 'section-title';
  animTitle.textContent = 'Анимации';
  dom.styleView.appendChild(animTitle);

  if (style.animations.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'Кадры анимации ещё не сгенерированы.';
    dom.styleView.appendChild(empty);
  }
  for (const animation of style.animations) {
    dom.styleView.appendChild(createPlayer(style, animation));
  }

  const staticTitle = document.createElement('h2');
  staticTitle.className = 'section-title';
  staticTitle.textContent = 'Статика';
  dom.styleView.appendChild(staticTitle);

  const grid = document.createElement('div');
  grid.className = 'statics-grid';
  const grass = style.statics.find((item) => item.key === 'terrain/grass') || null;
  if (style.statics.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'status';
    empty.textContent = 'Статика ещё не сгенерирована.';
    dom.styleView.appendChild(empty);
  }
  for (const asset of style.statics) {
    grid.appendChild(makeStaticCard(style, asset, grass));
  }
  dom.styleView.appendChild(grid);
}

function renderCompare() {
  dom.compareView.innerHTML = '';
  state.players = [];

  const stylesWithArt = state.manifest.styles.filter(
    (style) => style.animations.length || style.statics.length
  );

  const animTitle = document.createElement('h2');
  animTitle.className = 'section-title';
  animTitle.textContent = 'Анимации';
  dom.compareView.appendChild(animTitle);

  const baseStyle = stylesWithArt.find((style) => style.animations.length);
  if (baseStyle) {
    for (const animation of baseStyle.animations) {
      const row = document.createElement('section');
      row.className = 'compare-row';
      const title = document.createElement('h3');
      title.textContent = animation.name;
      row.appendChild(title);
      const cols = document.createElement('div');
      cols.className = 'compare-cols';
      for (const style of stylesWithArt) {
        const match = style.animations.find((item) => item.key === animation.key);
        if (match) cols.appendChild(createPlayer(style, match, true));
      }
      row.appendChild(cols);
      dom.compareView.appendChild(row);
    }
  }

  const staticTitle = document.createElement('h2');
  staticTitle.className = 'section-title';
  staticTitle.textContent = 'Статика';
  dom.compareView.appendChild(staticTitle);

  const staticBase = stylesWithArt.find((style) => style.statics.length);
  if (staticBase) {
    for (const asset of staticBase.statics) {
      const row = document.createElement('section');
      row.className = 'compare-row';
      const title = document.createElement('h3');
      title.textContent = asset.name;
      row.appendChild(title);
      const cols = document.createElement('div');
      cols.className = 'compare-cols';
      for (const style of stylesWithArt) {
        const match = style.statics.find((item) => item.key === asset.key);
        if (!match) continue;
        const grass = style.statics.find((item) => item.key === 'terrain/grass') || null;
        cols.appendChild(makeStaticCompact(style, match, grass));
      }
      row.appendChild(cols);
      dom.compareView.appendChild(row);
    }
  }
}

function selectStyle(id) {
  const style = state.manifest.styles.find((item) => item.id === id);
  if (!style) return;
  state.styleId = id;
  state.style = style;
  if (!state.compare) {
    dom.styleView.hidden = false;
    dom.compareView.hidden = true;
  }
  try {
    const params = new URLSearchParams(location.search);
    params.set('style', id);
    history.replaceState(null, '', `${location.pathname}?${params.toString()}`);
  } catch {
    // ignore
  }
  renderNav();
  renderStyle(style);
  showStatus('');
}

function pickStyle(style) {
  try {
    localStorage.setItem(PICK_KEY, style.id);
  } catch {
    // ignore
  }
  renderPick();
}

function renderPick() {
  let picked = null;
  try {
    picked = localStorage.getItem(PICK_KEY);
  } catch {
    picked = null;
  }
  if (!picked) {
    dom.picks.hidden = true;
    return;
  }
  const style = state.manifest?.styles.find((item) => item.id === picked);
  dom.picks.hidden = false;
  dom.picksTitle.textContent = `Выбран стиль: ${style?.name || picked}`;
}

dom.compareBtn.addEventListener('click', () => {
  state.compare = true;
  dom.compareBtn.classList.add('active');
  dom.styleView.hidden = true;
  dom.compareView.hidden = false;
  renderNav();
  renderCompare();
  showStatus('');
});

dom.copyPick.addEventListener('click', async () => {
  const text = dom.picksTitle.textContent || '';
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    dom.copyPick.textContent = 'Скопировано';
  } catch {
    dom.copyPick.textContent = 'Не вышло';
  }
  setTimeout(() => { dom.copyPick.textContent = 'Скопировать'; }, 1500);
});

async function init() {
  try {
    const response = await fetch(`${MANIFEST_URL.href}?t=${Date.now()}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    state.manifest = await response.json();
  } catch (error) {
    showStatus(
      `Не удалось загрузить manifest.json: ${error.message}. ` +
      'Сгенерируйте кадры: node tools/gen-anim.mjs',
      true
    );
    return;
  }

  const available = state.manifest.styles.filter(
    (style) => style.animations.length || style.statics.length
  );
  if (!available.length) {
    showStatus(
      'Пока нет кадров. Запустите: node tools/gen-anim.mjs --style classic --only militia --force',
      true
    );
    return;
  }

  const params = new URLSearchParams(location.search);
  const requested = params.get('style');
  const style = available.find((item) => item.id === requested) || available[0];
  selectStyle(style.id);
  renderPick();

  if (params.get('view') === 'compare') {
    dom.compareBtn.click();
  }
}

init();
