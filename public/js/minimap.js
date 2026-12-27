import { tileToProjected, projectedToTile } from "./shared/iso.js";
import { SUB, canTeamSeeUnit } from "./shared/world.js";
import { playerColorValue } from "./shared/constants.js";

const THUMB_MAX = 256;

function ownerColor(world, owner) {
  const player = world.players.find((item) => item.id === owner);
  return playerColorValue(player?.color);
}

export class Minimap {
  constructor(canvas, map, renderer) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.map = map;
    this.terrain = renderer.terrain;
    this.thumb = null;
    this.padding = 8;
    this.camera = null;
    this.getView = null;
    this.dragging = false;
    this.setTerrain(renderer.terrain, renderer);
  }

  refreshMetrics(renderer) {
    this.offsetX = renderer.offsetX;
    this.worldWidth = renderer.worldWidth;
    this.worldHeight = renderer.worldHeight;
    this.scale = Math.min(
      (this.canvas.width - this.padding * 2) / this.worldWidth,
      (this.canvas.height - this.padding * 2) / this.worldHeight
    );
    this.drawWidth = this.worldWidth * this.scale;
    this.drawHeight = this.worldHeight * this.scale;
    this.originX = (this.canvas.width - this.drawWidth) / 2;
    this.originY = (this.canvas.height - this.drawHeight) / 2;
  }

  buildThumbnail() {
    const scale = Math.min(
      THUMB_MAX / this.worldWidth,
      THUMB_MAX / this.worldHeight
    );
    const thumb = document.createElement("canvas");
    thumb.width = Math.max(1, Math.round(this.worldWidth * scale));
    thumb.height = Math.max(1, Math.round(this.worldHeight * scale));
    const ctx = thumb.getContext("2d");
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(
      this.terrain,
      0,
      0,
      this.worldWidth,
      this.worldHeight,
      0,
      0,
      thumb.width,
      thumb.height
    );
    this.thumb = thumb;
  }

  setTerrain(terrain, renderer = null) {
    this.terrain = terrain;
    if (renderer) {
      this.refreshMetrics(renderer);
      this.buildThumbnail();
    } else if (!this.thumb && this.worldWidth > 0) {
      this.buildThumbnail();
    }
  }

  bind(camera, getView) {
    this.camera = camera;
    this.getView = getView;

    const jump = (event) => {
      const rectangle = this.canvas.getBoundingClientRect();
      const x = (event.clientX - rectangle.left) * (this.canvas.width / rectangle.width);
      const y = (event.clientY - rectangle.top) * (this.canvas.height / rectangle.height);
      const projected = this.miniToProjected(x, y);
      const tile = projectedToTile(projected.x, projected.y);

      // Клики мимо ромба карты игнорируем, чтобы камера не улетала в пустоту.
      if (tile.x < 0 || tile.y < 0 || tile.x >= this.map.width || tile.y >= this.map.height) {
        return;
      }

      this.camera.x = projected.x;
      this.camera.y = projected.y;
      this.camera.clamp(0);
    };

    this.canvas.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      this.dragging = true;
      this.canvas.setPointerCapture?.(event.pointerId);
      jump(event);
    });

    this.canvas.addEventListener("pointermove", (event) => {
      if (this.dragging) jump(event);
    });

    const release = () => {
      this.dragging = false;
    };

    this.canvas.addEventListener("pointerup", release);
    this.canvas.addEventListener("pointercancel", release);
    this.canvas.addEventListener("contextmenu", (event) => event.preventDefault());
  }

  worldToMini(projectedX, projectedY) {
    return {
      x: this.originX + projectedX * this.scale,
      y: this.originY + projectedY * this.scale
    };
  }

  miniToProjected(x, y) {
    return {
      x: (x - this.originX) / this.scale - this.offsetX,
      y: (y - this.originY) / this.scale
    };
  }

  render(world, selected, viewerTeam = null) {
    const ctx = this.ctx;
    const width = this.canvas.width;
    const height = this.canvas.height;

    ctx.clearRect(0, 0, width, height);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.clip();

    if (!this.thumb) this.buildThumbnail();
    if (this.thumb) {
      ctx.drawImage(
        this.thumb,
        this.originX,
        this.originY,
        this.drawWidth,
        this.drawHeight
      );
    }

    for (const unit of world.units) {
      if (unit.hidden) continue;
      if (!canTeamSeeUnit(world, unit, viewerTeam)) continue;
      const point = tileToProjected(unit.x / SUB, unit.y / SUB);
      const mini = this.worldToMini(point.x + this.offsetX, point.y);
      ctx.fillStyle = selected.has(unit.id) ? "#ffe08a" : ownerColor(world, unit.owner);
      ctx.beginPath();
      ctx.arc(mini.x, mini.y, selected.has(unit.id) ? 3 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    if (this.camera && this.getView) {
      const view = this.getView();
      const corners = [
        [0, 0],
        [view.width, 0],
        [view.width, view.height],
        [0, view.height]
      ].map(([x, y]) => {
        const projected = this.camera.screenToProjected(x, y, view);
        return this.worldToMini(projected.x + this.offsetX, projected.y);
      });

      ctx.strokeStyle = "rgba(255, 224, 138, 0.9)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(corners[0].x, corners[0].y);
      for (let index = 1; index < corners.length; index++) {
        ctx.lineTo(corners[index].x, corners[index].y);
      }
      ctx.closePath();
      ctx.stroke();
    }

    ctx.restore();
  }
}
