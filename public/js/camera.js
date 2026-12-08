import { TILE_W, TILE_H, MAP_W, MAP_H } from "./shared/constants.js";
import { tileToProjected } from "./shared/iso.js";

// Камера хранит центр обзора в координатах изометрической плоскости.
export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.zoom = 1;
    this.minZoom = 0.45;
    this.maxZoom = 2.4;
    this.margin = 600;
    this.centerOn(MAP_W / 2, MAP_H / 2);
  }

  centerOn(tx, ty) {
    const point = tileToProjected(tx, ty);
    this.x = point.x;
    this.y = point.y;
    this.clamp();
  }

  clamp(margin = this.margin) {
    const minX = -(MAP_H * TILE_W) / 2 - margin;
    const maxX = (MAP_W * TILE_W) / 2 + margin;
    const minY = -margin;
    const maxY = ((MAP_W + MAP_H) * TILE_H) / 2 + margin;
    this.x = Math.min(maxX, Math.max(minX, this.x));
    this.y = Math.min(maxY, Math.max(minY, this.y));
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom));
  }

  screenToProjected(sx, sy, view) {
    return {
      x: (sx - view.width / 2) / this.zoom + this.x,
      y: (sy - view.height / 2) / this.zoom + this.y
    };
  }

  panByScreen(dx, dy) {
    this.x -= dx / this.zoom;
    this.y -= dy / this.zoom;
    this.clamp();
  }

  zoomAt(sx, sy, factor, view) {
    const before = this.screenToProjected(sx, sy, view);
    this.zoom = Math.min(this.maxZoom, Math.max(this.minZoom, this.zoom * factor));
    const after = this.screenToProjected(sx, sy, view);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.clamp();
  }
}
