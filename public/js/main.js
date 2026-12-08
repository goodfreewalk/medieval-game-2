import { BUILD } from "./build.js";
import { createMap } from "./shared/map.js";
import { TERRAIN_INFO } from "./shared/constants.js";
import { checksumBytes } from "./shared/checksum.js";
import { Camera } from "./camera.js";
import { WorldRenderer } from "./render.js";
import { createInput } from "./input.js";
import { connectNetwork } from "./network.js";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d", { alpha: false });

const map = createMap(64, 64, 20261208);
const mapChecksum = checksumBytes(map.tiles);
const camera = new Camera();
camera.centerOn(16, 16);
if (window.innerWidth < 720) camera.zoom = 0.8;

const renderer = new WorldRenderer(map);
const view = { width: 0, height: 0, dpr: 1 };
const input = createInput(canvas, camera, () => view);

const buildLine = document.getElementById("buildLine");
const netDot = document.getElementById("netDot");
const netText = document.getElementById("netText");
const tileInfo = document.getElementById("tileInfo");
const debugBox = document.getElementById("debug");

buildLine.textContent = `сборка ${BUILD} • M0 — каркас`;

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
  if (hover) {
    const tile = map.tiles[hover.y * map.width + hover.x];
    const info = TERRAIN_INFO[tile];
    tileInfo.textContent = `${hover.x}:${hover.y} • ${info ? info.name : "?"}`;
  } else {
    tileInfo.textContent = "наведите курсор на карту";
  }

  debugBox.classList.toggle("hidden", !input.debug);
  if (input.debug) {
    debugBox.textContent = [
      `fps: ${fps}`,
      `камера: ${camera.x.toFixed(0)} ${camera.y.toFixed(0)}`,
      `зум: ${camera.zoom.toFixed(2)}`,
      `тайл: ${hover ? `${hover.x}:${hover.y}` : "—"}`,
      `карта: ${map.width}×${map.height}`,
      `checksum: ${mapChecksum}`,
      `сервер: ${serverBuild}`
    ].join("\n");
  }
}

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;

  input.update(dt);
  renderer.render(ctx, view, camera, input.hover);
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

requestAnimationFrame(frame);
