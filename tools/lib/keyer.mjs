// Вырезание однотонного фона у сгенерированного спрайта.
// Работает по заливке от краёв: убирает только связный фон, а похожие
// цвета внутри объекта остаются непрозрачными.

function colorAt(data, width, x, y) {
  const o = (y * width + x) * 4;
  return [data[o], data[o + 1], data[o + 2]];
}

function cornerColor(width, height, data) {
  const points = [[0, 0], [width - 1, 0], [0, height - 1], [width - 1, height - 1]];
  const counts = new Map();
  for (const [x, y] of points) {
    const [r, g, b] = colorAt(data, width, x, y);
    const key = `${r},${g},${b}`;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0]
    .split(',')
    .map(Number);
}

export function contentBox(width, height, data) {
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
  if (x1 < 0) return null;
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Возвращает новый массив RGBA с прозрачным фоном.
export function borderKey(width, height, data) {
  return cornerColor(width, height, data);
}

export function keyBackground(width, height, source, tolerance = 46, keyOverride = null) {
  const data = new Uint8Array(source);
  const key = keyOverride || cornerColor(width, height, data);
  const tol2 = tolerance * tolerance * 3;

  const dist2 = (i) => {
    const o = i * 4;
    const dr = data[o] - key[0];
    const dg = data[o + 1] - key[1];
    const db = data[o + 2] - key[2];
    return dr * dr + dg * dg + db * db;
  };

  const bg = new Uint8Array(width * height);
  const floodTol2 = tol2 * 1.6;
  const stack = [];
  const push = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (bg[i] || dist2(i) > floodTol2) return;
    bg[i] = 1;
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

  for (let i = 0; i < width * height; i++) {
    if (dist2(i) <= tol2) bg[i] = 1;
  }

  const isBg = (x, y) => x >= 0 && y >= 0 && x < width && y < height && bg[y * width + x] === 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const o = i * 4;
      if (bg[i]) {
        data[o + 3] = 0;
        continue;
      }
      const edge = isBg(x - 1, y) || isBg(x + 1, y) || isBg(x, y - 1) || isBg(x, y + 1);
      if (edge) {
        const t = Math.min(1, Math.max(0, (dist2(i) - tol2) / (tol2 * 3)));
        data[o + 3] = Math.round(255 * Math.max(0.25, t));
        data[o] = Math.max(0, data[o] - key[0] * 0.15);
        data[o + 1] = Math.max(0, data[o + 1] - key[1] * 0.15);
        data[o + 2] = Math.max(0, data[o + 2] - key[2] * 0.15);
      } else {
        data[o + 3] = 255;
      }
    }
  }

  return { width, height, data };
}

export function crop(img, box) {
  const { width, data } = img;
  const out = new Uint8Array(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) {
    const src = ((box.y + y) * width + box.x) * 4;
    out.set(data.subarray(src, src + box.w * 4), y * box.w * 4);
  }
  return { width: box.w, height: box.h, data: out };
}

// Вписывает содержимое в квадрат с общим нижним краем — чтобы кадры
// анимации не прыгали по вертикали.
export function placeBottom(content, size, scale, baseline, centerX = size / 2) {
  const out = new Uint8Array(size * size * 4);
  const dw = Math.max(1, Math.round(content.width * scale));
  const dh = Math.max(1, Math.round(content.height * scale));
  const dx = Math.round(centerX - dw / 2);
  const dy = Math.round(baseline - dh);

  for (let y = 0; y < dh; y++) {
    for (let x = 0; x < dw; x++) {
      if (dx + x < 0 || dy + y < 0 || dx + x >= size || dy + y >= size) continue;
      const fx = Math.min(content.width - 1, Math.floor(x / scale));
      const fy = Math.min(content.height - 1, Math.floor(y / scale));
      const src = (fy * content.width + fx) * 4;
      const dst = ((dy + y) * size + dx + x) * 4;
      out[dst] = content.data[src];
      out[dst + 1] = content.data[src + 1];
      out[dst + 2] = content.data[src + 2];
      out[dst + 3] = content.data[src + 3];
    }
  }
  return out;
}

export function resizeSquare(img, size) {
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
