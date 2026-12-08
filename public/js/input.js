import { MAP_W, MAP_H } from "./shared/constants.js";
import { projectedToTile } from "./shared/iso.js";

// Мышь, колесо, клавиатура и касания. Возвращает состояние для рендера.
export function createInput(canvas, camera, getView) {
  const keys = new Set();
  const pointers = new Map();
  const state = {
    hover: null,
    debug: false,
    dragging: false
  };

  let lastPinch = null;
  let lastPointer = null;

  function localPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top
    };
  }

  function updateHover(point) {
    lastPointer = point;
    if (!point) {
      state.hover = null;
      return;
    }
    const view = getView();
    const projected = camera.screenToProjected(point.x, point.y, view);
    const tile = projectedToTile(projected.x, projected.y);
    const x = Math.floor(tile.x);
    const y = Math.floor(tile.y);
    state.hover = x >= 0 && y >= 0 && x < MAP_W && y < MAP_H ? { x, y } : null;
  }

  function pinchInfo() {
    const [first, second] = [...pointers.values()];
    if (!first || !second) return null;
    const dx = second.x - first.x;
    const dy = second.y - first.y;
    return {
      distance: Math.hypot(dx, dy),
      x: (first.x + second.x) / 2,
      y: (first.y + second.y) / 2
    };
  }

  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") {
      return;
    }
    const point = localPoint(event);
    pointers.set(event.pointerId, point);
    lastPointer = point;
    updateHover(point);
    if (pointers.size === 1) {
      state.dragging = true;
      canvas.setPointerCapture?.(event.pointerId);
    } else if (pointers.size === 2) {
      state.dragging = false;
      lastPinch = pinchInfo();
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    const point = localPoint(event);
    const previous = pointers.get(event.pointerId);

    if (previous) {
      pointers.set(event.pointerId, point);
    }

    if (pointers.size === 2) {
      const info = pinchInfo();
      if (info && lastPinch) {
        const factor = info.distance / Math.max(1, lastPinch.distance);
        camera.zoomAt(info.x, info.y, factor, getView());
        camera.panByScreen(info.x - lastPinch.x, info.y - lastPinch.y);
      }
      lastPinch = info;
    } else if (state.dragging && previous) {
      camera.panByScreen(point.x - previous.x, point.y - previous.y);
    }

    updateHover(point);
  });

  function release(event) {
    pointers.delete(event.pointerId);
    lastPinch = null;
    if (pointers.size === 0) {
      state.dragging = false;
    } else if (pointers.size === 1) {
      state.dragging = true;
      lastPointer = [...pointers.values()][0];
    }
  }

  canvas.addEventListener("pointerup", release);
  canvas.addEventListener("pointercancel", release);
  canvas.addEventListener("pointerleave", () => {
    if (pointers.size === 0) {
      state.hover = null;
      lastPointer = null;
    }
  });

  canvas.addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      const point = localPoint(event);
      const factor = Math.exp(-event.deltaY * 0.0012);
      camera.zoomAt(point.x, point.y, factor, getView());
      updateHover(point);
    },
    { passive: false }
  );

  canvas.addEventListener("contextmenu", (event) => event.preventDefault());

  window.addEventListener("keydown", (event) => {
    if (event.code === "F3") {
      event.preventDefault();
      state.debug = !state.debug;
      return;
    }
    if (event.key === "+" || event.key === "=") {
      camera.zoomAt(getView().width / 2, getView().height / 2, 1.15, getView());
      return;
    }
    if (event.key === "-" || event.key === "_") {
      camera.zoomAt(getView().width / 2, getView().height / 2, 1 / 1.15, getView());
      return;
    }
    keys.add(event.code);
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(event.code)) {
      event.preventDefault();
    }
  });

  window.addEventListener("keyup", (event) => {
    keys.delete(event.code);
  });

  window.addEventListener("blur", () => {
    keys.clear();
    pointers.clear();
    state.dragging = false;
    lastPinch = null;
  });

  function update(dt) {
    const view = getView();
    const fast = keys.has("ShiftLeft") || keys.has("ShiftRight");
    const speed = ((fast ? 1500 : 800) * dt) / camera.zoom;
    let dx = 0;
    let dy = 0;

    if (keys.has("KeyW") || keys.has("ArrowUp")) dy -= speed;
    if (keys.has("KeyS") || keys.has("ArrowDown")) dy += speed;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) dx -= speed;
    if (keys.has("KeyD") || keys.has("ArrowRight")) dx += speed;

    if (dx || dy) {
      camera.x += dx;
      camera.y += dy;
      camera.clamp();
    }

    if (lastPointer) updateHover(lastPointer);
  }

  return {
    state,
    update,
    get hover() {
      return state.hover;
    },
    get debug() {
      return state.debug;
    }
  };
}
