// Накопитель цветных треугольников для WebGL-шейдера фигур (выделения,
// healthbar-ы, маркеры, эффекты). Формат вершины: x, y, r, g, b, a (6 float).

const colorCache = new Map();

export function parseColor(value) {
  if (Array.isArray(value)) return value;
  const cached = colorCache.get(value);
  if (cached) return cached;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 1;
  if (value[0] === "#") {
    const hex = value.slice(1);
    if (hex.length === 3) {
      r = parseInt(hex[0] + hex[0], 16);
      g = parseInt(hex[1] + hex[1], 16);
      b = parseInt(hex[2] + hex[2], 16);
    } else {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    }
  } else {
    const match = value.match(/rgba?\(([^)]+)\)/);
    if (match) {
      const parts = match[1].split(",").map((part) => parseFloat(part));
      r = parts[0] || 0;
      g = parts[1] || 0;
      b = parts[2] || 0;
      a = parts.length > 3 ? parts[3] : 1;
    }
  }
  const color = [r / 255, g / 255, b / 255, a];
  colorCache.set(value, color);
  return color;
}

export function colorToRgb(value) {
  const c = parseColor(value);
  return [c[0], c[1], c[2]];
}

export class ShapeBatch {
  constructor(capacity = 8192) {
    this.data = new Float32Array(capacity);
    this.count = 0;
  }

  reset() {
    this.count = 0;
  }

  ensure(floats) {
    if (this.count + floats <= this.data.length) return;
    let capacity = Math.max(1024, this.data.length);
    while (capacity < this.count + floats) capacity *= 2;
    const next = new Float32Array(capacity);
    next.set(this.data.subarray(0, this.count));
    this.data = next;
  }

  vertex(x, y, color) {
    this.ensure(6);
    const d = this.data;
    let at = this.count;
    d[at++] = x;
    d[at++] = y;
    d[at++] = color[0];
    d[at++] = color[1];
    d[at++] = color[2];
    d[at++] = color[3];
    this.count = at;
  }

  triangle(x0, y0, x1, y1, x2, y2, colorValue) {
    const color = parseColor(colorValue);
    this.ensure(18);
    this.vertex(x0, y0, color);
    this.vertex(x1, y1, color);
    this.vertex(x2, y2, color);
  }

  quad(x0, y0, x1, y1, colorValue) {
    const color = parseColor(colorValue);
    this.ensure(36);
    this.vertex(x0, y0, color);
    this.vertex(x1, y0, color);
    this.vertex(x0, y1, color);
    this.vertex(x1, y0, color);
    this.vertex(x1, y1, color);
    this.vertex(x0, y1, color);
  }

  rect(x, y, width, height, color) {
    if (width <= 0 || height <= 0) return;
    this.quad(x, y, x + width, y + height, color);
  }

  line(x0, y0, x1, y1, width, colorValue) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const nx = (-dy / len) * (width / 2);
    const ny = (dx / len) * (width / 2);
    const color = parseColor(colorValue);
    this.ensure(36);
    this.vertex(x0 + nx, y0 + ny, color);
    this.vertex(x1 + nx, y1 + ny, color);
    this.vertex(x0 - nx, y0 - ny, color);
    this.vertex(x1 + nx, y1 + ny, color);
    this.vertex(x1 - nx, y1 - ny, color);
    this.vertex(x0 - nx, y0 - ny, color);
  }

  polyline(points, width, color, closed = false) {
    if (!points || points.length < 2) return;
    for (let i = 1; i < points.length; i++) {
      this.line(points[i - 1].x, points[i - 1].y, points[i].x, points[i].y, width, color);
    }
    if (closed) {
      const first = points[0];
      const last = points[points.length - 1];
      this.line(last.x, last.y, first.x, first.y, width, color);
    }
  }

  polygon(points, colorValue) {
    if (!points || points.length < 3) return;
    const color = parseColor(colorValue);
    this.ensure((points.length - 2) * 18);
    for (let i = 1; i < points.length - 1; i++) {
      this.vertex(points[0].x, points[0].y, color);
      this.vertex(points[i].x, points[i].y, color);
      this.vertex(points[i + 1].x, points[i + 1].y, color);
    }
  }

  polygonStroke(points, width, color, closed = true) {
    this.polyline(points, width, color, closed);
  }

  rectStroke(x, y, width, height, lineWidth, color) {
    this.line(x, y, x + width, y, lineWidth, color);
    this.line(x + width, y, x + width, y + height, lineWidth, color);
    this.line(x + width, y + height, x, y + height, lineWidth, color);
    this.line(x, y + height, x, y, lineWidth, color);
  }

  ellipseFill(cx, cy, rx, ry, color, segments = 16) {
    if (rx <= 0 || ry <= 0) return;
    const c = parseColor(color);
    this.ensure(segments * 18);
    let prevX = cx + rx;
    let prevY = cy;
    for (let i = 1; i <= segments; i++) {
      const angle = (Math.PI * 2 * i) / segments;
      const nx = cx + Math.cos(angle) * rx;
      const ny = cy + Math.sin(angle) * ry;
      this.vertex(cx, cy, c);
      this.vertex(prevX, prevY, c);
      this.vertex(nx, ny, c);
      prevX = nx;
      prevY = ny;
    }
  }

  ellipseStroke(cx, cy, rx, ry, width, color, segments = 24) {
    if (rx <= 0 || ry <= 0) return;
    const c = parseColor(color);
    const half = width / 2;
    const orx = rx + half;
    const ory = ry + half;
    const irx = Math.max(0.001, rx - half);
    const iry = Math.max(0.001, ry - half);
    this.ensure(segments * 36);
    let ox0 = cx + orx;
    let oy0 = cy;
    let ix0 = cx + irx;
    let iy0 = cy;
    for (let i = 1; i <= segments; i++) {
      const angle = (Math.PI * 2 * i) / segments;
      const ca = Math.cos(angle);
      const sa = Math.sin(angle);
      const ox1 = cx + ca * orx;
      const oy1 = cy + sa * ory;
      const ix1 = cx + ca * irx;
      const iy1 = cy + sa * iry;
      this.vertex(ox0, oy0, c);
      this.vertex(ix0, iy0, c);
      this.vertex(ix1, iy1, c);
      this.vertex(ox0, oy0, c);
      this.vertex(ix1, iy1, c);
      this.vertex(ox1, oy1, c);
      ox0 = ox1; oy0 = oy1; ix0 = ix1; iy0 = iy1;
    }
  }

  dashedLine(x0, y0, x1, y1, width, dash, gap, color) {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return;
    const ux = dx / len;
    const uy = dy / len;
    let pos = 0;
    while (pos < len) {
      const end = Math.min(len, pos + dash);
      this.line(x0 + ux * pos, y0 + uy * pos, x0 + ux * end, y0 + uy * end, width, color);
      pos = end + gap;
    }
  }

  dashedPolyline(points, width, dash, gap, color, closed = false) {
    if (!points || points.length < 2) return;
    for (let i = 1; i < points.length; i++) {
      this.dashedLine(
        points[i - 1].x, points[i - 1].y,
        points[i].x, points[i].y,
        width, dash, gap, color
      );
    }
    if (closed) {
      const first = points[0];
      const last = points[points.length - 1];
      this.dashedLine(last.x, last.y, first.x, first.y, width, dash, gap, color);
    }
  }

  dashedRect(x, y, width, height, lineWidth, dash, gap, color) {
    this.dashedPolyline(
      [
        { x, y },
        { x: x + width, y },
        { x: x + width, y: y + height },
        { x, y: y + height }
      ],
      lineWidth, dash, gap, color, true
    );
  }
}
