import { BUILD } from "./build.js";
import { createMap } from "./shared/map.js";
import { TERRAIN_INFO } from "./shared/constants.js";
import { checksumBytes } from "./shared/checksum.js";
import { createDemoWorld, issueMove, tickWorld, SUB, TICK_MS } from "./shared/world.js";
import { Camera } from "./camera.js";
import { WorldRenderer } from "./render.js";
import { createInput } from "./input.js";
import { connectNetwork } from "./network.js";
import { worldToScreen, screenToWorld } from "./view.js";
import { Minimap } from "./minimap.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d", { alpha: false });

const map = createMap(64, 64, 20261208);
const world = createDemoWorld(map);
const mapChecksum = checksumBytes(map.tiles);

const camera = new Camera();
camera.centerOn(10, 10);
if (window.innerWidth < 720) camera.zoom = 0.8;

const renderer = new WorldRenderer(map, world);
const view = { width: 0, height: 0, dpr: 1 };
const selected = new Set();
let marker = null;
let tickAccumulator = 0;

const buildLine = document.getElementById("buildLine");
const netDot = document.getElementById("netDot");
const netText = document.getElementById("netText");
const tileInfo = document.getElementById("tileInfo");
const debugBox = document.getElementById("debug");

buildLine.textContent = `сборка ${BUILD} • M1 — движение и миникарта`;

const input = createInput(canvas, camera, () => view, {
  onClick(point, additive, isTouch) {
    const unit = pickUnit(point);

    if (unit) {
      if (additive) {
        if (selected.has(unit.id)) selected.delete(unit.id);
        else selected.add(unit.id);
      } else {
        selected.clear();
        selected.add(unit.id);
      }
      return;
    }

    if (isTouch && selected.size > 0) {
      commandAt(point);
      return;
    }

    if (!additive) selected.clear();
  },

  onSelectBox(rectangle, additive) {
    if (!additive) selected.clear();

    for (const unit of world.units) {
      if (unit.team !== 0) continue;
      const screen = worldToScreen(unit.x, unit.y, camera, view, SUB);
      if (
        screen.x >= rectangle.x &&
        screen.x <= rectangle.x + rectangle.w &&
        screen.y >= rectangle.y &&
        screen.y <= rectangle.y + rectangle.h
      ) {
        selected.add(unit.id);
      }
    }
  },

  onCommand(point) {
    commandAt(point);
  },

  onEscape() {
    selected.clear();
  }
});

const minimap = new Minimap(document.getElementById("minimap"), map, renderer);
minimap.bind(camera, () => view);

function pickUnit(point) {
  let best = null;
  let bestDistance = Infinity;
  const radius = Math.max(12, 15 * camera.zoom);
  const radiusSquared = radius * radius;

  for (const unit of world.units) {
    if (unit.team !== 0) continue;
    const screen = worldToScreen(unit.x, unit.y, camera, view, SUB);
    const dx = screen.x - point.x;
    const dy = screen.y - 9 * camera.zoom - point.y;
    const distance = dx * dx + dy * dy;

    if (distance <= radiusSquared && distance < bestDistance) {
      best = unit;
      bestDistance = distance;
    }
  }

  return best;
}

function commandAt(point) {
  if (selected.size === 0) return;

  const target = screenToWorld(point.x, point.y, camera, view, SUB);

  if (issueMove(world, [...selected], target.tileX, target.tileY)) {
    marker = {
      x: target.tileX * SUB + SUB / 2,
      y: target.tileY * SUB + SUB / 2,
      until: performance.now() + 900
    };
  }
}

function resize() {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  view.width = canvas.clientWidth;
  view.height = canvas.clientHeight;
  view.dpr = dpr;
  canvas.width = Math.max(1, Math.round(view.width * dpr));
  canvas.height = Math.max(1, Math.round(view.height * dpr));
}

window.addEventListener("resize", resize);
resize();

let last = performance.now();
let frames = 0;
let fpsTime = 0;
let fps = 0;
let serverBuild = "—";

function isCompactHud() {
  return window.innerWidth < 720;
}

function updateHud(dt) {
  frames += 1;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fps = Math.round(frames / fpsTime);
    frames = 0;
    fpsTime = 0;
  }

  const hover = input.hover;
  const tileName = hover
    ? TERRAIN_INFO[map.tiles[hover.y * map.width + hover.x]]?.name || "?"
    : "—";

  tileInfo.textContent = hover
    ? `${hover.x}:${hover.y} • ${tileName} • выбрано: ${selected.size}`
    : `выбрано: ${selected.size}`;

  debugBox.classList.toggle("hidden", !input.debug);
  if (input.debug) {
    debugBox.textContent = [
      `fps: ${fps}`,
      `камера: ${camera.x.toFixed(0)} ${camera.y.toFixed(0)}`,
      `зум: ${camera.zoom.toFixed(2)}`,
      `тайл: ${hover ? `${hover.x}:${hover.y}` : "—"}`,
      `карта: ${map.width}×${map.height}`,
      `тик: ${world.tick}`,
      `юнитов: ${world.units.length}`,
      `выбрано: ${selected.size}`,
      `checksum: ${mapChecksum}`,
      `сервер: ${serverBuild}`
    ].join("\n");
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  input.update(dt);

  tickAccumulator += dt * 1000;
  let steps = 0;
  while (tickAccumulator >= TICK_MS && steps < 5) {
    tickWorld(world);
    tickAccumulator -= TICK_MS;
    steps += 1;
  }
  if (steps === 5) tickAccumulator = 0;

  if (marker && now > marker.until) marker = null;

  renderer.render(ctx, view, camera, {
    hover: input.hover,
    selected,
    selectionRect: input.selectionRect,
    marker,
    now
  });
  minimap.render(world, selected);
  updateHud(dt);

  requestAnimationFrame(frame);
}

connectNetwork({
  onStatus(status, text) {
    netDot.className = `dot ${status}`;
    if (!isCompactHud()) {
      netText.textContent = text;
    } else {
      netText.textContent =
        status === "online" ? "онлайн" : status === "pending" ? "подключение…" : "нет связи";
    }
  },
  onMessage(message) {
    if (message.type === "hello" && message.build) {
      serverBuild = `${message.build}`;
      netText.textContent = isCompactHud()
        ? "онлайн"
        : `сервер онлайн • ${message.build}`;
    }
  }
});

// Отладочный доступ для e2e-тестов и консоли разработчика.
window.__bz2 = {
  world,
  camera,
  get selected() {
    return [...selected];
  },
  select(ids) {
    selected.clear();
    for (const id of ids) selected.add(id);
  },
  move(ids, tx, ty) {
    return issueMove(world, ids, tx, ty);
  },
  get marker() {
    return marker;
  }
};

requestAnimationFrame(frame);
