import { BUILD } from "./build.js";
import { createMap } from "./shared/map.js";
import { PLAYER_COLORS, TERRAIN_INFO, playerColorValue } from "./shared/constants.js";
import { MAP_PRESETS } from "./shared/maps.js";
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
  canCommandUnit,
  queueUnit,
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
  RESOURCE_NAMES,
  SUB,
  TICK_MS,
  BUILD_PROGRESS_MAX
} from "./shared/world.js";
import { Camera } from "./camera.js";
import { WorldRenderer } from "./render.js";
import { createInput } from "./input.js";
import { connectNetwork, sendMessage } from "./network.js";
import { OnlineMatch } from "./online.js";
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
let world = createDemoWorld(map);
let localSeat = 0;
let localTeam = 0;
let isSpectator = false;
let mode = "menu";
let gameStarted = false;
let onlineMatch = null;
let onlineSession = null;
let onlineMapName = "";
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
const startMenu = document.getElementById("startMenu");
const onlinePanel = document.getElementById("onlinePanel");
const playerNameInput = document.getElementById("playerName");
const createRoomBtn = document.getElementById("createRoomBtn");
const roomCodeInput = document.getElementById("roomCodeInput");
const joinRoomBtn = document.getElementById("joinRoomBtn");
const joinSpectatorBtn = document.getElementById("joinSpectatorBtn");
const lobbyPanel = document.getElementById("lobbyPanel");
const lobbyCode = document.getElementById("lobbyCode");
const lobbyMapName = document.getElementById("lobbyMapName");
const lobbyMapSelect = document.getElementById("lobbyMapSelect");
const lobbyPlayers = document.getElementById("lobbyPlayers");
const lobbySpectators = document.getElementById("lobbySpectators");
const readyBtn = document.getElementById("readyBtn");
const startGameBtn = document.getElementById("startGameBtn");
const leaveLobbyBtn = document.getElementById("leaveLobbyBtn");
const lobbyStatus = document.getElementById("lobbyStatus");
const menuStatus = document.getElementById("menuStatus");
const toast = document.getElementById("toast");

const ONLINE_SESSION_KEY = "bz2OnlineSession";
const PLAYER_NAME_KEY = "bz2PlayerName";

let gameOverShown = false;
let currentLobby = null;
let selectedResourceId = null;
let selectedTile = null;
let lastUnitClick = null;

onlineSession = loadOnlineSession();
playerNameInput.value = localStorage.getItem(PLAYER_NAME_KEY) || "";
const resourceElements = {
  food: document.getElementById("resFood"),
  wood: document.getElementById("resWood"),
  gold: document.getElementById("resGold"),
  stone: document.getElementById("resStone"),
  iron: document.getElementById("resIron"),
  population: document.getElementById("resPop")
};

function updateBuildLine() {
  let text =
    mode === "online"
      ? `сборка ${BUILD} • ${onlineMapName || "онлайн"} • ${
          isSpectator ? "наблюдатель" : `команда ${localTeam}`
        }`
      : `сборка ${BUILD} • лобби`;

  const ai = Array.isArray(world.ai) ? world.ai[0] : world.ai;
  if (ai && world.tick < ai.truceUntil) {
    const remaining = Math.ceil(((ai.truceUntil - world.tick) * TICK_MS) / 1000);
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

    const target = screenToWorld(point.x, point.y, camera, view, SUB);
    const node = resourceAt(world, target.tileX, target.tileY);
    const targetBuilding = buildingAtTile(world, target.tileX, target.tileY);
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

    if (isTouch && selected.size > 0) {
      const incompleteOwn =
        targetBuilding &&
        targetBuilding.owner === localSeat &&
        !isBuildingComplete(targetBuilding);
      const enemyBuilding = targetBuilding && targetBuilding.team !== localTeam;

      if (node || incompleteOwn || enemyBuilding) {
        commandAt(point);
        if (node) showToast(resourceSummary(node));
        return;
      }
    }

    if (targetBuilding) {
      selected.clear();
      selectedResourceId = null;
      selectedTile = null;
      selectedBuildingId = targetBuilding.id;
      syncCommandPanel();
      return;
    }

    if (node) {
      selected.clear();
      selectedBuildingId = null;
      selectedTile = null;
      selectedResourceId = node.id;
      syncCommandPanel();
      return;
    }

    if (selectedBuildingId) {
      const building = buildingById(world, selectedBuildingId);
      if (building && building.owner === localSeat) {
        setRallyAt(target.tileX, target.tileY);
        return;
      }
    }

    if (isTouch && selected.size > 0) {
      commandAt(point);
      return;
    }

    if (!additive) {
      selected.clear();
      selectedBuildingId = null;
      selectedResourceId = null;
      selectedTile = { x: target.tileX, y: target.tileY };
      syncCommandPanel();
    }
  },

  onSelectBox(rectangle, additive) {
    if (placement) return;
    selectedBuildingId = null;
    selectedResourceId = null;
    selectedTile = null;
    lastUnitClick = null;
    if (!additive) selected.clear();

    for (const unit of world.units) {
      if (!canCommandUnit(world, localSeat, unit)) continue;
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
    selectedResourceId = null;
    selectedTile = null;
    lastUnitClick = null;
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
    if (!canCommandUnit(world, localSeat, unit)) continue;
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

function playerAt(owner) {
  return world.players.find((player) => player.id === owner) || null;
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
  selectedResourceId = null;
  selectedTile = null;

  for (const unit of world.units) {
    if (!canCommandUnit(world, localSeat, unit) || unit.type !== source.type) continue;
    const x = Math.floor(unit.x / SUB);
    const y = Math.floor(unit.y / SUB);
    if (Math.max(Math.abs(x - tileX), Math.abs(y - tileY)) <= 8) {
      selected.add(unit.id);
    }
  }

  syncCommandPanel();
}

function resourceTitle(node) {
  if (node.type === "fish") return "Рыба";
  if (node.source === "mine") return `Шахта: ${RESOURCE_NAMES[node.resource || node.type]}`;
  if (node.source === "farm") return "Ферма: еда";
  if (node.type === "food") return "Ягоды";
  return RESOURCE_NAMES[node.type] || node.type;
}

function resourceAmount(node) {
  return node.infinite ? "∞" : String(node.amount);
}

function resourceSummary(node) {
  const parts = [resourceTitle(node), resourceAmount(node)];
  if (node.tier === "rich") {
    parts.push(node.depleted ? "поверхность истощена, добыча замедлена" : "богатое месторождение 2×2");
  }
  if (node.tier === "fish") parts.push("добыча с берега");
  if (node.source === "mine") parts.push("бесконечная добыча");
  return parts.join(" · ");
}

function setRallyAt(tx, ty) {
  if (!selectedBuildingId) return;
  const building = buildingById(world, selectedBuildingId);
  if (!building || building.owner !== localSeat) return;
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

function commandAt(point) {
  if (isSpectator) return;
  const target = screenToWorld(point.x, point.y, camera, view, SUB);

  if (selectedBuildingId) {
    setRallyAt(target.tileX, target.tileY);
    return;
  }

  if (selected.size === 0) return;

  const node = resourceAt(world, target.tileX, target.tileY);
  const building = buildingAtTile(world, target.tileX, target.tileY);
  const enemyUnit = enemyUnitNearTile(target.tileX, target.tileY, 1);
  const enemyBuilding = building && building.team !== localTeam ? building : null;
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

function sendOnlineCommand(command) {
  if (mode !== "online") return false;
  return sendMessage({ type: "command", command });
}

function tileDistance(unit, tx, ty) {
  const x = Math.floor(unit.x / SUB);
  const y = Math.floor(unit.y / SUB);
  return Math.max(Math.abs(x - tx), Math.abs(y - ty));
}

function nearestFreeVillagers(tx, ty, limit = 3) {
  const villagers = world.units.filter(
    (unit) => unit.owner === localSeat && unit.type === "villager"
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
  const selectedIds = selectedVillagerIds();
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
  const def = BUILDING_DEFS[placement.kind];
  const owner = builderOwner();

  if (
    !canPlaceBuilding(world, placement.kind, target.tileX, target.tileY, owner) ||
    !canAfford(world, owner, def.cost)
  ) {
    return;
  }

  if (!placeAtTile(placement.kind, target.tileX, target.tileY)) return;

  placement = null;
  selectedTile = null;
  syncCommandPanel();
}

function cancelPlacement() {
  placement = null;
  syncCommandPanel();
}

function loadOnlineSession() {
  try {
    const data = JSON.parse(sessionStorage.getItem(ONLINE_SESSION_KEY));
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
  return null;
}

function saveOnlineSession(session) {
  onlineSession = session;
  try {
    sessionStorage.setItem(ONLINE_SESSION_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

function clearOnlineSession() {
  onlineSession = null;
  try {
    sessionStorage.removeItem(ONLINE_SESSION_KEY);
  } catch {
    // ignore
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function resetMap(seed = 20261208, width = 64, height = 64, spawns = null) {
  const fresh = createMap(width, height, seed, {
    spawns: spawns || undefined,
    maxPlayers: spawns ? spawns.length : 2
  });
  map.tiles = fresh.tiles;
  map.width = fresh.width;
  map.height = fresh.height;
  map.seed = fresh.seed;
  map.spawns = fresh.spawns;
  map.maxPlayers = fresh.maxPlayers;
  map.richDeposits = fresh.richDeposits;
  map.fishSites = fresh.fishSites;
  map.ponds = fresh.ponds;
}

function setMenuStatus(text) {
  menuStatus.textContent = text || "";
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

function showModes() {
  startMenu.classList.remove("hidden");
  onlinePanel.classList.remove("hidden");
  lobbyPanel.classList.add("hidden");
  setMenuStatus("");
}

function showLobbyPanel() {
  startMenu.classList.remove("hidden");
  onlinePanel.classList.add("hidden");
  lobbyPanel.classList.remove("hidden");
  setMenuStatus("");
}

function startLocalMode() {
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
  minimap.setTerrain(renderer.terrain);

  mode = "local";
  localSeat = 0;
  localTeam = 0;
  isSpectator = false;
  gameStarted = true;
  onlineMatch = null;
  currentLobby = null;
  onlineMapName = "";
  selected.clear();
  selectedBuildingId = null;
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
}

function enterOnlineMatch(message) {
  if (message.map?.seed) {
    resetMap(message.map.seed, message.map.width, message.map.height, message.map.spawns);
  }

  isSpectator = Boolean(message.spectator);
  localSeat = Number.isInteger(message.seat) ? message.seat : -1;
  localTeam = Number.isInteger(message.team) ? message.team : -1;
  onlineMapName = message.map?.name || "Онлайн";

  onlineMatch = new OnlineMatch(map);
  onlineMatch.reset(localSeat);

  world = onlineMatch.world;
  renderer.world = world;
  renderer.rebake();
  minimap.setTerrain(renderer.terrain);

  mode = "online";
  gameStarted = true;
  currentLobby = null;
  selected.clear();
  selectedBuildingId = null;
  selectedResourceId = null;
  selectedTile = null;
  lastUnitClick = null;
  placement = null;
  marker = null;
  gameOverShown = false;
  gameOverOverlay.classList.add("hidden");
  startMenu.classList.add("hidden");

  const spawn = message.map?.spawns?.[localSeat];
  camera.centerOn(
    spawn ? spawn.x : map.width / 2,
    spawn ? spawn.y : map.height / 2
  );
  camera.zoom = window.innerWidth < 720 ? 0.8 : 1;
  camera.clamp();
  syncCommandPanel();
}

function handleRoomJoined(message) {
  localSeat = Number.isInteger(message.seat) ? message.seat : null;
  localTeam = Number.isInteger(message.team) ? message.team : null;
  isSpectator = message.spectatorId != null;
  saveOnlineSession({
    roomCode: message.roomCode,
    seatToken: message.seatToken
  });
  lobbyCode.textContent = String(message.roomCode || "").toUpperCase();
  showLobbyPanel();
  lobbyStatus.textContent = isSpectator
    ? "Вы наблюдатель. Ждём начала матча…"
    : "Подключено. Ожидаем данные комнаты…";
}

function colorOptions(selected) {
  return PLAYER_COLORS.map(
    (color) =>
      `<option value="${color.id}" ${color.id === selected ? "selected" : ""}>${color.name}</option>`
  ).join("");
}

function teamOptions(selected) {
  return Array.from(
    { length: 6 },
    (_, index) =>
      `<option value="${index + 1}" ${index + 1 === selected ? "selected" : ""}>Команда ${index + 1}</option>`
  ).join("");
}

function renderLobby(state) {
  if (!state) return;
  currentLobby = state;
  lobbyCode.textContent = String(state.roomCode || "").toUpperCase();

  const seats = state.seats || [];
  const isHost = localSeat === 0;
  const me = seats.find((seat) => seat.slot === localSeat);
  const active = seats.filter((seat) => seat.kind === "human" || seat.kind === "bot");
  const humans = seats.filter((seat) => seat.kind === "human");
  const teams = new Set(active.map((seat) => seat.team));
  const hasOpen = seats.some((seat) => seat.kind === "open");
  const freeSlots = seats
    .filter((seat) => seat.slot !== 0 && seat.kind !== "human")
    .map((seat) => seat.slot);

  lobbyMapName.textContent = state.map?.name || "—";
  if (!lobbyMapSelect.dataset.filled) {
    lobbyMapSelect.innerHTML = MAP_PRESETS.map(
      (preset) =>
        `<option value="${preset.id}">${preset.name} (${preset.maxPlayers} мест)</option>`
    ).join("");
    lobbyMapSelect.dataset.filled = "1";
  }
  lobbyMapSelect.value = state.mapId;
  lobbyMapSelect.disabled = !isHost;
  lobbyMapSelect.classList.toggle("hidden", !isHost);

  lobbyPlayers.innerHTML = seats
    .map((seat) => {
      const human = seat.kind === "human";
      const bot = seat.kind === "bot";
      const occupied = human || bot;
      let name = "Свободно";
      let status = "ждём игрока";

      if (human) {
        name = seat.name;
        status = seat.connected
          ? seat.ready
            ? "готов"
            : "не готов"
          : "отключён";
      } else if (bot) {
        name = seat.name || "Бот";
        status = "готов";
      } else if (seat.kind === "closed") {
        name = "Закрыто";
        status = "место отключено";
      }

      let kindControl = "";
      if (isHost && seat.slot > 0 && !human) {
        kindControl = `
          <select data-seat-kind="${seat.slot}" title="Тип места">
            <option value="open" ${seat.kind === "open" ? "selected" : ""}>Открыто</option>
            <option value="bot" ${seat.kind === "bot" ? "selected" : ""}>Бот</option>
            <option value="closed" ${seat.kind === "closed" ? "selected" : ""}>Закрыто</option>
          </select>`;
      }

      let moveControl = "";
      if (isHost && human && seat.slot > 0 && freeSlots.length > 0) {
        moveControl = `
          <select data-move-seat="${seat.slot}" title="Переместить игрока">
            <option value="">Место…</option>
            ${freeSlots
              .map((slot) => `<option value="${slot}">Место ${slot + 1}</option>`)
              .join("")}
          </select>`;
      }

      let teamControl = "";
      if (occupied) {
        teamControl = isHost
          ? `<select data-seat-team="${seat.slot}" title="Команда">${teamOptions(seat.team)}</select>`
          : `<span class="seat-meta">Команда ${seat.team}</span>`;
      }

      let colorControl = "";
      if (occupied) {
        if (isHost || seat.slot === localSeat) {
          colorControl = `<select data-seat-color="${seat.slot}" title="Цвет">${colorOptions(seat.color)}</select>`;
        } else {
          colorControl = `<span class="color-swatch" style="background:${playerColorValue(seat.color)}"></span>`;
        }
      }

      let botControl = "";
      if (bot && isHost) {
        botControl = `
          <select data-bot-difficulty="${seat.slot}" title="Сложность бота">
            <option value="easy" ${seat.difficulty === "easy" ? "selected" : ""}>Лёгкий</option>
            <option value="medium" ${seat.difficulty === "medium" ? "selected" : ""}>Средний</option>
            <option value="hard" ${seat.difficulty === "hard" ? "selected" : ""}>Тяжёлый</option>
          </select>`;
      } else if (bot) {
        const labels = { easy: "лёгкий", medium: "средний", hard: "тяжёлый" };
        botControl = `<span class="seat-meta">Бот: ${labels[seat.difficulty] || "средний"}</span>`;
      }

      let allyControl = "";
      if (human) {
        if (seat.slot === localSeat) {
          allyControl = `<label class="seat-ally"><input type="checkbox" data-allow-ally="1" ${
            seat.allowAllyControl ? "checked" : ""
          }> Союзники управляют войсками</label>`;
        } else {
          allyControl = `<span class="seat-meta">${
            seat.allowAllyControl ? "союзное управление вкл." : "союзное управление выкл."
          }</span>`;
        }
      }

      return `<li class="${seat.ready ? "is-ready" : ""}">
        <div class="seat-main">
          <b>Место ${seat.slot + 1}${seat.slot === 0 ? " · хозяин" : ""}${
            seat.slot === localSeat ? " · вы" : ""
          }</b>
          <span>${escapeHtml(name)} · ${status}</span>
        </div>
        <div class="seat-controls">
          ${kindControl}
          ${moveControl}
          ${teamControl}
          ${colorControl}
          ${botControl}
        </div>
        ${allyControl}
      </li>`;
    })
    .join("");

  const spectators = (state.spectators || []).map((item) =>
    item.connected ? item.name : `${item.name} (откл.)`
  );
  lobbySpectators.textContent = spectators.length > 0 ? spectators.join(", ") : "—";

  const canStart =
    !hasOpen &&
    active.length >= 2 &&
    teams.size >= 2 &&
    humans.every((seat) => seat.connected && seat.ready);

  readyBtn.textContent = me?.ready ? "Не готов" : "Готов";
  readyBtn.classList.toggle("hidden", isSpectator);
  startGameBtn.classList.toggle("hidden", !isHost || isSpectator);
  startGameBtn.disabled = !canStart;

  if (isSpectator) {
    lobbyStatus.textContent = "Вы наблюдатель. Приказы недоступны.";
  } else if (hasOpen) {
    lobbyStatus.textContent = "Займите или закройте свободные места.";
  } else if (active.length < 2) {
    lobbyStatus.textContent = "Нужно хотя бы два игрока или бота.";
  } else if (teams.size < 2) {
    lobbyStatus.textContent = "Нужны минимум две команды.";
  } else if (!humans.every((seat) => seat.connected && seat.ready)) {
    lobbyStatus.textContent = "Ожидаем готовности всех игроков.";
  } else {
    lobbyStatus.textContent = "Можно начинать игру.";
  }
}

function leaveOnline() {
  if (onlineSession) sendMessage({ type: "leaveRoom" });
  clearOnlineSession();
  onlineMatch = null;
  currentLobby = null;
  localSeat = null;
  localTeam = null;
  isSpectator = false;
  gameStarted = false;
  mode = "menu";
  showModes();
}

function handleRoomClosed(message) {
  clearOnlineSession();
  onlineMatch = null;
  currentLobby = null;
  localSeat = null;
  localTeam = null;
  isSpectator = false;
  gameStarted = false;
  mode = "menu";
  gameOverShown = false;
  gameOverOverlay.classList.add("hidden");
  showModes();
  setMenuStatus(message.reason || "Комната закрыта");
}

createRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim() || "Игрок";
  localStorage.setItem(PLAYER_NAME_KEY, name);
  if (!sendMessage({ type: "createRoom", name })) {
    setMenuStatus("Нет связи с сервером");
    return;
  }
  setMenuStatus("Создаём комнату…");
});

roomCodeInput.addEventListener("input", () => {
  roomCodeInput.value = roomCodeInput.value.toUpperCase();
});

joinRoomBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim() || "Игрок";
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    setMenuStatus("Введите код комнаты");
    return;
  }
  localStorage.setItem(PLAYER_NAME_KEY, name);
  if (!sendMessage({ type: "joinRoom", roomCode: code, name })) {
    setMenuStatus("Нет связи с сервером");
    return;
  }
  setMenuStatus("Подключаемся к комнате…");
});

joinSpectatorBtn.addEventListener("click", () => {
  const name = playerNameInput.value.trim() || "Наблюдатель";
  const code = roomCodeInput.value.trim().toUpperCase();
  if (!code) {
    setMenuStatus("Введите код комнаты");
    return;
  }
  localStorage.setItem(PLAYER_NAME_KEY, name);
  if (!sendMessage({ type: "joinRoom", roomCode: code, name, asSpectator: true })) {
    setMenuStatus("Нет связи с сервером");
    return;
  }
  setMenuStatus("Подключаемся как наблюдатель…");
});

readyBtn.addEventListener("click", () => {
  const me = currentLobby?.seats?.find((seat) => seat.slot === localSeat);
  if (!sendMessage({ type: "setReady", ready: !me?.ready })) {
    setMenuStatus("Нет связи с сервером");
  }
});

startGameBtn.addEventListener("click", () => {
  if (!sendMessage({ type: "startGame" })) {
    setMenuStatus("Нет связи с сервером");
  }
});

lobbyMapSelect.addEventListener("change", () => {
  sendMessage({ type: "setMap", mapId: lobbyMapSelect.value });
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
  if (target.matches("[data-allow-ally]")) {
    sendMessage({ type: "setAllowAllyControl", allow: target.checked });
  }
});

leaveLobbyBtn.addEventListener("click", leaveOnline);

showModes();

function formatCost(cost) {
  return Object.entries(cost || {})
    .map(([key, value]) => `${value} ${SHORT_RESOURCE[key] || key}`)
    .join(", ");
}

function button(action, data, label, cost, disabled) {
  const attributes = [`data-action="${action}"`];
  if (data.kind) attributes.push(`data-kind="${data.kind}"`);
  if (data.unit) attributes.push(`data-unit="${data.unit}"`);
  if (data.tech) attributes.push(`data-tech="${data.tech}"`);
  if (disabled) attributes.push("disabled");
  const costLabel = cost ? ` <small>${formatCost(cost)}</small>` : "";
  return `<button class="cmd" ${attributes.join(" ")}>${label}${costLabel}</button>`;
}

function getLocalPlayer() {
  return world.players.find((player) => player.id === localSeat) || null;
}

function isBuildLocked(kind, owner = localSeat) {
  const def = BUILDING_DEFS[kind];
  return Boolean(def?.requiresTech && !hasTech(world, owner, def.requiresTech));
}

function panelKey() {
  const building = getSelectedBuilding();
  return JSON.stringify({
    units: [...selected].sort((first, second) => first - second),
    building: selectedBuildingId,
    complete: building ? isBuildingComplete(building) : null,
    queue: building ? building.queue.length : 0,
    rally: building?.rally ? `${building.rally.x}:${building.rally.y}` : null,
    placement: placement?.kind || null,
    resource: selectedResourceId,
    tile: selectedTile ? `${selectedTile.x}:${selectedTile.y}` : null,
    techs: getPlayerTechs(world, localSeat),
    research: getLocalPlayer()?.research?.tech || null
  });
}

function renderCommandPanel() {
  const units = getSelectedUnits();
  const building = getSelectedBuilding();
  let html = "";

  if (isSpectator) {
    html = `
      <div class="panel-title">Наблюдатель</div>
      <div class="panel-note">Вы смотрите матч. Приказы и экономика недоступны.</div>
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
        ? "Ставится только на богатое месторождение 2×2."
        : placement.kind === "farm"
          ? "Ферма требует изученного земледелия."
          : "";
    html = `
      <div class="panel-title">${def.name}</div>
      ${placementNote ? `<div class="panel-note">${placementNote}</div>` : ""}
      <div class="panel-note">ЛКМ — поставить · ПКМ или Esc — отмена</div>
      <div class="panel-buttons"><button class="cmd cmd-cancel" data-action="cancel">Отмена</button></div>
    `;
  } else if (selectedResourceId) {
    const node = world.resourceNodes.find((item) => item.id === selectedResourceId);
    if (!node) {
      commandPanel.classList.add("hidden");
      lastPanelKey = panelKey();
      return;
    }

    html += `<div class="panel-title">${resourceTitle(node)}</div>`;
    html += `<div class="panel-note" data-resource-amount>Запас: ${resourceAmount(node)}</div>`;

    if (node.tier === "rich") {
      html += `<div class="panel-note">${
        node.depleted
          ? "Поверхность истощена: добыча замедлена. Постройте шахту."
          : "Богатое месторождение 2×2."
      }</div>`;
    } else if (node.tier === "fish") {
      html += `<div class="panel-note">Бесконечное рыбное место, ловят с берега.</div>`;
    } else if (node.source === "mine") {
      html += `<div class="panel-note">Шахта: бесконечная добыча с нормальной скоростью.</div>`;
    } else if (node.tier === "farm") {
      html += `<div class="panel-note">Запас фермы, добыча с поля.</div>`;
    } else if (node.type === "food") {
      html += `<div class="panel-note">Ягодник: конечный запас.</div>`;
    } else {
      html += `<div class="panel-note">Обычная ресурсная клетка.</div>`;
    }
  } else if (selectedTile) {
    html += `<div class="panel-title">Пустая клетка ${selectedTile.x}:${selectedTile.y}</div>`;
    html += `<div class="panel-note">Выберите здание. Ближайшие свободные крестьяне придут сами.</div>`;
    html += `<div class="panel-buttons">`;

    for (const kind of BUILD_ORDER) {
      const def = BUILDING_DEFS[kind];
      const locked = isBuildLocked(kind, builderOwner());
      html += button(
        "build",
        { kind },
        `${def.name}${locked ? " 🔒" : ""}`,
        def.cost,
        locked
      );
    }

    html += `</div>`;
  } else if (building) {
    const def = BUILDING_DEFS[building.kind];
    const complete = isBuildingComplete(building);
    const percent = Math.floor((building.progress / BUILD_PROGRESS_MAX) * 100);
    const player = getLocalPlayer();

    html += `<div class="panel-title">${def.name} <span class="panel-hp" data-hp>${Math.max(
      0,
      Math.ceil(building.hp)
    )}/${building.maxHp}</span></div>`;

    const own = building.owner === localSeat;
    const ally = !own && building.team === localTeam;
    const enemy = building.team !== localTeam;
    const ownerPlayer = playerAt(building.owner);

    if (enemy) {
      html += `<div class="panel-note">Чужое здание</div>`;
    } else if (ally) {
      html += `<div class="panel-note">Союзное здание · ${escapeHtml(
        ownerPlayer?.name || `Игрок ${building.owner + 1}`
      )}</div>`;
      html += `<div class="panel-note">Передача ресурсов союзнику:</div>`;
      html += `<div class="transfer-grid">`;
      for (const key of RESOURCE_KEYS) {
        html += `<label>${RESOURCE_NAMES[key]}<input type="number" min="0" step="1" value="0" data-transfer-resource="${key}" max="${
          getResources(world, localSeat)?.[key] || 0
        }"></label>`;
      }
      html += `</div>`;
      html += `<div class="panel-buttons"><button class="cmd" data-action="transfer" data-target="${building.owner}">Отправить ресурсы</button></div>`;
    } else if (!complete) {
      html += `<div class="panel-note">Строится — точка сбора после завершения</div>`;
    } else {
      html += `<div class="panel-note">${
        building.rally
          ? `Точка сбора: ${building.rally.x}:${building.rally.y}`
          : "Клик по карте — точка сбора"
      }</div>`;
    }

    if (enemy || ally) {
      // у чужого и союзного здания нет меню обучения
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

    if (complete && own && building.kind === "town") {
      const researchButtons = [];

      for (const [tech, techDef] of Object.entries(TECH_DEFS)) {
        if (hasTech(world, localSeat, tech)) continue;
        researchButtons.push(
          button(
            "research",
            { tech },
            techDef.name,
            techDef.cost,
            !canAfford(world, localSeat, techDef.cost)
          )
        );
      }

      if (researchButtons.length > 0) {
        html += `<div class="panel-buttons">${researchButtons.join("")}</div>`;
      }

      if (player?.research) {
        const techDef = TECH_DEFS[player.research.tech];
        html += `<div class="panel-note" data-research>Исследуется: ${techDef.name} — ${Math.ceil(
          (player.research.remaining * TICK_MS) / 1000
        )} с</div>`;
      }
    }

    if (own && building.queue.length > 0) {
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
        const locked = isBuildLocked(kind, builderOwner());
        html += button(
          "build",
          { kind },
          `${def.name}${locked ? " 🔒" : ""}`,
          def.cost,
          locked
        );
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

  if (selectedResourceId) {
    const node = world.resourceNodes.find((item) => item.id === selectedResourceId);
    const amountElement = commandPanel.querySelector("[data-resource-amount]");
    if (node && amountElement) amountElement.textContent = `Запас: ${resourceAmount(node)}`;
  }

  if (building && !isBuildingComplete(building)) {
    const progress = commandPanel.querySelector("[data-progress]");
    if (progress) {
      progress.textContent = `Строится: ${Math.floor(
        (building.progress / BUILD_PROGRESS_MAX) * 100
      )}%`;
    }
  }

  const buildOwner = builderOwner();
  for (const element of commandPanel.querySelectorAll("button[data-kind]")) {
    const kind = element.dataset.kind;
    const def = BUILDING_DEFS[kind];
    element.disabled =
      isBuildLocked(kind, buildOwner) || !canAfford(world, buildOwner, def.cost);
  }

  for (const element of commandPanel.querySelectorAll("button[data-unit]")) {
    const unitDef = UNIT_DEFS[element.dataset.unit];
    const population = getPopulation(world, localSeat);
    const queued = getQueuedPopulation(world, localSeat);
    const cap = getPopulationCap(world, localSeat);
    element.disabled =
      !canAfford(world, localSeat, unitDef.cost) || population + queued >= cap;
  }

  const player = getLocalPlayer();
  for (const element of commandPanel.querySelectorAll("button[data-tech]")) {
    const tech = element.dataset.tech;
    const techDef = TECH_DEFS[tech];
    element.disabled =
      hasTech(world, localSeat, tech) ||
      Boolean(player?.research) ||
      !canAfford(world, localSeat, techDef.cost);
  }

  if (player?.research) {
    const researchElement = commandPanel.querySelector("[data-research]");
    if (researchElement) {
      researchElement.textContent = `Исследуется: ${
        TECH_DEFS[player.research.tech].name
      } — ${Math.ceil((player.research.remaining * TICK_MS) / 1000)} с`;
    }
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
  if (isSpectator) return;
  const target = event.target.closest("button[data-action]");
  if (!target || target.disabled) return;

  const action = target.dataset.action;

  if (action === "cancel") {
    cancelPlacement();
    return;
  }

  if (action === "build") {
    const kind = target.dataset.kind;
    const owner = builderOwner();
    if (isBuildLocked(kind, owner)) return;
    if (!canAfford(world, owner, BUILDING_DEFS[kind].cost)) return;

    if (
      selectedTile &&
      canPlaceBuilding(world, kind, selectedTile.x, selectedTile.y, owner)
    ) {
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
      showToast("Нет связи с сервером");
    }
    return;
  }

  if (action === "research") {
    const tech = target.dataset.tech;
    if (mode === "online") {
      sendOnlineCommand({ action: "research", tech });
      return;
    }
    if (queueResearch(world, localSeat, tech)) syncCommandPanel();
    return;
  }

  if (action === "train" && selectedBuildingId) {
    if (mode === "online") {
      sendOnlineCommand({
        action: "train",
        buildingId: selectedBuildingId,
        unitType: target.dataset.unit
      });
      return;
    }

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
  if (isSpectator) {
    for (const key of Object.keys(resourceElements)) {
      resourceElements[key].textContent = "—";
    }
    return;
  }

  const owner = localSeat ?? 0;
  const resources = getResources(world, owner);
  for (const key of Object.keys(resourceElements)) {
    if (key === "population") continue;
    resourceElements[key].textContent = resources ? resources[key] : "0";
  }
  resourceElements.population.textContent = `${getPopulation(world, owner)}/${getPopulationCap(
    world,
    owner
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
    if (node) extra = ` · ${resourceTitle(node)} ${resourceAmount(node)}`;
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
    changed = true;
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
  const winnerName = draw
    ? ""
    : `команды ${world.result.winner}`;

  if (mode === "online") clearOnlineSession();

  gameOverOverlay.classList.remove("hidden");
  gameOverTitle.textContent = draw
    ? "Ничья"
    : isSpectator
      ? "Матч завершён"
      : victory
        ? "Победа!"
        : "Поражение";
  gameOverTitle.className = draw
    ? "game-over-defeat"
    : victory || isSpectator
      ? "game-over-victory"
      : "game-over-defeat";
  gameOverReason.textContent = draw
    ? world.result.reason || "Все ратуши уничтожены"
    : isSpectator
      ? `Победила ${winnerName}`
      : victory
        ? `${world.result.reason || "Победа"}. Победила ${winnerName}.`
        : world.result.reason || "Ваша ратуша уничтожена";
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;

  input.update(dt);

  if (gameStarted && mode === "local") {
    tickAccumulator += dt * 1000;
    let steps = 0;
    while (tickAccumulator >= TICK_MS && steps < 5) {
      tickWorld(world);
      tickAccumulator -= TICK_MS;
      steps += 1;
    }
    if (steps === 5) tickAccumulator = 0;
  } else if (gameStarted && mode === "online" && onlineMatch) {
    tickAccumulator = 0;
    onlineMatch.update(now);
  } else {
    tickAccumulator = 0;
  }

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

    if (status === "online" && onlineSession) {
      sendMessage({
        type: "rejoinRoom",
        roomCode: onlineSession.roomCode,
        seatToken: onlineSession.seatToken
      });
    }
  },

  onMessage(message) {
    switch (message.type) {
      case "hello":
        if (message.build) {
          serverBuild = `${message.build}`;
          netText.textContent = isCompactHud()
            ? "онлайн"
            : `сервер онлайн • ${message.build}`;
        }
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
        if (onlineMatch) onlineMatch.applySnapshot(message);
        break;

      case "notice":
        showToast(message.message || "");
        break;

      case "opponentDisconnected":
        if (!lobbyPanel.classList.contains("hidden")) {
          lobbyStatus.textContent = message.message || "Соперник отключился";
        }
        showToast(message.message || "Соперник отключился");
        break;

      case "roomClosed":
        handleRoomClosed(message);
        break;

      case "error":
        if (onlineSession && /комнат|rejoin|места/i.test(message.message || "")) {
          clearOnlineSession();
          onlineMatch = null;
          currentLobby = null;
          gameStarted = false;
        }
        setMenuStatus(message.message || "Ошибка");
        if (gameStarted) showToast(message.message || "Ошибка");
        if (startMenu.classList.contains("hidden") && !gameStarted) {
          showModes();
        }
        break;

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
