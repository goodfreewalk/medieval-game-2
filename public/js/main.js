import { BUILD } from "./build.js";
import { createMap } from "./shared/map.js";
import { TERRAIN_INFO } from "./shared/constants.js";
import { checksumBytes } from "./shared/checksum.js";
import {
  createDemoWorld,
  issueMove,
  issueGather,
  issueBuild,
  issueAttack,
  tickWorld,
  placeBuilding,
  canPlaceBuilding,
  canAfford,
  queueUnit,
  getResources,
  getPopulation,
  getPopulationCap,
  getQueuedPopulation,
  resourceAt,
  buildingAtTile,
  buildingById,
  unitNearTile,
  isBuildingComplete,
  BUILDING_DEFS,
  UNIT_DEFS,
  BUILD_ORDER,
  RESOURCE_NAMES,
  SUB,
  TICK_MS,
  BUILD_PROGRESS_MAX
} from "./shared/world.js";
import { Camera } from "./camera.js";
import { WorldRenderer } from "./render.js";
import { createInput } from "./input.js";
import { connectNetwork } from "./network.js";
import { worldToScreen, screenToWorld } from "./view.js";
import { Minimap } from "./minimap.js";

const SHORT_RESOURCE = {
  food: "ед.",
  wood: "дер.",
  gold: "зол.",
  stone: "кам.",
  iron: "жел."
};

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d", { alpha: false });

const map = createMap(64, 64, 20261208);
const world = createDemoWorld(map, {
  ai: true,
  aiTruceTicks: 5 * 60 * 20,
  playerResourceMultiplier: 10
});
const mapChecksum = checksumBytes(map.tiles);

const camera = new Camera();
camera.centerOn(10, 10);
if (window.innerWidth < 720) camera.zoom = 0.8;

const renderer = new WorldRenderer(map, world);
const view = { width: 0, height: 0, dpr: 1 };
const selected = new Set();
let selectedBuildingId = null;
let placement = null;
let marker = null;
let tickAccumulator = 0;
let panelTimer = 0;
let lastPanelKey = null;

const buildLine = document.getElementById("buildLine");
const netDot = document.getElementById("netDot");
const netText = document.getElementById("netText");
const tileInfo = document.getElementById("tileInfo");
const debugBox = document.getElementById("debug");
const commandPanel = document.getElementById("commandPanel");
const gameOverOverlay = document.getElementById("gameOverOverlay");
const gameOverTitle = document.getElementById("gameOverTitle");
const gameOverReason = document.getElementById("gameOverReason");
const playAgainBtn = document.getElementById("playAgainBtn");
let gameOverShown = false;
const resourceElements = {
  food: document.getElementById("resFood"),
  wood: document.getElementById("resWood"),
  gold: document.getElementById("resGold"),
  stone: document.getElementById("resStone"),
  iron: document.getElementById("resIron"),
  population: document.getElementById("resPop")
};

function updateBuildLine() {
  let text = `сборка ${BUILD} • M3 — бой и ИИ`;

  if (world.ai && world.tick < world.ai.truceUntil) {
    const remaining = Math.ceil(((world.ai.truceUntil - world.tick) * TICK_MS) / 1000);
    const minutes = Math.floor(remaining / 60);
    const seconds = String(remaining % 60).padStart(2, "0");
    text += ` • перемирие ${minutes}:${seconds}`;
  }

  buildLine.textContent = text;
}

const input = createInput(canvas, camera, () => view, {
  onClick(point, additive, isTouch) {
    if (placement) {
      tryPlace(point);
      return;
    }

    // На телефоне касание ресурса или недостроенного здания — это приказ,
    // если уже выбраны юниты. Иначе касание просто выбирает объект.
    if (isTouch && selected.size > 0) {
      const target = screenToWorld(point.x, point.y, camera, view, SUB);
      const node = resourceAt(world, target.tileX, target.tileY);
      const targetBuilding = buildingAtTile(world, target.tileX, target.tileY);
      const incompleteOwn =
        targetBuilding &&
        targetBuilding.team === 0 &&
        !isBuildingComplete(targetBuilding);
      const enemyBuilding = targetBuilding && targetBuilding.team !== 0;

      if (node || incompleteOwn || enemyBuilding) {
        commandAt(point);
        return;
      }
    }

    const unit = pickUnit(point);
    const building = pickBuilding(point);

    if (unit) {
      selectedBuildingId = null;
      if (additive) {
        if (selected.has(unit.id)) selected.delete(unit.id);
        else selected.add(unit.id);
      } else if (selected.has(unit.id)) {
        selected.delete(unit.id);
      } else {
        selected.clear();
        selected.add(unit.id);
      }
      syncCommandPanel();
      return;
    }

    if (building) {
      selected.clear();
      selectedBuildingId = building.id;
      syncCommandPanel();
      return;
    }

    if (isTouch && selected.size > 0) {
      commandAt(point);
      return;
    }

    if (!additive) {
      selected.clear();
      selectedBuildingId = null;
      syncCommandPanel();
    }
  },

  onSelectBox(rectangle, additive) {
    if (placement) return;
    selectedBuildingId = null;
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

    syncCommandPanel();
  },

  onCommand(point) {
    if (placement) {
      cancelPlacement();
      return;
    }
    commandAt(point);
  },

  onEscape() {
    if (placement) {
      cancelPlacement();
      return;
    }
    selected.clear();
    selectedBuildingId = null;
    syncCommandPanel();
  }
});

const minimap = new Minimap(document.getElementById("minimap"), map, renderer);
minimap.bind(camera, () => view);

function getSelectedUnits() {
  return [...selected]
    .map((id) => world.units.find((unit) => unit.id === id))
    .filter(Boolean);
}

function selectedVillagerIds() {
  return getSelectedUnits()
    .filter((unit) => unit.type === "villager")
    .map((unit) => unit.id);
}

function getSelectedBuilding() {
  return selectedBuildingId ? buildingById(world, selectedBuildingId) : null;
}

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

function pickBuilding(point) {
  const target = screenToWorld(point.x, point.y, camera, view, SUB);
  return buildingAtTile(world, target.tileX, target.tileY);
}

function commandAt(point) {
  if (selected.size === 0) return;

  const target = screenToWorld(point.x, point.y, camera, view, SUB);
  const node = resourceAt(world, target.tileX, target.tileY);
  const building = buildingAtTile(world, target.tileX, target.tileY);
  const enemyUnit = unitNearTile(world, target.tileX, target.tileY, 1, 1);
  const enemyBuilding = building && building.team !== 0 ? building : null;
  const villagers = selectedVillagerIds();

  let handled = false;

  if (enemyBuilding || enemyUnit) {
    const targetKind = enemyBuilding ? "building" : "unit";
    const targetId = enemyBuilding ? enemyBuilding.id : enemyUnit.id;
    handled = issueAttack(world, [...selected], targetKind, targetId);
  } else if (node && villagers.length > 0) {
    handled = issueGather(world, villagers, node.id);
  } else if (
    building &&
    building.team === 0 &&
    !isBuildingComplete(building) &&
    villagers.length > 0
  ) {
    handled = issueBuild(world, villagers, building.id);
  }

  if (!handled) {
    handled = issueMove(world, [...selected], target.tileX, target.tileY);
  }

  if (handled) {
    marker = {
      x: target.tileX * SUB + SUB / 2,
      y: target.tileY * SUB + SUB / 2,
      until: performance.now() + 900,
      attack: Boolean(enemyBuilding || enemyUnit)
    };
  }
}

function currentPlacement() {
  if (!placement || !input.hover) return null;
  const def = BUILDING_DEFS[placement.kind];
  const valid =
    canPlaceBuilding(world, placement.kind, input.hover.x, input.hover.y) &&
    canAfford(world, 0, def.cost);

  return {
    kind: placement.kind,
    tx: input.hover.x,
    ty: input.hover.y,
    w: def.w,
    h: def.h,
    valid
  };
}

function tryPlace(point) {
  if (!placement) return;

  const target = screenToWorld(point.x, point.y, camera, view, SUB);
  const def = BUILDING_DEFS[placement.kind];

  if (
    !canPlaceBuilding(world, placement.kind, target.tileX, target.tileY) ||
    !canAfford(world, 0, def.cost)
  ) {
    return;
  }

  const building = placeBuilding(world, 0, placement.kind, target.tileX, target.tileY);
  if (!building) return;

  const villagers = selectedVillagerIds();
  if (villagers.length > 0) issueBuild(world, villagers, building.id);

  placement = null;
  syncCommandPanel();
}

function cancelPlacement() {
  placement = null;
  syncCommandPanel();
}

function formatCost(cost) {
  return Object.entries(cost || {})
    .map(([key, value]) => `${value} ${SHORT_RESOURCE[key] || key}`)
    .join(", ");
}

function button(action, data, label, cost, disabled) {
  const attributes = [`data-action="${action}"`];
  if (data.kind) attributes.push(`data-kind="${data.kind}"`);
  if (data.unit) attributes.push(`data-unit="${data.unit}"`);
  if (disabled) attributes.push("disabled");
  const costLabel = cost ? ` <small>${formatCost(cost)}</small>` : "";
  return `<button class="cmd" ${attributes.join(" ")}>${label}${costLabel}</button>`;
}

function panelKey() {
  const building = getSelectedBuilding();
  return JSON.stringify({
    units: [...selected].sort((first, second) => first - second),
    building: selectedBuildingId,
    complete: building ? isBuildingComplete(building) : null,
    queue: building ? building.queue.length : 0,
    placement: placement?.kind || null
  });
}

function renderCommandPanel() {
  const units = getSelectedUnits();
  const building = getSelectedBuilding();
  let html = "";

  if (placement) {
    const def = BUILDING_DEFS[placement.kind];
    html = `
      <div class="panel-title">${def.name}</div>
      <div class="panel-note">ЛКМ — поставить · ПКМ или Esc — отмена</div>
      <div class="panel-buttons"><button class="cmd cmd-cancel" data-action="cancel">Отмена</button></div>
    `;
  } else if (building) {
    const def = BUILDING_DEFS[building.kind];
    const complete = isBuildingComplete(building);
    const percent = Math.floor((building.progress / BUILD_PROGRESS_MAX) * 100);

    html += `<div class="panel-title">${def.name} <span class="panel-hp" data-hp>${Math.max(
      0,
      Math.ceil(building.hp)
    )}/${building.maxHp}</span></div>`;

    if (building.team !== 0) {
      html += `<div class="panel-note">Чужое здание</div>`;
    } else if (!complete) {
      html += `<div class="panel-note" data-progress>Строится: ${percent}%</div>`;
      if (building.queue.length > 0) {
        html += `<div class="panel-note">Очередь появится после завершения</div>`;
      }
    } else if (def.trains?.length) {
      html += `<div class="panel-buttons">`;
      for (const unitType of def.trains) {
        const unitDef = UNIT_DEFS[unitType];
        html += button("train", { unit: unitType }, unitDef.name, unitDef.cost, false);
      }
      html += `</div>`;
    } else {
      html += `<div class="panel-note">Здание готово</div>`;
    }

    if (building.team === 0 && building.queue.length > 0) {
      html += `<div class="queue">`;
      building.queue.forEach((item, index) => {
        html += `<span class="queue-item" data-queue="${index}">${UNIT_DEFS[item.type].name} — ${Math.ceil(
          (item.remaining * TICK_MS) / 1000
        )} с</span>`;
      });
      html += `</div>`;
    }
  } else if (units.length > 0) {
    const villagers = units.filter((unit) => unit.type === "villager");
    const carrying = villagers.find((unit) => unit.carry > 0);

    const totalHp = units.reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
    const totalMaxHp = units.reduce((sum, unit) => sum + unit.maxHp, 0);

    if (villagers.length > 0) {
      html += `<div class="panel-title">Крестьяне: ${villagers.length}</div>`;
      html += `<div class="panel-note" data-hp>Здоровье: ${Math.ceil(totalHp)}/${totalMaxHp}</div>`;
      if (carrying) {
        html += `<div class="panel-note">Несёт: ${carrying.carry} ${RESOURCE_NAMES[carrying.carryType]}</div>`;
      }
      html += `<div class="panel-buttons">`;
      for (const kind of BUILD_ORDER) {
        const def = BUILDING_DEFS[kind];
        html += button("build", { kind }, def.name, def.cost, false);
      }
      html += `</div>`;
    } else {
      const counts = new Map();
      for (const unit of units) {
        const name = UNIT_DEFS[unit.type]?.name || unit.type;
        counts.set(name, (counts.get(name) || 0) + 1);
      }
      html += `<div class="panel-title">Выбрано: ${units.length}</div>`;
      html += `<div class="panel-note" data-hp>Здоровье: ${Math.ceil(totalHp)}/${totalMaxHp}</div>`;
      html += `<div class="panel-note">${[...counts.entries()]
        .map(([name, count]) => `${name} ×${count}`)
        .join(" · ")}</div>`;
    }
  } else {
    commandPanel.classList.add("hidden");
    lastPanelKey = panelKey();
    return;
  }

  commandPanel.innerHTML = html;
  commandPanel.classList.remove("hidden");
  lastPanelKey = panelKey();
}

function refreshCommandPanel() {
  if (commandPanel.classList.contains("hidden")) return;

  const building = getSelectedBuilding();
  const units = getSelectedUnits();
  const hpElement = commandPanel.querySelector("[data-hp]");

  if (building && hpElement) {
    hpElement.textContent = `${Math.max(0, Math.ceil(building.hp))}/${building.maxHp}`;
  } else if (units.length > 0 && hpElement) {
    const totalHp = units.reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
    const totalMaxHp = units.reduce((sum, unit) => sum + unit.maxHp, 0);
    hpElement.textContent = `Здоровье: ${Math.ceil(totalHp)}/${totalMaxHp}`;
  }

  if (building && !isBuildingComplete(building)) {
    const progress = commandPanel.querySelector("[data-progress]");
    if (progress) {
      progress.textContent = `Строится: ${Math.floor(
        (building.progress / BUILD_PROGRESS_MAX) * 100
      )}%`;
    }
  }

  for (const element of commandPanel.querySelectorAll("button[data-kind]")) {
    const def = BUILDING_DEFS[element.dataset.kind];
    element.disabled = !canAfford(world, 0, def.cost);
  }

  for (const element of commandPanel.querySelectorAll("button[data-unit]")) {
    const unitDef = UNIT_DEFS[element.dataset.unit];
    const population = getPopulation(world, 0);
    const queued = getQueuedPopulation(world, 0);
    const cap = getPopulationCap(world, 0);
    element.disabled =
      !canAfford(world, 0, unitDef.cost) || population + queued >= cap;
  }

  if (building?.queue?.length) {
    for (const element of commandPanel.querySelectorAll("[data-queue]")) {
      const item = building.queue[Number(element.dataset.queue)];
      if (!item) continue;
      element.textContent = `${UNIT_DEFS[item.type].name} — ${Math.ceil(
        (item.remaining * TICK_MS) / 1000
      )} с`;
    }
  }
}

function syncCommandPanel() {
  lastPanelKey = null;
  renderCommandPanel();
}

commandPanel.addEventListener("click", (event) => {
  const target = event.target.closest("button[data-action]");
  if (!target || target.disabled) return;

  const action = target.dataset.action;

  if (action === "cancel") {
    cancelPlacement();
    return;
  }

  if (action === "build") {
    const kind = target.dataset.kind;
    if (!canAfford(world, 0, BUILDING_DEFS[kind].cost)) return;
    placement = { kind };
    syncCommandPanel();
    return;
  }

  if (action === "train" && selectedBuildingId) {
    if (queueUnit(world, selectedBuildingId, target.dataset.unit)) {
      syncCommandPanel();
    }
  }
});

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

function updateResourceBar() {
  const resources = getResources(world, 0);
  for (const key of Object.keys(resourceElements)) {
    if (key === "population") continue;
    resourceElements[key].textContent = resources ? resources[key] : "0";
  }
  resourceElements.population.textContent = `${getPopulation(world, 0)}/${getPopulationCap(
    world,
    0
  )}`;
}

function updateHud(dt) {
  updateBuildLine();
  frames += 1;
  fpsTime += dt;
  if (fpsTime >= 0.5) {
    fps = Math.round(frames / fpsTime);
    frames = 0;
    fpsTime = 0;
  }

  updateResourceBar();

  const hover = input.hover;
  const tile = hover ? TERRAIN_INFO[map.tiles[hover.y * map.width + hover.x]] : null;
  const tileName = tile?.name || "—";
  const tileSpeed = tile?.speed ?? 100;

  if (hover) {
    const node = resourceAt(world, hover.x, hover.y);
    const building = buildingAtTile(world, hover.x, hover.y);
    let extra = "";
    if (node) extra = ` · ${RESOURCE_NAMES[node.type]} ${node.amount}`;
    else if (building) extra = ` · ${BUILDING_DEFS[building.kind].name}`;
    const speedNote = tileSpeed < 100 ? ` · скорость ${tileSpeed}%` : "";
    tileInfo.textContent = `${hover.x}:${hover.y} • ${tileName}${speedNote}${extra} • выбрано: ${selected.size}`;
  } else {
    tileInfo.textContent = `выбрано: ${selected.size}`;
  }

  panelTimer += dt;
  if (panelTimer >= 0.2) {
    panelTimer = 0;
    if (panelKey() !== lastPanelKey) renderCommandPanel();
    refreshCommandPanel();
  }

  debugBox.classList.toggle("hidden", !input.debug);
  if (input.debug) {
    const resources = getResources(world, 0);
    debugBox.textContent = [
      `fps: ${fps}`,
      `камера: ${camera.x.toFixed(0)} ${camera.y.toFixed(0)}`,
      `зум: ${camera.zoom.toFixed(2)}`,
      `тайл: ${hover ? `${hover.x}:${hover.y}` : "—"}`,
      `карта: ${map.width}×${map.height}`,
      `тик: ${world.tick}`,
      `юнитов: ${world.units.length}`,
      `выбрано: ${selected.size}`,
      `здание: ${selectedBuildingId || "—"}`,
      `население: ${getPopulation(world, 0)}/${getPopulationCap(world, 0)}`,
      `дерево: ${resources?.wood ?? 0} · еда: ${resources?.food ?? 0}`,
      `камни: ${world.resourceNodes.length}`,
      `checksum: ${mapChecksum}`,
      `сервер: ${serverBuild}`
    ].join("\n");
  }
}

playAgainBtn.addEventListener("click", () => location.reload());

function pruneSelection() {
  let changed = false;

  for (const id of [...selected]) {
    if (!world.units.some((unit) => unit.id === id)) {
      selected.delete(id);
      changed = true;
    }
  }

  if (selectedBuildingId && !buildingById(world, selectedBuildingId)) {
    selectedBuildingId = null;
    changed = true;
  }

  if (changed) syncCommandPanel();
}

function updateGameOver() {
  if (!world.result || gameOverShown) return;
  gameOverShown = true;
  placement = null;
  commandPanel.classList.add("hidden");

  gameOverOverlay.classList.remove("hidden");
  gameOverTitle.textContent =
    world.result.winner === 0 ? "Победа!" : world.result.winner === 1 ? "Поражение" : "Ничья";
  gameOverTitle.className =
    world.result.winner === 0 ? "game-over-victory" : "game-over-defeat";
  gameOverReason.textContent = world.result.reason;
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

  pruneSelection();
  updateGameOver();

  if (world.terrainVersion !== renderer.terrainVersion) {
    renderer.rebake();
    minimap.setTerrain(renderer.terrain);
  }

  if (marker && now > marker.until) marker = null;

  renderer.render(ctx, view, camera, {
    hover: input.hover,
    selected,
    selectedBuildingId,
    selectionRect: input.selectionRect,
    marker,
    now,
    placement: currentPlacement()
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
  get selectedBuildingId() {
    return selectedBuildingId;
  },
  get placement() {
    return placement;
  },
  get resources() {
    return { ...getResources(world, 0) };
  },
  get population() {
    return getPopulation(world, 0);
  },
  get populationCap() {
    return getPopulationCap(world, 0);
  },
  select(ids) {
    selected.clear();
    for (const id of ids) selected.add(id);
    selectedBuildingId = null;
    syncCommandPanel();
  },
  selectBuilding(id) {
    selected.clear();
    selectedBuildingId = id;
    syncCommandPanel();
  },
  move(ids, tx, ty) {
    return issueMove(world, ids, tx, ty);
  },
  gather(ids, resourceId) {
    return issueGather(world, ids, resourceId);
  },
  build(ids, buildingId) {
    return issueBuild(world, ids, buildingId);
  },
  attack(ids, targetKind, targetId) {
    return issueAttack(world, ids, targetKind, targetId);
  },
  place(kind, tx, ty) {
    const building = placeBuilding(world, 0, kind, tx, ty);
    if (building) {
      const villagers = selectedVillagerIds();
      if (villagers.length > 0) issueBuild(world, villagers, building.id);
    }
    return building?.id || null;
  },
  train(buildingId, unitType) {
    return queueUnit(world, buildingId, unitType);
  },
  tick(count) {
    for (let index = 0; index < count; index++) tickWorld(world);
  },
  screenOf(tx, ty) {
    return worldToScreen((tx + 0.5) * SUB, (ty + 0.5) * SUB, camera, view, SUB);
  },
  canPlace(kind, tx, ty) {
    return canPlaceBuilding(world, kind, tx, ty);
  },
  get marker() {
    return marker;
  },
  get result() {
    return world.result;
  }
};

requestAnimationFrame(frame);
