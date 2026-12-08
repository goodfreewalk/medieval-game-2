// A* по сетке с 8 направлениями.
// Модуль общий для клиента и сервера: без DOM и Node-специфичных API.

const STRAIGHT = 10;
const DIAGONAL = 14;

const DIRECTIONS = [
  { dx: 1, dy: 0, cost: STRAIGHT },
  { dx: -1, dy: 0, cost: STRAIGHT },
  { dx: 0, dy: 1, cost: STRAIGHT },
  { dx: 0, dy: -1, cost: STRAIGHT },
  { dx: 1, dy: 1, cost: DIAGONAL },
  { dx: 1, dy: -1, cost: DIAGONAL },
  { dx: -1, dy: 1, cost: DIAGONAL },
  { dx: -1, dy: -1, cost: DIAGONAL }
];

function heuristic(ax, ay, bx, by) {
  const dx = Math.abs(ax - bx);
  const dy = Math.abs(ay - by);
  return STRAIGHT * Math.max(dx, dy) + (DIAGONAL - STRAIGHT) * Math.min(dx, dy);
}

function less(a, b) {
  if (a.f !== b.f) return a.f < b.f;
  if (a.h !== b.h) return a.h < b.h;
  return a.seq < b.seq;
}

class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(item) {
    const items = this.items;
    items.push(item);
    let index = items.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (less(items[parent], items[index])) break;
      [items[parent], items[index]] = [items[index], items[parent]];
      index = parent;
    }
  }

  pop() {
    const items = this.items;
    if (items.length === 0) return null;
    const top = items[0];
    const last = items.pop();
    if (items.length > 0) {
      items[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1;
        const right = left + 1;
        let smallest = index;
        if (left < items.length && less(items[left], items[smallest])) smallest = left;
        if (right < items.length && less(items[right], items[smallest])) smallest = right;
        if (smallest === index) break;
        [items[index], items[smallest]] = [items[smallest], items[index]];
        index = smallest;
      }
    }
    return top;
  }
}

function inside(width, height, x, y) {
  return x >= 0 && y >= 0 && x < width && y < height;
}

// Ближайшая проходимая клетка в кольцах вокруг заданной.
export function findNearestWalkable(width, height, isWalkable, x, y, maxRadius = 8) {
  if (inside(width, height, x, y) && isWalkable(x, y)) return { x, y };

  for (let radius = 1; radius <= maxRadius; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== radius) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (inside(width, height, nx, ny) && isWalkable(nx, ny)) {
          return { x: nx, y: ny };
        }
      }
    }
  }

  return null;
}

// Прямая видимость между клетками без срезания углов.
export function hasLineOfSight(width, height, isWalkable, x0, y0, x1, y1) {
  let x = x0;
  let y = y0;
  const dx = Math.abs(x1 - x0);
  const dy = Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let error = dx - dy;

  for (;;) {
    if (!inside(width, height, x, y) || !isWalkable(x, y)) return false;
    if (x === x1 && y === y1) return true;

    const doubled = 2 * error;
    let movedX = false;
    let movedY = false;

    if (doubled > -dy) {
      error -= dy;
      x += sx;
      movedX = true;
    }
    if (doubled < dx) {
      error += dx;
      y += sy;
      movedY = true;
    }

    if (movedX && movedY) {
      // Диагональ нельзя проходить сквозь угол здания.
      if (!isWalkable(x - sx, y) || !isWalkable(x, y - sy)) return false;
    }
  }
}

function reconstruct(parent, width, start, goal) {
  const path = [];
  let current = goal.y * width + goal.x;
  const startIndex = start.y * width + start.x;

  while (current !== -1 && current !== startIndex) {
    path.push({ x: current % width, y: Math.floor(current / width) });
    current = parent[current];
  }

  path.reverse();
  return path;
}

export function findPath(width, height, isWalkable, start, goal, options = {}) {
  if (!inside(width, height, start.x, start.y)) return null;
  if (!isWalkable(start.x, start.y)) return null;

  const target = isWalkable(goal.x, goal.y)
    ? goal
    : findNearestWalkable(width, height, isWalkable, goal.x, goal.y, options.nearestRadius ?? 8);
  if (!target) return null;

  if (start.x === target.x && start.y === target.y) return [];

  const total = width * height;
  const maxNodes = options.maxNodes ?? total;
  const gScore = new Int32Array(total).fill(0x3fffffff);
  const parent = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const open = new MinHeap();

  const startIndex = start.y * width + start.x;
  gScore[startIndex] = 0;

  let sequence = 0;
  open.push({
    x: start.x,
    y: start.y,
    g: 0,
    h: heuristic(start.x, start.y, target.x, target.y),
    f: heuristic(start.x, start.y, target.x, target.y),
    seq: sequence++
  });

  let expanded = 0;

  while (open.size > 0) {
    const node = open.pop();
    const nodeIndex = node.y * width + node.x;
    if (closed[nodeIndex]) continue;
    closed[nodeIndex] = 1;

    if (node.x === target.x && node.y === target.y) {
      return reconstruct(parent, width, start, target);
    }

    expanded++;
    if (expanded > maxNodes) break;

    for (const direction of DIRECTIONS) {
      const nx = node.x + direction.dx;
      const ny = node.y + direction.dy;

      if (!inside(width, height, nx, ny) || !isWalkable(nx, ny)) continue;

      if (direction.dx !== 0 && direction.dy !== 0) {
        if (!isWalkable(node.x + direction.dx, node.y) || !isWalkable(node.x, node.y + direction.dy)) {
          continue;
        }
      }

      const nextIndex = ny * width + nx;
      if (closed[nextIndex]) continue;

      const tentative = node.g + direction.cost;
      if (tentative >= gScore[nextIndex]) continue;

      gScore[nextIndex] = tentative;
      parent[nextIndex] = nodeIndex;
      const h = heuristic(nx, ny, target.x, target.y);

      open.push({
        x: nx,
        y: ny,
        g: tentative,
        h,
        f: tentative + h,
        seq: sequence++
      });
    }
  }

  return null;
}

// Убирает лишние точки пути, если между ними есть прямая видимость.
export function simplifyPath(path, start, width, height, isWalkable) {
  if (path.length === 0) return [];

  const result = [];
  let current = start;
  let index = 0;

  while (index < path.length) {
    let chosen = index;
    for (let candidate = path.length - 1; candidate >= index; candidate--) {
      if (
        hasLineOfSight(
          width,
          height,
          isWalkable,
          current.x,
          current.y,
          path[candidate].x,
          path[candidate].y
        )
      ) {
        chosen = candidate;
        break;
      }
    }

    result.push(path[chosen]);
    current = path[chosen];
    index = chosen + 1;
  }

  return result;
}
