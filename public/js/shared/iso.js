import { TILE_W, TILE_H } from "./constants.js";

// Перевод координат тайла в плоскость изометрии.
// Тайл (tx, ty) — ромб с верхней вершиной в этой точке.
export function tileToProjected(tx, ty) {
  return {
    x: (tx - ty) * (TILE_W / 2),
    y: (tx + ty) * (TILE_H / 2)
  };
}

// Обратный перевод: непрерывные координаты тайла из плоскости изометрии.
export function projectedToTile(x, y) {
  const a = x / (TILE_W / 2);
  const b = y / (TILE_H / 2);
  return {
    x: (a + b) / 2,
    y: (b - a) / 2
  };
}
