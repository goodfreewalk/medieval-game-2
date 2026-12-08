import { TILE_W, TILE_H, TERRAIN } from "./shared/constants.js";
import { tileToProjected } from "./shared/iso.js";

const TILE_COLORS = {
  [TERRAIN.GRASS]: ["#6f9b4a", "#74a04e", "#6a9446", "#78a552"],
  [TERRAIN.GRASS_DARK]: ["#5d8640", "#628b44", "#587f3c"],
  [TERRAIN.DIRT]: ["#8a7248", "#90794e", "#846d44"],
  [TERRAIN.WATER]: ["#3d6f86", "#41768e", "#396a80"],
  [TERRAIN.FOREST]: ["#4b7440", "#507a44", "#476d3c"],
  [TERRAIN.ROCK]: ["#7d7b72", "#848278", "#76746b"],
  [TERRAIN.GOLD]: ["#8a7248", "#90794e"],
  [TERRAIN.IRON]: ["#777d75", "#7f857d"]
};

const TEAM_COLORS = ["#4f7fc9", "#b6543f"];

function hash2(x, y) {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function shade(hex, amount) {
  const value = parseInt(hex.slice(1), 16);
  const r = Math.round(Math.min(255, Math.max(0, ((value >> 16) & 255) + amount * 255)));
  const g = Math.round(Math.min(255, Math.max(0, ((value >> 8) & 255) + amount * 255)));
  const b = Math.round(Math.min(255, Math.max(0, (value & 255) + amount * 255)));
  return `rgb(${r}, ${g}, ${b})`;
}

function diamondPath(ctx, x, y) {
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + TILE_W / 2, y + TILE_H / 2);
  ctx.lineTo(x, y + TILE_H);
  ctx.lineTo(x - TILE_W / 2, y + TILE_H / 2);
  ctx.closePath();
}

function polygon(ctx, points, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function drawTile(ctx, x, y, tile, noise) {
  const colors = TILE_COLORS[tile] || ["#000000"];
  const fill = colors[Math.floor(noise * colors.length)];
  diamondPath(ctx, x, y);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = fill;
  ctx.lineWidth = 1;
  ctx.stroke();

  const centerX = x;
  const centerY = y + TILE_H / 2;

  if (tile === TERRAIN.WATER) {
    ctx.strokeStyle = "rgba(214, 238, 246, 0.22)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(centerX - 14, centerY + 2);
    ctx.quadraticCurveTo(centerX - 6, centerY - 2, centerX + 2, centerY + 2);
    ctx.quadraticCurveTo(centerX + 8, centerY + 5, centerX + 14, centerY + 1);
    ctx.stroke();
  }

  if (tile === TERRAIN.GOLD) {
    ctx.fillStyle = "#e2bd49";
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(centerX - 8 + i * 7, centerY + 2 + (i % 2) * 3, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (tile === TERRAIN.IRON) {
    ctx.fillStyle = "#aeb5bb";
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(centerX - 10 + i * 7, centerY - 1 + (i % 2) * 3, 6, 3);
    }
  }

  if (tile === TERRAIN.ROCK) {
    ctx.fillStyle = "rgba(50, 52, 48, 0.25)";
    ctx.beginPath();
    ctx.ellipse(centerX, centerY + 2, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

function bakeTerrain(map) {
  const offsetX = (map.height * TILE_W) / 2;
  const width = ((map.width + map.height) * TILE_W) / 2;
  const height = ((map.width + map.height) * TILE_H) / 2;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const point = tileToProjected(x, y);
      const tile = map.tiles[y * map.width + x];
      drawTile(ctx, point.x + offsetX, point.y, tile, hash2(x, y));
    }
  }

  // Тонкая сетка поверх готового поля
  ctx.strokeStyle = "rgba(0, 0, 0, 0.07)";
  ctx.lineWidth = 1;
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const point = tileToProjected(x, y);
      diamondPath(ctx, point.x + offsetX, point.y);
      ctx.stroke();
    }
  }

  return { canvas, offsetX, width, height };
}

function createDemoObjects(map) {
  const objects = [];
  const width = map.width;
  const height = map.height;

  function building(kind, tx, ty, w, h, team = 0) {
    objects.push({
      type: "building",
      kind,
      tx,
      ty,
      w,
      h,
      team,
      depth: tx + w + ty + h
    });
  }

  // Своя база
  building("town", 5, 5, 3, 3, 0);
  building("house", 11, 6, 2, 2, 0);
  building("house", 12, 10, 2, 2, 0);
  building("house", 6, 12, 2, 2, 0);
  building("tower", 3, 11, 1, 1, 0);
  building("barracks", 10, 12, 2, 2, 0);

  // База противника
  building("town", width - 9, height - 9, 3, 3, 1);
  building("house", width - 13, height - 7, 2, 2, 1);
  building("house", width - 6, height - 13, 2, 2, 1);
  building("tower", width - 4, height - 6, 1, 1, 1);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tile = map.tiles[y * width + x];
      if (tile === TERRAIN.FOREST && hash2(x, y) < 0.42) {
        objects.push({
          type: "tree",
          tx: x + 0.5,
          ty: y + 0.5,
          scale: 0.75 + hash2(y, x) * 0.5,
          depth: x + y + 0.5
        });
      } else if (tile === TERRAIN.ROCK && hash2(x + 7, y + 3) < 0.5) {
        objects.push({
          type: "rock",
          tx: x + 0.5,
          ty: y + 0.5,
          scale: 0.7 + hash2(y + 2, x + 5) * 0.5,
          depth: x + y + 0.5
        });
      } else if (tile === TERRAIN.GOLD || tile === TERRAIN.IRON) {
        objects.push({
          type: "resource",
          kind: tile === TERRAIN.GOLD ? "gold" : "iron",
          tx: x + 0.5,
          ty: y + 0.5,
          depth: x + y + 0.5
        });
      }
    }
  }

  for (let i = 0; i < 6; i++) {
    objects.push({
      type: "unit",
      tx: 10 + (i % 3) * 0.9,
      ty: 9 + Math.floor(i / 3) * 0.9,
      team: 0,
      depth: 19 + i * 0.1
    });
  }

  for (let i = 0; i < 5; i++) {
    objects.push({
      type: "unit",
      tx: width - 11 + (i % 3) * 0.9,
      ty: height - 11 + Math.floor(i / 3) * 0.9,
      team: 1,
      depth: width + height - 22 + i * 0.1
    });
  }

  objects.sort((a, b) => a.depth - b.depth);
  return objects;
}

function pointAt(tx, ty, offsetX, lift = 0) {
  const point = tileToProjected(tx, ty);
  return { x: point.x + offsetX, y: point.y - lift };
}

function lift(point, amount) {
  return { x: point.x, y: point.y - amount };
}

function midpoint(a, b) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

function drawFlag(ctx, x, y, color, height = 30) {
  ctx.strokeStyle = "#3d2c1c";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, y - height);
  ctx.stroke();

  ctx.fillStyle = color;
  polygon(
    ctx,
    [
      { x, y: y - height },
      { x: x + 15, y: y - height + 5 },
      { x, y: y - height + 11 }
    ],
    color
  );
}

function drawBuilding(ctx, object, offsetX) {
  const { tx, ty, w, h, kind, team } = object;
  const top = pointAt(tx, ty, offsetX);
  const right = pointAt(tx + w, ty, offsetX);
  const bottom = pointAt(tx + w, ty + h, offsetX);
  const left = pointAt(tx, ty + h, offsetX);

  const height = kind === "town" ? 54 : kind === "tower" ? 68 : 34;
  const wall = kind === "town" ? "#c8b184" : kind === "tower" ? "#9a978a" : "#b99a6b";
  const roof = kind === "town" ? "#8b3a2f" : kind === "tower" ? "#4e585d" : "#704a33";

  // Тень
  polygon(
    ctx,
    [top, right, bottom, left].map((point) => ({ x: point.x, y: point.y + 5 })),
    "rgba(0, 0, 0, 0.24)"
  );

  // Стены: юго-западная и юго-восточная
  polygon(ctx, [left, bottom, lift(bottom, height), lift(left, height)], shade(wall, -0.24));
  polygon(ctx, [bottom, right, lift(right, height), lift(bottom, height)], shade(wall, 0.04));

  // Верхняя площадка
  const topFace = [lift(top, height), lift(right, height), lift(bottom, height), lift(left, height)];
  polygon(ctx, topFace, shade(wall, 0.18));

  // Окна и дверь
  const wallMid = midpoint(lift(bottom, height * 0.55), lift(right, height * 0.55));
  ctx.fillStyle = "rgba(38, 30, 20, 0.75)";
  ctx.fillRect(wallMid.x - 3, wallMid.y - 5, 6, 10);

  if (kind !== "tower") {
    ctx.fillStyle = "rgba(245, 208, 116, 0.85)";
    const windowPoint = midpoint(lift(left, height * 0.62), lift(bottom, height * 0.62));
    ctx.fillRect(windowPoint.x - 3, windowPoint.y - 3, 5, 6);
  }

  // Крыша-шатёр
  const center = lift(midpoint(top, bottom), height);
  const roofHeight = kind === "town" ? 34 : kind === "tower" ? 26 : 22;
  const apex = { x: center.x, y: center.y - roofHeight };
  const corners = topFace;
  const roofShades = [-0.12, 0.04, 0.16, -0.2];
  for (let i = 0; i < corners.length; i++) {
    polygon(
      ctx,
      [corners[i], corners[(i + 1) % corners.length], apex],
      shade(roof, roofShades[i])
    );
  }

  if (kind === "town" || kind === "tower") {
    drawFlag(ctx, apex.x, apex.y, TEAM_COLORS[team] || TEAM_COLORS[0], kind === "town" ? 34 : 28);
  }
}

function drawTree(ctx, object, offsetX) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const scale = object.scale;

  ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 3, 11 * scale, 5 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "#5a4028";
  ctx.lineWidth = 3 * scale;
  ctx.beginPath();
  ctx.moveTo(point.x, point.y);
  ctx.lineTo(point.x, point.y - 16 * scale);
  ctx.stroke();

  ctx.fillStyle = "#3f6b36";
  ctx.beginPath();
  ctx.arc(point.x, point.y - 20 * scale, 10 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#4d7c40";
  ctx.beginPath();
  ctx.arc(point.x - 5 * scale, point.y - 26 * scale, 7 * scale, 0, Math.PI * 2);
  ctx.arc(point.x + 5 * scale, point.y - 25 * scale, 8 * scale, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#5b8d4b";
  ctx.beginPath();
  ctx.arc(point.x, point.y - 31 * scale, 6 * scale, 0, Math.PI * 2);
  ctx.fill();
}

function drawRock(ctx, object, offsetX) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const scale = object.scale;

  ctx.fillStyle = "rgba(0, 0, 0, 0.18)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 3, 10 * scale, 4 * scale, 0, 0, Math.PI * 2);
  ctx.fill();

  polygon(
    ctx,
    [
      { x: point.x - 9 * scale, y: point.y },
      { x: point.x - 4 * scale, y: point.y - 12 * scale },
      { x: point.x + 5 * scale, y: point.y - 9 * scale },
      { x: point.x + 9 * scale, y: point.y }
    ],
    "#7e7c73"
  );
  polygon(
    ctx,
    [
      { x: point.x - 4 * scale, y: point.y - 12 * scale },
      { x: point.x + 5 * scale, y: point.y - 9 * scale },
      { x: point.x + 2 * scale, y: point.y - 4 * scale }
    ],
    "#949187"
  );
}

function drawResource(ctx, object, offsetX) {
  const point = pointAt(object.tx, object.ty, offsetX);

  ctx.fillStyle = "rgba(0, 0, 0, 0.2)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 3, 10, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  if (object.kind === "gold") {
    ctx.fillStyle = "#e2bd49";
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.arc(point.x - 7 + i * 5, point.y - 2 - (i % 2) * 3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "#f3db87";
    ctx.beginPath();
    ctx.arc(point.x - 2, point.y - 7, 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = "#aab1b7";
    for (let i = 0; i < 3; i++) {
      ctx.fillRect(point.x - 9 + i * 6, point.y - 3 - (i % 2) * 3, 7, 4);
    }
  }
}

function drawUnit(ctx, object, offsetX) {
  const point = pointAt(object.tx, object.ty, offsetX);
  const color = TEAM_COLORS[object.team] || TEAM_COLORS[0];

  ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 2, 7, 3, 0, 0, Math.PI * 2);
  ctx.fill();

  // Копьё
  ctx.strokeStyle = "#6b5438";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(point.x + 5, point.y - 2);
  ctx.lineTo(point.x + 8, point.y - 26);
  ctx.stroke();

  // Тело
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(point.x, point.y - 10, 6.5, 0, Math.PI * 2);
  ctx.fill();

  // Голова
  ctx.fillStyle = "#d9b48c";
  ctx.beginPath();
  ctx.arc(point.x, point.y - 19, 4.2, 0, Math.PI * 2);
  ctx.fill();

  // Шлем
  ctx.fillStyle = "#8d9499";
  ctx.beginPath();
  ctx.arc(point.x, point.y - 20, 4.4, Math.PI, Math.PI * 2);
  ctx.fill();
}

export class WorldRenderer {
  constructor(map) {
    const baked = bakeTerrain(map);
    this.map = map;
    this.terrain = baked.canvas;
    this.offsetX = baked.offsetX;
    this.worldWidth = baked.width;
    this.worldHeight = baked.height;
    this.objects = createDemoObjects(map);
  }

  drawHover(ctx, hover, zoom) {
    const point = tileToProjected(hover.x, hover.y);
    diamondPath(ctx, point.x + this.offsetX, point.y);
    ctx.fillStyle = "rgba(255, 224, 138, 0.14)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 224, 138, 0.95)";
    ctx.lineWidth = 2 / zoom;
    ctx.stroke();
  }

  render(ctx, view, camera, hover) {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    ctx.fillStyle = "#0a0d0b";
    ctx.fillRect(0, 0, view.width, view.height);

    const zoom = camera.zoom;
    const offsetScreenX = view.width / 2 - (camera.x + this.offsetX) * zoom;
    const offsetScreenY = view.height / 2 - camera.y * zoom;

    ctx.setTransform(
      view.dpr * zoom,
      0,
      0,
      view.dpr * zoom,
      view.dpr * offsetScreenX,
      view.dpr * offsetScreenY
    );
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.terrain, 0, 0);

    for (const object of this.objects) {
      if (object.type === "building") {
        drawBuilding(ctx, object, this.offsetX);
      } else if (object.type === "tree") {
        drawTree(ctx, object, this.offsetX);
      } else if (object.type === "rock") {
        drawRock(ctx, object, this.offsetX);
      } else if (object.type === "resource") {
        drawResource(ctx, object, this.offsetX);
      } else if (object.type === "unit") {
        drawUnit(ctx, object, this.offsetX);
      }
    }

    if (hover) this.drawHover(ctx, hover, zoom);

    // Виньетка поверх мира
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    const radius = Math.max(view.width, view.height) * 0.75;
    const gradient = ctx.createRadialGradient(
      view.width / 2,
      view.height / 2,
      radius * 0.35,
      view.width / 2,
      view.height / 2,
      radius
    );
    gradient.addColorStop(0, "rgba(0, 0, 0, 0)");
    gradient.addColorStop(1, "rgba(0, 0, 0, 0.32)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, view.width, view.height);
  }
}
