import { tileToProjected, projectedToTile } from "./shared/iso.js";

// Перевод мировых координат (подтайлы) в экранные и обратно.
export function worldToScreen(wx, wy, camera, view, sub) {
  const point = tileToProjected(wx / sub, wy / sub);
  return {
    x: (point.x - camera.x) * camera.zoom + view.width / 2,
    y: (point.y - camera.y) * camera.zoom + view.height / 2
  };
}

export function screenToWorld(sx, sy, camera, view, sub) {
  const projectedX = (sx - view.width / 2) / camera.zoom + camera.x;
  const projectedY = (sy - view.height / 2) / camera.zoom + camera.y;
  const tile = projectedToTile(projectedX, projectedY);

  return {
    x: tile.x * sub,
    y: tile.y * sub,
    tileX: Math.floor(tile.x),
    tileY: Math.floor(tile.y)
  };
}
