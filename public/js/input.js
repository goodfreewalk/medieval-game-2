import { MAP_W, MAP_H } from "./shared/constants.js";
import { projectedToTile } from "./shared/iso.js";

function normalizeRectangle(first, second) {
  return {
    x: Math.min(first.x, second.x),
    y: Math.min(first.y, second.y),
    w: Math.abs(first.x - second.x),
    h: Math.abs(first.y - second.y)
  };
}

// Мышь, колесо, клавиатура и касания.
export function createInput(canvas, camera, getView, handlers = {}) {
  const keys = new Set();
  const pointers = new Map();
  const state = {
    hover: null,
    debug: false,
    selectionRect: null
  };

  let drag = null;
  let lastPinch = null;
  let lastPointer = null;

  function localPoint(event) {
    const rectangle = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rectangle.left,
      y: event.clientY - rectangle.top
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

    const inside =
      typeof camera.containsTile === "function"
        ? camera.containsTile(x, y)
        : x >= 0 && y >= 0 && x < (camera.mapWidth ?? MAP_W) && y < (camera.mapHeight ?? MAP_H);
    state.hover = inside ? { x, y } : null;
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
    const point = localPoint(event);
    pointers.set(event.pointerId, point);
    lastPointer = point;
    updateHover(point);
    canvas.setPointerCapture?.(event.pointerId);

    if (pointers.size === 2) {
      drag = null;
      state.selectionRect = null;
      lastPinch = pinchInfo();
      return;
    }

    if (pointers.size !== 1) return;

    if (event.pointerType === "mouse") {
      if (event.button === 1) {
        drag = { mode: "pan", pointerId: event.pointerId, last: point };
        canvas.style.cursor = "grabbing";
        event.preventDefault();
      } else if (event.button === 0) {
        drag = { mode: "select", pointerId: event.pointerId, start: point, moved: false };
        state.selectionRect = { x: point.x, y: point.y, w: 0, h: 0 };
      } else if (event.button === 2) {
        drag = { mode: "command", pointerId: event.pointerId };
      }
    } else {
      drag = { mode: "touch", pointerId: event.pointerId, start: point, last: point, moved: false };
    }
  });

  canvas.addEventListener("pointermove", (event) => {
    const point = localPoint(event);
    const previous = pointers.get(event.pointerId);

    if (previous) pointers.set(event.pointerId, point);

    if (pointers.size === 2) {
      const info = pinchInfo();
      if (info && lastPinch) {
        const factor = info.distance / Math.max(1, lastPinch.distance);
        camera.zoomAt(info.x, info.y, factor, getView());
        camera.panByScreen(info.x - lastPinch.x, info.y - lastPinch.y);
      }
      lastPinch = info;
      updateHover(point);
      return;
    }

    if (!drag || drag.pointerId !== event.pointerId) {
      updateHover(point);
      return;
    }

    if (drag.mode === "pan" || drag.mode === "touch") {
      const totalX = point.x - drag.start.x;
      const totalY = point.y - drag.start.y;
      if (Math.hypot(totalX, totalY) > 6) drag.moved = true;

      if (drag.mode === "pan" || drag.moved) {
        camera.panByScreen(point.x - drag.last.x, point.y - drag.last.y);
      }
      drag.last = point;
    } else if (drag.mode === "select") {
      const dx = point.x - drag.start.x;
      const dy = point.y - drag.start.y;
      if (Math.hypot(dx, dy) > 4) drag.moved = true;
      state.selectionRect = normalizeRectangle(drag.start, point);
    }

    updateHover(point);
  });

  function release(event, cancelled = false) {
    const point = localPoint(event);
    const active = drag && drag.pointerId === event.pointerId ? drag : null;

    if (active && !cancelled) {
      if (active.mode === "select") {
        if (active.moved) {
          handlers.onSelectBox?.(state.selectionRect, event.shiftKey);
        } else {
          handlers.onClick?.(point, event.shiftKey, false);
        }
      } else if (active.mode === "touch") {
        if (!active.moved) handlers.onClick?.(point, false, true);
      } else if (active.mode === "command") {
        handlers.onCommand?.(point);
      }
    }

    if (active) {
      drag = null;
      state.selectionRect = null;
      canvas.style.cursor = "";
    }

    pointers.delete(event.pointerId);
    lastPinch = null;

    if (pointers.size === 0) {
      lastPointer = null;
    }
  }

  canvas.addEventListener("pointerup", (event) => release(event));
  canvas.addEventListener("pointercancel", (event) => release(event, true));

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

    if (event.key === "Escape") {
      handlers.onEscape?.();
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
    drag = null;
    lastPinch = null;
    state.selectionRect = null;
    canvas.style.cursor = "";
  });

  function update(dt) {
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
    },
    get selectionRect() {
      return state.selectionRect;
    }
  };
}
