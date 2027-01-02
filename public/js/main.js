import { BUILD } from "./build.js";
import { createMap } from "./shared/map.js";
import { PLAYER_COLORS, TERRAIN, TERRAIN_INFO, playerColorValue } from "./shared/constants.js";
import { MAP_PRESETS, createPresetMap } from "./shared/maps.js";
import { checksumBytes } from "./shared/checksum.js";
import {
  createDemoWorld,
  issueMove,
  issueGather,
  issueBuild,
  issueAttack,
  issueDefend,
  tickWorld,
  placeBuilding,
  canPlaceBuilding,
  buildingPlacementBlocker,
  canAfford,
  canCommandUnit,
  queueUnit,
  cancelQueueUnit,
  cancelResearch,
  getResources,
  getPopulation,
  getPopulationCap,
  getQueuedPopulation,
  getPlayerTechs,
  hasTech,
  queueResearch,
  setRally,
  resourceAt,
  buildingAtTile,
  buildingById,
  unitNearTile,
  isBuildingComplete,
  BUILDING_DEFS,
  UNIT_DEFS,
  BUILD_ORDER,
  TECH_DEFS,
  RESOURCE_KEYS,
  SUB,
  TICK_MS,
  BUILD_PROGRESS_MAX,
  FOREST_RANGED_DAMAGE_MULTIPLIER,
  applyHelperCommand,
  applyManualControl,
  canTeamSeeUnit,
  organizerCounts,
  warlordCounts,
  createHelperSettings,
  HELPER_RESOURCES,
  MARKET_PRICES,
  MARKET_LOT,
  MARKET_MAX_LOTS,
  getMarketPrice,
  towerSpacingRadius,
  tradeAtMarket,
  getBuildingCost,
  techRequirementsMet,
  removeOwnUnit,
  removeOwnBuilding
} from "./shared/world.js";
import { Camera } from "./camera.js";
import { WorldRenderer } from "./render.js";
import { onArtReady, isArtReady } from "./art.js";
import { createPerfLogger } from "./perf-log.js";
import { createInput } from "./input.js";
import { connectNetwork, sendMessage, stopNetwork } from "./network.js";
import { OnlineMatch } from "./online.js";
import {
  QUALITY_STORAGE_KEY,
  QUALITY_MODES,
  resolveQualitySettings
} from "./quality.js";
import { savedGameCardState } from "./menu-cards.js";
import { canInspectEnemyUnit, enemyUnitInfo } from "./enemy-info.js";
import { worldToScreen, screenToWorld } from "./view.js";
import { tileToProjected } from "./shared/iso.js";
import { Minimap } from "./minimap.js";
import {
  LANGUAGES,
  getLanguage,
  setLanguage,
  t,
  applyStaticTranslations,
  applyDocumentLanguage,
  onLanguageChange,
  serverText,
  unitName,
  buildingName,
  techName,
  resourceName,
  shortResource,
  mapName,
  colorName,
  difficultyName
} from "./i18n.js";
import { icon } from "./icons.js";

const canvas = document.getElementById("game");

const map = createMap(64, 64, 20261208);
let world = createDemoWorld(map);
let localSeat = 0;
let localTeam = 0;
let hostSlot = 0;
let isSpectator = false;
let mode = "menu";
let gameStarted = false;
let onlineMatch = null;
let onlineSession = null;
let onlineMapName = "";
let onlineMapId = null;
let onlineMode = "standard";
let serverBuild = "—";
const mapChecksum = checksumBytes(map.tiles);
let lastRaidHud = "";
let lastRaidWarning = 0;
let lastRaidWave = 0;
let lastRaidBonusCount = 0;
let raidNoticeReady = false;

// Wake Lock: не даём экрану гаснуть во время матча. Если API недоступен
// (например, не secure context), молча пропускаем — игра работает как раньше.
let wakeLockSentinel = null;
let wakeLockPending = false;

async function requestWakeLock() {
  if (!gameStarted || mode === "menu") return;
  if (document.visibilityState === "hidden") return;
  if (wakeLockSentinel || wakeLockPending) return;
  if (!navigator.wakeLock || typeof navigator.wakeLock.request !== "function") return;
  wakeLockPending = true;
  try {
    const sentinel = await navigator.wakeLock.request("screen");
    if (!gameStarted || mode === "menu" || document.visibilityState === "hidden") {
      try {
        await sentinel.release();
      } catch {
        // Игнорируем отказ release.
      }
      return;
    }
    wakeLockSentinel = sentinel;
    if (typeof sentinel.addEventListener === "function") {
      sentinel.addEventListener("release", () => {
        if (wakeLockSentinel === sentinel) wakeLockSentinel = null;
      });
    }
  } catch {
    // Нет поддержки или запрос отклонён браузером — ничего не делаем.
  } finally {
    wakeLockPending = false;
  }
}

function releaseWakeLock() {
  const sentinel = wakeLockSentinel;
  wakeLockSentinel = null;
  if (!sentinel) return;
  try {
    const result = sentinel.release();
    if (result && typeof result.catch === "function") result.catch(() => {});
  } catch {
    // Игнорируем ошибки освобождения.
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") releaseWakeLock();
  else if (gameStarted && mode !== "menu") requestWakeLock();
});
window.addEventListener("pagehide", releaseWakeLock);

function loadQualityMode() {
  try {
    return localStorage.getItem(QUALITY_STORAGE_KEY) || "auto";
  } catch {
    return "auto";
  }
}

function qualityDeviceInfo() {
  return {
    deviceMemory: navigator.deviceMemory,
    hardwareConcurrency: navigator.hardwareConcurrency
  };
}

let qualitySettings = resolveQualitySettings(loadQualityMode(), qualityDeviceInfo());

const camera = new Camera();
camera.centerOn(10, 10);
if (window.innerWidth < 720) camera.zoom = 0.8;

const renderer = new WorldRenderer(map, world, canvas);
renderer.applyQuality(qualitySettings);
const view = { width: 0, height: 0, dpr: 1 };
const selected = new Set();
let selectedBuildingId = null;
let selectedEnemyUnitId = null;
// После выбора здания первый клик по клетке ставит точку сбора, следующие — выбирают клетку.
let rallyClickPending = false;
let placement = null;
let marker = null;
let tickAccumulator = 0;
let panelTimer = 0;
let panelDirty = false;
let lastPanelKey = null;
let marketDraft = { resource: "food", direction: "sell", lots: 1 };

const buildLine = document.getElementById("buildLine");
const netDot = document.getElementById("netDot");
const languageSelectMenu = document.getElementById("languageSelectMenu");
const tileInfo = document.getElementById("tileInfo");
const debugBox = document.getElementById("debug");
const commandPanel = document.getElementById("commandPanel");
const gameOverOverlay = document.getElementById("gameOverOverlay");
const gameOverTitle = document.getElementById("gameOverTitle");
const gameOverReason = document.getElementById("gameOverReason");
const playAgainBtn = document.getElementById("playAgainBtn");
const startMenu = document.getElementById("startMenu");
const onlinePanel = document.getElementById("onlinePanel");
const playerNameInput = document.getElementById("playerName");
const createRoomBtn = document.getElementById("createRoomBtn");
const roomCodeInput = document.getElementById("roomCodeInput");
const joinRoomBtn = document.getElementById("joinRoomBtn");
const joinSpectatorBtn = document.getElementById("joinSpectatorBtn");
const lobbyPanel = document.getElementById("lobbyPanel");
const cardsPanel = document.getElementById("cardsPanel");
const lobbyCode = document.getElementById("lobbyCode");
const lobbyModeName = document.getElementById("lobbyModeName");
const lobbyModeSelect = document.getElementById("lobbyModeSelect");
const lobbyMapName = document.getElementById("lobbyMapName");
const lobbyMapSelect = document.getElementById("lobbyMapSelect");
const raidHud = document.getElementById("raidHud");
const gameOverStats = document.getElementById("gameOverStats");
const lobbyMapPreview = document.getElementById("lobbyMapPreview");
const lobbyPlayers = document.getElementById("lobbyPlayers");
const lobbySpectators = document.getElementById("lobbySpectators");
const menuToggle = document.getElementById("menuToggle");
const gameMenu = document.getElementById("gameMenu");
const saveGameBtn = document.getElementById("saveGameBtn");
const exitGameBtn = document.getElementById("exitGameBtn");
const managerBtn = document.getElementById("managerBtn");
const warlordBtn = document.getElementById("warlordBtn");
const organizerBtn = document.getElementById("organizerBtn");
const organizerMenu = document.getElementById("organizerMenu");
const managerMenu = document.getElementById("managerMenu");
const warlordMenu = document.getElementById("warlordMenu");
const languageSelectGame = document.getElementById("languageSelectGame");
const qualitySelectMenu = document.getElementById("qualitySelectMenu");
const qualitySelectGame = document.getElementById("qualitySelectGame");
const disconnectPanel = document.getElementById("disconnectPanel");
const hostDialogs = document.getElementById("hostDialogs");
const readyBtn = document.getElementById("readyBtn");
const readyBtnText = document.getElementById("readyBtnText");
const startGameBtn = document.getElementById("startGameBtn");
const leaveLobbyBtn = document.getElementById("leaveLobbyBtn");
const lobbyStatus = document.getElementById("lobbyStatus");
const menuStatus = document.getElementById("menuStatus");
const toast = document.getElementById("toast");
const loadingOverlay = document.getElementById("loadingOverlay");
const loadingDetail = document.getElementById("loadingDetail");
const loadingBarFill = document.getElementById("loadingBarFill");

const ONLINE_SESSION_KEY = "bz2OnlineSession";
const PLAYER_NAME_KEY = "bz2PlayerName";
const RETURN_CARD_KEY = "bz2ReturnCard";
const SAVE_TOKENS_KEY = "bz2SaveTokens";
const SAVE_SEAT_TOKENS_KEY = "bz2SaveSeatTokens";
const HIDDEN_SAVES_KEY = "bz2HiddenSaves";

let gameOverShown = false;
let currentLobby = null;
let selectedResourceId = null;
let selectedTile = null;
let buildMenuOpen = false;
let defendTargeting = false;
let lastUnitClick = null;
const disconnectStates = new Map();
let hostTimeouts = [];
let returnRequests = [];
let joinRequests = [];
let savedGames = [];
let pendingReturn = null;
let offlineMenuTimer = null;
let helperMenuOpen = null;
let lastHelperHtml = "";
let menuDismissedUntil = 0;
let organizerAutoFeedbackUntil = 0;
let organizerAutoFeedbackTimer = null;
let loadingState = null;

onlineSession = loadOnlineSession();
playerNameInput.value = localStorage.getItem(PLAYER_NAME_KEY) || "";
if (onlineSession) {
  const existingCard = readReturnCard();
  if (!existingCard || existingCard.roomCode !== onlineSession.roomCode) {
    saveReturnCard({
      roomCode: onlineSession.roomCode,
      seatToken: onlineSession.seatToken,
      seat: onlineSession.seat ?? null,
      team: onlineSession.team ?? null,
      mapName: onlineSession.mapName || onlineSession.roomCode,
      name:
        onlineSession.name ||
        playerNameInput.value.trim() ||
        t("player.default"),
      expiresAt: Date.now() + 60_000,
      graceMs: 60_000
    });
  }
}
const resourceElements = {
  food: document.getElementById("resFood"),
  wood: document.getElementById("resWood"),
  gold: document.getElementById("resGold"),
  stone: document.getElementById("resStone"),
  iron: document.getElementById("resIron"),
  population: document.getElementById("resPop")
};
let lastResourceBar = "";
let lastTileInfo = "";

function updateBuildLine() {
  let text =
    mode === "online"
      ? isSpectator
        ? t("build.spectator", {
            build: BUILD,
            map: onlineMapId ? mapName(onlineMapId) : onlineMapName || t("net.onlineShort")
          })
        : t("build.online", {
            build: BUILD,
            map: onlineMapId ? mapName(onlineMapId) : onlineMapName || t("net.onlineShort"),
            team: localTeam
          })
      : t("build.lobby", { build: BUILD });

  const ai = Array.isArray(world.ai) ? world.ai[0] : world.ai;
  if (ai && world.tick < ai.truceUntil) {
    const remaining = Math.ceil(((ai.truceUntil - world.tick) * TICK_MS) / 1000);
    const minutes = Math.floor(remaining / 60);
    const seconds = String(remaining % 60).padStart(2, "0");
    text += ` • ${t("build.truce", { minutes, seconds })}`;
  }

  buildLine.textContent = text;
}

const input = createInput(canvas, camera, () => view, {
  onClick(point, additive, isTouch) {
    if (menuDismissedUntil && performance.now() <= menuDismissedUntil) {
      menuDismissedUntil = 0;
      return;
    }
    if (placement) {
      tryPlace(point);
      return;
    }
    if (defendTargeting) {
      issueDefendAt(point);
      return;
    }

    const target = screenToWorld(point.x, point.y, camera, view, SUB);
    const silhouetteBuilding = pickBuildingAtScreen(point);
    const tileBuilding = buildingAtTile(world, target.tileX, target.tileY);
    const targetBuilding = silhouetteBuilding || tileBuilding;
    const node = silhouetteBuilding
      ? buildingGatherNode(silhouetteBuilding)
      : resourceAt(world, target.tileX, target.tileY) || buildingGatherNode(tileBuilding);
    const unit = pickUnit(point);

    if (unit) {
      const now = performance.now();

      if (
        !additive &&
        lastUnitClick &&
        lastUnitClick.id === unit.id &&
        now - lastUnitClick.time < 350
      ) {
        selectSameTypeNearby(unit);
        lastUnitClick = null;
        return;
      }

      lastUnitClick = { id: unit.id, time: now };
      selectedBuildingId = null;
      selectedEnemyUnitId = null;
      rallyClickPending = false;
      selectedResourceId = null;
      selectedTile = null;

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

    lastUnitClick = null;

    // Видимый вражеский юнит: выбор для просмотра информации (на тач-экране
    // при уже выбранных своих войсках тап по врагу — это приказ атаки).
    const enemyUnit = pickEnemyUnitAtScreen(point);
    if (enemyUnit && !isSpectator) {
      if (isTouch && selected.size > 0) {
        commandAt(point);
        return;
      }
      const same = selectedEnemyUnitId === enemyUnit.id;
      selected.clear();
      selectedBuildingId = null;
      rallyClickPending = false;
      selectedResourceId = null;
      selectedTile = null;
      selectedEnemyUnitId = same && !additive ? null : enemyUnit.id;
      syncCommandPanel();
      return;
    }

    if (isTouch && selected.size > 0) {
      const incompleteOwn =
        targetBuilding &&
        targetBuilding.owner === localSeat &&
        !isBuildingComplete(targetBuilding);
      const enemyBuilding = targetBuilding && targetBuilding.team !== localTeam;
      const buildingNode = targetBuilding ? buildingGatherNode(targetBuilding) : null;
      const canGatherNode =
        node && (!buildingNode || selectedVillagerIds().length > 0);

      if (canGatherNode || incompleteOwn || enemyBuilding) {
        commandAt(point);
        if (canGatherNode) showToast(resourceSummary(node));
        return;
      }
    }

    if (targetBuilding) {
      if (!additive && selectedBuildingId === targetBuilding.id) {
        selectedBuildingId = null;
        rallyClickPending = false;
        selectedResourceId = null;
        selectedTile = null;
        syncCommandPanel();
        return;
      }
      selected.clear();
      selectedEnemyUnitId = null;
      selectedResourceId = null;
      selectedTile = null;
      selectedBuildingId = targetBuilding.id;
      rallyClickPending = Boolean(
        targetBuilding.owner === localSeat &&
          isBuildingComplete(targetBuilding) &&
          buildingCanRally(targetBuilding)
      );
      syncCommandPanel();
      return;
    }

    if (node) {
      if (!additive && selectedResourceId === node.id) {
        selectedBuildingId = null;
        rallyClickPending = false;
        selectedResourceId = null;
        selectedTile = null;
        syncCommandPanel();
        return;
      }
      selected.clear();
      selectedBuildingId = null;
      selectedEnemyUnitId = null;
      rallyClickPending = false;
      selectedTile = null;
      selectedResourceId = node.id;
      syncCommandPanel();
      return;
    }

    if (selectedBuildingId) {
      const building = buildingById(world, selectedBuildingId);
      if (
        building &&
        building.owner === localSeat &&
        rallyClickPending &&
        buildingCanRally(building)
      ) {
        rallyClickPending = false;
        setRallyAt(target.tileX, target.tileY);
        return;
      }
    }

    if (isTouch && selected.size > 0) {
      commandAt(point);
      return;
    }

    if (!additive) {
      if (
        selectedTile &&
        selectedTile.x === target.tileX &&
        selectedTile.y === target.tileY
      ) {
        selected.clear();
        selectedBuildingId = null;
        rallyClickPending = false;
        selectedResourceId = null;
        selectedTile = null;
        syncCommandPanel();
        return;
      }
      selected.clear();
      selectedBuildingId = null;
      selectedEnemyUnitId = null;
      rallyClickPending = false;
      selectedResourceId = null;
      selectedTile = { x: target.tileX, y: target.tileY };
      syncCommandPanel();
    }
  },

  onSelectBox(rectangle, additive) {
    if (menuDismissedUntil && performance.now() <= menuDismissedUntil) {
      menuDismissedUntil = 0;
      return;
    }
    if (placement) return;
    defendTargeting = false;
    selectedBuildingId = null;
    selectedEnemyUnitId = null;
    rallyClickPending = false;
    selectedResourceId = null;
    selectedTile = null;
    lastUnitClick = null;
    if (!additive) selected.clear();

    for (const unit of world.units) {
      if (unit.hidden || !canCommandUnit(world, localSeat, unit)) continue;
      if (!canTeamSeeUnit(world, unit, localTeam)) continue;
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
    if (menuDismissedUntil && performance.now() <= menuDismissedUntil) {
      menuDismissedUntil = 0;
      return;
    }
    if (placement) {
      cancelPlacement();
      return;
    }
    if (defendTargeting) {
      defendTargeting = false;
      syncCommandPanel();
    }
    commandAt(point);
  },

  onEscape() {
    if (placement) {
      cancelPlacement();
      return;
    }
    if (defendTargeting) {
      defendTargeting = false;
      syncCommandPanel();
      return;
    }
    clearSelection();
  }
});

const minimap = new Minimap(document.getElementById("minimap"), map, renderer);
minimap.bind(camera, () => view);

// Картинки местности грузятся асинхронно: как только они готовы,
// перепекаем карту, иначе останется процедурная заглушка.
onArtReady(() => {
  // В меню terrain не печём: пересборка случится при старте игры, чтобы
  // не подвешивать загрузку стартового экрана.
  if (mode !== "menu" || gameStarted) {
    renderer.rebake();
    minimap.setTerrain(renderer.terrain, renderer);
  }
});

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

function getSelectedEnemyUnit() {
  if (selectedEnemyUnitId == null) return null;
  const unit = world.units.find((item) => item.id === selectedEnemyUnitId);
  if (!canInspectEnemyUnit(world, unit, localTeam)) return null;
  return unit;
}

function unitScreenHit(unit, point) {
  const screen = worldToScreen(unit.x, unit.y, camera, view, SUB);
  const mounted = ["lightCavalry", "horseArcher", "knight"].includes(unit.type);
  const bodyHeight = mounted ? 46 : 32;
  const bodyWidth = mounted ? 36 : 22;
  const centerX = screen.x;
  const centerY = screen.y - bodyHeight * 0.5 * camera.zoom + 3 * camera.zoom;
  const rx = (bodyWidth * 0.5 + 3) * camera.zoom;
  const ry = (bodyHeight * 0.5 + 2) * camera.zoom;
  const dx = (point.x - centerX) / rx;
  const dy = (point.y - centerY) / ry;
  return { hit: dx * dx + dy * dy <= 1, distance: dx * dx + dy * dy };
}

function pickUnit(point) {
  let best = null;
  let bestDistance = Infinity;

  for (const unit of world.units) {
    if (unit.hidden || !canCommandUnit(world, localSeat, unit)) continue;
    if (!canTeamSeeUnit(world, unit, localTeam)) continue;
    const { hit, distance } = unitScreenHit(unit, point);
    if (hit && distance < bestDistance) {
      best = unit;
      bestDistance = distance;
    }
  }

  return best;
}

function pickEnemyUnitAtScreen(point) {
  let best = null;
  let bestDistance = Infinity;

  for (const unit of world.units) {
    if (!canInspectEnemyUnit(world, unit, localTeam)) continue;
    const { hit, distance } = unitScreenHit(unit, point);
    if (hit && distance < bestDistance) {
      best = unit;
      bestDistance = distance;
    }
  }

  return best;
}

function convexHull(points) {
  const sorted = points
    .slice()
    .sort((first, second) => first.x - second.x || first.y - second.y);
  const cross = (origin, first, second) =>
    (first.x - origin.x) * (second.y - origin.y) -
    (first.y - origin.y) * (second.x - origin.x);
  const lower = [];
  const upper = [];
  for (const point of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  for (let index = sorted.length - 1; index >= 0; index--) {
    const point = sorted[index];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function pointInPolygon(point, polygon) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const first = polygon[index];
    const second = polygon[previous];
    if (
      first.y > point.y !== second.y > point.y &&
      point.x <
        ((second.x - first.x) * (point.y - first.y)) / (second.y - first.y) +
          first.x
    ) {
      inside = !inside;
    }
  }
  return inside;
}

function pickBuildingAtScreen(point) {
  const projected = {
    x: (point.x - view.width / 2) / camera.zoom + camera.x,
    y: (point.y - view.height / 2) / camera.zoom + camera.y
  };
  let best = null;
  let bestDepth = -Infinity;

  for (const building of world.buildings) {
    const top = tileToProjected(building.tx, building.ty);
    const right = tileToProjected(building.tx + building.w, building.ty);
    const bottom = tileToProjected(building.tx + building.w, building.ty + building.h);
    const left = tileToProjected(building.tx, building.ty + building.h);
    const height =
      building.kind === "town"
        ? 54
        : building.kind === "tower"
          ? 68
          : building.kind === "mine"
            ? 30
            : 34;
    const roof =
      building.kind === "town"
        ? 34
        : building.kind === "tower"
          ? 26
          : building.kind === "mine"
            ? 10
            : 22;
    const base = [top, right, bottom, left];
    const lifted = base.map((corner) => ({ x: corner.x, y: corner.y - height }));
    const center = {
      x: (top.x + bottom.x) / 2,
      y: (top.y + bottom.y) / 2
    };
    const apex = { x: center.x, y: center.y - height - roof };
    const hull = convexHull([...base, ...lifted, apex]);
    if (!pointInPolygon(projected, hull)) continue;

    const depth = building.tx + building.ty + building.w + building.h;
    if (depth >= bestDepth) {
      best = building;
      bestDepth = depth;
    }
  }
  return best;
}

function playerAt(owner) {
  return world.players.find((player) => player.id === owner) || null;
}

function playerLabel(player, fallbackSeat = null) {
  if (!player) {
    return fallbackSeat !== null
      ? t("seat.bot", { n: fallbackSeat + 1 })
      : t("editor.none");
  }
  if (player.bot) return t("seat.bot", { n: player.id + 1 });
  return player.name || t("player.default");
}

function ownerColor(owner) {
  return playerColorValue(playerAt(owner)?.color);
}

function isOwnUnit(unit) {
  return unit?.owner === localSeat;
}

function isOwnBuilding(building) {
  return building?.owner === localSeat;
}

function isAllyBuilding(building) {
  return Boolean(
    building && building.owner !== localSeat && building.team === localTeam
  );
}

function enemyUnitNearTile(tx, ty, radius = 1) {
  let best = null;
  let bestDistance = Infinity;

  for (const unit of world.units) {
    if (unit.team === localTeam) continue;
    if (!canTeamSeeUnit(world, unit, localTeam)) continue;
    const x = Math.floor(unit.x / SUB);
    const y = Math.floor(unit.y / SUB);
    const distance = Math.max(Math.abs(x - tx), Math.abs(y - ty));
    if (distance <= radius && distance < bestDistance) {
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

function selectSameTypeNearby(source) {
  const tileX = Math.floor(source.x / SUB);
  const tileY = Math.floor(source.y / SUB);

  selected.clear();
  selectedBuildingId = null;
  selectedEnemyUnitId = null;
  rallyClickPending = false;
  selectedResourceId = null;
  selectedTile = null;

  for (const unit of world.units) {
    if (!canCommandUnit(world, localSeat, unit) || unit.type !== source.type) continue;
    if (!canTeamSeeUnit(world, unit, localTeam)) continue;
    const x = Math.floor(unit.x / SUB);
    const y = Math.floor(unit.y / SUB);
    if (Math.max(Math.abs(x - tileX), Math.abs(y - tileY)) <= 8) {
      selected.add(unit.id);
    }
  }

  syncCommandPanel();
}

function resourceTitle(node) {
  if (node.type === "fish") return t("resource.fish");
  if (node.source === "mine") {
    return t("resource.mine", { resource: resourceName(node.resource || node.type) });
  }
  if (node.source === "farm") return t("resource.farm");
  if (node.type === "food") return t("resource.berries");
  return resourceName(node.type);
}

function resourceAmount(node) {
  return node.infinite ? "∞" : String(node.amount);
}

function resourceSummary(node) {
  const parts = [resourceTitle(node), resourceAmount(node)];
  if (node.tier === "rich") {
    parts.push(
      node.depleted
        ? t("resource.summary.deleted")
        : t("resource.summary.rich")
    );
  }
  if (node.tier === "fish") parts.push(t("resource.summary.fish"));
  if (node.source === "mine") {
    parts.push(
      (node.speedMultiplier ?? 1) > 1
        ? t("resource.summary.mineBoosted")
        : t("resource.summary.mine")
    );
  }
  return parts.join(" · ");
}

// Ресурс и остаток для шахты и фермы (у них ресурсная нода привязана к зданию).
function buildingResourceInfo(building) {
  if (!building) return null;
  if (building.kind !== "mine" && building.kind !== "farm") return null;

  const node = resourceAt(world, building.tx, building.ty);
  const activeNode =
    node &&
    ((building.kind === "mine" && node.source === "mine") ||
      (building.kind === "farm" && node.source === "farm"))
      ? node
      : null;

  if (building.kind === "mine") {
    return {
      resource: activeNode?.resource || activeNode?.type || building.mineType || "iron",
      amount: activeNode ? resourceAmount(activeNode) : "∞",
      infinite: true,
      depleted: false,
      boosted: Boolean((activeNode?.speedMultiplier ?? 1.5) > 1),
      node: activeNode
    };
  }

  return {
    resource: "food",
    amount: activeNode ? resourceAmount(activeNode) : "∞",
    infinite: true,
    depleted: false,
    boosted: Boolean((activeNode?.speedMultiplier ?? 1.5) > 1),
    node: activeNode
  };
}

function buildingGatherNode(building) {
  if (!building || !isBuildingComplete(building)) return null;
  if (building.kind !== "mine" && building.kind !== "farm") return null;
  const node = resourceAt(world, building.tx, building.ty);
  if (!node) return null;
  if (building.kind === "mine" && node.source !== "mine") return null;
  if (building.kind === "farm" && node.source !== "farm") return null;
  return node;
}

function buildingWorkerCount(building) {
  const node = buildingGatherNode(building);
  if (!node) return 0;
  return world.units.filter((unit) => {
    if (unit.owner !== building.owner) return false;
    if (unit.task && typeof unit.task === "object") {
      return unit.task.type === "gather" && unit.task.resourceId === node.id;
    }
    return unit.gatherNodeId === node.id;
  }).length;
}

const TERRAIN_KEYS = {
  [TERRAIN.GRASS]: "terrain.grass",
  [TERRAIN.GRASS_DARK]: "terrain.grass_dark",
  [TERRAIN.DIRT]: "terrain.dirt",
  [TERRAIN.WATER]: "terrain.water",
  [TERRAIN.FOREST]: "terrain.forest",
  [TERRAIN.ROCK]: "terrain.rock",
  [TERRAIN.GOLD]: "terrain.gold",
  [TERRAIN.IRON]: "terrain.iron",
  [TERRAIN.BERRY]: "terrain.berry"
};

function terrainName(tile) {
  return TERRAIN_KEYS[tile] ? t(TERRAIN_KEYS[tile]) : t("editor.none");
}

function buildingCanRally(building) {
  return Boolean(building && BUILDING_DEFS[building.kind]?.trains?.length);
}

function setRallyAt(tx, ty) {
  if (!selectedBuildingId) return;
  const building = buildingById(world, selectedBuildingId);
  if (!building || building.owner !== localSeat) return;
  if (!buildingCanRally(building)) return;
  if (isSpectator) return;

  if (mode === "online") {
    if (
      sendOnlineCommand({
        action: "rally",
        buildingId: selectedBuildingId,
        tx,
        ty
      })
    ) {
      marker = {
        x: tx * SUB + SUB / 2,
        y: ty * SUB + SUB / 2,
        until: performance.now() + 900,
        attack: false
      };
    }
    return;
  }

  if (setRally(world, selectedBuildingId, tx, ty)) {
    marker = {
      x: tx * SUB + SUB / 2,
      y: ty * SUB + SUB / 2,
      until: performance.now() + 900,
      attack: false
    };
    syncCommandPanel();
  }
}

function clearSelection() {
  selected.clear();
  selectedBuildingId = null;
  selectedEnemyUnitId = null;
  defendTargeting = false;
  rallyClickPending = false;
  selectedResourceId = null;
  selectedTile = null;
  lastUnitClick = null;
  placement = null;
  buildMenuOpen = false;
  syncCommandPanel();
}

function issueDefendAt(point) {
  if (isSpectator) {
    defendTargeting = false;
    syncCommandPanel();
    return;
  }
  const military = getSelectedUnits().filter(
    (unit) =>
      canCommandUnit(world, localSeat, unit) && UNIT_DEFS[unit.type]?.military
  );
  if (military.length === 0) {
    defendTargeting = false;
    syncCommandPanel();
    return;
  }
  const ids = military.map((unit) => unit.id);
  const worldPoint = screenToWorld(point.x, point.y, camera, view, SUB);
  const friendlyUnit = pickUnit(point);
  const enemyUnit = friendlyUnit ? null : pickEnemyUnitAtScreen(point);
  const silhouetteBuilding = pickBuildingAtScreen(point);
  const tileBuilding = buildingAtTile(world, worldPoint.tileX, worldPoint.tileY);
  const building = silhouetteBuilding || tileBuilding;

  let target;
  let markerTx = worldPoint.tileX;
  let markerTy = worldPoint.tileY;
  if (friendlyUnit && friendlyUnit.team === localTeam) {
    target = { kind: "unit", id: friendlyUnit.id };
    markerTx = Math.floor(friendlyUnit.x / SUB);
    markerTy = Math.floor(friendlyUnit.y / SUB);
  } else if (building && building.team === localTeam) {
    target = { kind: "building", id: building.id };
    markerTx = building.tx + Math.floor(building.w / 2);
    markerTy = building.ty + Math.floor(building.h / 2);
  } else {
    if (enemyUnit) {
      markerTx = Math.floor(enemyUnit.x / SUB);
      markerTy = Math.floor(enemyUnit.y / SUB);
    }
    target = { kind: "point", x: markerTx, y: markerTy };
  }

  let handled = false;
  if (mode === "online") {
    const command = {
      action: "defend",
      unitIds: ids,
      targetKind: target.kind,
      targetId: target.id,
      tx: target.x,
      ty: target.y
    };
    if (sendOnlineCommand(command)) {
      handled = true;
      if (issueDefend(world, ids, target)) {
        rememberOptimistic(lastOnlineCommandSeq, {
          kind: "defend",
          unitIds: ids,
          target
        });
      }
    }
  } else {
    handled = issueDefend(world, ids, target);
  }

  if (handled) {
    marker = {
      x: markerTx * SUB + SUB / 2,
      y: markerTy * SUB + SUB / 2,
      until: performance.now() + 900,
      attack: false
    };
    lastHelperHtml = "";
    if (helperMenuOpen) renderHelperMenus();
  }
  defendTargeting = false;
  syncCommandPanel();
}

function panelBackButton() {
  return `<button class="panel-back" data-action="deselect" title="${t(
    "panel.deselect"
  )}" aria-label="${t("panel.deselect")}">${icon("back")}</button>`;
}

function deleteSelectionButton() {
  return `<div class="panel-buttons panel-danger"><button class="cmd panel-delete" data-action="delete-selection">${icon(
    "trash"
  )} ${t("panel.delete")}</button></div>`;
}

function commandAt(point) {
  if (isSpectator) return;
  const target = screenToWorld(point.x, point.y, camera, view, SUB);

  if (selectedBuildingId) {
    const building = buildingById(world, selectedBuildingId);
    if (building && buildingCanRally(building)) {
      rallyClickPending = false;
      setRallyAt(target.tileX, target.tileY);
    }
    return;
  }

  if (selected.size === 0) return;

  const silhouetteBuilding = pickBuildingAtScreen(point);
  const tileBuilding = buildingAtTile(world, target.tileX, target.tileY);
  const building = silhouetteBuilding || tileBuilding;
  const node = silhouetteBuilding
    ? buildingGatherNode(silhouetteBuilding)
    : resourceAt(world, target.tileX, target.tileY) || buildingGatherNode(tileBuilding);
  // Если клик пришёлся по вражескому юниту на фоне здания — атакуем юнита, а не здание.
  const clickedEnemyUnit = pickEnemyUnitAtScreen(point);
  const enemyUnit = clickedEnemyUnit || enemyUnitNearTile(target.tileX, target.tileY, 1);
  const enemyBuilding =
    !clickedEnemyUnit && building && building.team !== localTeam ? building : null;
  const villagers = selectedVillagerIds();
  const unitIds = [...selected];

  let command = null;
  let handled = false;

  if (enemyBuilding || enemyUnit) {
    const targetKind = enemyBuilding ? "building" : "unit";
    const targetId = enemyBuilding ? enemyBuilding.id : enemyUnit.id;
    command = { action: "attack", unitIds, targetKind, targetId };
    handled =
      mode === "online"
        ? sendOnlineCommand(command)
        : issueAttack(world, unitIds, targetKind, targetId);
  } else if (node && villagers.length > 0) {
    command = { action: "gather", unitIds: villagers, resourceId: node.id };
    handled =
      mode === "online" ? sendOnlineCommand(command) : issueGather(world, villagers, node.id);
  } else if (
    building &&
    building.team === localTeam &&
    !isBuildingComplete(building) &&
    villagers.length > 0
  ) {
    command = { action: "build", unitIds: villagers, buildingId: building.id };
    handled =
      mode === "online" ? sendOnlineCommand(command) : issueBuild(world, villagers, building.id);
  } else {
    command = { action: "move", unitIds, tx: target.tileX, ty: target.tileY };
    handled =
      mode === "online"
        ? sendOnlineCommand(command)
        : issueMove(world, unitIds, target.tileX, target.tileY);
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

const onlineCommandSession = `${Date.now().toString(36)}-${Math.random()
  .toString(36)
  .slice(2, 10)}`;
let onlineCommandSeq = 0;
let lastOnlineCommandSeq = 0;
let lastSnapshotAt = 0;
const pendingOptimistic = [];

function sendOnlineCommand(command) {
  if (mode !== "online") return false;
  const seq = ++onlineCommandSeq;
  const sent = sendMessage({
    type: "command",
    session: onlineCommandSession,
    seq,
    command
  });
  if (!sent) return false;
  lastOnlineCommandSeq = seq;
  return true;
}

function optimisticApply(op) {
  if (op.kind === "train") {
    return queueUnit(world, op.buildingId, op.unitType);
  }
  if (op.kind === "cancelTrain") {
    return cancelQueueUnit(world, op.buildingId, op.unitType);
  }
  if (op.kind === "helper") {
    return applyHelperCommand(world, localSeat, op.helper, op.action, op.payload);
  }
  if (op.kind === "defend") {
    return issueDefend(world, op.unitIds, op.target);
  }
  if (op.kind === "research") {
    return queueResearch(world, localSeat, op.tech);
  }
  if (op.kind === "cancelResearch") {
    return cancelResearch(world, localSeat, op.tech);
  }
  return false;
}

function rememberOptimistic(seq, op) {
  pendingOptimistic.push({ ...op, seq });
}

function pruneOptimistic(ackSeq) {
  for (let index = pendingOptimistic.length - 1; index >= 0; index--) {
    if (pendingOptimistic[index].seq <= ackSeq) {
      pendingOptimistic.splice(index, 1);
    }
  }
}

function reapplyOptimistic() {
  for (const op of pendingOptimistic) {
    optimisticApply(op);
  }
}

function clearOptimistic() {
  pendingOptimistic.length = 0;
}

function tileDistance(unit, tx, ty) {
  const x = Math.floor(unit.x / SUB);
  const y = Math.floor(unit.y / SUB);
  return Math.max(Math.abs(x - tx), Math.abs(y - ty));
}

function nearestFreeVillagers(tx, ty, limit = 3) {
  const villagers = world.units.filter(
    (unit) => unit.owner === localSeat && unit.type === "villager" && !unit.manual
  );
  const free = villagers.filter(
    (unit) =>
      !unit.task &&
      !unit.moving &&
      (!unit.path || unit.path.length === 0)
  );
  const pool = free.length > 0 ? free : villagers;

  return pool
    .sort((first, second) => tileDistance(first, tx, ty) - tileDistance(second, tx, ty))
    .slice(0, limit)
    .map((unit) => unit.id);
}

function buildersFor(tx, ty) {
  const selectedIds = selectedVillagerIds().filter((id) => {
    const unit = world.units.find((item) => item.id === id);
    if (!unit) return false;
    const taskType = typeof unit.task === "string" ? unit.task : unit.task?.type;
    return taskType !== "build";
  });
  return selectedIds.length > 0 ? selectedIds : nearestFreeVillagers(tx, ty, 3);
}

function builderOwner() {
  const builder = getSelectedUnits().find(
    (unit) => unit.type === "villager" && canCommandUnit(world, localSeat, unit)
  );
  return builder?.owner ?? localSeat;
}

function placeAtTile(kind, tx, ty) {
  const def = BUILDING_DEFS[kind];
  if (!def || isSpectator) return false;

  const builderIds = buildersFor(tx, ty);
  const owner =
    world.units.find((unit) => builderIds.includes(unit.id) && unit.type === "villager")
      ?.owner ?? localSeat;
  const ownerBuilders = builderIds.filter((id) => {
    const unit = world.units.find((item) => item.id === id);
    return unit && unit.owner === owner;
  });

  if (isBuildLocked(kind, owner)) return false;
  if (!canPlaceBuilding(world, kind, tx, ty, owner)) return false;
  if (!canAfford(world, owner, def.cost)) return false;

  if (mode === "online") {
    const sent = sendOnlineCommand({
      action: "place",
      kind,
      tx,
      ty,
      unitIds: ownerBuilders
    });
    if (!sent) return false;
    marker = {
      x: tx * SUB + SUB / 2,
      y: ty * SUB + SUB / 2,
      until: performance.now() + 900,
      attack: false
    };
    return true;
  }

  const building = placeBuilding(world, owner, kind, tx, ty);
  if (!building) return false;
  if (ownerBuilders.length > 0) issueBuild(world, ownerBuilders, building.id);

  marker = {
    x: tx * SUB + SUB / 2,
    y: ty * SUB + SUB / 2,
    until: performance.now() + 900,
    attack: false
  };
  return true;
}

function currentPlacement() {
  if (!placement || !input.hover) return null;
  const def = BUILDING_DEFS[placement.kind];
  const owner = builderOwner();
  const valid =
    canPlaceBuilding(world, placement.kind, input.hover.x, input.hover.y, owner) &&
    canAfford(world, owner, def.cost) &&
    !isBuildLocked(placement.kind, owner);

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
  const kind = placement.kind;
  const def = BUILDING_DEFS[kind];
  const owner = builderOwner();

  const lockedReason = buildLockedReason(kind, owner);
  if (lockedReason) {
    showToast(lockedReason);
    return;
  }
  const blocker = buildingPlacementBlocker(
    world,
    kind,
    target.tileX,
    target.tileY,
    owner
  );
  if (blocker) {
    showToast(placementBlockerText(blocker, kind, owner));
    return;
  }
  const cost = getBuildingCost(world, owner, kind);
  if (!canAfford(world, owner, cost)) {
    showToast(missingResourcesReason(cost, owner));
    return;
  }

  if (!placeAtTile(kind, target.tileX, target.tileY)) {
    showToast(t("reason.place.blocked"));
    return;
  }

  placement = null;
  selectedTile = null;
  syncCommandPanel();
}

function cancelPlacement() {
  placement = null;
  syncCommandPanel();
}

function loadOnlineSession() {
  for (const storage of [sessionStorage, localStorage]) {
    try {
      const data = JSON.parse(storage.getItem(ONLINE_SESSION_KEY));
      if (
        data &&
        typeof data.roomCode === "string" &&
        typeof data.seatToken === "string"
      ) {
        return data;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

function saveOnlineSession(session) {
  onlineSession = session;
  // localStorage переживает закрытие вкладки в iOS Safari (sessionStorage — нет).
  for (const storage of [sessionStorage, localStorage]) {
    try {
      storage.setItem(ONLINE_SESSION_KEY, JSON.stringify(session));
    } catch {
      // ignore
    }
  }
}

function clearOnlineSession() {
  onlineSession = null;
  for (const storage of [sessionStorage, localStorage]) {
    try {
      storage.removeItem(ONLINE_SESSION_KEY);
    } catch {
      // ignore
    }
  }
}

function readReturnCard() {
  try {
    return JSON.parse(localStorage.getItem(RETURN_CARD_KEY));
  } catch {
    return null;
  }
}

function saveReturnCard(card, render = true) {
  try {
    localStorage.setItem(RETURN_CARD_KEY, JSON.stringify(card));
  } catch {
    // ignore
  }
  if (render) renderCards();
}

function removeReturnCard() {
  try {
    localStorage.removeItem(RETURN_CARD_KEY);
  } catch {
    // ignore
  }
  renderCards();
}

// Сохраняет карточку возврата в текущем онлайн-матче: вызывается сразу при
// старте, периодически и на pagehide/visibilitychange (iOS Safari надёжнее
// beforeunload).
function persistOnlineReturnCard(render = false) {
  if (mode !== "online" || !gameStarted || isSpectator || !onlineSession) {
    return;
  }
  const card = {
    roomCode: onlineSession.roomCode,
    seatToken: onlineSession.seatToken,
    seat: localSeat,
    team: localTeam,
    mapName: onlineMapId ? mapName(onlineMapId) : onlineMapName || onlineSession.roomCode,
    name: playerNameInput.value.trim() || t("player.default"),
    expiresAt: Date.now() + 60_000,
    graceMs: 60_000
  };
  saveReturnCard(card, render);
}

function readSaveTokens() {
  try {
    return JSON.parse(localStorage.getItem(SAVE_TOKENS_KEY)) || {};
  } catch {
    return {};
  }
}

function rememberSaveToken(roomCode, token) {
  const tokens = readSaveTokens();
  tokens[roomCode] = token;
  try {
    localStorage.setItem(SAVE_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // ignore
  }
}

function forgetSaveToken(roomCode) {
  const tokens = readSaveTokens();
  delete tokens[roomCode];
  try {
    localStorage.setItem(SAVE_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // ignore
  }
}

function readSaveSeatTokens() {
  try {
    return JSON.parse(localStorage.getItem(SAVE_SEAT_TOKENS_KEY)) || {};
  } catch {
    return {};
  }
}

function rememberSaveSeatToken(roomCode, token) {
  const tokens = readSaveSeatTokens();
  tokens[roomCode] = token;
  try {
    localStorage.setItem(SAVE_SEAT_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // ignore
  }
}

function forgetSaveSeatToken(roomCode) {
  const tokens = readSaveSeatTokens();
  delete tokens[roomCode];
  try {
    localStorage.setItem(SAVE_SEAT_TOKENS_KEY, JSON.stringify(tokens));
  } catch {
    // ignore
  }
}

function readHiddenSaves() {
  try {
    return JSON.parse(localStorage.getItem(HIDDEN_SAVES_KEY)) || {};
  } catch {
    return {};
  }
}

function hideSaveCard(roomCode) {
  const hidden = readHiddenSaves();
  hidden[roomCode] = true;
  try {
    localStorage.setItem(HIDDEN_SAVES_KEY, JSON.stringify(hidden));
  } catch {
    // ignore
  }
}

let lastDisconnectPanel = "";
let lastHostDialogs = "";

function renderDisconnectPanel() {
  const now = Date.now();
  const rows = [...disconnectStates.values()]
    .sort((first, second) => first.seat - second.seat)
    .map((state) => {
      if (state.awaiting) {
        return t("disconnect.awaiting", { name: state.name });
      }
      const seconds = Math.max(0, Math.ceil((state.deadline - now) / 1000));
      return t("disconnect.seconds", { name: state.name, seconds });
    });
  const html = rows.join("<br>");
  disconnectPanel.classList.toggle("hidden", rows.length === 0);
  if (html !== lastDisconnectPanel) {
    disconnectPanel.innerHTML = html;
    lastDisconnectPanel = html;
  }
}

function renderHostDialogs() {
  const now = Date.now();
  const cards = [];

  for (const timeout of hostTimeouts) {
    cards.push(`<div class="host-dialog">
      <div class="host-dialog-title">${t("host.timeoutTitle", {
        name: escapeHtml(timeout.name)
      })}</div>
      <div class="host-dialog-note">${t("host.timeoutNote")}</div>
      <div class="host-dialog-actions">
        <button data-host-seat="${timeout.seat}" data-host-action="remove">${t("host.remove")}</button>
        <button data-host-seat="${timeout.seat}" data-host-action="passive">${t("host.passive")}</button>
        <button data-host-seat="${timeout.seat}" data-host-action="bot">${t("host.bot")}</button>
      </div>
    </div>`);
  }

  for (const request of joinRequests) {
    const seconds = Math.max(0, Math.ceil((request.expiresAt - now) / 1000));
    const label =
      request.wants === "spectator"
        ? t("panel.spectatorTitle")
        : t("seat.label", { n: (request.seat ?? 0) + 1 });
    cards.push(`<div class="host-dialog">
      <div class="host-dialog-title">${escapeHtml(request.name)}</div>
      <div class="host-dialog-note">${label} · ${t("host.returnNote", { seconds })}</div>
      <div class="host-dialog-actions">
        <button data-join-request="${request.requestId}" data-join-approve="1">${t("host.allow")}</button>
        <button data-join-request="${request.requestId}" data-join-approve="0">${t("host.deny")}</button>
      </div>
    </div>`);
  }

  for (const request of returnRequests) {
    const seconds = Math.max(0, Math.ceil((request.expiresAt - now) / 1000));
    cards.push(`<div class="host-dialog">
      <div class="host-dialog-title">${t("host.returnTitle", {
        name: escapeHtml(request.name)
      })}</div>
      <div class="host-dialog-note">${t("host.returnNote", { seconds })}</div>
      <div class="host-dialog-actions">
        <button data-return-seat="${request.seat}" data-return-approve="1">${t("host.allow")}</button>
        <button data-return-seat="${request.seat}" data-return-approve="0">${t("host.deny")}</button>
      </div>
    </div>`);
  }

  const html = cards.join("");
  hostDialogs.classList.toggle("hidden", cards.length === 0);
  if (html !== lastHostDialogs) {
    hostDialogs.innerHTML = html;
    lastHostDialogs = html;
  }
}

hostDialogs.addEventListener("click", (event) => {
  const seatAction = event.target.closest("[data-host-action]");
  if (seatAction) {
    sendMessage({
      type: "hostSeatAction",
      seat: Number(seatAction.dataset.hostSeat),
      action: seatAction.dataset.hostAction
    });
    hostTimeouts = hostTimeouts.filter(
      (item) => item.seat !== Number(seatAction.dataset.hostSeat)
    );
    renderHostDialogs();
    return;
  }

  const returnAction = event.target.closest("[data-return-approve]");
  if (returnAction) {
    sendMessage({
      type: "resolveReturn",
      seat: Number(returnAction.dataset.returnSeat),
      approve: returnAction.dataset.returnApprove === "1"
    });
    returnRequests = returnRequests.filter(
      (item) => item.seat !== Number(returnAction.dataset.returnSeat)
    );
    renderHostDialogs();
    return;
  }

  const joinAction = event.target.closest("[data-join-approve]");
  if (joinAction) {
    sendMessage({
      type: "resolveJoin",
      requestId: joinAction.dataset.joinRequest,
      approve: joinAction.dataset.joinApprove === "1"
    });
    joinRequests = joinRequests.filter(
      (item) => item.requestId !== joinAction.dataset.joinRequest
    );
    renderHostDialogs();
  }
});

function renderCards() {
  if (!cardsPanel) return;
  const cards = [];
  const returnCard = readReturnCard();
  const returnLoadedSave = returnCard
    ? savedGames.find(
        (save) => save.roomCode === returnCard.roomCode && save.loaded
      ) || null
    : null;
  if (returnCard) {
    const seconds = Math.max(
      0,
      Math.ceil(((returnCard.expiresAt || 0) - Date.now()) / 1000)
    );
    cards.push(`<div class="start-card-card">
      <b>${t("menu.returnCard")} · ${escapeHtml(returnCard.mapName || returnCard.roomCode)}</b>
      <span>${
        returnLoadedSave
          ? t("menu.returnLoaded")
          : seconds > 0
            ? t("menu.returnNote", { seconds })
            : t("menu.returnExpired")
      }</span>
      <button data-return-card="${escapeHtml(returnCard.roomCode)}">${t("menu.returnCard")}</button>
    </div>`);
  }

  for (const save of savedGames) {
    if (readHiddenSaves()[save.roomCode]) continue;
    const token = readSaveTokens()[save.roomCode];
    const saveSeatToken = readSaveSeatTokens()[save.roomCode];
    const cardState = savedGameCardState(save, {
      hostToken: token,
      saveSeatToken,
      returnRoomCode: returnCard?.roomCode || null,
      returnSeatToken: returnCard?.seatToken || null
    });
    const canLoad = cardState.canLoad;
    const canJoin = cardState.canJoin;
    const loadedNoSeat = cardState.loadedNoSeat;
    const activeForHost = cardState.activeForHost;
    cards.push(`<div class="start-card-card ${canLoad || canJoin ? "" : "is-disabled"}">
      <b>${t("menu.saveCard")} · ${escapeHtml(save.mapName || save.mapId)} · ${escapeHtml(
        save.roomCode
      )}</b>
      <span>${escapeHtml(save.hostName || "")} · ${new Date(
        save.savedAt
      ).toLocaleString()} · ${t("menu.seats", { n: save.seats })}</span>
      <button ${
        canLoad
          ? `data-load-save="${escapeHtml(save.roomCode)}"`
          : canJoin
            ? `data-join-save="${escapeHtml(save.roomCode)}"`
            : "disabled"
      }>${
        canLoad
          ? t("menu.loadSave")
          : canJoin
            ? t("menu.joinLoaded")
            : loadedNoSeat
              ? t("menu.savedNoSeat")
              : activeForHost
                ? t("menu.saveActiveReturn")
                : t("menu.saveWaitingHost")
      }</button>
      ${
        token
          ? `<button class="start-card-delete" data-delete-save="${escapeHtml(
              save.roomCode
            )}" title="${t("menu.removeSave")}" aria-label="${t(
              "menu.removeSave"
            )}">${icon("trash", 14)}</button>`
          : `<button class="start-card-delete" data-hide-save="${escapeHtml(
              save.roomCode
            )}" title="${t("menu.hideSave")}" aria-label="${t(
              "menu.hideSave"
            )}">${icon("trash", 14)}</button>`
      }
    </div>`);
  }

  cardsPanel.innerHTML = cards.join("");
  cardsPanel.classList.toggle(
    "hidden",
    cards.length === 0 || !lobbyPanel.classList.contains("hidden")
  );
}



function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function resetMap(seed = 20261208, width = 64, height = 64, spawns = null, mapId = null) {
  const preset = mapId ? MAP_PRESETS.find((item) => item.id === mapId) : null;
  const fresh = preset
    ? createPresetMap(preset.id)
    : createMap(width, height, seed, {
        spawns: spawns || undefined,
        maxPlayers: spawns ? spawns.length : 2
      });
  map.tiles = fresh.tiles;
  map.width = fresh.width;
  map.height = fresh.height;
  map.seed = fresh.seed;
  map.spawns = fresh.spawns;
  map.maxPlayers = fresh.maxPlayers;
  map.fishSites = fresh.fishSites;
  map.ponds = fresh.ponds;
  map.id = fresh.id || null;
  map.raid = fresh.raid || null;
  camera.setMapSize(fresh.width, fresh.height);
}

function helperState() {
  const player = getLocalPlayer();
  const defaults = createHelperSettings();
  if (!player?.helpers) return defaults;
  const rawManager = player.helpers.manager || {};
  const managerEnabled =
    typeof rawManager.enabled === "boolean"
      ? rawManager.enabled
      : Boolean(rawManager.autoBalance || rawManager.autoRepair || rawManager.autoHouse);
  return {
    manager: {
      ...defaults.manager,
      ...rawManager,
      enabled: managerEnabled,
      priorities: {
        ...defaults.manager.priorities,
        ...(rawManager.priorities || {})
      }
    },
    warlord: { ...defaults.warlord, ...(player.helpers.warlord || {}) },
    organizer: { ...defaults.organizer, ...(player.helpers.organizer || {}) }
  };
}

function helperActive(settings) {
  return Boolean(
    settings.manager.enabled ||
      settings.warlord.enabled
  );
}

// «Свободные крестьяне» в меню управляющего — это крестьяне с включённым
// ручным управлением (управляющий их не распределяет автоматически).
function freeOwnVillagers() {
  return world.units.filter(
    (unit) =>
      unit.owner === localSeat &&
      unit.type === "villager" &&
      unit.manual
  );
}

function triggerOrganizerAutoFeedback() {
  organizerAutoFeedbackUntil = performance.now() + 900;
  if (organizerAutoFeedbackTimer) clearTimeout(organizerAutoFeedbackTimer);
  organizerAutoFeedbackTimer = setTimeout(() => {
    organizerAutoFeedbackUntil = 0;
    organizerAutoFeedbackTimer = null;
    lastHelperHtml = "";
    if (helperMenuOpen === "organizer") renderHelperMenus();
  }, 920);
}

function setSelectedUnits(units) {
  selected.clear();
  for (const unit of units) selected.add(unit.id);
  selectedBuildingId = null;
  selectedEnemyUnitId = null;
  rallyClickPending = false;
  selectedResourceId = null;
  selectedTile = null;
  placement = null;
  buildMenuOpen = false;
  syncCommandPanel();
}

function sendHelperCommand(helper, action, payload = {}) {
  if (mode === "online") {
    const sent = sendOnlineCommand({
      action: "helper",
      helper,
      command: action,
      payload
    });
    if (!sent) {
      showToast(t("toast.noConnection"));
      return false;
    }
    // Мгновенный отклик: локально применяем настройки/ручные счётчики,
    // авторитетный снапшот сервера придёт следом и всё равно всё перезапишет.
    const optimistic =
      action === "settings" ||
      action === "manual" ||
      (helper === "warlord" && action === "defenders") ||
      (helper === "organizer" && action === "setCount");
    if (
      optimistic &&
      applyHelperCommand(world, localSeat, helper, action, payload)
    ) {
      rememberOptimistic(lastOnlineCommandSeq, {
        kind: "helper",
        helper,
        action,
        payload
      });
    }
    return sent;
  }
  return applyHelperCommand(world, localSeat, helper, action, payload);
}

function renderHelperMenus() {
  const settings = helperState();
  const manager = settings.manager;
  const warlord = settings.warlord;
  const organizer = settings.organizer;
  const ownTeam = localTeam;
  let managerHtml = "";
  let warlordHtml = "";
  let organizerHtml = "";

  if (helperMenuOpen === "manager") {
    const active = Boolean(manager.enabled);
    const priorities = HELPER_RESOURCES.map(
      (type) =>
        `<label class="helper-toggle"><input type="checkbox" data-manager-priority="${type}" ${
          (manager.priorities[type] ?? 1) >= 1 ? "checked" : ""
        }>${resourceName(type)}</label>`
    ).join("");
    managerHtml = `<div class="helper-title">${icon("manager")}${t(
      "helper.manager"
    )} <span class="helper-note">${t(
      active ? "helper.active" : "helper.inactive"
    )}</span></div>
      <button class="helper-action ${active ? "is-active" : ""}" data-helper-action="manager:toggle">${icon(
        active ? "x" : "check"
      )}${t(active ? "helper.disable" : "helper.enable")}</button>
      ${
        active && organizer.override
          ? `<p class="helper-note">${t("helper.overrideNote")}</p>`
          : ""
      }
      <button class="helper-action" data-helper-action="manager:distribute">${icon(
        "food"
      )}${t("helper.distribute")}</button>
      <button class="helper-action" data-helper-action="manager:construction">${icon(
        "hammer"
      )}${t("helper.construction")}</button>
      <label class="helper-toggle"><input type="checkbox" data-manager-toggle="autoBalance" ${
        manager.autoBalance ? "checked" : ""
      }>${t("helper.autoBalance")}</label>
      <label class="helper-toggle"><input type="checkbox" data-manager-toggle="autoRepair" ${
        manager.autoRepair ? "checked" : ""
      }>${t("helper.autoRepair")}</label>
      <label class="helper-toggle"><input type="checkbox" data-manager-toggle="autoHouse" ${
        manager.autoHouse ? "checked" : ""
      }>${t("helper.autoHouse")}</label>
      <label class="helper-toggle"><input type="checkbox" data-manager-toggle="autoEconomy" ${
        manager.autoEconomy ? "checked" : ""
      }>${t("helper.autoEconomy")}</label>
      <label class="helper-toggle"><input type="checkbox" data-manager-toggle="autoMilitary" ${
        manager.autoMilitary ? "checked" : ""
      }>${t("helper.autoMilitary")}</label>
      <label class="helper-toggle"><input type="checkbox" data-manager-toggle="autoMarket" ${
        manager.autoMarket ? "checked" : ""
      }>${t("helper.autoMarket")}</label>
      <p class="helper-note">${t("helper.priorities")}</p>
      <div class="helper-priorities">${priorities}</div>`;
  }

  if (helperMenuOpen === "warlord") {
    const active = Boolean(warlord.enabled);
    const troops = warlordCounts(world, localSeat);
    const enemies = world.players.filter(
      (player) =>
        player.team !== ownTeam &&
        world.buildings.some(
          (building) => building.kind === "town" && building.owner === player.id
        )
    );
    const modeButton = (mode, label) =>
      `<button class="helper-action ${
        active && warlord.mode === mode ? "is-active" : ""
      }" data-helper-mode="${mode}">${icon(
        mode === "attack" ? "sword" : mode === "split" || mode === "split50" ? "shield" : "crown"
      )}${label}</button>`;
    const modeNote = active
      ? t(
          warlord.mode === "attack"
            ? "helper.modeAttack"
            : warlord.mode === "split"
              ? "helper.modeSplit"
              : warlord.mode === "split50"
                ? "helper.modeSplit50"
                : "helper.modeDefend"
        )
      : t("helper.modeHold");
    warlordHtml = `<div class="helper-title">${icon("warlord")}${t(
      "helper.warlord"
    )} <span class="helper-note">${t(
      active ? "helper.active" : "helper.inactive"
    )}</span></div>
      <button class="helper-action ${active ? "is-active" : ""}" data-helper-action="warlord:toggle">${icon(
        active ? "x" : "check"
      )}${t(active ? "helper.disableManual" : "helper.enable")}</button>
      <p class="helper-note">${modeNote}</p>
      ${modeButton("defend", t("helper.defend"))}
      ${modeButton("attack", t("helper.attackMode"))}
      ${modeButton("split", t("helper.split"))}
      ${modeButton("split50", t("helper.split50"))}
      <div class="organizer-row organizer-manual-row">
        <span class="organizer-name">${icon("manual", 14)}${t(
          "helper.warlordManual",
          { n: troops.manual, total: troops.total }
        )}</span>
        <button type="button" data-warlord-manual-delta="-1" ${disabledAttrs(
          troops.manual <= 0,
          t("reason.noManualUnits")
        )} aria-label="${t("helper.organizerLess")}">−</button>
        <button type="button" data-warlord-manual-delta="1" ${disabledAttrs(
          troops.manual >= troops.total - troops.defenders,
          t("reason.noMoreManual")
        )} aria-label="${t("helper.organizerMore")}">+</button>
        <button type="button" class="organizer-pick" data-helper-action="warlord:selectManual" ${disabledAttrs(
          troops.manual <= 0,
          t("reason.noManualUnits")
        )}>${icon("check", 12)}${t("helper.organizerSelectManual")}</button>
      </div>
      <div class="organizer-row organizer-manual-row organizer-defend-row">
        <span class="organizer-name">${icon("shield", 14)}${t(
          "helper.warlordDefenders",
          { n: troops.defenders, total: troops.total }
        )}</span>
        <button type="button" data-warlord-defend-delta="-1" ${disabledAttrs(
          troops.defenders <= 0,
          t("reason.noDefenders")
        )} aria-label="${t("helper.organizerLess")}">−</button>
        <button type="button" data-warlord-defend-delta="1" ${disabledAttrs(
          true,
          t("reason.defendersPlus")
        )} aria-label="${t("helper.organizerMore")}">+</button>
        <button type="button" class="organizer-pick" data-helper-action="warlord:selectDefenders" ${disabledAttrs(
          troops.defenders <= 0,
          t("reason.noDefenders")
        )}>${icon("check", 12)}${t("helper.organizerSelectManual")}</button>
      </div>
      <p class="helper-note">${t("helper.target")}</p>
      <div class="helper-targets">
        ${enemies
          .map(
            (player) =>
              `<button class="helper-target ${
                warlord.targetPlayer === player.id ? "is-active" : ""
              }" data-warlord-target="${player.id}"><span class="helper-target-dot" style="background:${playerColorValue(
                player.color
              )}"></span>${escapeHtml(player.name)}${
                warlord.targetPlayer === player.id
                  ? `<span class="helper-target-mark">${icon("crosshair", 14)}</span>`
                  : ""
              }</button>`
          )
          .join("")}
      </div>
      <label class="helper-toggle"><input type="checkbox" data-warlord-toggle="retreat" ${
        warlord.retreat ? "checked" : ""
      }>${t("helper.retreat")}</label>
      <label class="helper-toggle"><input type="checkbox" data-warlord-toggle="replenish" ${
        warlord.replenish ? "checked" : ""
      }>${t("helper.replenish")}</label>`;
  }

  if (helperMenuOpen === "organizer") {
    const counts = organizerCounts(world, localSeat);
    const rows = HELPER_RESOURCES.map(
      (type) => `<div class="organizer-row">
        <span class="organizer-name">${icon(type, 14)}${resourceName(type)}</span>
        <button type="button" data-organizer-resource="${type}" data-organizer-delta="-1" ${disabledAttrs(
          counts[type] <= 0,
          t("reason.noOrganizerResource")
        )} aria-label="${t("helper.organizerLess")}">−</button>
        <b data-organizer-count="${type}">${counts[type]}</b>
        <button type="button" data-organizer-resource="${type}" data-organizer-delta="1" aria-label="${t(
          "helper.organizerMore"
        )}">+</button>
      </div>`
    ).join("");
    const autoDone = performance.now() < organizerAutoFeedbackUntil;
    organizerHtml = `<div class="helper-title">${icon("organizer")}${t(
      "helper.organizer"
    )} <span class="helper-note">${t(
      organizer.override ? "helper.overrideNote" : "helper.organizerAutoMode"
    )}</span></div>
      <p class="helper-note">${t("helper.organizerHint")}</p>
      <button class="helper-action organizer-auto-btn ${
        autoDone ? "is-confirmed" : ""
      }" data-helper-action="organizer:auto">${icon(
        autoDone ? "check" : "flag"
      )}${t(autoDone ? "helper.organizerAutoDone" : "helper.organizerAuto")}</button>
      <div class="organizer-rows">${rows}</div>
      <div class="organizer-row organizer-manual-row">
        <span class="organizer-name">${icon("manual", 14)}${t(
          "helper.organizerManual",
          { n: counts.manual, total: counts.total }
        )}</span>
        <button type="button" data-organizer-manual-delta="-1" ${disabledAttrs(
          counts.manual <= 0,
          t("reason.noManualVillagers")
        )} aria-label="${t("helper.organizerLess")}">−</button>
        <button type="button" data-organizer-manual-delta="1" ${disabledAttrs(
          counts.manual >= counts.total,
          t("reason.noMoreManual")
        )} aria-label="${t("helper.organizerMore")}">+</button>
        <button type="button" class="organizer-pick" data-helper-action="organizer:selectManual" ${disabledAttrs(
          counts.manual <= 0,
          t("reason.noManualVillagers")
        )}>${icon("check", 12)}${t("helper.organizerSelectManual")}</button>
      </div>
      <p class="helper-note">${t("helper.organizerBuilders", {
        n: counts.builders
      })}</p>`;
  }

  const signature = `${helperMenuOpen}|${managerHtml}|${warlordHtml}|${organizerHtml}`;
  if (signature !== lastHelperHtml) {
    if (helperMenuOpen === "manager") managerMenu.innerHTML = managerHtml;
    if (helperMenuOpen === "warlord") warlordMenu.innerHTML = warlordHtml;
    if (helperMenuOpen === "organizer") organizerMenu.innerHTML = organizerHtml;
    lastHelperHtml = signature;
  }
  managerMenu.classList.toggle("hidden", helperMenuOpen !== "manager");
  warlordMenu.classList.toggle("hidden", helperMenuOpen !== "warlord");
  organizerMenu.classList.toggle("hidden", helperMenuOpen !== "organizer");
}

function updateHelperStatus(dt) {
  const visible = gameStarted && mode !== "menu" && !isSpectator;
  managerBtn.classList.toggle("hidden", !visible);
  warlordBtn.classList.toggle("hidden", !visible);
  organizerBtn.classList.toggle("hidden", !visible);
  if (!visible) {
    helperMenuOpen = null;
    managerMenu.classList.add("hidden");
    warlordMenu.classList.add("hidden");
    organizerMenu.classList.add("hidden");
    return;
  }

  const settings = helperState();
  managerBtn.classList.toggle("is-active", Boolean(settings.manager.enabled));
  warlordBtn.classList.toggle("is-active", Boolean(settings.warlord.enabled));
  organizerBtn.classList.toggle("is-active", Boolean(settings.organizer.override));
}

function toggleHelperMenu(name) {
  helperMenuOpen = helperMenuOpen === name ? null : name;
  lastHelperHtml = "";
  defendTargeting = false;
  gameMenu.classList.add("hidden");
  renderHelperMenus();
  syncCommandPanel();
}

managerBtn.addEventListener("click", () => toggleHelperMenu("manager"));
warlordBtn.addEventListener("click", () => toggleHelperMenu("warlord"));
organizerBtn.addEventListener("click", () => toggleHelperMenu("organizer"));

// Нажатие мимо открытого меню (карта, HUD и т.п.) закрывает его.
function dismissOpenMenus(target) {
  let closed = false;
  if (helperMenuOpen) {
    const activeMenu =
      helperMenuOpen === "manager"
        ? managerMenu
        : helperMenuOpen === "warlord"
          ? warlordMenu
          : organizerMenu;
    const onTrigger =
      target instanceof Element &&
      Boolean(
        target.closest("#managerBtn, #warlordBtn, #organizerBtn, #menuToggle")
      );
    if (activeMenu && !activeMenu.contains(target) && !onTrigger) {
      helperMenuOpen = null;
      lastHelperHtml = "";
      renderHelperMenus();
      syncCommandPanel();
      closed = true;
    }
  }
  if (!gameMenu.classList.contains("hidden")) {
    const onToggle =
      target instanceof Element && Boolean(target.closest("#menuToggle"));
    if (!gameMenu.contains(target) && !onToggle) {
      gameMenu.classList.add("hidden");
      closed = true;
    }
  }
  return closed;
}

document.addEventListener(
  "pointerdown",
  (event) => {
    if (dismissOpenMenus(event.target)) {
      if (event.target === canvas) {
        menuDismissedUntil = performance.now() + 600;
      }
    }
  },
  true
);

function handleHelperMenuClick(event) {
  const disabledHelper = event.target.closest('[aria-disabled="true"]');
  if (disabledHelper) {
    showToast(disabledHelper.dataset.reason || t("reason.unavailable"));
    return;
  }
  const warlordManualButton = event.target.closest(
    "[data-warlord-manual-delta]"
  );
  if (warlordManualButton) {
    const delta = Number(warlordManualButton.dataset.warlordManualDelta) || 0;
    if (delta === 0) return;
    sendHelperCommand("warlord", "manual", { delta });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }

  const warlordDefendButton = event.target.closest(
    "[data-warlord-defend-delta]"
  );
  if (warlordDefendButton) {
    const delta = Number(warlordDefendButton.dataset.warlordDefendDelta) || 0;
    if (delta >= 0) return;
    sendHelperCommand("warlord", "defenders", { delta });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }

  const manualButton = event.target.closest("[data-organizer-manual-delta]");
  if (manualButton) {
    const delta = Number(manualButton.dataset.organizerManualDelta) || 0;
    if (delta === 0) return;
    sendHelperCommand("organizer", "manual", { delta });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }

  const organizerButton = event.target.closest(
    "[data-organizer-resource][data-organizer-delta]"
  );
  if (organizerButton) {
    const type = organizerButton.dataset.organizerResource;
    const delta = Number(organizerButton.dataset.organizerDelta) || 0;
    if (!HELPER_RESOURCES.includes(type) || delta === 0) return;
    const counts = organizerCounts(world, localSeat);
    const next = Math.max(0, (counts[type] || 0) + delta);
    sendHelperCommand("organizer", "setCount", { resource: type, count: next });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }

  const target = event.target.closest(
    "[data-helper-action], [data-helper-mode], [data-warlord-target]"
  );
  if (!target) return;

  if (target.dataset.warlordTarget !== undefined) {
    const value = target.dataset.warlordTarget;
    const current = helperState().warlord.targetPlayer;
    const chosen = value === "" ? null : Number(value);
    const next = chosen === current ? null : chosen;
    const player = getLocalPlayer();
    if (player?.helpers?.warlord) player.helpers.warlord.targetPlayer = next;
    sendHelperCommand("warlord", "settings", {
      targetPlayer: next
    });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }

  const action = target.dataset.helperAction;
  if (action === "warlord:selectManual") {
    setSelectedUnits(
      world.units.filter(
        (unit) =>
          unit.owner === localSeat &&
          UNIT_DEFS[unit.type]?.military &&
          unit.manual &&
          !unit.defendOrder
      )
    );
    return;
  }
  if (action === "warlord:selectDefenders") {
    setSelectedUnits(
      world.units.filter(
        (unit) =>
          unit.owner === localSeat &&
          UNIT_DEFS[unit.type]?.military &&
          Boolean(unit.defendOrder)
      )
    );
    return;
  }
  if (action === "manager:toggle") {
    sendHelperCommand("manager", "settings", {
      enabled: !helperState().manager.enabled
    });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }
  if (action === "warlord:toggle") {
    sendHelperCommand("warlord", "settings", {
      enabled: !helperState().warlord.enabled
    });
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }
  if (action === "organizer:selectManual") {
    setSelectedUnits(freeOwnVillagers());
    return;
  }
  if (action === "organizer:auto") {
    const accepted = sendHelperCommand("organizer", "auto");
    if (accepted) triggerOrganizerAutoFeedback();
    lastHelperHtml = "";
    renderHelperMenus();
    return;
  }
  if (action === "manager:distribute") {
    sendHelperCommand("manager", "distribute");
    return;
  }
  if (action === "manager:construction") {
    sendHelperCommand("manager", "construction");
    return;
  }
  if (target.dataset.helperMode) {
    sendHelperCommand("warlord", "settings", {
      mode: target.dataset.helperMode
    });
    lastHelperHtml = "";
    renderHelperMenus();
  }
}

managerMenu.addEventListener("click", handleHelperMenuClick);
warlordMenu.addEventListener("click", handleHelperMenuClick);
organizerMenu.addEventListener("click", handleHelperMenuClick);

managerMenu.addEventListener("change", (event) => {
  const target = event.target;
  if (target.matches("[data-manager-toggle]")) {
    sendHelperCommand("manager", "settings", {
      [target.dataset.managerToggle]: target.checked
    });
    lastHelperHtml = "";
  } else if (target.matches("[data-manager-priority]")) {
    sendHelperCommand("manager", "settings", {
      priorities: {
        [target.dataset.managerPriority]: target.checked ? 1.4 : 0.6
      }
    });
    lastHelperHtml = "";
  }
});

warlordMenu.addEventListener("change", (event) => {
  const target = event.target;
  if (target.matches("[data-warlord-toggle]")) {
    sendHelperCommand("warlord", "settings", {
      [target.dataset.warlordToggle]: target.checked
    });
    lastHelperHtml = "";
  }
});

function setMenuStatus(text) {
  menuStatus.textContent = text || "";
}

function applyIcons(root = document) {
  for (const element of root.querySelectorAll("[data-icon]")) {
    const size = Number(element.dataset.iconSize) || 14;
    element.innerHTML = icon(element.dataset.icon, size);
  }
}

function updateNetText(status) {
  let text = t(
    status === "online"
      ? "net.online"
      : status === "pending"
        ? "net.connecting"
        : "net.offline"
  );
  if (status === "online" && serverBuild && serverBuild !== "—") {
    text += ` • ${serverBuild}`;
  }
  netDot.title = text;
  netDot.setAttribute("aria-label", text);
}

function handleGameOutdated(message) {
  const serverVersion = message.build || message.serverBuild || "?";
  const clientVersion = message.clientBuild || null;
  serverBuild = serverVersion;
  const text =
    clientVersion && clientVersion !== serverVersion
      ? t("net.outdated", { server: serverVersion, client: clientVersion })
      : t("net.outdatedUnknown");
  netDot.className = "dot offline";
  netDot.title = text;
  netDot.setAttribute("aria-label", text);
  setMenuStatus(text);
  showToast(text, 10000);
  stopNetwork();
}

function refreshLanguageUI() {
  applyStaticTranslations();
  applyIcons();
  applyDocumentLanguage();
  languageSelectMenu.value = getLanguage();
  languageSelectGame.value = getLanguage();
  updateQualitySelects();
  updateBuildLine();
  lastResourceBar = "";
  lastTileInfo = "";
  const netStatus = netDot.classList.contains("online")
    ? "online"
    : netDot.classList.contains("offline")
      ? "offline"
      : "pending";
  updateNetText(netStatus);
  if (currentLobby) renderLobby(currentLobby);
  renderCards();
  if (gameOverShown) {
    gameOverShown = false;
    updateGameOver();
  }
  syncCommandPanel();
}

let toastTimer = null;

function showToast(text, duration = 3200) {
  toast.textContent = text;
  toast.classList.remove("hidden");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.classList.add("hidden");
    toastTimer = null;
  }, duration);
}

function showLoadingOverlay() {
  startMenu.classList.add("hidden");
  gameMenu.classList.add("hidden");
  loadingOverlay.classList.remove("hidden");
  loadingBarFill.style.width = "5%";
  loadingDetail.textContent = t("loading.map");
  tickAccumulator = 0;
  loadingState = {
    startedAt: performance.now(),
    frames: 0,
    settledFrames: 0,
    detailText: t("loading.map"),
    lastUi: 0
  };
}

function hideLoadingOverlay() {
  if (!loadingState) return;
  loadingState = null;
  loadingOverlay.classList.add("hidden");
  loadingBarFill.style.width = "5%";
  last = performance.now();
  tickAccumulator = 0;
}

function updateLoadingOverlay(now, textureStatus, preload) {
  if (!loadingState) return;
  if (now - loadingState.lastUi < 70) return;
  loadingState.lastUi = now;
  const elapsed = now - loadingState.startedAt;
  let text = t("loading.map");
  let progress = 0.12;
  if (!isArtReady()) {
    text = t("loading.resources");
    progress = 0.1;
  } else if (preload && preload.total > 0 && !preload.done) {
    text = t("loading.assets", {
      done: preload.doneCount,
      total: preload.total
    });
    progress = 0.15 + 0.6 * (preload.doneCount / Math.max(1, preload.total));
  } else if (textureStatus && textureStatus.pending > 0) {
    text = t("loading.sprites", { n: textureStatus.pending });
    progress = 0.78;
  } else if (elapsed < 220) {
    text = t("loading.ready");
    progress = 0.93;
  } else {
    text = t("loading.ready");
    progress = 0.98;
  }
  if (text !== loadingState.detailText) {
    loadingState.detailText = text;
    loadingDetail.textContent = text;
  }
  const pct = Math.max(5, Math.min(98, Math.round(progress * 100)));
  loadingBarFill.style.width = `${pct}%`;
}

function showModes() {
  releaseWakeLock();
  hideLoadingOverlay();
  startMenu.classList.remove("hidden");
  onlinePanel.classList.remove("hidden");
  lobbyPanel.classList.add("hidden");
  gameMenu.classList.add("hidden");
  disconnectPanel.classList.add("hidden");
  hostDialogs.classList.add("hidden");
  helperMenuOpen = null;
  managerMenu.classList.add("hidden");
  warlordMenu.classList.add("hidden");
  setMenuStatus("");
  renderCards();
}

function showLobbyPanel() {
  startMenu.classList.remove("hidden");
  onlinePanel.classList.add("hidden");
  lobbyPanel.classList.remove("hidden");
  cardsPanel.classList.add("hidden");
  setMenuStatus("");
}

function startLocalMode() {
  showLoadingOverlay();
  clearOptimistic();
  if (onlineSession) {
    sendMessage({ type: "leaveRoom" });
    clearOnlineSession();
  }

  resetMap(20261208);
  world = createDemoWorld(map, {
    ai: true,
    aiTruceTicks: 5 * 60 * 20,
    playerResourceMultiplier: 10
  });
  renderer.world = world;
  renderer.rebake();
  minimap.setTerrain(renderer.terrain, renderer);

  mode = "local";
  localSeat = 0;
  localTeam = 0;
  isSpectator = false;
  gameStarted = true;
  onlineMatch = null;
  currentLobby = null;
  onlineMapName = "";
  onlineMapId = null;
  selected.clear();
  selectedBuildingId = null;
  selectedEnemyUnitId = null;
  defendTargeting = false;
  rallyClickPending = false;
  selectedResourceId = null;
  selectedTile = null;
  lastUnitClick = null;
  placement = null;
  marker = null;
  gameOverShown = false;
  gameOverOverlay.classList.add("hidden");
  startMenu.classList.add("hidden");
  camera.centerOn(10, 10);
  camera.zoom = window.innerWidth < 720 ? 0.8 : 1;
  camera.clamp();
  syncCommandPanel();
  requestWakeLock();
}

function enterOnlineMatch(message) {
  if (offlineMenuTimer) {
    clearTimeout(offlineMenuTimer);
    offlineMenuTimer = null;
  }
  // Реконнект в тот же идущий матч: не пересоздаём карту/мир/камеру и не
  // перепекаем terrain заново — полный снапшот придёт следом и обновит состояние.
  if (isReconnectToActiveMatch(message)) {
    localSeat = Number.isInteger(message.seat) ? message.seat : localSeat;
    localTeam = Number.isInteger(message.team) ? message.team : localTeam;
    hostSlot = Number.isInteger(message.hostSlot) ? message.hostSlot : hostSlot;
    mode = "online";
    gameStarted = true;
    currentLobby = null;
    onlineMode = message.mode === "raids" ? "raids" : "standard";
    onlineMatch.snapshots = [];
    onlineMatch.lastChecksum = null;
    clearOptimistic();
    lastSnapshotAt = 0;
    startMenu.classList.add("hidden");
    gameMenu.classList.add("hidden");
    if (onlineSession && !isSpectator) {
      saveOnlineSession({
        ...onlineSession,
        seat: localSeat,
        team: localTeam,
        mapName: onlineMapId ? mapName(onlineMapId) : onlineMapName || onlineSession.roomCode
      });
      persistOnlineReturnCard(false);
    }
    if (loadingState) hideLoadingOverlay();
    requestWakeLock();
    return;
  }
  clearOptimistic();
  lastSnapshotAt = 0;
  showLoadingOverlay();
  if (message.map?.seed) {
    resetMap(
      message.map.seed,
      message.map.width,
      message.map.height,
      message.map.spawns,
      message.map.id || null
    );
  }

  isSpectator = Boolean(message.spectator);
  localSeat = Number.isInteger(message.seat) ? message.seat : -1;
  localTeam = Number.isInteger(message.team) ? message.team : -1;
  hostSlot = Number.isInteger(message.hostSlot) ? message.hostSlot : 0;
  onlineMapName = message.map?.name || t("net.onlineShort");
  onlineMapId = message.map?.id || null;
  onlineMode = message.mode === "raids" ? "raids" : "standard";
  if (!isSpectator) {
    const session = onlineSession || {};
    const roomCode = message.roomCode || session.roomCode;
    const seatToken = message.seatToken || session.seatToken;
    if (roomCode && seatToken) {
      saveOnlineSession({
        ...session,
        roomCode,
        seatToken,
        seat: localSeat,
        team: localTeam,
        mapName: onlineMapName,
        name:
          session.name ||
          playerNameInput.value.trim() ||
          t("player.default")
      });
    }
  }
  lastRaidHud = "";
  raidNoticeReady = false;
  lastRaidWarning = 0;
  lastRaidWave = 0;
  lastRaidBonusCount = 0;
  raidHud.classList.add("hidden");
  gameOverStats.textContent = "";

  onlineMatch = new OnlineMatch(map);
  onlineMatch.reset(localSeat);

  world = onlineMatch.world;
  renderer.world = world;
  renderer.rebake();
  minimap.setTerrain(renderer.terrain, renderer);

  mode = "online";
  gameStarted = true;
  currentLobby = null;
  gameMenu.classList.add("hidden");
  selected.clear();
  selectedBuildingId = null;
  selectedEnemyUnitId = null;
  defendTargeting = false;
  rallyClickPending = false;
  selectedResourceId = null;
  selectedTile = null;
  lastUnitClick = null;
  placement = null;
  marker = null;
  gameOverShown = false;
  gameOverOverlay.classList.add("hidden");
  startMenu.classList.add("hidden");

  let spawn = message.map?.spawns?.[localSeat];
  if (onlineMode === "raids" && map.raid) {
    const raidSpawns = Array.isArray(map.raid.coop) ? map.raid.coop : null;
    spawn =
      raidSpawns && raidSpawns[localSeat]
        ? raidSpawns[localSeat]
        : map.raid.solo || { x: map.width / 2, y: map.height / 2 };
  }
  camera.centerOn(
    spawn ? spawn.x : map.width / 2,
    spawn ? spawn.y : map.height / 2
  );
  camera.zoom = window.innerWidth < 720 ? 0.8 : 1;
  camera.clamp();
  persistOnlineReturnCard(false);
  syncCommandPanel();
  requestWakeLock();
}

function isReconnectToActiveMatch(message) {
  if (!gameStarted || !onlineMatch || !onlineSession) return false;
  const oldCode = String(onlineSession.roomCode || "").toUpperCase();
  const newCode = String(message?.roomCode || "").toUpperCase();
  if (!oldCode || oldCode !== newCode) return false;
  const incoming = message?.map;
  if (!incoming) return true;
  if (Number(incoming.width) && Number(incoming.width) !== map.width) return false;
  if (Number(incoming.height) && Number(incoming.height) !== map.height) return false;
  const oldId = onlineMapId || map.id || null;
  const newId = incoming.id || null;
  if (newId && oldId && newId !== oldId) return false;
  if (
    incoming.seed != null &&
    map.seed != null &&
    Number(incoming.seed) !== Number(map.seed)
  ) {
    return false;
  }
  return true;
}

function handleRoomJoined(message) {
  if (offlineMenuTimer) {
    clearTimeout(offlineMenuTimer);
    offlineMenuTimer = null;
  }
  const reconnecting = isReconnectToActiveMatch(message);
  localSeat = Number.isInteger(message.seat) ? message.seat : null;
  localTeam = Number.isInteger(message.team) ? message.team : null;
  isSpectator = message.spectatorId != null;
  removeReturnCard();
  saveOnlineSession({
    roomCode: message.roomCode,
    seatToken: message.seatToken
  });
  lobbyCode.textContent = String(message.roomCode || "").toUpperCase();
  if (!reconnecting) showLobbyPanel();
  lobbyStatus.textContent = isSpectator ? t("lobby.watching") : t("lobby.connected");
}

function colorOptions(selected, raidsMode = false) {
  const palette = raidsMode
    ? PLAYER_COLORS.filter((color) => color.id !== "red")
    : PLAYER_COLORS;
  return palette
    .map(
      (color) =>
        `<option value="${color.id}" ${color.id === selected ? "selected" : ""}>${colorName(color.id)}</option>`
    )
    .join("");
}

function teamOptions(selected) {
  return Array.from(
    { length: 6 },
    (_, index) =>
      `<option value="${index + 1}" ${index + 1 === selected ? "selected" : ""}>${t("seat.team", {
        n: index + 1
      })}</option>`
  ).join("");
}

const mapPreviewCache = new Map();

function previewMap(mapId) {
  if (!mapPreviewCache.has(mapId)) {
    mapPreviewCache.set(mapId, createPresetMap(mapId));
  }
  return mapPreviewCache.get(mapId);
}

function drawLobbyMapPreview(state) {
  const map = previewMap(state.mapId);
  const canvas = lobbyMapPreview;
  const ctx = canvas.getContext("2d");
  const padding = 6;
  const cell = Math.min(
    (canvas.width - padding * 2) / map.width,
    (canvas.height - padding * 2) / map.height
  );
  const originX = (canvas.width - cell * map.width) / 2;
  const originY = (canvas.height - cell * map.height) / 2;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#0b0f0a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      ctx.fillStyle =
        TERRAIN_INFO[map.tiles[y * map.width + x]]?.color || "#6f9b4a";
      ctx.fillRect(originX + x * cell, originY + y * cell, Math.ceil(cell), Math.ceil(cell));
    }
  }

  const lobbyMode = state.mode === "raids" ? "raids" : "standard";
  const raidCoop =
    lobbyMode === "raids" &&
    (state.seats || []).some(
      (seat) => seat.slot === 1 && (seat.kind === "human" || seat.kind === "open")
    );
  for (const seat of state.seats || []) {
    let spawn;
    if (lobbyMode === "raids") {
      if (seat.kind === "closed" || seat.slot > 1) continue;
      if (raidCoop) spawn = map.raid?.coop?.[seat.slot];
      else spawn = seat.slot === 0 ? map.raid?.solo : null;
    } else {
      spawn = map.spawns[seat.slot];
    }
    if (!spawn) continue;
    if (seat.kind === "closed") continue;
    const px = originX + (spawn.x + 0.5) * cell;
    const py = originY + (spawn.y + 0.5) * cell;
    const radius = Math.max(5, Math.min(10, cell * 2.2));
    const color = playerColorValue(seat.color);

    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    if (seat.kind === "open") {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    ctx.fillStyle = seat.kind === "open" ? "#e9dfc6" : "#0c0f0a";
    ctx.font = `bold ${Math.round(radius * 1.1)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(seat.slot + 1), px, py + 0.5);
  }
  ctx.textAlign = "start";
  ctx.textBaseline = "alphabetic";
}

function renderLobby(state) {
  if (!state) return;
  currentLobby = state;
  lobbyCode.textContent = String(state.roomCode || "").toUpperCase();

  const seats = state.seats || [];
  const lobbyMode = state.mode === "raids" ? "raids" : "standard";
  const raidsMode = lobbyMode === "raids";
  hostSlot = Number.isInteger(state.hostSlot) ? state.hostSlot : 0;
  const isHost = localSeat === hostSlot;
  const me = seats.find((seat) => seat.slot === localSeat);
  const active = seats.filter((seat) => seat.kind === "human" || seat.kind === "bot");
  const humans = seats.filter((seat) => seat.kind === "human");
  const teams = new Set(active.map((seat) => seat.team));
  const hasOpen = seats.some((seat) => seat.kind === "open");
  const freeSlots = seats
    .filter((seat) => seat.slot !== hostSlot && seat.kind !== "human")
    .map((seat) => seat.slot);

  lobbyModeName.textContent = t(raidsMode ? "mode.raids" : "mode.standard");
  lobbyModeSelect.innerHTML = ["standard", "raids"]
    .map(
      (modeId) =>
        `<option value="${modeId}">${t(`mode.option.${modeId}`)}</option>`
    )
    .join("");
  lobbyModeSelect.value = lobbyMode;
  lobbyModeSelect.disabled = !isHost;
  lobbyModeSelect.classList.toggle("hidden", !isHost);

  lobbyMapName.textContent = mapName(state.mapId);
  lobbyMapSelect.innerHTML = MAP_PRESETS.map(
    (preset) =>
      `<option value="${preset.id}">${t("map.option", {
        name: mapName(preset.id),
        count: preset.maxPlayers
      })}</option>`
  ).join("");
  lobbyMapSelect.value = state.mapId;
  lobbyMapSelect.disabled = !isHost || raidsMode;
  lobbyMapSelect.classList.toggle("hidden", !isHost || raidsMode);

  lobbyPlayers.innerHTML = seats
    .map((seat) => {
      const human = seat.kind === "human";
      const bot = seat.kind === "bot";
      const occupied = human || bot;
      let name = t("seat.open");
      let status = t("seat.waiting");

      if (human) {
        name = seat.name;
        status = seat.connected
          ? seat.ready
            ? t("seat.ready")
            : t("seat.notReady")
          : t("seat.disconnected");
      } else if (bot) {
        name = t("seat.bot", { n: seat.slot + 1 });
        status = t("seat.ready");
      } else if (seat.kind === "closed") {
        name = t("seat.closed");
        status = t("seat.closedNote");
      }

      let kindControl = "";
      if (isHost && seat.slot !== hostSlot && !human) {
        kindControl = `
          <select data-seat-kind="${seat.slot}" title="${t("seat.kindTitle")}">
            <option value="open" ${seat.kind === "open" ? "selected" : ""}>${t("seat.kind.open")}</option>
            ${
              raidsMode
                ? ""
                : `<option value="bot" ${seat.kind === "bot" ? "selected" : ""}>${t("seat.kind.bot")}</option>`
            }
            <option value="closed" ${seat.kind === "closed" ? "selected" : ""}>${t("seat.kind.closed")}</option>
          </select>`;
      } else if (isHost && state.resumeMode && human && !seat.connected) {
        kindControl = `<button class="slot-action" data-release-seat="${seat.slot}">${t(
          "seat.release"
        )}</button>`;
      }

      let moveControl = "";
      if (
        isHost &&
        !state.resumeMode &&
        !raidsMode &&
        human &&
        seat.slot !== hostSlot &&
        freeSlots.length > 0
      ) {
        moveControl = `
          <select data-move-seat="${seat.slot}" title="${t("seat.moveTitle")}">
            <option value="">${t("seat.move")}</option>
            ${freeSlots
              .map((slot) => `<option value="${slot}">${t("seat.label", { n: slot + 1 })}</option>`)
              .join("")}
          </select>`;
      }

      let teamControl = "";
      if (occupied) {
        if (raidsMode) {
          teamControl = `<span class="seat-meta">${t("seat.teamAllies")}</span>`;
        } else {
          teamControl = isHost
            ? `<select data-seat-team="${seat.slot}" title="${t("seat.teamTitle")}">${teamOptions(seat.team)}</select>`
            : `<span class="seat-meta">${t("seat.team", { n: seat.team })}</span>`;
        }
      }

      let colorControl = "";
      if (occupied) {
        const canEditColor =
          isHost || (seat.slot === localSeat && !seat.colorLocked);
        if (canEditColor) {
          colorControl = `<select data-seat-color="${seat.slot}" title="${t("seat.colorTitle")}">${colorOptions(seat.color, raidsMode)}</select>`;
        } else {
          colorControl = `<span class="color-swatch" style="background:${playerColorValue(seat.color)}" title="${
            seat.colorLocked ? t("seat.colorLocked") : t("seat.colorTitle")
          }"></span>${
            seat.colorLocked ? `<span class="seat-lock" title="${t("seat.colorLocked")}">${icon("lock", 10)}</span>` : ""
          }`;
        }
      }

      let botControl = "";
      if (bot && isHost) {
        botControl = `
          <select data-bot-difficulty="${seat.slot}" title="${t("seat.difficulty")}">
            <option value="easy" ${seat.difficulty === "easy" ? "selected" : ""}>${t("difficulty.easy")}</option>
            <option value="medium" ${seat.difficulty === "medium" ? "selected" : ""}>${t("difficulty.medium")}</option>
            <option value="hard" ${seat.difficulty === "hard" ? "selected" : ""}>${t("difficulty.hard")}</option>
          </select>`;
      } else if (bot) {
        botControl = `<span class="seat-meta">${t("seat.bot", { n: seat.slot + 1 })}: ${difficultyName(
          seat.difficulty
        ).toLowerCase()}</span>`;
      }

      const title = `${t("seat.label", { n: seat.slot + 1 })}${
        seat.slot === hostSlot ? ` · ${t("seat.host")}` : ""
      }${seat.slot === localSeat ? ` · ${t("seat.you")}` : ""}`;

      const seatIcon =
        seat.kind === "human"
          ? seat.slot === 0
            ? "crown"
            : "shield"
          : seat.kind === "bot"
            ? "bot"
            : seat.kind === "closed"
              ? "x"
              : "plus";

      return `<li class="${seat.ready ? "is-ready" : ""}">
        <div class="seat-main">
          <b>${icon(seatIcon)} ${title}</b>
          <span>${escapeHtml(name)} · ${status}</span>
        </div>
        <div class="seat-controls">
          ${kindControl}
          ${moveControl}
          ${teamControl}
          ${colorControl}
          ${botControl}
        </div>
      </li>`;
    })
    .join("");

  const spectators = (state.spectators || []).map((item) =>
    item.connected
      ? item.name
      : t("lobby.spectatorOffline", { name: item.name })
  );
  lobbySpectators.textContent =
    spectators.length > 0 ? spectators.join(", ") : t("spectators.none");
  drawLobbyMapPreview(state);

  const allReady = humans.every((seat) => seat.connected && seat.ready);
  const canStart = raidsMode
    ? humans.length >= 1 && humans.length <= 2 && allReady
    : !hasOpen && active.length >= 2 && teams.size >= 2 && allReady;

  const ready = Boolean(me?.ready);
  readyBtnText.textContent = ready ? t("ready") : t("notReady");
  readyBtnText.dataset.i18n = ready ? "ready" : "notReady";
  readyBtn.classList.toggle("is-ready", ready);
  readyBtn.setAttribute("aria-pressed", ready ? "true" : "false");
  const readyIcon = readyBtn.querySelector("[data-icon]");
  if (readyIcon) {
    const readyIconName = ready ? "check" : "x";
    if (readyIcon.dataset.icon !== readyIconName) {
      readyIcon.dataset.icon = readyIconName;
      readyIcon.innerHTML = icon(readyIconName, 14);
    }
  }
  readyBtn.classList.toggle("hidden", isSpectator);
  startGameBtn.classList.toggle("hidden", !isHost || isSpectator);
  let lobbyReason = "";
  if (raidsMode) {
    if (!allReady) lobbyReason = t("lobby.waitingReady");
  } else if (hasOpen) {
    lobbyReason = t("lobby.openSeats");
  } else if (active.length < 2) {
    lobbyReason = t("lobby.needPlayers");
  } else if (teams.size < 2) {
    lobbyReason = t("lobby.needTeams");
  } else if (!allReady) {
    lobbyReason = t("lobby.waitingReady");
  }
  updateButtonDisabledState(startGameBtn, !canStart, lobbyReason);

  if (isSpectator) {
    lobbyStatus.textContent = t("lobby.spectator");
  } else if (raidsMode) {
    if (!allReady) {
      lobbyStatus.textContent = t("lobby.waitingReady");
    } else if (humans.length >= 2) {
      lobbyStatus.textContent = t("lobby.raidsAllyReady");
    } else {
      lobbyStatus.textContent = t("lobby.raidsCanStart");
    }
  } else if (hasOpen) {
    lobbyStatus.textContent = t("lobby.openSeats");
  } else if (active.length < 2) {
    lobbyStatus.textContent = t("lobby.needPlayers");
  } else if (teams.size < 2) {
    lobbyStatus.textContent = t("lobby.needTeams");
  } else if (!allReady) {
    lobbyStatus.textContent = t("lobby.waitingReady");
  } else {
    lobbyStatus.textContent = t("lobby.canStart");
  }
}

function leaveOnline() {
  if (offlineMenuTimer) {
    clearTimeout(offlineMenuTimer);
    offlineMenuTimer = null;
  }
  if (onlineSession) sendMessage({ type: "leaveRoom" });
  clearOnlineSession();
  onlineMatch = null;
  currentLobby = null;
  localSeat = null;
  localTeam = null;
  isSpectator = false;
  gameStarted = false;
  selectedEnemyUnitId = null;
  defendTargeting = false;
  onlineMode = "standard";
  mode = "menu";
  raidHud.classList.add("hidden");
  showModes();
}

function handleRoomClosed(message) {
  if (offlineMenuTimer) {
    clearTimeout(offlineMenuTimer);
    offlineMenuTimer = null;
  }
  clearOptimistic();
  lastSnapshotAt = 0;
  clearOnlineSession();
  onlineMatch = null;
  currentLobby = null;
  localSeat = null;
  localTeam = null;
  isSpectator = false;
  gameStarted = false;
  selectedEnemyUnitId = null;
  defendTargeting = false;
  onlineMode = "standard";
  mode = "menu";
  raidHud.classList.add("hidden");
  gameOverStats.textContent = "";
  gameOverShown = false;
  gameOverOverlay.classList.add("hidden");
  disconnectStates.clear();
  hostTimeouts = [];
  returnRequests = [];
  renderDisconnectPanel();
  renderHostDialogs();
  const card = readReturnCard();
  if (card && card.roomCode === message.roomCode) removeReturnCard();
  showModes();
  setMenuStatus(serverText(message) || t("toast.roomClosed"));
}

createRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim() || t("player.default");
  localStorage.setItem(PLAYER_NAME_KEY, name);
  if (!sendMessage({ type: "createRoom", name })) {
    setMenuStatus(t("toast.noConnection"));
    return;
  }
  setMenuStatus(t("toast.creatingRoom"));
});

roomCodeInput.addEventListener("input", () => {
  roomCodeInput.value = roomCodeInput.value.toUpperCase();
});

joinRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim() || t("player.default");
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    setMenuStatus(t("toast.enterCode"));
    return;
  }
  localStorage.setItem(PLAYER_NAME_KEY, name);
  const saveToken = readSaveSeatTokens()[code];
  if (!sendMessage({ type: "joinRoom", roomCode: code, name, saveToken })) {
    setMenuStatus(t("toast.noConnection"));
    return;
  }
  setMenuStatus(t("toast.joiningRoom"));
});

joinSpectatorBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim() || t("panel.spectatorTitle");
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    setMenuStatus(t("toast.enterCode"));
    return;
  }
  localStorage.setItem(PLAYER_NAME_KEY, name);
  if (!sendMessage({ type: "joinRoom", roomCode: code, name, asSpectator: true })) {
    setMenuStatus(t("toast.noConnection"));
    return;
  }
  setMenuStatus(t("toast.joiningSpectator"));
});

readyBtn.addEventListener("click", () => {
  const me = currentLobby?.seats?.find((seat) => seat.slot === localSeat);
  if (!sendMessage({ type: "setReady", ready: !me?.ready })) {
    setMenuStatus(t("toast.noConnection"));
  }
});

startGameBtn.addEventListener("click", () => {
  if (isButtonDisabled(startGameBtn)) {
    const reason = startGameBtn.dataset.reason || t("reason.unavailable");
    setMenuStatus(reason);
    showToast(reason);
    return;
  }
  if (!sendMessage({ type: "startGame" })) {
    setMenuStatus(t("toast.noConnection"));
  }
});

lobbyModeSelect.addEventListener("change", () => {
  sendMessage({ type: "setMode", mode: lobbyModeSelect.value });
});

lobbyMapSelect.addEventListener("change", () => {
  sendMessage({ type: "setMap", mapId: lobbyMapSelect.value });
});

lobbyPlayers.addEventListener("click", (event) => {
  const release = event.target.closest("[data-release-seat]");
  if (!release) return;
  if (!window.confirm(t("seat.releaseConfirm"))) return;
  sendMessage({
    type: "setSeatKind",
    slot: Number(release.dataset.releaseSeat),
    kind: "open",
    difficulty: "medium"
  });
});

lobbyPlayers.addEventListener("change", (event) => {
  const target = event.target;
  if (target.dataset.seatKind) {
    sendMessage({
      type: "setSeatKind",
      slot: Number(target.dataset.seatKind),
      kind: target.value,
      difficulty: "medium"
    });
    return;
  }
  if (target.dataset.moveSeat) {
    if (!target.value) return;
    sendMessage({
      type: "moveSeat",
      from: Number(target.dataset.moveSeat),
      to: Number(target.value)
    });
    return;
  }
  if (target.dataset.seatTeam) {
    sendMessage({
      type: "setSeatTeam",
      slot: Number(target.dataset.seatTeam),
      team: Number(target.value)
    });
    return;
  }
  if (target.dataset.seatColor) {
    sendMessage({
      type: "setSeatColor",
      slot: Number(target.dataset.seatColor),
      color: target.value
    });
    return;
  }
  if (target.dataset.botDifficulty) {
    sendMessage({
      type: "setBotDifficulty",
      slot: Number(target.dataset.botDifficulty),
      difficulty: target.value
    });
    return;
  }
});

cardsPanel.addEventListener("click", (event) => {
  const returnButton = event.target.closest("[data-return-card]");
  if (returnButton) {
    const card = readReturnCard();
    if (!card) return;
    saveOnlineSession({
      roomCode: card.roomCode,
      seatToken: card.seatToken,
      seat: card.seat,
      team: card.team,
      mapName: card.mapName,
      name: card.name
    });
    sendMessage({ type: "rejoinRoom", ...onlineSession });
    setMenuStatus(t("host.returnPending"));
    return;
  }

  const hideButton = event.target.closest("[data-hide-save]");
  if (hideButton) {
    hideSaveCard(hideButton.dataset.hideSave);
    renderCards();
    return;
  }

  const deleteButton = event.target.closest("[data-delete-save]");
  if (deleteButton) {
    const roomCode = deleteButton.dataset.deleteSave;
    const token = readSaveTokens()[roomCode];
    if (!token) return;
    if (!window.confirm(t("menu.deleteSaveTitle"))) return;
    sendMessage({ type: "deleteSave", roomCode, seatToken: token });
    return;
  }

  const joinButton = event.target.closest("[data-join-save]");
  if (joinButton) {
    const name = playerNameInput.value.trim() || t("player.default");
    const roomCode = joinButton.dataset.joinSave;
    const save = savedGames.find((item) => item.roomCode === roomCode);
    const card = readReturnCard();
    const cardState = save
      ? savedGameCardState(save, {
          hostToken: readSaveTokens()[roomCode],
          saveSeatToken: readSaveSeatTokens()[roomCode],
          returnRoomCode: card?.roomCode || null,
          returnSeatToken: card?.seatToken || null
        })
      : null;
    const saveToken = cardState?.resumeToken || "";
    localStorage.setItem(PLAYER_NAME_KEY, name);
    if (sendMessage({ type: "joinRoom", roomCode, name, saveToken })) {
      setMenuStatus(t("toast.joiningRoom"));
    }
    return;
  }

  const loadButton = event.target.closest("[data-load-save]");
  if (!loadButton || loadButton.disabled) return;
  const roomCode = loadButton.dataset.loadSave;
  const token = readSaveTokens()[roomCode];
  if (!token) return;
  sendMessage({ type: "loadSave", roomCode, seatToken: token });
  setMenuStatus(t("menu.loadSave"));
});

menuToggle.addEventListener("click", () => {
  gameMenu.classList.toggle("hidden");
  helperMenuOpen = null;
  lastHelperHtml = "";
  managerMenu.classList.add("hidden");
  warlordMenu.classList.add("hidden");
  organizerMenu.classList.add("hidden");
  const canSave =
    mode === "online" &&
    gameStarted &&
    !isSpectator &&
    localSeat === hostSlot;
  saveGameBtn.title = canSave ? t("menu.save") : t("menu.saveHostOnly");
  updateButtonDisabledState(
    saveGameBtn,
    !canSave,
    t("menu.saveHostOnly")
  );
});

saveGameBtn.addEventListener("click", () => {
  if (isButtonDisabled(saveGameBtn)) {
    showToast(saveGameBtn.dataset.reason || t("reason.unavailable"));
    return;
  }
  sendMessage({ type: "saveGame" });
  gameMenu.classList.add("hidden");
});

exitGameBtn.addEventListener("click", () => {
  const text =
    localSeat === hostSlot ? t("menu.hostExitConfirm") : t("menu.exitConfirm");
  if (!window.confirm(text)) return;
  softExitToMenu();
  gameMenu.classList.add("hidden");
});

function softExitToMenu() {
  if (mode === "online" && onlineSession && !isSpectator) {
    saveReturnCard({
      roomCode: onlineSession.roomCode,
      seatToken: onlineSession.seatToken,
      seat: localSeat,
      team: localTeam,
      mapName: onlineMapId ? mapName(onlineMapId) : onlineMapName,
      name: playerNameInput.value.trim() || t("player.default"),
      expiresAt: Date.now() + 10_000,
      graceMs: 10_000
    });
    sendMessage({ type: "leaveRoom" });
    clearOnlineSession();
  }
  onlineMatch = null;
  currentLobby = null;
  gameStarted = false;
  mode = "menu";
  showModes();
  renderCards();
}

leaveLobbyBtn.addEventListener("click", leaveOnline);



function qualityLevelLabel(level) {
  return t(`quality.${level}`);
}

function updateQualitySelects() {
  const autoLevel = resolveQualitySettings("auto", qualityDeviceInfo()).level;
  const options = QUALITY_MODES.map((mode) => {
    const label =
      mode === "auto"
        ? t("quality.autoLevel", { level: qualityLevelLabel(autoLevel) })
        : qualityLevelLabel(mode);
    return `<option value="${mode}">${escapeHtml(label)}</option>`;
  }).join("");
  qualitySelectMenu.innerHTML = options;
  qualitySelectGame.innerHTML = options;
  qualitySelectMenu.value = qualitySettings.mode;
  qualitySelectGame.value = qualitySettings.mode;
  qualitySelectMenu.title = t("quality.label");
  qualitySelectGame.title = t("quality.label");
}

function applyQualityMode(mode) {
  qualitySettings = resolveQualitySettings(mode, qualityDeviceInfo());
  try {
    localStorage.setItem(QUALITY_STORAGE_KEY, qualitySettings.mode);
  } catch {
    // ignore
  }
  renderer.applyQuality(qualitySettings);
  resize();
  updateQualitySelects();
  if (helperMenuOpen) {
    lastHelperHtml = "";
    renderHelperMenus();
  }
}

const languageOptions = LANGUAGES.map(
  (language) => `<option value="${language.id}">${language.name}</option>`
).join("");
languageSelectMenu.innerHTML = languageOptions;
languageSelectGame.innerHTML = languageOptions;
languageSelectMenu.value = getLanguage();
languageSelectGame.value = getLanguage();
languageSelectMenu.title = t("language.label");
languageSelectGame.title = t("language.label");
languageSelectMenu.addEventListener("change", () => {
  setLanguage(languageSelectMenu.value);
});
languageSelectGame.addEventListener("change", () => {
  setLanguage(languageSelectGame.value);
});
updateQualitySelects();
qualitySelectMenu.addEventListener("change", () => {
  applyQualityMode(qualitySelectMenu.value);
});
qualitySelectGame.addEventListener("change", () => {
  applyQualityMode(qualitySelectGame.value);
});
onLanguageChange(() => {
  languageSelectMenu.title = t("language.label");
  refreshLanguageUI();
});
refreshLanguageUI();

setInterval(() => {
  if (!startMenu.classList.contains("hidden")) {
    sendMessage({ type: "listSaves" });
  }
}, 5000);

showModes();

// При закрытии/сворачивании вкладки оставляем карточку возврата: сервер ждёт
// переподключения. pagehide и visibilitychange нужны для iOS Safari, где
// beforeunload может не сработать.
window.addEventListener("beforeunload", () => {
  persistOnlineReturnCard(true);
});
window.addEventListener("pagehide", () => {
  persistOnlineReturnCard(true);
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    persistOnlineReturnCard(true);
  }
});
setInterval(() => {
  persistOnlineReturnCard(false);
}, 2000);

function formatCost(cost) {
  return Object.entries(cost || {})
    .map(([key, value]) => `${value} ${shortResource(key)}`)
    .join(", ");
}

function missingResourcesReason(cost, owner = localSeat, scale = 1) {
  const resources = getResources(world, owner) || {};
  const missing = [];
  for (const [key, value] of Object.entries(cost || {})) {
    const need = Math.ceil((Number(value) || 0) * scale);
    const have = resources[key] || 0;
    if (have < need) {
      missing.push(`${need - have} ${shortResource(key)}`);
    }
  }
  return missing.length > 0
    ? t("reason.notEnoughResources", { list: missing.join(", ") })
    : "";
}

function buildLockedReason(kind, owner = localSeat) {
  const def = BUILDING_DEFS[kind];
  if (!def) return t("reason.unavailable");
  const player = playerAt(owner);
  if (def.requiresAge && (player?.age || 0) < def.requiresAge) {
    return t("reason.needAge", { age: t("age.castle") });
  }
  if (def.requiresTech && !hasTech(world, owner, def.requiresTech)) {
    return t("panel.requires", { tech: techName(def.requiresTech) });
  }
  return "";
}

function buildDisabledReason(kind, owner = localSeat) {
  const locked = buildLockedReason(kind, owner);
  if (locked) return locked;
  const cost = getBuildingCost(world, owner, kind);
  if (!canAfford(world, owner, cost)) {
    return missingResourcesReason(cost, owner);
  }
  return "";
}

function placementBlockerText(code, kind, owner = localSeat) {
  if (code === "age" || code === "tech") {
    return buildLockedReason(kind, owner);
  }
  switch (code) {
    case "outside":
      return t("reason.place.outside");
    case "spacing":
      return t("reason.place.spacing");
    case "enemyTown":
      return t("reason.place.enemyTown");
    case "towerSpacing":
      return t("reason.place.towerSpacing", {
        distance: towerSpacingRadius(world)
      });
    case "water":
      return t("reason.place.water");
    case "mineNoResource":
    case "mineWrongResource":
      return t("reason.place.mineNoResource");
    case "mineExists":
      return t("reason.place.mineExists");
    case "occupied":
      return t("reason.place.occupied");
    case "oreSpacing":
      return t("reason.place.oreSpacing");
    case "notWalkable":
      return t("reason.place.notWalkable");
    case "resource":
      return t("reason.place.resource");
    case "blocked":
      return t("reason.place.blocked");
    default:
      return t("reason.place.invalid");
  }
}

function placementDisabledReason(kind, tx, ty, owner = builderOwner()) {
  const locked = buildLockedReason(kind, owner);
  if (locked) return locked;
  const code = buildingPlacementBlocker(world, kind, tx, ty, owner);
  if (code) return placementBlockerText(code, kind, owner);
  const cost = getBuildingCost(world, owner, kind);
  if (!canAfford(world, owner, cost)) {
    return missingResourcesReason(cost, owner);
  }
  return "";
}

function trainDisabledReason(building, unitType) {
  const unitDef = UNIT_DEFS[unitType];
  if (!unitDef) return t("reason.unavailable");
  if (unitDef.requiresTech && !hasTech(world, localSeat, unitDef.requiresTech)) {
    return t("panel.requires", { tech: techName(unitDef.requiresTech) });
  }
  const population = getPopulation(world, localSeat);
  const queued = getQueuedPopulation(world, localSeat);
  const cap = getPopulationCap(world, localSeat);
  if (population + queued >= cap) {
    return t("reason.populationCap");
  }
  const queuedOfType = building
    ? building.queue.filter((item) => item.type === unitType).length
    : 0;
  if (queuedOfType >= 9) return t("reason.queueLimit");
  if (!canAfford(world, localSeat, unitDef.cost)) {
    return missingResourcesReason(unitDef.cost, localSeat);
  }
  return "";
}

function researchDisabledReason(tech, player = getLocalPlayer()) {
  const techDef = TECH_DEFS[tech];
  if (!techDef) return t("reason.unavailable");
  if (hasTech(world, localSeat, tech)) return "";
  const order = researchOrder(player, tech);
  if (order === 1) return t("reason.alreadyResearching");
  if (order > 1) return t("reason.inQueue");
  const requirementsMet = techRequirementsMet(world, localSeat, tech, true);
  if (!requirementsMet) {
    return tech === "castleAge"
      ? t("panel.ageRequirements")
      : t("panel.requires", { tech: techName(techDef.requires) });
  }
  if (!canAfford(world, localSeat, techDef.cost)) {
    return missingResourcesReason(techDef.cost, localSeat);
  }
  return "";
}

function marketConfirmReason(direction, resource, lots) {
  const amount = MARKET_LOT * lots;
  const resources = getResources(world, localSeat) || {};
  if (direction === "sell") {
    const have = resources[resource] || 0;
    if (have < amount) {
      return t("reason.notEnoughResources", {
        list: `${amount - have} ${shortResource(resource)}`
      });
    }
    return "";
  }
  const price = getMarketPrice(world, localSeat, resource);
  const cost = (price?.buy || 0) * lots;
  const gold = resources.gold || 0;
  if (gold < cost) {
    return t("reason.notEnoughGold", { amount: cost - gold });
  }
  return "";
}

function buildMineReason(node) {
  if (!node) return t("reason.unavailable");
  const owner = builderOwner();
  const locked = buildLockedReason("mine", owner);
  if (locked) return locked;
  const code = buildingPlacementBlocker(world, "mine", node.tx, node.ty, owner);
  if (code) return placementBlockerText(code, "mine", owner);
  const cost = getBuildingCost(world, owner, "mine");
  if (!canAfford(world, owner, cost)) {
    return missingResourcesReason(cost, owner);
  }
  return "";
}

function disabledAttrs(disabled, reason = "") {
  if (!disabled) return "";
  return `aria-disabled="true" data-reason="${escapeHtml(
    reason || t("reason.unavailable")
  )}"`;
}

function updateButtonDisabledState(element, disabled, reason = "") {
  const isDisabled = Boolean(disabled);
  element.classList.toggle("is-disabled", isDisabled);
  element.removeAttribute("disabled");
  element.setAttribute("aria-disabled", isDisabled ? "true" : "false");
  if (isDisabled) {
    element.dataset.reason = reason || t("reason.unavailable");
  } else {
    delete element.dataset.reason;
  }
}

function isButtonDisabled(element) {
  return Boolean(
    element &&
      (element.disabled ||
        element.classList.contains("is-disabled") ||
        element.getAttribute("aria-disabled") === "true")
  );
}

function button(
  action,
  data,
  label,
  cost,
  disabled,
  iconName = null,
  reason = ""
) {
  const attributes = [`data-action="${action}"`];
  if (data.kind) attributes.push(`data-kind="${data.kind}"`);
  if (data.unit) attributes.push(`data-unit="${data.unit}"`);
  if (data.tech) attributes.push(`data-tech="${data.tech}"`);
  if (disabled) attributes.push(disabledAttrs(true, reason));
  const costLabel = cost ? ` <small>${formatCost(cost)}</small>` : "";
  const iconMarkup = iconName ? icon(iconName) : "";
  return `<button class="cmd${disabled ? " is-disabled" : ""}" ${attributes.join(
    " "
  )}>${iconMarkup}${label}${costLabel}</button>`;
}

// Кнопка найма с прогрессом, счётчиком очереди и красным крестиком отмены.
function trainButtonHtml(unitType, unitDef, building, locked) {
  const queue = building?.queue || [];
  const items = queue.filter((item) => item.type === unitType);
  const count = items.length;
  const current = queue[0]?.type === unitType ? queue[0] : null;
  const progress =
    current && !locked
      ? Math.max(0, Math.min(1, 1 - current.remaining / unitDef.trainTime))
      : 0;
  const label = locked
    ? `${unitName(unitType)} — ${t("panel.requires", {
        tech: techName(unitDef.requiresTech)
      })}`
    : unitName(unitType);
  const iconName =
    unitType === "archer" ? "bow" : unitType === "villager" ? "villager" : "sword";
  const badge =
    count > 0
      ? `<span class="train-count" data-train-count="${unitType}">${count}</span>`
      : "";
  const progressBar =
    count > 0
      ? `<span class="train-progress"><i data-train-progress="${unitType}" style="width:${Math.round(
          progress * 100
        )}%"></i></span>`
      : "";
  const cancel =
    count > 0
      ? `<button type="button" class="train-cancel" data-cancel-unit="${unitType}" title="${t(
          "queue.cancelOne"
        )}" aria-label="${t("queue.cancelOne")}">${icon("x", 12)}</button>`
      : "";
  const disabledReason = trainDisabledReason(building, unitType);
  const disabled = Boolean(disabledReason);
  return `<span class="train-slot">
    <button class="cmd train-btn${count > 0 ? " has-queue" : ""}${
      disabled ? " is-disabled" : ""
    }" data-action="train" data-unit="${unitType}" ${disabledAttrs(
      disabled,
      disabledReason
    )}>${icon(iconName)}<span class="train-label">${label}</span><small>${formatCost(
      unitDef.cost
    )}</small>${badge}${progressBar}</button>${cancel}
  </span>`;
}

function getLocalPlayer() {
  return world.players.find((player) => player.id === localSeat) || null;
}

function marketDraftState() {
  if (!MARKET_PRICES[marketDraft.resource]) marketDraft.resource = "food";
  if (marketDraft.direction !== "buy" && marketDraft.direction !== "sell") {
    marketDraft.direction = "sell";
  }
  const lots = Math.floor(Number(marketDraft.lots) || 1);
  marketDraft.lots = Math.max(1, Math.min(MARKET_MAX_LOTS, lots));
  return marketDraft;
}

function isBuildLocked(kind, owner = localSeat) {
  const def = BUILDING_DEFS[kind];
  const player = playerAt(owner);
  if (def?.requiresAge && (player?.age || 0) < def.requiresAge) return true;
  return Boolean(def?.requiresTech && !hasTech(world, owner, def.requiresTech));
}

function panelKey() {
  const building = getSelectedBuilding();
  const selectedEnemy = getSelectedEnemyUnit();
  const buildingResource = buildingResourceInfo(building);
  const localPlayer = getLocalPlayer();
  const market =
    building?.kind === "market"
      ? {
          resources: getResources(world, localSeat),
          market: localPlayer?.market || null,
          draft: `${marketDraft.resource}:${marketDraft.direction}:${marketDraft.lots}`
        }
      : null;
  const selectedSorted = [...selected].sort((first, second) => first - second);
  return JSON.stringify({
    units: selectedSorted,
    manual: selectedSorted
      .map((id) => (world.units.find((unit) => unit.id === id)?.manual ? 1 : 0))
      .join(""),
    defend: selectedSorted
      .map((id) => (world.units.find((unit) => unit.id === id)?.defendOrder ? 1 : 0))
      .join(""),
    building: selectedBuildingId,
    enemyUnit: selectedEnemy
      ? `${selectedEnemy.id}:${Math.ceil(selectedEnemy.hp)}:${selectedEnemy.maxHp}:${selectedEnemy.owner}`
      : null,
    buildingResource: buildingResource
      ? `${buildingResource.resource}:${buildingResource.boosted}`
      : null,
    buildingWorkers:
      building && (building.kind === "mine" || building.kind === "farm")
        ? buildingWorkerCount(building)
        : null,
    complete: building ? isBuildingComplete(building) : null,
    queue: building ? building.queue.map((item) => item.type).join(",") : "",
    rally: building?.rally ? `${building.rally.x}:${building.rally.y}` : null,
    placement: placement?.kind || null,
    defendTargeting,
    resource: selectedResourceId,
    tile: selectedTile ? `${selectedTile.x}:${selectedTile.y}` : null,
    techs: getPlayerTechs(world, localSeat),
    research: getLocalPlayer()?.research?.tech || null,
    researchQueue: (getLocalPlayer()?.researchQueue || []).join(","),
    market
  });
}

function researchOrder(player, tech) {
  if (!player) return 0;
  if (player.research?.tech === tech) return 1;
  const queue = Array.isArray(player.researchQueue) ? player.researchQueue : [];
  const index = queue.indexOf(tech);
  return index >= 0 ? index + 2 : 0;
}

function researchBonusText(tech) {
  return t(`tech.${tech}.desc`);
}

function researchButton(tech, techDef, label, disabled, order, reason = "") {
  const parts = [];
  if (order > 0) {
    parts.push(`<span class="tech-order">${order}</span>`);
  }
  parts.push(`<span class="tech-name">${label}</span>`);
  parts.push(`<small class="tech-cost">${formatCost(techDef.cost)}</small>`);
  parts.push(
    `<small class="tech-desc">${escapeHtml(researchBonusText(tech))}</small>`
  );
  const cancel =
    order > 0
      ? `<button type="button" class="train-cancel tech-cancel" data-cancel-research="${tech}" title="${t(
          "panel.cancelResearch"
        )}" aria-label="${t("panel.cancelResearch")}">${icon("x", 12)}</button>`
      : "";
  return `<span class="research-slot">
    <button class="cmd tech-btn${
      order > 0 ? " is-queued" : ""
    }${disabled ? " is-disabled" : ""}" data-action="research" data-tech="${tech}" ${disabledAttrs(
      disabled,
      reason
    )}>${parts.join("")}</button>${cancel}
  </span>`;
}

// Бонусы уже изученных технологий для меню здания (после первой изученной).
function researchedTechBonusesHtml(buildingKind) {
  const player = getLocalPlayer();
  if (!player) return "";
  const learned = Object.entries(TECH_DEFS).filter(
    ([tech, def]) =>
      def.building === buildingKind && Boolean(player.techs?.[tech])
  );
  if (learned.length === 0) return "";
  const lines = learned
    .map(([tech]) => `${techName(tech)}: ${t(`tech.${tech}.desc`)}`)
    .join(" · ");
  return `<div class="panel-note tech-bonuses" data-tech-bonuses>${t(
    "panel.techBonuses"
  )} ${escapeHtml(lines)}</div>`;
}

function researchSectionHtml(buildingKind) {
  const player = getLocalPlayer();
  if (!player) return "";
  const buttons = [];

  for (const [tech, techDef] of Object.entries(TECH_DEFS)) {
    if (techDef.building !== buildingKind) continue;
    if (hasTech(world, localSeat, tech)) continue;
    const requirementsMet = techRequirementsMet(world, localSeat, tech, true);
    const label = !requirementsMet
      ? t("panel.locked", { name: techName(tech) })
      : techName(tech);
    const order = researchOrder(player, tech);
    const reason = researchDisabledReason(tech, player);
    buttons.push(
      researchButton(tech, techDef, label, Boolean(reason), order, reason)
    );
  }

  let html = "";
  if (buttons.length > 0) {
    html += `<div class="panel-buttons">${buttons.join("")}</div>`;
  }
  if (player.research && TECH_DEFS[player.research.tech]?.building === buildingKind) {
    html += `<div class="panel-note" data-research>${t("panel.researching", {
      tech: techName(player.research.tech),
      seconds: Math.ceil((player.research.remaining * TICK_MS) / 1000)
    })}</div>`;
  }
  if (buildingKind === "lumberCamp" || buildingKind === "mill") {
    html += researchedTechBonusesHtml(buildingKind);
  }
  return html;
}

function renderCommandPanel() {
  const units = getSelectedUnits();
  const building = getSelectedBuilding();
  const enemyUnit = getSelectedEnemyUnit();
  let html = "";

  if (isSpectator) {
    html = `
      ${panelBackButton()}
      <div class="panel-title">${t("panel.spectatorTitle")}</div>
      <div class="panel-note">${t("panel.spectatorNote")}</div>
    `;
    commandPanel.innerHTML = html;
    commandPanel.classList.remove("hidden");
    lastPanelKey = panelKey();
    return;
  }

  if (placement) {
    const def = BUILDING_DEFS[placement.kind];
    const placementNote =
      placement.kind === "mine"
        ? t("panel.placementMine")
        : placement.kind === "farm"
          ? t("panel.placementFarm")
          : "";
    html = `
      <div class="panel-title">${icon(placement.kind === "farm" ? "food" : "hammer")} ${buildingName(placement.kind)}</div>
      ${placementNote ? `<div class="panel-note">${placementNote}</div>` : ""}
      <div class="panel-note">${t("panel.placementHint")}</div>
      <div class="panel-buttons"><button class="cmd cmd-cancel" data-action="cancel">${icon("x")} ${t("panel.cancel")}</button></div>
    `;
  } else if (enemyUnit) {
    const stats = enemyUnitInfo(world, enemyUnit);
    const owner = playerAt(enemyUnit.owner);
    const ownerColorLabel = owner ? colorName(owner.color) : "";
    const enemyIcon =
      enemyUnit.type === "archer" || enemyUnit.type === "horseArcher"
        ? "bow"
        : enemyUnit.type === "villager"
          ? "villager"
          : "sword";
    html += `<div class="panel-title">${icon(enemyIcon)} ${unitName(
      enemyUnit.type
    )}</div>`;
    html += `<div class="panel-note">${t("panel.enemyUnit")}</div>`;
    html += `<div class="panel-note"><span class="helper-target-dot" style="display:inline-block;vertical-align:-1px;margin-right:5px;background:${playerColorValue(
      owner?.color
    )}"></span>${t("panel.enemyOwner", {
      name: playerLabel(owner, enemyUnit.owner),
      color: ownerColorLabel
    })}</div>`;
    html += `<div class="panel-note" data-hp>${t("panel.health", {
      hp: stats.hp,
      maxHp: stats.maxHp
    })}</div>`;
    html += `<div class="panel-note">${t("panel.combatStats", {
      attack: stats.attack,
      armor: stats.armor
    })}</div>`;
    html += `<div class="panel-note">${t("panel.rangeCooldown", {
      range: stats.range,
      seconds: stats.cooldownSeconds.toFixed(1)
    })}</div>`;
  } else if (selectedResourceId) {
    const node = world.resourceNodes.find((item) => item.id === selectedResourceId);
    if (!node) {
      commandPanel.classList.add("hidden");
      lastPanelKey = panelKey();
      return;
    }

    html += `<div class="panel-title">${resourceTitle(node)}</div>`;
    html += `<div class="panel-note" data-resource-amount>${t("panel.amount", {
      amount: resourceAmount(node)
    })}</div>`;

    if (node.tier === "rich") {
      html += `<div class="panel-note">${
        node.depleted ? t("panel.richDepleted") : t("panel.rich")
      }</div>`;
    } else if (node.tier === "fish") {
      html += `<div class="panel-note">${t("panel.fish")}</div>`;
    } else if (node.source === "mine") {
      html += `<div class="panel-note">${
        node.depleted ? t("panel.mineDepleted") : t("panel.mineBoosted")
      }</div>`;
    } else if (node.tier === "farm") {
      html += `<div class="panel-note">${t("panel.farm")}</div>`;
    } else if (node.type === "food") {
      html += `<div class="panel-note">${t("panel.berries")}</div>`;
    } else {
      html += `<div class="panel-note">${t("panel.normal")}</div>`;
    }

    if (
      node.source === "map" &&
      ["gold", "iron", "stone"].includes(node.type) &&
      node.amount > 0
    ) {
      const owner = builderOwner();
      const locked = isBuildLocked("mine", owner);
      const cost = getBuildingCost(world, owner, "mine");
      const reason = buildMineReason(node);
      const disabled = Boolean(reason);
      const label = locked
        ? t("panel.locked", { name: t("panel.buildMine") })
        : t("panel.buildMine");
      html += `<div class="panel-buttons"><button class="cmd${
        disabled ? " is-disabled" : ""
      }" data-action="build-mine" ${disabledAttrs(
        disabled,
        reason
      )}>${icon("iron")} ${label} <small>${formatCost(
        cost
      )}</small></button></div>`;
    }
  } else if (selectedTile) {
    html += `<div class="panel-title">${t("panel.buildTitle", {
      x: selectedTile.x,
      y: selectedTile.y
    })}</div>`;
    html += `<div class="panel-note">${t("panel.buildHint")}</div>`;
    html += `<div class="panel-note">${t("panel.spacingHint")}</div>`;
    html += `<div class="panel-buttons">`;

    for (const kind of BUILD_ORDER) {
      const owner = builderOwner();
      const locked = isBuildLocked(kind, owner);
      const reason = buildDisabledReason(kind, owner);
      html += button(
        "build",
        { kind },
        locked
          ? t("panel.locked", { name: buildingName(kind) })
          : buildingName(kind),
        getBuildingCost(world, owner, kind),
        Boolean(reason),
        kind === "farm" ? "food" : kind === "mine" ? "iron" : "hammer",
        reason
      );
    }

    html += `</div>`;
  } else if (building) {
    const def = BUILDING_DEFS[building.kind];
    const complete = isBuildingComplete(building);
    const canRally = buildingCanRally(building);
    const percent = Math.floor((building.progress / BUILD_PROGRESS_MAX) * 100);
    const player = getLocalPlayer();

    html += `<div class="panel-title">${icon(
      building.kind === "town" ? "castle" : building.kind === "barracks" ? "sword" : "hammer"
    )} ${buildingName(building.kind)} <span class="panel-hp" data-hp>${Math.max(
      0,
      Math.ceil(building.hp)
    )}/${building.maxHp}</span></div>`;
    if (building.kind === "house") {
      html += `<div class="panel-note" data-house-cap>${t("panel.houseCap", {
        n: BUILDING_DEFS.house.pop
      })}</div>`;
    }
    if (building.kind === "tower") {
      const towerDef = BUILDING_DEFS.tower;
      html += `<div class="panel-note" data-tower-info>${t("panel.towerInfo", {
        attack: towerDef.attack,
        distance: towerSpacingRadius(world)
      })}</div>`;
    }

    const buildingResource = buildingResourceInfo(building);
    if (buildingResource) {
      html += `<div class="panel-note" data-building-resource>${t("panel.buildingResource", {
        resource: resourceName(buildingResource.resource),
        amount: buildingResource.amount
      })}</div>`;
    }
    if (building.kind === "mine" || building.kind === "farm") {
      const workers = buildingWorkerCount(building);
      const info = buildingResourceInfo(building);
      const workersText =
        building.kind === "mine"
          ? t("panel.mineInfo", {
              resource: resourceName(info?.resource || "iron"),
              n: workers
            })
          : t("panel.farmWorkers", { n: workers });
      html += `<div class="panel-note" data-building-workers>${workersText}</div>`;
    }

    const own = building.owner === localSeat;
    const ally = !own && building.team === localTeam;
    const enemy = building.team !== localTeam;
    const ownerPlayer = playerAt(building.owner);

    if (enemy) {
      html += `<div class="panel-note">${t("panel.foreign")}</div>`;
    } else if (ally) {
      html += `<div class="panel-note">${t("panel.allyBuilding", {
        name: playerLabel(ownerPlayer, building.owner)
      })}</div>`;
      html += `<div class="panel-note">${t("panel.transferHint")}</div>`;
      html += `<div class="transfer-grid">`;
      for (const key of RESOURCE_KEYS) {
        html += `<label>${resourceName(key)}<input type="number" min="0" step="1" value="0" data-transfer-resource="${key}" max="${
          getResources(world, localSeat)?.[key] || 0
        }"></label>`;
      }
      html += `</div>`;
      html += `<div class="panel-buttons"><button class="cmd" data-action="transfer" data-target="${building.owner}">${icon(
        "transfer"
      )} ${t("panel.sendResources")}</button></div>`;
    } else if (!complete) {
      html += `<div class="panel-note">${
        canRally ? t("panel.underConstruction") : t("panel.underConstructionPlain")
      }</div>`;
    } else {
      if (canRally) {
        html += `<div class="panel-note">${
          building.rally
            ? t("panel.rally", { x: building.rally.x, y: building.rally.y })
            : t("panel.rallyHint")
        }</div>`;
      }
      if (building.hp < building.maxHp) {
        html += `<div class="panel-note">${t("panel.damaged")}</div>`;
      }
    }

    if (enemy || ally) {
      // у чужого и союзного здания нет меню обучения
    } else if (!complete) {
      html += `<div class="panel-note" data-progress>${t("panel.buildingProgress", {
        percent
      })}</div>`;
      if (building.queue.length > 0) {
        html += `<div class="panel-note">${t("panel.queueAfter")}</div>`;
      }
    } else if (def.trains?.length) {
      html += `<div class="panel-buttons">`;
      for (const unitType of def.trains) {
        const unitDef = UNIT_DEFS[unitType];
        const locked = Boolean(
          unitDef.requiresTech && !hasTech(world, localSeat, unitDef.requiresTech)
        );
        html += trainButtonHtml(unitType, unitDef, building, locked);
      }
      html += `</div>`;
      if (building.kind === "stable" && own) {
        html += researchSectionHtml("stable");
      }
    } else if (building.kind === "market") {
      if (own) {
        const draft = marketDraftState();
        const resources = getResources(world, localSeat) || {};
        const price = getMarketPrice(world, localSeat, draft.resource) || {
          sell: 0,
          buy: 0
        };
        const amount = MARKET_LOT * draft.lots;
        const gold =
          (draft.direction === "sell" ? price.sell : price.buy) * draft.lots;
        const tabs = Object.keys(MARKET_PRICES)
          .map((resource) => {
            const tabPrice = getMarketPrice(world, localSeat, resource) || {
              sell: 0,
              buy: 0
            };
            return `<button type="button" class="cmd market-tab ${
              draft.resource === resource ? "is-active" : ""
            }" data-market-resource="${resource}">${icon(
              resource,
              14
            )} ${resourceName(resource)} <small>${tabPrice.sell}/${tabPrice.buy}</small></button>`;
          })
          .join("");
        const tradeReason = marketConfirmReason(
          draft.direction,
          draft.resource,
          draft.lots
        );
        const canTrade = !tradeReason;
        const minusReason =
          draft.lots <= 1 ? t("reason.marketMin") : "";
        const plusReason =
          draft.lots >= MARKET_MAX_LOTS ? t("reason.marketMax") : "";
        html += `<div class="market-tabs">${tabs}</div>`;
        html += `<div class="market-deal">`;
        html += `<div class="market-directions">
          <button type="button" class="cmd ${
            draft.direction === "sell" ? "is-active" : ""
          }" data-market-direction="sell">${t("market.directionSell")}</button>
          <button type="button" class="cmd ${
            draft.direction === "buy" ? "is-active" : ""
          }" data-market-direction="buy">${t("market.directionBuy")}</button>
        </div>`;
        html += `<div class="market-price" data-market-price>${t(
          "market.priceInfo",
          { sell: price.sell, buy: price.buy, lot: MARKET_LOT }
        )}</div>`;
        html += `<div class="market-qty-row">
          <button type="button" class="cmd market-step${
            minusReason ? " is-disabled" : ""
          }" data-market-lots-delta="-1" ${disabledAttrs(
            Boolean(minusReason),
            minusReason
          )} aria-label="${t("helper.organizerLess")}">−</button>
          <span class="market-qty-value"><b data-market-lots>${
            draft.lots
          }</b> × ${MARKET_LOT} = ${amount} ${resourceName(draft.resource)}</span>
          <button type="button" class="cmd market-step${
            plusReason ? " is-disabled" : ""
          }" data-market-lots-delta="1" ${disabledAttrs(
            Boolean(plusReason),
            plusReason
          )} aria-label="${t("helper.organizerMore")}">+</button>
        </div>`;
        html += `<div class="panel-note" data-market-info>${t(
          draft.direction === "sell" ? "market.sellInfo" : "market.buyInfo",
          {
            amount,
            resource: resourceName(draft.resource),
            gold
          }
        )}</div>`;
        html += `<div class="panel-buttons"><button class="cmd market-confirm${
          canTrade ? "" : " is-disabled"
        }" data-action="trade" data-trade-resource="${
          draft.resource
        }" data-trade-direction="${draft.direction}" data-trade-lots="${
          draft.lots
        }" ${disabledAttrs(!canTrade, tradeReason)}>${icon("gold")} ${t(
          "market.confirm"
        )}</button></div>`;
        html += `</div>`;
      }
    } else if (building.kind === "lumberCamp" || building.kind === "mill") {
      if (own) html += researchSectionHtml(building.kind);
      else html += `<div class="panel-note">${t("panel.buildingReady")}</div>`;
    } else if (building.kind === "mine") {
      html += `<div class="panel-note">${
        buildingResource && !buildingResource.boosted
          ? t("panel.mineDepleted")
          : t("panel.mineBoosted")
      }</div>`;
    } else if (building.kind === "farm") {
      html += `<div class="panel-note">${t("panel.farm")}</div>`;
      if (own) html += researchedTechBonusesHtml("mill");
    } else {
      html += `<div class="panel-note">${
        building.kind === "warehouse" ? t("panel.warehouse") : t("panel.buildingReady")
      }</div>`;
    }

    if (complete && own && building.kind === "town") {
      html += `<div class="panel-note">${t("panel.age", {
        age: t((player?.age || 0) >= 1 ? "age.castle" : "age.early")
      })}</div>`;
      html += researchSectionHtml("town");
    }
  } else if (units.length > 0) {
    const villagers = units.filter((unit) => unit.type === "villager");
    const carrying = villagers.find((unit) => unit.carry > 0);

    const totalHp = units.reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
    const totalMaxHp = units.reduce((sum, unit) => sum + unit.maxHp, 0);

    if (villagers.length > 0) {
      html += `<div class="panel-title">${icon("villager")} ${t("panel.villagers", {
        n: villagers.length
      })}</div>`;
      html += `<div class="panel-note" data-hp>${t("panel.health", {
        hp: Math.ceil(totalHp),
        maxHp: totalMaxHp
      })}</div>`;
      html += `<div class="panel-note">${t("panel.combatStats", {
        attack: UNIT_DEFS.villager.attack,
        armor: UNIT_DEFS.villager.armor
      })}</div>`;
      if (carrying) {
        html += `<div class="panel-note">${t("panel.carrying", {
          amount: carrying.carry,
          resource: resourceName(carrying.carryType)
        })}</div>`;
      }
      html += `<div class="panel-note">${t("panel.spacingHint")}</div>`;
      if (buildMenuOpen) {
        html += `<div class="panel-buttons">`;
        for (const kind of BUILD_ORDER) {
          const owner = builderOwner();
          const locked = isBuildLocked(kind, owner);
          const reason = buildDisabledReason(kind, owner);
          html += button(
            "build",
            { kind },
            locked
              ? t("panel.locked", { name: buildingName(kind) })
              : buildingName(kind),
            getBuildingCost(world, owner, kind),
            Boolean(reason),
            kind === "farm" ? "food" : kind === "mine" ? "iron" : "hammer",
            reason
          );
        }
        html += `</div>`;
      }
      html += `<div class="panel-buttons"><button class="cmd" data-action="toggle-build">${icon(
        "hammer"
      )}${t(buildMenuOpen ? "panel.hideBuildMenu" : "panel.buildMenu")}</button></div>`;
    } else {
      const counts = new Map();
      for (const unit of units) {
        counts.set(unit.type, (counts.get(unit.type) || 0) + 1);
      }
      html += `<div class="panel-title">${t("panel.selected", { n: units.length })}</div>`;
      html += `<div class="panel-note" data-hp>${t("panel.health", {
        hp: Math.ceil(totalHp),
        maxHp: totalMaxHp
      })}</div>`;
      html += `<div class="panel-note">${[...counts.entries()]
        .map(([type, count]) => {
          const def = UNIT_DEFS[type] || { attack: 0, armor: 0 };
          return `${unitName(type)} ×${count} · ${t("panel.combatStats", {
            attack: def.attack,
            armor: def.armor
          })}`;
        })
        .join(" · ")}</div>`;
    }
    if (units.some((unit) => UNIT_DEFS[unit.type]?.military)) {
      html += `<div class="panel-note">${t(
        defendTargeting ? "panel.defendPick" : "panel.militaryHint"
      )}</div>`;
    }
  } else {
    commandPanel.classList.add("hidden");
    lastPanelKey = panelKey();
    return;
  }

  const selectedBuilding = getSelectedBuilding();
  const selectedCommandableUnits = getSelectedUnits().filter((unit) =>
    canCommandUnit(world, localSeat, unit)
  );
  const ownSelectedUnits = selectedCommandableUnits.filter(
    (unit) => unit.owner === localSeat
  );
  const canDefendSelected = selectedCommandableUnits.some(
    (unit) => UNIT_DEFS[unit.type]?.military
  );
  if (!isSpectator && (ownSelectedUnits.length > 0 || canDefendSelected)) {
    html += `<div class="panel-buttons">`;
    if (ownSelectedUnits.length > 0) {
      const allManual = ownSelectedUnits.every((unit) => unit.manual);
      html += `<button class="cmd ${
        allManual ? "is-active" : ""
      }" data-action="toggle-manual" title="${t(
        allManual ? "panel.manualOn" : "panel.manualOff"
      )}" aria-label="${t(
        allManual ? "panel.manualOn" : "panel.manualOff"
      )}">${icon(allManual ? "manual" : "auto")} ${t(
        allManual ? "panel.manualShortOn" : "panel.manualShortOff"
      )}</button>`;
    }
    if (canDefendSelected) {
      const ownMilitarySelected = ownSelectedUnits.filter(
        (unit) => UNIT_DEFS[unit.type]?.military
      );
      const allDefending =
        ownMilitarySelected.length > 0 &&
        ownMilitarySelected.every((unit) => Boolean(unit.defendOrder));
      html += `<button class="cmd ${
        defendTargeting || allDefending ? "is-active" : ""
      }" data-action="defend">${icon("shield")} ${t("panel.defend")}</button>`;
    }
    html += `</div>`;
  }
  if (
    !isSpectator &&
    ((selectedBuilding && selectedBuilding.owner === localSeat) ||
      ownSelectedUnits.length > 0)
  ) {
    html += deleteSelectionButton();
  }

  html = `${panelBackButton()}${html}`;
  commandPanel.innerHTML = html;
  commandPanel.classList.remove("hidden");
  lastPanelKey = panelKey();
}

function refreshCommandPanel() {
  if (commandPanel.classList.contains("hidden")) return;

  const building = getSelectedBuilding();
  const units = getSelectedUnits();
  const enemyUnit = getSelectedEnemyUnit();
  const hpElement = commandPanel.querySelector("[data-hp]");

  if (building && hpElement) {
    hpElement.textContent = `${Math.max(0, Math.ceil(building.hp))}/${building.maxHp}`;
  } else if (enemyUnit && hpElement) {
    const info = enemyUnitInfo(world, enemyUnit);
    hpElement.textContent = t("panel.health", {
      hp: info.hp,
      maxHp: info.maxHp
    });
  } else if (units.length > 0 && hpElement) {
    const totalHp = units.reduce((sum, unit) => sum + Math.max(0, unit.hp), 0);
    const totalMaxHp = units.reduce((sum, unit) => sum + unit.maxHp, 0);
    hpElement.textContent = t("panel.health", {
      hp: Math.ceil(totalHp),
      maxHp: totalMaxHp
    });
  }

  if (building) {
    const buildingResource = buildingResourceInfo(building);
    const resourceElement = commandPanel.querySelector("[data-building-resource]");
    if (buildingResource && resourceElement) {
      resourceElement.textContent = t("panel.buildingResource", {
        resource: resourceName(buildingResource.resource),
        amount: buildingResource.amount
      });
    }
    const workersElement = commandPanel.querySelector("[data-building-workers]");
    if (workersElement && (building.kind === "mine" || building.kind === "farm")) {
      const workers = buildingWorkerCount(building);
      workersElement.textContent =
        building.kind === "mine"
          ? t("panel.mineInfo", {
              resource: resourceName(buildingResource?.resource || "iron"),
              n: workers
            })
          : t("panel.farmWorkers", { n: workers });
    }
  }

  if (selectedResourceId) {
    const node = world.resourceNodes.find((item) => item.id === selectedResourceId);
    const amountElement = commandPanel.querySelector("[data-resource-amount]");
    if (node && amountElement) {
      amountElement.textContent = t("panel.amount", { amount: resourceAmount(node) });
    }
  }

  if (building && !isBuildingComplete(building)) {
    const progress = commandPanel.querySelector("[data-progress]");
    if (progress) {
      progress.textContent = t("panel.buildingProgress", {
        percent: Math.floor((building.progress / BUILD_PROGRESS_MAX) * 100)
      });
    }
  }

  const buildOwner = builderOwner();
  for (const element of commandPanel.querySelectorAll("button[data-kind]")) {
    const kind = element.dataset.kind;
    const reason = buildDisabledReason(kind, buildOwner);
    updateButtonDisabledState(element, Boolean(reason), reason);
  }

  for (const element of commandPanel.querySelectorAll("button[data-unit]")) {
    const reason = trainDisabledReason(building, element.dataset.unit);
    updateButtonDisabledState(element, Boolean(reason), reason);
  }

  const player = getLocalPlayer();
  for (const element of commandPanel.querySelectorAll("button[data-tech]")) {
    const tech = element.dataset.tech;
    const reason = researchDisabledReason(tech, player);
    updateButtonDisabledState(element, Boolean(reason), reason);
  }

  const marketConfirm = commandPanel.querySelector('button[data-action="trade"]');
  if (marketConfirm) {
    const reason = marketConfirmReason(
      marketConfirm.dataset.tradeDirection,
      marketConfirm.dataset.tradeResource,
      Number(marketConfirm.dataset.tradeLots) || 1
    );
    updateButtonDisabledState(marketConfirm, Boolean(reason), reason);
  }
  const draftNow = marketDraftState();
  for (const element of commandPanel.querySelectorAll(
    "button[data-market-lots-delta]"
  )) {
    const delta = Number(element.dataset.marketLotsDelta) || 0;
    const disabled =
      (delta < 0 && draftNow.lots <= 1) ||
      (delta > 0 && draftNow.lots >= MARKET_MAX_LOTS);
    updateButtonDisabledState(
      element,
      disabled,
      delta < 0 ? t("reason.marketMin") : t("reason.marketMax")
    );
  }
  const buildMine = commandPanel.querySelector(
    'button[data-action="build-mine"]'
  );
  if (buildMine) {
    const node = world.resourceNodes.find((item) => item.id === selectedResourceId);
    const reason = buildMineReason(node);
    updateButtonDisabledState(buildMine, Boolean(reason), reason);
  }

  if (player?.research) {
    const researchElement = commandPanel.querySelector("[data-research]");
    if (researchElement) {
      researchElement.textContent = t("panel.researching", {
        tech: techName(player.research.tech),
        seconds: Math.ceil((player.research.remaining * TICK_MS) / 1000)
      });
    }
  }

  if (building?.queue?.length) {
    const current = building.queue[0];
    const currentType = current?.type;
    for (const element of commandPanel.querySelectorAll("[data-train-count]")) {
      const type = element.dataset.trainCount;
      const items = building.queue.filter((item) => item.type === type);
      element.textContent = String(items.length);
    }
    for (const element of commandPanel.querySelectorAll("[data-train-progress]")) {
      const type = element.dataset.trainProgress;
      const unitDef = UNIT_DEFS[type];
      const progress =
        currentType === type && unitDef
          ? Math.max(0, Math.min(1, 1 - current.remaining / unitDef.trainTime))
          : 0;
      element.style.width = `${Math.round(progress * 100)}%`;
    }
  }
}

function syncCommandPanel() {
  lastPanelKey = null;
  renderCommandPanel();
}

commandPanel.addEventListener("click", (event) => {
  if (isSpectator) return;
  const target = event.target.closest(
    "button[data-action], button[data-cancel-unit], button[data-cancel-research], button[data-market-resource], button[data-market-direction], button[data-market-lots-delta]"
  );
  if (!target) return;

  if (target.dataset.cancelResearch) {
    const tech = target.dataset.cancelResearch;
    if (mode === "online") {
      if (!sendOnlineCommand({ action: "cancelResearch", tech })) {
        showToast(t("toast.noConnection"));
        return;
      }
      if (cancelResearch(world, localSeat, tech)) {
        rememberOptimistic(lastOnlineCommandSeq, {
          kind: "cancelResearch",
          tech
        });
        syncCommandPanel();
      }
    } else if (cancelResearch(world, localSeat, tech)) {
      syncCommandPanel();
    }
    lastHelperHtml = "";
    if (helperMenuOpen) renderHelperMenus();
    return;
  }

  if (isButtonDisabled(target)) {
    showToast(target.dataset.reason || t("reason.unavailable"));
    return;
  }

  if (target.dataset.marketResource) {
    marketDraftState().resource = target.dataset.marketResource;
    syncCommandPanel();
    return;
  }
  if (target.dataset.marketDirection) {
    const direction = target.dataset.marketDirection;
    if (direction === "buy" || direction === "sell") {
      marketDraftState().direction = direction;
      syncCommandPanel();
    }
    return;
  }
  if (target.dataset.marketLotsDelta) {
    const draft = marketDraftState();
    const delta = Number(target.dataset.marketLotsDelta) || 0;
    draft.lots = Math.max(1, Math.min(MARKET_MAX_LOTS, draft.lots + delta));
    syncCommandPanel();
    return;
  }

  if (target.dataset.cancelUnit) {
    if (!selectedBuildingId) return;
    const unitType = target.dataset.cancelUnit;
    const buildingId = selectedBuildingId;
    if (mode === "online") {
      if (
        !sendOnlineCommand({
          action: "cancelTrain",
          buildingId,
          unitType
        })
      ) {
        showToast(t("toast.noConnection"));
        return;
      }
      if (cancelQueueUnit(world, buildingId, unitType)) {
        rememberOptimistic(lastOnlineCommandSeq, {
          kind: "cancelTrain",
          buildingId,
          unitType
        });
        syncCommandPanel();
      }
    } else if (cancelQueueUnit(world, buildingId, unitType)) {
      syncCommandPanel();
    }
    return;
  }

  const action = target.dataset.action;

  if (action === "deselect") {
    clearSelection();
    return;
  }

  if (action === "toggle-build") {
    buildMenuOpen = !buildMenuOpen;
    syncCommandPanel();
    return;
  }

  if (action === "defend") {
    const military = getSelectedUnits().filter(
      (unit) =>
        canCommandUnit(world, localSeat, unit) && UNIT_DEFS[unit.type]?.military
    );
    if (military.length === 0) return;
    defendTargeting = !defendTargeting;
    syncCommandPanel();
    return;
  }

  if (action === "build-mine") {
    const node = world.resourceNodes.find((item) => item.id === selectedResourceId);
    if (!node || node.source !== "map") return;
    if (!["gold", "iron", "stone"].includes(node.type)) return;
    const reason = buildMineReason(node);
    if (reason) {
      showToast(reason);
      return;
    }
    if (!placeAtTile("mine", node.tx, node.ty)) {
      showToast(t("reason.place.blocked"));
      return;
    }
    selectedResourceId = null;
    syncCommandPanel();
    return;
  }

  if (action === "toggle-manual") {
    const units = getSelectedUnits().filter((unit) => unit.owner === localSeat);
    if (units.length === 0) return;
    const next = !units.every((unit) => unit.manual);
    const ids = units.map((unit) => unit.id);
    if (mode === "online") {
      sendOnlineCommand({ action: "manual", unitIds: ids, manual: next });
    } else {
      applyManualControl(world, localSeat, ids, next);
    }
    lastPanelKey = null;
    syncCommandPanel();
    lastHelperHtml = "";
    if (helperMenuOpen) renderHelperMenus();
    return;
  }

  if (action === "delete-selection") {
    const building = getSelectedBuilding();
    if (building && building.owner === localSeat) {
      if (!window.confirm(t("panel.deleteBuildingConfirm", { name: buildingName(building.kind) }))) {
        return;
      }
      if (mode === "online") {
        sendOnlineCommand({
          action: "demolish",
          targetKind: "building",
          buildingId: building.id
        });
      } else if (removeOwnBuilding(world, localSeat, building.id)) {
        selectedBuildingId = null;
        rallyClickPending = false;
        syncCommandPanel();
      }
      return;
    }

    const units = getSelectedUnits().filter((unit) => unit.owner === localSeat);
    if (units.length === 0) return;
    if (!window.confirm(t("panel.deleteUnitsConfirm", { n: units.length }))) return;
    const ids = units.map((unit) => unit.id);
    if (mode === "online") {
      sendOnlineCommand({ action: "demolish", targetKind: "unit", unitIds: ids });
    } else {
      for (const id of ids) removeOwnUnit(world, localSeat, id);
      for (const id of ids) selected.delete(id);
      syncCommandPanel();
    }
    return;
  }

  if (action === "cancel") {
    cancelPlacement();
    return;
  }

  if (action === "build") {
    const kind = target.dataset.kind;
    const owner = builderOwner();
    const lockedReason = buildLockedReason(kind, owner);
    if (lockedReason) {
      showToast(lockedReason);
      return;
    }
    const cost = getBuildingCost(world, owner, kind);
    if (!canAfford(world, owner, cost)) {
      showToast(missingResourcesReason(cost, owner));
      return;
    }

    if (selectedTile) {
      const blocker = buildingPlacementBlocker(
        world,
        kind,
        selectedTile.x,
        selectedTile.y,
        owner
      );
      if (blocker) {
        showToast(placementBlockerText(blocker, kind, owner));
        return;
      }
      placeAtTile(kind, selectedTile.x, selectedTile.y);
      selectedTile = null;
      syncCommandPanel();
      return;
    }

    placement = { kind };
    syncCommandPanel();
    return;
  }

  if (action === "transfer") {
    const toSeat = Number(target.dataset.target);
    const amounts = {};
    for (const input of commandPanel.querySelectorAll("[data-transfer-resource]")) {
      amounts[input.dataset.transferResource] = Math.max(0, Number(input.value) || 0);
    }
    if (!Number.isInteger(toSeat)) return;
    if (!sendOnlineCommand({ action: "transfer", toSeat, amounts })) {
      showToast(t("toast.noConnection"));
    }
    return;
  }

  if (action === "trade" && selectedBuildingId) {
    const draft = marketDraftState();
    const resource = target.dataset.tradeResource || draft.resource;
    const direction = target.dataset.tradeDirection || draft.direction;
    const lots = Math.max(
      1,
      Math.min(
        MARKET_MAX_LOTS,
        Math.floor(Number(target.dataset.tradeLots || draft.lots) || 1)
      )
    );
    if (mode === "online") {
      if (
        !sendOnlineCommand({
          action: "trade",
          marketId: selectedBuildingId,
          resource,
          direction,
          lots
        })
      ) {
        showToast(t("toast.noConnection"));
      }
      return;
    }
    const result = tradeAtMarket(
      world,
      localSeat,
      selectedBuildingId,
      resource,
      direction,
      lots
    );
    if (result) showToast(t("market.traded"));
    syncCommandPanel();
    return;
  }

  if (action === "research") {
    const tech = target.dataset.tech;
    if (!techRequirementsMet(world, localSeat, tech, true)) {
      showToast(
        tech === "castleAge"
          ? t("panel.ageRequirements")
          : t("panel.requires", {
              tech: techName(TECH_DEFS[tech]?.requires)
            })
      );
      return;
    }
    if (!canAfford(world, localSeat, TECH_DEFS[tech]?.cost || {})) {
      showToast(t("panel.notEnough"));
      return;
    }
    if (mode === "online") {
      if (!sendOnlineCommand({ action: "research", tech })) {
        showToast(t("toast.noConnection"));
        return;
      }
      if (queueResearch(world, localSeat, tech)) {
        rememberOptimistic(lastOnlineCommandSeq, { kind: "research", tech });
      }
      syncCommandPanel();
      return;
    }
    if (queueResearch(world, localSeat, tech)) syncCommandPanel();
    return;
  }

  if (action === "train" && selectedBuildingId) {
    const unitType = target.dataset.unit;
    const buildingId = selectedBuildingId;
    if (mode === "online") {
      if (
        !sendOnlineCommand({
          action: "train",
          buildingId,
          unitType
        })
      ) {
        showToast(t("toast.noConnection"));
        return;
      }
      // Мгновенно показываем постановку в очередь; подтверждённые команды
      // убираются по commandAcks, неподтверждённые переживают устаревшие снапшоты.
      if (queueUnit(world, buildingId, unitType)) {
        rememberOptimistic(lastOnlineCommandSeq, {
          kind: "train",
          buildingId,
          unitType
        });
        syncCommandPanel();
      }
      return;
    }

    if (queueUnit(world, buildingId, unitType)) {
      syncCommandPanel();
    }
  }
});

function resize() {
  const dpr = Math.min(qualitySettings.dprCap, window.devicePixelRatio || 1);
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

const perfLog = createPerfLogger({
  getBuild: () => BUILD,
  getContext: () => ({
    mode,
    gameStarted,
    isSpectator,
    mapW: map.width,
    mapH: map.height,
    worldTick: world.tick,
    units: world.units.length,
    hiddenUnits: world.units.reduce((sum, unit) => sum + (unit.hidden ? 1 : 0), 0),
    buildings: world.buildings.length,
    resources: world.resourceNodes.length,
    selected: selected.size,
    selectedBuildingId,
    zoom: camera.zoom,
    camX: Math.round(camera.x),
    camY: Math.round(camera.y),
    viewW: view.width,
    viewH: view.height,
    dpr: view.dpr,
    quality: qualitySettings.level,
    qualityMode: qualitySettings.mode,
    snapshotAgeMs:
      mode === "online" && lastSnapshotAt
        ? Math.round(performance.now() - lastSnapshotAt)
        : null,
    pendingCommands: pendingOptimistic.length,
    localTeam,
    localSeat,
    loading: Boolean(loadingState)
  })
});
let perfPrevCamX = camera.x;
let perfPrevCamY = camera.y;
let perfPrevZoom = camera.zoom;
let perfPrevFrameNow = null;

function isCompactHud() {
  return window.innerWidth < 720;
}

function updateResourceBar() {
  if (isSpectator) {
    const signature = "spectator";
    if (signature === lastResourceBar) return;
    lastResourceBar = signature;
    for (const key of Object.keys(resourceElements)) {
      resourceElements[key].textContent = "—";
    }
    return;
  }

  const owner = localSeat ?? 0;
  const resources = getResources(world, owner);
  const values = {};
  for (const key of Object.keys(resourceElements)) {
    if (key === "population") continue;
    values[key] = resources ? String(resources[key]) : "0";
  }
  values.population = `${getPopulation(world, owner)}/${getPopulationCap(world, owner)}`;
  const signature = Object.values(values).join("|");
  if (signature === lastResourceBar) return;
  lastResourceBar = signature;

  for (const key of Object.keys(resourceElements)) {
    resourceElements[key].textContent = values[key];
  }
}

function formatRaidTime(ticks) {
  const totalSeconds = Math.max(0, Math.ceil((ticks * TICK_MS) / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function raidSidesText(sides) {
  const names = (sides || []).map((side) => t(`raids.side.${side}`));
  if (names.length <= 1) return names[0] || "";
  return t("raids.sidesJoin", { a: names[0], b: names.slice(1).join(", ") });
}

function formatRaidBonus(resources) {
  return RESOURCE_KEYS.filter((key) => resources?.[key])
    .map((key) => `${shortResource(key)} +${resources[key]}`)
    .join(", ");
}

function updateRaidHud() {
  const raids = world.raids;
  if (!gameStarted || mode === "menu" || !raids) {
    if (!raidHud.classList.contains("hidden")) raidHud.classList.add("hidden");
    if (!raids) lastRaidHud = "";
    return;
  }
  const next = raids.wave < raids.totalWaves ? raids.schedule[raids.wave] : null;
  const timeLeft =
    raids.nextWaveTick !== null && raids.nextWaveTick !== undefined
      ? formatRaidTime(raids.nextWaveTick - world.tick)
      : null;
  let headline;
  if (!next) {
    headline = `${t("raids.title")} · ${t("raids.wave", {
      wave: raids.wave,
      total: raids.totalWaves
    })}`;
  } else if (raids.wave === 0) {
    headline = t("raids.firstWave", { time: timeLeft || "00:00" });
  } else {
    headline = `${t("raids.wave", {
      wave: raids.wave,
      total: raids.totalWaves
    })} · ${t("raids.nextWave", { wave: next.wave, time: timeLeft || "00:00" })}`;
  }
  const direction = next
    ? t("raids.direction", { sides: raidSidesText(next.sides) })
    : t("raids.allSpawned");
  const statsLine = `${t("raids.yourArmy", {
    n: raids.stats.playerArmy
  })} · ${t("raids.attackers", { n: raids.stats.raidersAlive })}`;
  const html = `<div class="raid-headline">${escapeHtml(
    headline
  )}</div><div class="raid-sub">${escapeHtml(
    direction
  )}</div><div class="raid-stats">${escapeHtml(statsLine)}</div>`;
  if (html !== lastRaidHud) {
    raidHud.innerHTML = html;
    lastRaidHud = html;
    raidHud.classList.remove("hidden");
  }

  if (!raidNoticeReady) {
    raidNoticeReady = true;
    lastRaidWarning = raids.warningWave || 0;
    lastRaidWave = raids.wave || 0;
    lastRaidBonusCount = (raids.bonusEvents || []).length;
    return;
  }
  if (raids.warningWave && raids.warningWave !== lastRaidWarning) {
    lastRaidWarning = raids.warningWave;
    const plan = raids.schedule[raids.warningWave - 1];
    showToast(
      t("raids.warning", {
        wave: raids.warningWave,
        sides: raidSidesText(plan?.sides || [])
      }),
      4200
    );
  }
  if (raids.wave > lastRaidWave) {
    const plan = raids.schedule[raids.wave - 1];
    lastRaidWave = raids.wave;
    showToast(
      t("raids.started", {
        wave: raids.wave,
        sides: raidSidesText(plan?.sides || [])
      }),
      3600
    );
  } else if (raids.wave < lastRaidWave) {
    lastRaidWave = raids.wave;
  }
  const bonusEvents = raids.bonusEvents || [];
  if (bonusEvents.length > lastRaidBonusCount) {
    lastRaidBonusCount = bonusEvents.length;
    const event = bonusEvents[bonusEvents.length - 1];
    showToast(
      t("raids.bonus", {
        wave: event.wave,
        resources: formatRaidBonus(event.resources)
      }),
      5200
    );
  } else if (bonusEvents.length < lastRaidBonusCount) {
    lastRaidBonusCount = bonusEvents.length;
  }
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
  updateRaidHud();
  updateHelperStatus(dt);
  renderDisconnectPanel();
  renderHostDialogs();

  const hover = input.hover;
  const tileValue = hover ? map.tiles[hover.y * map.width + hover.x] : null;
  const tile = tileValue !== null ? TERRAIN_INFO[tileValue] : null;
  const tileName = tile ? terrainName(tileValue) : t("editor.none");
  const tileSpeed = tile?.speed ?? 100;

  if (hover) {
    const node = resourceAt(world, hover.x, hover.y);
    const building = buildingAtTile(world, hover.x, hover.y);
    let extra = "";
    if (node) extra = ` · ${resourceTitle(node)} ${resourceAmount(node)}`;
    else if (building) extra = ` · ${buildingName(building.kind)}`;
    const speedNote = tileSpeed < 100 ? t("tile.speed", { speed: tileSpeed }) : "";
    const coverNote =
      tileValue === TERRAIN.FOREST
        ? t("tile.forestCover", {
            percent: Math.round((1 - FOREST_RANGED_DAMAGE_MULTIPLIER) * 100)
          })
        : "";
    const text = t("tile.info", {
      x: hover.x,
      y: hover.y,
      terrain: tileName,
      speed: speedNote,
      cover: coverNote,
      extra,
      count: selected.size
    });
    if (text !== lastTileInfo) {
      tileInfo.textContent = text;
      lastTileInfo = text;
    }
  } else {
    const text = t("tile.selected", { count: selected.size });
    if (text !== lastTileInfo) {
      tileInfo.textContent = text;
      lastTileInfo = text;
    }
  }

  panelTimer += dt;
  if (panelDirty || panelTimer >= 0.2) {
    panelTimer = 0;
    panelDirty = false;
    if (panelKey() !== lastPanelKey) renderCommandPanel();
    refreshCommandPanel();
    if (helperMenuOpen) {
      const activeElement = document.activeElement;
      const editing =
        activeElement &&
        (managerMenu.contains(activeElement) || warlordMenu.contains(activeElement)) &&
        ["INPUT", "SELECT"].includes(activeElement.tagName);
      if (!editing) renderHelperMenus();
    }
  }

  debugBox.classList.toggle("hidden", !input.debug);
  if (input.debug) {
    const resources = getResources(world, localSeat ?? 0);
    debugBox.textContent = [
      `fps: ${fps}`,
      `камера: ${camera.x.toFixed(0)} ${camera.y.toFixed(0)}`,
      `зум: ${camera.zoom.toFixed(2)}`,
      `тайл: ${hover ? `${hover.x}:${hover.y}` : "—"}`,
      `карта: ${map.width}×${map.height}`,
      `тик: ${world.tick}`,
      `режим: ${mode} · команда ${localTeam}${isSpectator ? " · наблюдатель" : ""}`,
      `юнитов: ${world.units.length}`,
      `выбрано: ${selected.size}`,
      `здание: ${selectedBuildingId || "—"}`,
      `население: ${getPopulation(world, localSeat ?? 0)}/${getPopulationCap(
        world,
        localSeat ?? 0
      )}`,
      `дерево: ${resources?.wood ?? 0} · еда: ${resources?.food ?? 0}`,
      `камни: ${world.resourceNodes.length}`,
      `checksum: ${mode === "online" ? onlineMatch?.lastChecksum || "—" : mapChecksum}`,
      `сервер: ${serverBuild}`
    ].join("\n");
  }
}

playAgainBtn.addEventListener("click", () => location.reload());

function pruneSelection() {
  let changed = false;

  for (const id of [...selected]) {
    const unit = world.units.find((item) => item.id === id);
    if (!unit || !canCommandUnit(world, localSeat, unit)) {
      selected.delete(id);
      changed = true;
    }
  }

  if (selectedBuildingId && !buildingById(world, selectedBuildingId)) {
    selectedBuildingId = null;
    rallyClickPending = false;
    changed = true;
  }

  if (selectedEnemyUnitId != null) {
    const enemy = world.units.find((item) => item.id === selectedEnemyUnitId);
    if (!canInspectEnemyUnit(world, enemy, localTeam)) {
      selectedEnemyUnitId = null;
      changed = true;
    }
  }

  if (
    selectedResourceId &&
    !world.resourceNodes.some((node) => node.id === selectedResourceId)
  ) {
    selectedResourceId = null;
    changed = true;
  }

  if (changed) syncCommandPanel();
}

function updateGameOver() {
  if (!world.result || gameOverShown) return;
  gameOverShown = true;
  placement = null;
  commandPanel.classList.add("hidden");

  const draw = world.result.winner === null;
  const victory = !draw && !isSpectator && world.result.winner === localTeam;
  const reason = world.result.reason ? t(world.result.reason) : "";

  if (mode === "online") clearOnlineSession();

  gameOverOverlay.classList.remove("hidden");
  gameOverTitle.textContent = draw
    ? t("gameover.draw")
    : isSpectator
      ? t("gameover.spectator")
      : victory
        ? t("gameover.win")
        : t("gameover.lose");
  gameOverTitle.className = draw
    ? "game-over-defeat"
    : victory || isSpectator
      ? "game-over-victory"
      : "game-over-defeat";
  if (world.raids) {
    const raids = world.raids;
    const stats = raids.stats;
    gameOverReason.textContent = isSpectator
      ? t("gameover.winnerTeam", { team: world.result.winner })
      : victory
        ? t("gameover.raidsCleared")
        : t("gameover.raidsLost");
    gameOverStats.textContent = t("gameover.raidsStats", {
      cleared: stats.wavesCleared,
      total: raids.totalWaves,
      army: stats.playerArmy,
      peak: stats.playerArmyPeak,
      spawned: stats.raidersSpawned,
      killed: stats.raidersKilled,
      alive: stats.raidersAlive,
      lost: stats.playerLosses
    });
  } else {
    gameOverStats.textContent = "";
    gameOverReason.textContent = draw
      ? reason || t("result.allTowns")
      : isSpectator
        ? t("gameover.winnerTeam", { team: world.result.winner })
        : victory
          ? t("gameover.yourWin", {
              reason: reason || t("gameover.win"),
              team: world.result.winner
            })
          : reason || t("gameover.yourTown");
  }
}

function frame(now) {
  const perfOn = perfLog.enabled;
  const frameStart = perfOn ? performance.now() : 0;
  const intervalMs = perfOn && perfPrevFrameNow !== null ? now - perfPrevFrameNow : 0;
  perfPrevFrameNow = now;
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  // В меню не рендерим демо-мир: не грузим лишние листы анимаций и не
  // нагружаем GPU. Базовые текстуры заранее готовим в фоне.
  if (mode === "menu" && !gameStarted) {
    tickAccumulator = 0;
    renderer.preloadStep(4);
    if (perfOn) {
      perfPrevCamX = camera.x;
      perfPrevCamY = camera.y;
      perfPrevZoom = camera.zoom;
      perfLog.recordFrame({
        intervalMs,
        workMs: performance.now() - frameStart,
        inputMs: 0,
        simMs: 0,
        rebakeMs: 0,
        renderMs: 0,
        minimapMs: 0,
        hudMs: 0,
        cameraMoved: false,
        zoomChanged: false,
        zoom: camera.zoom
      });
    }
    requestAnimationFrame(frame);
    return;
  }

  const loadingActive = loadingState !== null;
  const inputStart = perfOn ? performance.now() : 0;
  if (!loadingActive) input.update(dt);
  const inputMs = perfOn ? performance.now() - inputStart : 0;

  const simStart = perfOn ? performance.now() : 0;
  if (gameStarted && mode === "local") {
    if (!loadingActive) {
      tickAccumulator += dt * 1000;
      let steps = 0;
      while (tickAccumulator >= TICK_MS && steps < 5) {
        tickWorld(world);
        tickAccumulator -= TICK_MS;
        steps += 1;
      }
      if (steps === 5) tickAccumulator = 0;
    }
  } else if (gameStarted && mode === "online" && onlineMatch) {
    tickAccumulator = 0;
    onlineMatch.update(now);
  } else {
    tickAccumulator = 0;
  }
  if (!loadingActive) {
    pruneSelection();
    updateGameOver();
  }
  const simMs = perfOn ? performance.now() - simStart : 0;

  const rebakeStart = perfOn ? performance.now() : 0;
  if (world.terrainVersion !== renderer.terrainVersion) {
    const changes = Array.isArray(world.terrainChanges) ? world.terrainChanges : [];
    if (world.forceTerrainRebake || changes.length === 0) {
      renderer.rebake();
      minimap.setTerrain(renderer.terrain, renderer);
      world.forceTerrainRebake = false;
    } else {
      for (const change of changes) renderer.patchTerrain(change.x, change.y);
      world.terrainChanges.length = 0;
      renderer.terrainVersion = world.terrainVersion;
    }
  }
  const rebakeMs = perfOn ? performance.now() - rebakeStart : 0;

  if (marker && now > marker.until) marker = null;

  const renderStart = perfOn ? performance.now() : 0;
  renderer.render(view, camera, {
    hover: input.hover,
    selected,
    selectedEnemyUnitId,
    selectedBuildingId,
    selectedResourceId,
    selectedTile,
    localTeam,
    localSeat,
    isSpectator,
    selectionRect: input.selectionRect,
    marker,
    now,
    placement: currentPlacement()
  });
  const renderMs = perfOn ? performance.now() - renderStart : 0;

  const minimapStart = perfOn ? performance.now() : 0;
  if (!loadingActive) minimap.render(world, selected, localTeam);
  const minimapMs = perfOn ? performance.now() - minimapStart : 0;

  const hudStart = perfOn ? performance.now() : 0;
  if (!loadingActive) updateHud(dt);
  const hudMs = perfOn ? performance.now() - hudStart : 0;

  if (loadingActive) {
    const preload = renderer.preloadStep(6);
    const textureStatus = renderer.getTextureStatus();
    loadingState.frames += 1;
    const nowPerf = performance.now();
    const elapsed = nowPerf - loadingState.startedAt;
    const settled =
      isArtReady() &&
      preload.done &&
      textureStatus.pending === 0;
    if (settled) loadingState.settledFrames += 1;
    else loadingState.settledFrames = 0;
    updateLoadingOverlay(nowPerf, textureStatus, preload);
    if (
      (settled && loadingState.settledFrames >= 2 && elapsed >= 160) ||
      elapsed >= 3000
    ) {
      loadingBarFill.style.width = "100%";
      hideLoadingOverlay();
    }
  }

  if (perfOn) {
    const cameraMoved =
      Math.abs(camera.x - perfPrevCamX) > 0.01 ||
      Math.abs(camera.y - perfPrevCamY) > 0.01;
    const zoomChanged = Math.abs(camera.zoom - perfPrevZoom) > 0.0001;
    perfPrevCamX = camera.x;
    perfPrevCamY = camera.y;
    perfPrevZoom = camera.zoom;
    perfLog.recordFrame({
      intervalMs,
      workMs: performance.now() - frameStart,
      inputMs,
      simMs,
      rebakeMs,
      renderMs,
      minimapMs,
      hudMs,
      cameraMoved,
      zoomChanged,
      zoom: camera.zoom
    });
  }

  requestAnimationFrame(frame);
}

connectNetwork({
  onStatus(status, text) {
    netDot.className = `dot ${status}`;
    updateNetText(status);

    if (status === "online") {
      if (offlineMenuTimer) {
        clearTimeout(offlineMenuTimer);
        offlineMenuTimer = null;
      }
      if (onlineSession) {
        sendMessage({
          type: "rejoinRoom",
          roomCode: onlineSession.roomCode,
          seatToken: onlineSession.seatToken
        });
      }
    } else if (status === "offline" && onlineSession && gameStarted && !isSpectator) {
      saveReturnCard({
        roomCode: onlineSession.roomCode,
        seatToken: onlineSession.seatToken,
        seat: localSeat,
        team: localTeam,
        mapName: onlineMapId ? mapName(onlineMapId) : onlineMapName,
        name: playerNameInput.value.trim() || t("player.default"),
        expiresAt: Date.now() + 60_000,
        graceMs: 60_000
      });
      if (offlineMenuTimer) clearTimeout(offlineMenuTimer);
      offlineMenuTimer = setTimeout(() => {
        offlineMenuTimer = null;
        if (netDot.classList.contains("online")) return;
        if (!onlineSession || !gameStarted || isSpectator) return;
        mode = "menu";
        showModes();
        setMenuStatus(t("net.offline"));
      }, 1500);
    }
  },

  onMessage(message) {
    switch (message.type) {
      case "hello":
        if (message.build && `${message.build}` !== BUILD) {
          handleGameOutdated({ build: `${message.build}`, clientBuild: BUILD });
          break;
        }
        if (message.build) {
          serverBuild = `${message.build}`;
          updateNetText("online");
          sendMessage({ type: "listSaves" });
        }
        break;

      case "welcome":
        if (message.build && `${message.build}` !== BUILD) {
          handleGameOutdated({ build: `${message.build}`, clientBuild: BUILD });
        }
        break;

      case "outdated":
        handleGameOutdated(message);
        break;

      case "roomCreated":
      case "roomJoined":
        handleRoomJoined(message);
        break;

      case "lobbyState":
        renderLobby(message);
        break;

      case "matchStart":
        enterOnlineMatch(message);
        break;

      case "snapshot":
        if (Number.isInteger(message.hostSlot)) hostSlot = message.hostSlot;
        if (onlineMatch) {
          lastSnapshotAt = performance.now();
          onlineMatch.applySnapshot(message);
          const ack = message.commandAcks?.[localSeat];
          if (
            ack &&
            ack.session === onlineCommandSession &&
            Number.isInteger(ack.seq)
          ) {
            pruneOptimistic(ack.seq);
          }
          if (pendingOptimistic.length) reapplyOptimistic();
          panelDirty = true;
        }
        break;

      case "notice":
        showToast(serverText(message));
        break;

      case "saveOk":
        rememberSaveToken(message.roomCode, message.token);
        showToast(t("menu.saved"));
        sendMessage({ type: "listSaves" });
        break;

      case "saveDeleted":
        forgetSaveToken(message.roomCode);
        forgetSaveSeatToken(message.roomCode);
        showToast(t("menu.saveDeleted"));
        sendMessage({ type: "listSaves" });
        break;

      case "saveSeatToken":
        rememberSaveSeatToken(message.roomCode, message.token);
        break;

      case "saveAvailable":
        sendMessage({ type: "listSaves" });
        break;

      case "savesList":
        savedGames = message.saves || [];
        renderCards();
        break;

      case "saveLoaded":
        localSeat = Number.isInteger(message.seat) ? message.seat : 0;
        localTeam = Number.isInteger(message.team) ? message.team : null;
        hostSlot = Number.isInteger(message.hostSlot) ? message.hostSlot : localSeat;
        isSpectator = false;
        removeReturnCard();
        saveOnlineSession({ roomCode: message.roomCode, seatToken: message.seatToken });
        lobbyCode.textContent = String(message.roomCode || "").toUpperCase();
        showLobbyPanel();
        lobbyStatus.textContent = t("lobby.connected");
        break;

      case "disconnectState":
        disconnectStates.set(message.seat, {
          seat: message.seat,
          name: message.name,
          deadline: message.deadline,
          graceMs: message.graceMs,
          awaiting: false
        });
        renderDisconnectPanel();
        break;

      case "disconnectCleared":
        disconnectStates.delete(message.seat);
        renderDisconnectPanel();
        break;

      case "playerGraceExpired": {
        const state = disconnectStates.get(message.seat);
        if (state) {
          state.awaiting = true;
          disconnectStates.set(message.seat, state);
        }
        renderDisconnectPanel();
        break;
      }

      case "playerTimeout":
        if (localSeat === hostSlot && mode === "online") {
          hostTimeouts.push({ seat: message.seat, name: message.name });
          renderHostDialogs();
        }
        break;

      case "returnRequest":
        if (localSeat === hostSlot && mode === "online") {
          returnRequests = returnRequests.filter(
            (item) => item.seat !== message.seat
          );
          returnRequests.push({
            seat: message.seat,
            name: message.name,
            expiresAt: message.expiresAt
          });
          renderHostDialogs();
        }
        break;

      case "returnRequestClosed":
        returnRequests = returnRequests.filter((item) => item.seat !== message.seat);
        renderHostDialogs();
        break;

      case "returnPending":
        pendingReturn = message;
        setMenuStatus(t("host.returnPending"));
        break;

      case "joinPending":
        setMenuStatus(t("host.returnPending"));
        break;

      case "joinDenied": {
        const text = message.blocked
          ? t("host.returnBlocked")
          : t("host.returnDenied", { remaining: message.remaining });
        showToast(text);
        setMenuStatus(text);
        if (message.blocked) removeReturnCard();
        break;
      }

      case "joinRequest":
        if (localSeat === hostSlot && mode === "online") {
          joinRequests = joinRequests.filter(
            (item) => item.requestId !== message.requestId
          );
          joinRequests.push(message);
          renderHostDialogs();
        }
        break;

      case "joinRequestClosed":
        joinRequests = joinRequests.filter(
          (item) => item.requestId !== message.requestId
        );
        renderHostDialogs();
        break;

      case "playerJoined":
        showToast(t("host.joined", { name: message.name }));
        break;

      case "returnApproved":
        removeReturnCard();
        clearOnlineSession();
        saveOnlineSession({
          roomCode: message.roomCode,
          seatToken: message.seatToken
        });
        pendingReturn = null;
        disconnectStates.clear();
        renderDisconnectPanel();
        enterOnlineMatch(message);
        break;

      case "returnDenied": {
        const key = message.blocked ? "host.returnBlocked" : "host.returnDenied";
        const text = t(key, { remaining: message.remaining });
        showToast(text);
        setMenuStatus(text);
        pendingReturn = null;
        clearOnlineSession();
        if (message.blocked) removeReturnCard();
        break;
      }

      case "hostLost": {
        const previousHost = hostSlot;
        hostSlot = message.hostSlot ?? hostSlot;
        disconnectStates.delete(previousHost);
        disconnectStates.delete(hostSlot);
        renderDisconnectPanel();

        if (onlineSession) {
          onlineSession = { ...onlineSession, roomCode: message.roomCode };
          try {
            sessionStorage.setItem(ONLINE_SESSION_KEY, JSON.stringify(onlineSession));
          } catch {
            // ignore
          }
        }

        const returnCard = readReturnCard();
        if (returnCard && returnCard.roomCode === message.oldCode) {
          if (!onlineSession) {
            saveOnlineSession({
              roomCode: message.roomCode,
              seatToken: returnCard.seatToken
            });
          }
          saveReturnCard({ ...returnCard, roomCode: message.roomCode });
        }
        showToast(t("host.lost"));
        updateBuildLine();
        break;
      }

      case "seatUpdated":
        hostTimeouts = hostTimeouts.filter((item) => item.seat !== message.seat);
        renderHostDialogs();
        break;

      case "playerRemoved":
        disconnectStates.delete(message.seat);
        renderDisconnectPanel();
        showToast(t("host.removed"));
        break;

      case "leftRoom": {
        const current = readReturnCard();
        if (!current || current.roomCode !== message.roomCode) {
          saveReturnCard({
            roomCode: message.roomCode,
            seatToken: message.seatToken,
            seat: message.seat,
            team: message.team,
            mapName: message.map?.name || message.roomCode,
            name: playerNameInput.value.trim() || t("player.default"),
            expiresAt: Date.now() + (message.graceMs || 10_000),
            graceMs: message.graceMs || 10_000
          });
        }
        break;
      }

      case "opponentDisconnected":
        if (!lobbyPanel.classList.contains("hidden")) {
          lobbyStatus.textContent = serverText(message);
        }
        showToast(serverText(message));
        break;

      case "roomClosed":
        handleRoomClosed(message);
        break;

      case "error": {
        const text =
          message.code === "saveActive"
            ? t("menu.saveDeleteActive")
            : serverText(message) || t("toast.error");
        const fatal =
          [
            "roomNotFound",
            "rejoinFailed",
            "noSeats",
            "roomClosed",
            "matchRunning",
            "removed",
            "seatTaken",
            "blocked"
          ].includes(message.code) || /комнат|rejoin|места/i.test(message.message || "");
        if (onlineSession && fatal) {
          clearOnlineSession();
          onlineMatch = null;
          currentLobby = null;
          gameStarted = false;
          removeReturnCard();
        }
        setMenuStatus(text);
        if (gameStarted) showToast(text);
        if (startMenu.classList.contains("hidden") && !gameStarted) {
          showModes();
        }
        break;
      }

      default:
        break;
    }
  }
});

// Отладочный доступ для e2e-тестов и консоли разработчика.
window.__bz2 = {
  get world() {
    return world;
  },
  camera,
  renderer,
  startLocal: startLocalMode,
  get mode() {
    return mode;
  },
  get localTeam() {
    return localTeam;
  },
  get localSeat() {
    return localSeat;
  },
  get hostSlot() {
    return hostSlot;
  },
  get onlineSession() {
    return onlineSession;
  },
  get isSpectator() {
    return isSpectator;
  },
  get gameStarted() {
    return gameStarted;
  },
  get online() {
    return onlineMatch;
  },
  get selected() {
    return [...selected];
  },
  get selectedBuildingId() {
    return selectedBuildingId;
  },
  get placement() {
    return placement;
  },
  get selectedResourceId() {
    return selectedResourceId;
  },
  get selectedTile() {
    return selectedTile;
  },
  get resources() {
    return { ...getResources(world, localSeat) };
  },
  get population() {
    return getPopulation(world, localSeat);
  },
  get populationCap() {
    return getPopulationCap(world, localSeat);
  },
  select(ids) {
    selected.clear();
    for (const id of ids) selected.add(id);
    selectedBuildingId = null;
    selectedEnemyUnitId = null;
    defendTargeting = false;
    rallyClickPending = false;
    syncCommandPanel();
  },
  selectEnemyUnit(id) {
    selected.clear();
    selectedBuildingId = null;
    selectedResourceId = null;
    selectedTile = null;
    selectedEnemyUnitId = id;
    defendTargeting = false;
    syncCommandPanel();
  },
  selectResource(id) {
    selected.clear();
    selectedBuildingId = null;
    selectedEnemyUnitId = null;
    selectedTile = null;
    selectedResourceId = id;
    defendTargeting = false;
    syncCommandPanel();
  },
  selectBuilding(id) {
    selected.clear();
    selectedBuildingId = id;
    selectedEnemyUnitId = null;
    defendTargeting = false;
    const building = buildingById(world, id);
    rallyClickPending = Boolean(
      building &&
        building.owner === localSeat &&
        isBuildingComplete(building) &&
        buildingCanRally(building)
    );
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
    const building = placeBuilding(world, localSeat, kind, tx, ty);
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
    return canPlaceBuilding(world, kind, tx, ty, localSeat);
  },
  get marker() {
    return marker;
  },
  get result() {
    return world.result;
  }
};

requestAnimationFrame(frame);
