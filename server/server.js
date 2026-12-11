// HTTP + WebSocket сервер второй игры.
// Отдаёт статику, /health, лобби и авторитетную симуляцию онлайн-матчей.
import express from "express";
import { WebSocketServer } from "ws";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILD } from "../public/js/build.js";
import { PLAYER_COLORS } from "../public/js/shared/constants.js";
import { MAP_PRESETS, getMapPreset, createPresetMap } from "../public/js/shared/maps.js";
import {
  BUILDING_DEFS,
  BUILD_ORDER,
  TICK_MS,
  createDemoWorld,
  prepareArena,
  tickWorld,
  issueMove,
  issueGather,
  issueBuild,
  issueAttack,
  placeBuilding,
  queueUnit,
  queueResearch,
  setRally,
  isBuildingComplete,
  buildingById,
  canCommandUnit,
  transferResources,
  SUB,
  worldChecksum
} from "../public/js/shared/world.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 8092);
const SAVES_DIR = process.env.SAVES_DIR
  ? path.resolve(process.env.SAVES_DIR)
  : path.join(__dirname, "..", "saves");

fs.mkdirSync(SAVES_DIR, { recursive: true });

const MAX_PLAYERS = 6;
const MAX_SPECTATORS = 4;
const MAX_ROOMS = 50;
const SNAPSHOT_EVERY = 2;
const DISCONNECT_GRACE_MS = 60_000;
const BOT_TRUCE_TICKS = 6000;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BOT_DIFFICULTIES = ["easy", "medium", "hard"];

const rooms = new Map();

const app = express();
app.disable("x-powered-by");

app.get("/health", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    game: "v2",
    build: BUILD,
    uptime: Math.round(process.uptime()),
    rooms: rooms.size,
    players: [...rooms.values()].reduce(
      (sum, room) => sum + room.players.filter((player) => player.connected).length,
      0
    ),
    spectators: [...rooms.values()].reduce(
      (sum, room) => sum + room.spectators.filter((item) => item.connected).length,
      0
    )
  });
});

app.use(
  express.static(PUBLIC_DIR, {
    setHeaders: (res) => {
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "DENY");
    }
  })
);

const httpServer = app.listen(PORT, () => {
  console.log(`[v2] сервер запущен на порту ${PORT} (build ${BUILD})`);
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === "IPv4" && !entry.internal) {
        console.log(`[v2] в локальной сети: http://${entry.address}:${PORT}`);
      }
    }
  }
  console.log(`[v2] сохранения: ${SAVES_DIR}`);
});

const wss = new WebSocketServer({ server: httpServer, maxPayload: 64 * 1024 });

function send(socket, message) {
  if (socket && socket.readyState === 1) {
    socket.send(JSON.stringify(message));
  }
}

function sanitizeName(value) {
  const name = String(value || "").trim().slice(0, 24);
  return name || "Игрок";
}

function makeRoomCode() {
  for (let attempt = 0; attempt < 200; attempt++) {
    let code = "";
    for (let index = 0; index < 4; index++) {
      code += ROOM_CODE_ALPHABET[crypto.randomInt(0, ROOM_CODE_ALPHABET.length)];
    }
    if (!rooms.has(code)) return code;
  }
  throw new Error("Не удалось создать код комнаты");
}

function makeSeatToken() {
  return crypto.randomBytes(18).toString("hex");
}

function defaultTeam(slot) {
  return slot + 1;
}

function defaultColor(slot) {
  return PLAYER_COLORS[slot % PLAYER_COLORS.length].id;
}

function botName(slot) {
  return `Бот ${slot + 1}`;
}

function findPlayer(socket) {
  const meta = socket.meta;
  if (!meta?.roomCode || !Number.isInteger(meta.slot)) return null;
  const room = rooms.get(meta.roomCode);
  if (!room) return null;
  const player = room.players.find((item) => item.slot === meta.slot);
  return player ? { room, player } : null;
}

function findSpectator(socket) {
  const meta = socket.meta;
  if (!meta?.roomCode || !Number.isInteger(meta.spectatorId)) return null;
  const room = rooms.get(meta.roomCode);
  if (!room) return null;
  const spectator = room.spectators.find((item) => item.id === meta.spectatorId);
  return spectator ? { room, spectator } : null;
}

function seatKind(room, slot) {
  if (room.players.some((player) => player.slot === slot)) return "human";
  if (room.bots.has(slot)) return "bot";
  if (room.closed.has(slot)) return "closed";
  return "open";
}

function seatInfo(room, slot) {
  const human = room.players.find((player) => player.slot === slot);
  const bot = room.bots.get(slot);
  const kind = seatKind(room, slot);
  return {
    slot,
    kind,
    team: human?.team ?? bot?.team ?? defaultTeam(slot),
    color: human?.color ?? bot?.color ?? defaultColor(slot),
    name: human ? human.name : bot ? botName(slot) : null,
    ready: human ? human.ready : kind === "bot",
    connected: human ? human.connected : true,
    difficulty: bot?.difficulty || null,
    allowAllyControl: human ? human.allowAllyControl : Boolean(bot?.allowAllyControl)
  };
}

function lobbySeats(room) {
  return Array.from({ length: room.maxSeats }, (_, slot) => seatInfo(room, slot));
}

function lobbyMessage(room) {
  const preset = getMapPreset(room.mapId);
  return {
    type: "lobbyState",
    roomCode: room.code,
    hostSlot: 0,
    mapId: room.mapId,
    maxSeats: room.maxSeats,
    seats: lobbySeats(room),
    spectators: room.spectators.map((item) => ({
      id: item.id,
      name: item.name,
      connected: item.connected
    })),
    map: {
      id: preset.id,
      name: preset.name,
      width: preset.width,
      height: preset.height,
      maxPlayers: preset.maxPlayers,
      seed: preset.seed
    }
  };
}

function broadcastLobby(room) {
  if (room.world) return;
  const message = lobbyMessage(room);
  for (const player of room.players) send(player.ws, message);
  for (const spectator of room.spectators) send(spectator.ws, message);
}

function firstFreeColor(room, slot) {
  const used = new Set(
    [...room.players, ...room.bots.values()].map((item) => item.color)
  );
  const preferred = defaultColor(slot);
  if (!used.has(preferred)) return preferred;
  return PLAYER_COLORS.find((color) => !used.has(color.id))?.id || preferred;
}

function snapshotMessage(room, fullResources = false) {
  const world = room.world;
  const currentAmounts = new Map();
  const resourceChanges = [];
  const removedResources = [];

  for (const node of world.resourceNodes) {
    currentAmounts.set(node.id, node.amount);
  }

  if (!fullResources) {
    for (const node of world.resourceNodes) {
      if (room.prevResources.get(node.id) !== node.amount) {
        resourceChanges.push({
          id: node.id,
          type: node.type,
          tx: node.tx,
          ty: node.ty,
          amount: node.amount,
          source: node.source,
          tier: node.tier,
          depositId: node.depositId,
          infinite: node.infinite,
          depleted: node.depleted,
          speedMultiplier: node.speedMultiplier,
          resource: node.resource
        });
      }
    }
    for (const id of room.prevResources.keys()) {
      if (!currentAmounts.has(id)) removedResources.push(id);
    }
  }

  room.prevResources = currentAmounts;

  return {
    type: "snapshot",
    tick: world.tick,
    players: world.players.map((player) => ({
      id: player.id,
      team: player.team,
      color: player.color,
      name: player.name,
      bot: player.bot,
      difficulty: player.difficulty,
      allowAllyControl: player.allowAllyControl,
      resources: { ...player.resources },
      techs: { ...player.techs },
      research: player.research ? { ...player.research } : null
    })),
    units: world.units.map((unit) => ({
      id: unit.id,
      type: unit.type,
      owner: unit.owner,
      team: unit.team,
      x: unit.x,
      y: unit.y,
      hp: unit.hp,
      maxHp: unit.maxHp,
      carry: unit.carry,
      carryType: unit.carryType,
      task: unit.task?.type || null,
      moving: unit.path.length > 0
    })),
    buildings: world.buildings.map((building) => ({
      id: building.id,
      kind: building.kind,
      owner: building.owner,
      team: building.team,
      tx: building.tx,
      ty: building.ty,
      w: building.w,
      h: building.h,
      progress: building.progress,
      hp: building.hp,
      maxHp: building.maxHp,
      queue: building.queue.map((item) => ({
        type: item.type,
        remaining: item.remaining
      })),
      rally: building.rally ? { ...building.rally } : null
    })),
    deposits: world.deposits.map((deposit) => ({ ...deposit })),
    effects: world.effects.map((effect) => ({ ...effect })),
    result: world.result,
    checksum: worldChecksum(world),
    mapTiles: fullResources ? Array.from(world.map.tiles) : undefined,
    resources: fullResources
      ? world.resourceNodes.map((node) => ({
          id: node.id,
          type: node.type,
          tx: node.tx,
          ty: node.ty,
          amount: node.amount,
          source: node.source,
          tier: node.tier,
          depositId: node.depositId,
          infinite: node.infinite,
          depleted: node.depleted,
          speedMultiplier: node.speedMultiplier,
          resource: node.resource
        }))
      : undefined,
    resourceChanges,
    removedResources
  };
}

function broadcastSnapshot(room, fullResources = false) {
  if (!room.world) return;
  const message = snapshotMessage(room, fullResources);
  for (const player of room.players) {
    if (player.connected) send(player.ws, message);
  }
  for (const spectator of room.spectators) {
    if (spectator.connected) send(spectator.ws, message);
  }
}

function closeRoom(room, reason, code = null) {
  if (room.interval) clearInterval(room.interval);
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);

  for (const player of room.players) {
    send(player.ws, { type: "roomClosed", reason, code });
    if (player.ws) player.ws.meta = { roomCode: null };
  }
  for (const spectator of room.spectators) {
    send(spectator.ws, { type: "roomClosed", reason, code });
    if (spectator.ws) spectator.ws.meta = { roomCode: null };
  }

  rooms.delete(room.code);
}

function scheduleCleanup(room) {
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  if (room.players.some((player) => player.connected)) return;

  room.cleanupTimer = setTimeout(() => {
    if (!room.players.some((player) => player.connected)) {
      closeRoom(room, "Комната закрыта: все игроки отключились", "allDisconnected");
    }
  }, DISCONNECT_GRACE_MS);
}

function matchMapMessage(map) {
  return {
    id: map.id || "duel",
    name: map.name || "Карта",
    width: map.width,
    height: map.height,
    seed: map.seed,
    spawns: map.spawns
  };
}

function startMatch(room) {
  if (room.world) return;

  const seats = lobbySeats(room).filter(
    (seat) => seat.kind === "human" || seat.kind === "bot"
  );
  const activeTeams = new Set(seats.map((seat) => seat.team));

  if (seats.length < 2) {
    return;
  }
  if (activeTeams.size < 2) {
    return;
  }

  const map = createPresetMap(room.mapId);
  const specs = seats.map((seat) => ({
    id: seat.slot,
    team: seat.team,
    color: seat.color,
    name: seat.name,
    bot: seat.kind === "bot",
    difficulty: seat.difficulty || "medium",
    allowAllyControl: seat.allowAllyControl
  }));

  const world = prepareArena(createDemoWorld(map, { seats: specs, ai: false }));

  if (Array.isArray(world.ai)) {
    for (const ai of world.ai) {
      ai.truceUntil = world.tick + BOT_TRUCE_TICKS;
      const player = world.players.find((item) => item.id === ai.owner);
      if (!player) continue;
      if (ai.difficulty === "hard") {
        for (const key of Object.keys(player.resources)) {
          player.resources[key] = Math.round(player.resources[key] * 1.25);
        }
      } else if (ai.difficulty === "easy") {
        for (const key of Object.keys(player.resources)) {
          player.resources[key] = Math.round(player.resources[key] * 0.85);
        }
      }
    }

    for (const player of world.players) {
      if (player.bot) continue;
      for (const key of Object.keys(player.resources)) {
        player.resources[key] *= 10;
      }
    }
  }

  room.world = world;
  room.pending = [];
  room.prevResources = new Map();
  room.tickCounter = 0;
  room.resultSent = false;

  for (const player of room.players) {
    if (!player.connected) continue;
    send(player.ws, {
      type: "matchStart",
      roomCode: room.code,
      seat: player.slot,
      slot: player.slot,
      team: player.team,
      color: player.color,
      spectator: false,
      build: BUILD,
      map: matchMapMessage(map)
    });
  }

  for (const spectator of room.spectators) {
    if (!spectator.connected) continue;
    send(spectator.ws, {
      type: "matchStart",
      roomCode: room.code,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      map: matchMapMessage(map)
    });
  }

  broadcastSnapshot(room, true);

  room.interval = setInterval(() => {
    if (!room.world) return;
    if (!room.world.result) {
      applyPendingCommands(room);
      tickWorld(room.world);
    }

    room.tickCounter++;

    if (room.world.result && !room.resultSent) {
      room.resultSent = true;
      broadcastSnapshot(room, false);
      clearInterval(room.interval);
      room.interval = null;
      return;
    }

    if (room.tickCounter % SNAPSHOT_EVERY === 0) {
      broadcastSnapshot(room, false);
    }
  }, TICK_MS);
}

function commandableUnits(world, player, unitIds) {
  if (!Array.isArray(unitIds)) return [];
  const ids = new Set(unitIds.slice(0, 80).filter(Number.isInteger));
  return world.units.filter(
    (unit) => ids.has(unit.id) && canCommandUnit(world, player.slot, unit)
  );
}

function applyCommand(room, player, command) {
  const world = room.world;
  if (!world || !command || typeof command.action !== "string") return;

  if (command.action === "move") {
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) return;
    const units = commandableUnits(world, player, command.unitIds);
    issueMove(world, units.map((unit) => unit.id), tx, ty);
    return;
  }

  if (command.action === "gather") {
    const units = commandableUnits(world, player, command.unitIds).filter(
      (unit) => unit.type === "villager"
    );
    if (units.length === 0 || !Number.isInteger(command.resourceId)) return;
    issueGather(world, units.map((unit) => unit.id), command.resourceId);
    return;
  }

  if (command.action === "build") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.team !== player.team) return;
    if (isBuildingComplete(building) && building.hp >= building.maxHp) return;
    const units = commandableUnits(world, player, command.unitIds).filter(
      (unit) => unit.type === "villager" && unit.task?.type !== "build"
    );
    if (units.length === 0) return;
    issueBuild(world, units.map((unit) => unit.id), building.id);
    return;
  }

  if (command.action === "attack") {
    const targetKind = command.targetKind === "building" ? "building" : "unit";
    if (!Number.isInteger(command.targetId)) return;
    const units = commandableUnits(world, player, command.unitIds);
    issueAttack(world, units.map((unit) => unit.id), targetKind, command.targetId);
    return;
  }

  if (command.action === "train") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.owner !== player.slot) return;
    queueUnit(world, building.id, command.unitType);
    return;
  }

  if (command.action === "research") {
    const hasTown = world.buildings.some(
      (building) =>
        building.owner === player.slot &&
        building.kind === "town" &&
        isBuildingComplete(building)
    );
    if (!hasTown) return;
    queueResearch(world, player.slot, command.tech);
    return;
  }

  if (command.action === "rally") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.owner !== player.slot) return;
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    setRally(world, building.id, tx, ty);
    return;
  }

  if (command.action === "transfer") {
    const target = Number(command.toSeat);
    if (!Number.isInteger(target)) return;
    if (transferResources(world, player.slot, target, command.amounts)) {
      const recipient = room.players.find((item) => item.slot === target);
      if (recipient && recipient.connected) {
        send(recipient.ws, {
          type: "notice",
          code: "transferReceived",
          params: { name: player.name },
          message: `${player.name} передал вам ресурсы`
        });
      }
    } else {
      send(player.ws, {
        type: "error",
        message: "Не удалось передать ресурсы: проверьте союзника и суммы"
      });
    }
    return;
  }

  if (command.action === "place") {
    if (!BUILD_ORDER.includes(command.kind)) return;
    const def = BUILDING_DEFS[command.kind];
    if (!def) return;

    let units = commandableUnits(world, player, command.unitIds).filter(
      (unit) => unit.type === "villager" && unit.task?.type !== "build"
    );
    if (units.length === 0) {
      units = world.units
        .filter(
          (unit) =>
            unit.owner === player.slot &&
            unit.type === "villager" &&
            !unit.task &&
            unit.path.length === 0
        )
        .sort((first, second) => {
          const firstDistance =
            Math.abs(first.x / SUB - command.tx) + Math.abs(first.y / SUB - command.ty);
          const secondDistance =
            Math.abs(second.x / SUB - command.tx) + Math.abs(second.y / SUB - command.ty);
          return firstDistance - secondDistance;
        })
        .slice(0, 3);
    }
    if (units.length === 0) return;

    const owner = units[0].owner;
    units = units.filter((unit) => unit.owner === owner);
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    const building = placeBuilding(world, owner, command.kind, tx, ty);
    if (!building) return;
    issueBuild(world, units.map((unit) => unit.id), building.id);
  }
}

function applyPendingCommands(room) {
  const pending = room.pending;
  room.pending = [];

  for (const entry of pending) {
    try {
      applyCommand(room, entry.player, entry.command);
    } catch (error) {
      console.error(`[v2] ошибка команды: ${error.message}`);
    }
  }
}

function handleCreateRoom(socket, message) {
  if (socket.meta?.roomCode) {
    send(socket, { type: "error", message: "Вы уже в комнате" });
    return;
  }
  if (rooms.size >= MAX_ROOMS) {
    send(socket, { type: "error", message: "Слишком много комнат, попробуйте позже" });
    return;
  }

  const preset = getMapPreset(message.mapId);
  const code = makeRoomCode();
  const player = {
    slot: 0,
    team: defaultTeam(0),
    color: defaultColor(0),
    allowAllyControl: false,
    name: sanitizeName(message.name),
    seatToken: makeSeatToken(),
    ws: socket,
    ready: false,
    connected: true
  };

  const room = {
    code,
    mapId: preset.id,
    maxSeats: preset.maxPlayers,
    players: [player],
    bots: new Map(),
    closed: new Set(),
    spectators: [],
    world: null,
    interval: null,
    pending: [],
    prevResources: new Map(),
    tickCounter: 0,
    resultSent: false,
    cleanupTimer: null
  };

  rooms.set(code, room);
  socket.meta = { roomCode: code, slot: 0 };

  send(socket, {
    type: "roomCreated",
    roomCode: code,
    seat: 0,
    slot: 0,
    team: player.team,
    color: player.color,
    seatToken: player.seatToken,
    build: BUILD
  });
  broadcastLobby(room);
}

function handleJoinSpectator(socket, room, message) {
  if (room.spectators.length >= MAX_SPECTATORS) {
    send(socket, { type: "error", message: "Наблюдателей уже 4" });
    return;
  }

  const spectator = {
    id: room.spectators.length > 0 ? Math.max(...room.spectators.map((item) => item.id)) + 1 : 1,
    name: sanitizeName(message.name),
    token: makeSeatToken(),
    ws: socket,
    connected: true
  };

  room.spectators.push(spectator);
  socket.meta = { roomCode: room.code, spectatorId: spectator.id };

  send(socket, {
    type: "roomJoined",
    roomCode: room.code,
    seat: null,
    slot: null,
    team: null,
    color: null,
    spectatorId: spectator.id,
    seatToken: spectator.token,
    build: BUILD
  });

  if (room.world) {
    send(socket, {
      type: "matchStart",
      roomCode: room.code,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      map: matchMapMessage(room.world.map)
    });
    send(socket, snapshotMessage(room, true));
  } else {
    send(socket, lobbyMessage(room));
    broadcastLobby(room);
  }
}

function pickJoinSlot(room, openSlots) {
  const preset = getMapPreset(room.mapId);
  const occupied = [
    ...room.players.map((player) => player.slot),
    ...room.bots.keys()
  ];
  if (occupied.length === 0) return openSlots[0];

  let best = openSlots[0];
  let bestScore = -1;

  for (const slot of openSlots) {
    const spawn = preset.spawns[slot] || { x: 0, y: 0 };
    let score = Infinity;
    for (const usedSlot of occupied) {
      const other = preset.spawns[usedSlot] || { x: 0, y: 0 };
      score = Math.min(score, Math.hypot(spawn.x - other.x, spawn.y - other.y));
    }
    if (score > bestScore) {
      bestScore = score;
      best = slot;
    }
  }

  return best;
}

function handleJoinRoom(socket, message) {
  if (socket.meta?.roomCode) {
    send(socket, { type: "error", message: "Вы уже в комнате" });
    return;
  }

  const code = String(message.roomCode || "").trim().toUpperCase();
  const room = rooms.get(code);
  if (!room) {
    send(socket, { type: "error", message: "Комната не найдена" });
    return;
  }

  if (message.asSpectator) {
    handleJoinSpectator(socket, room, message);
    return;
  }

  if (room.world) {
    send(socket, { type: "error", message: "Матч уже идёт. Можно войти наблюдателем" });
    return;
  }

  const openSlots = [];
  for (let slot = 0; slot < room.maxSeats; slot++) {
    if (seatKind(room, slot) !== "open") continue;
    openSlots.push(slot);
  }

  if (openSlots.length === 0) {
    send(socket, { type: "error", message: "В комнате нет свободных мест" });
    return;
  }

  const slot = pickJoinSlot(room, openSlots);
  const player = {
    slot,
    team: defaultTeam(slot),
    color: firstFreeColor(room, slot),
    allowAllyControl: false,
    name: sanitizeName(message.name),
    seatToken: makeSeatToken(),
    ws: socket,
    ready: false,
    connected: true
  };

  room.players.push(player);
  socket.meta = { roomCode: code, slot };

  send(socket, {
    type: "roomJoined",
    roomCode: code,
    seat: slot,
    slot,
    team: player.team,
    color: player.color,
    seatToken: player.seatToken,
    build: BUILD
  });
  broadcastLobby(room);
}

function handleRejoinRoom(socket, message) {
  const room = rooms.get(String(message.roomCode || "").trim().toUpperCase());
  if (!room) {
    send(socket, { type: "error", message: "Комната уже закрыта" });
    return;
  }

  const player = room.players.find((item) => item.seatToken === message.seatToken);
  if (player) {
    if (player.ws && player.ws !== socket && player.ws.readyState === 1) {
      try {
        player.ws.close();
      } catch {
        // ignore
      }
    }
    player.ws = socket;
    player.connected = true;
    if (room.cleanupTimer) {
      clearTimeout(room.cleanupTimer);
      room.cleanupTimer = null;
    }
    socket.meta = { roomCode: room.code, slot: player.slot };

    send(socket, {
      type: "roomJoined",
      roomCode: room.code,
      seat: player.slot,
      slot: player.slot,
      team: player.team,
      color: player.color,
      seatToken: player.seatToken,
      build: BUILD
    });

    if (room.world) {
      send(socket, {
        type: "matchStart",
        roomCode: room.code,
        seat: player.slot,
        slot: player.slot,
        team: player.team,
        color: player.color,
        spectator: false,
        build: BUILD,
        map: matchMapMessage(room.world.map)
      });
      send(socket, snapshotMessage(room, true));
    } else {
      broadcastLobby(room);
    }
    return;
  }

  const spectator = room.spectators.find((item) => item.token === message.seatToken);
  if (!spectator) {
    send(socket, { type: "error", message: "Не удалось вернуться в комнату" });
    return;
  }

  if (spectator.ws && spectator.ws !== socket && spectator.ws.readyState === 1) {
    try {
      spectator.ws.close();
    } catch {
      // ignore
    }
  }
  spectator.ws = socket;
  spectator.connected = true;
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
    room.cleanupTimer = null;
  }
  socket.meta = { roomCode: room.code, spectatorId: spectator.id };

  send(socket, {
    type: "roomJoined",
    roomCode: room.code,
    seat: null,
    slot: null,
    team: null,
    color: null,
    spectatorId: spectator.id,
    seatToken: spectator.token,
    build: BUILD
  });

  if (room.world) {
    send(socket, {
      type: "matchStart",
      roomCode: room.code,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      map: matchMapMessage(room.world.map)
    });
    send(socket, snapshotMessage(room, true));
  } else {
    send(socket, lobbyMessage(room));
    broadcastLobby(room);
  }
}

function handleSetMap(socket, room, player, message) {
  if (player.slot !== 0) {
    send(socket, { type: "error", message: "Карту выбирает хозяин комнаты" });
    return;
  }
  if (room.world) return;

  const preset = getMapPreset(message.mapId);
  const occupied = [...room.players.map((item) => item.slot), ...room.bots.keys()];
  if (occupied.some((slot) => slot >= preset.maxPlayers)) {
    send(socket, { type: "error", message: "На этой карте не хватает мест для игроков" });
    return;
  }

  room.mapId = preset.id;
  room.maxSeats = preset.maxPlayers;
  room.bots.clear();
  room.closed.clear();

  for (const playerItem of room.players) {
    if (!PLAYER_COLORS.some((color) => color.id === playerItem.color)) {
      playerItem.color = firstFreeColor(room, playerItem.slot);
    }
  }

  broadcastLobby(room);
}

function handleSetSeatKind(socket, room, player, message) {
  if (player.slot !== 0) {
    send(socket, { type: "error", message: "Места настраивает хозяин комнаты" });
    return;
  }
  if (room.world) return;

  const slot = Number(message.slot);
  const kind = message.kind;
  if (!Number.isInteger(slot) || slot <= 0 || slot >= room.maxSeats) return;
  if (!["open", "bot", "closed"].includes(kind)) return;
  if (room.players.some((item) => item.slot === slot)) return;

  room.bots.delete(slot);
  room.closed.delete(slot);

  if (kind === "bot") {
    room.bots.set(slot, {
      team: defaultTeam(slot),
      color: firstFreeColor(room, slot),
      difficulty: BOT_DIFFICULTIES.includes(message.difficulty) ? message.difficulty : "medium",
      allowAllyControl: false
    });
  } else if (kind === "closed") {
    room.closed.add(slot);
  }

  broadcastLobby(room);
}

function handleMoveSeat(socket, room, player, message) {
  if (player.slot !== 0) {
    send(socket, { type: "error", message: "Места переставляет хозяин комнаты" });
    return;
  }
  if (room.world) return;

  const from = Number(message.from);
  const to = Number(message.to);
  if (!Number.isInteger(from) || !Number.isInteger(to)) return;
  if (from === 0 || from === to || to < 0 || to >= room.maxSeats) return;

  const moved = room.players.find((item) => item.slot === from);
  if (!moved) return;
  if (room.players.some((item) => item.slot === to)) {
    send(socket, { type: "error", message: "Это место уже занято игроком" });
    return;
  }

  room.bots.delete(to);
  room.closed.delete(to);
  moved.slot = to;
  if (moved.ws) moved.ws.meta = { roomCode: room.code, slot: to };

  send(moved.ws, {
    type: "roomJoined",
    roomCode: room.code,
    seat: to,
    slot: to,
    team: moved.team,
    color: moved.color,
    seatToken: moved.seatToken,
    build: BUILD
  });
  broadcastLobby(room);
}

function handleSetSeatTeam(socket, room, player, message) {
  if (player.slot !== 0) {
    send(socket, { type: "error", message: "Команды настраивает хозяин комнаты" });
    return;
  }
  if (room.world) return;

  const slot = Number(message.slot);
  const team = Number(message.team);
  if (!Number.isInteger(slot) || slot < 0 || slot >= room.maxSeats) return;
  if (!Number.isInteger(team) || team < 1 || team > MAX_PLAYERS) return;

  const human = room.players.find((item) => item.slot === slot);
  const bot = room.bots.get(slot);
  if (human) human.team = team;
  else if (bot) bot.team = team;
  else return;

  broadcastLobby(room);
}

function handleSetSeatColor(socket, room, player, message) {
  if (room.world) return;

  const slot = Number(message.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot >= room.maxSeats) return;
  if (player.slot !== 0 && player.slot !== slot) return;
  if (!PLAYER_COLORS.some((color) => color.id === message.color)) return;

  const human = room.players.find((item) => item.slot === slot);
  const bot = room.bots.get(slot);
  if (!human && !bot) return;

  const taken =
    room.players.some(
      (item) => item.slot !== slot && item.color === message.color
    ) ||
    [...room.bots.entries()].some(
      ([botSlot, bot]) => botSlot !== slot && bot.color === message.color
    );
  if (taken) {
    send(socket, { type: "error", message: "Этот цвет уже занят" });
    return;
  }

  if (human) human.color = message.color;
  if (bot) bot.color = message.color;
  broadcastLobby(room);
}

function handleSetBotDifficulty(socket, room, player, message) {
  if (player.slot !== 0) return;
  if (room.world) return;

  const slot = Number(message.slot);
  const bot = room.bots.get(slot);
  if (!bot) return;
  if (!BOT_DIFFICULTIES.includes(message.difficulty)) return;
  bot.difficulty = message.difficulty;
  broadcastLobby(room);
}

function handleSetAllowAllyControl(socket, room, player, message) {
  if (room.world) return;
  player.allowAllyControl = Boolean(message.allow);
  broadcastLobby(room);
}

function handleStartGame(socket, room, player) {
  if (player.slot !== 0) {
    send(socket, { type: "error", message: "Игру начинает хозяин комнаты" });
    return;
  }
  if (room.world) return;

  const seats = lobbySeats(room);
  if (seats.some((seat) => seat.kind === "open")) {
    send(socket, { type: "error", message: "Заполните все места: игрок, бот или закрыто" });
    return;
  }
  const active = seats.filter((seat) => seat.kind === "human" || seat.kind === "bot");
  if (active.length < 2) {
    send(socket, { type: "error", message: "Нужно хотя бы два игрока или бота" });
    return;
  }
  if (new Set(active.map((seat) => seat.team)).size < 2) {
    send(socket, { type: "error", message: "Нужны минимум две команды" });
    return;
  }
  if (!room.players.every((item) => item.connected && item.ready)) {
    send(socket, { type: "error", message: "Все игроки должны быть готовы" });
    return;
  }

  startMatch(room);
}

function handleLeaveRoom(socket, room, player, spectator) {
  if (spectator) {
    room.spectators = room.spectators.filter((item) => item !== spectator);
    socket.meta = { roomCode: null };
    broadcastLobby(room);
    return;
  }

  if (!player) return;
  if (player.slot === 0) {
    closeRoom(room, "Хозяин покинул комнату", "hostLeft");
    return;
  }

  if (room.world) {
    closeRoom(room, "Игрок покинул матч", "playerLeft");
    return;
  }

  room.players = room.players.filter((item) => item !== player);
  socket.meta = { roomCode: null };
  broadcastLobby(room);
}

function handleDisconnect(socket) {
  const spectatorFound = findSpectator(socket);
  if (spectatorFound) {
    const { room, spectator } = spectatorFound;
    if (spectator.ws !== socket) return;
    spectator.ws = null;
    spectator.connected = false;
    if (!room.world) broadcastLobby(room);
    scheduleCleanup(room);
    return;
  }

  const found = findPlayer(socket);
  if (!found) return;

  const { room, player } = found;
  if (player.ws !== socket) return;

  player.ws = null;
  player.connected = false;
  player.ready = false;

  if (!room.world) {
    broadcastLobby(room);
  } else {
    for (const other of room.players) {
      if (other !== player && other.connected) {
        send(other.ws, {
          type: "opponentDisconnected",
          code: "opponentDisconnected",
          params: { name: player.name },
          message: `${player.name} отключился. Ждём переподключения…`
        });
      }
    }
  }

  scheduleCleanup(room);
}

wss.on("connection", (socket) => {
  socket.meta = { roomCode: null };
  socket.rate = { window: Date.now(), count: 0 };

  send(socket, {
    type: "hello",
    game: "v2",
    build: BUILD,
    serverTime: Date.now(),
    maps: MAP_PRESETS.map((preset) => ({
      id: preset.id,
      name: preset.name,
      maxPlayers: preset.maxPlayers
    }))
  });

  socket.on("message", (raw) => {
    const now = Date.now();
    if (now - socket.rate.window > 10_000) {
      socket.rate.window = now;
      socket.rate.count = 0;
    }
    socket.rate.count++;
    if (socket.rate.count > 120) {
      send(socket, { type: "error", message: "Слишком много сообщений" });
      socket.close();
      return;
    }

    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (!message || typeof message.type !== "string") return;

    if (message.type === "ping") {
      send(socket, { type: "pong", serverTime: Date.now() });
      return;
    }

    if (message.type === "clientHello") {
      send(socket, {
        type: "welcome",
        build: BUILD,
        serverTime: Date.now(),
        maps: MAP_PRESETS.map((preset) => ({
          id: preset.id,
          name: preset.name,
          maxPlayers: preset.maxPlayers
        }))
      });
      return;
    }

    if (message.type === "createRoom") {
      handleCreateRoom(socket, message);
      return;
    }

    if (message.type === "joinRoom") {
      handleJoinRoom(socket, message);
      return;
    }

    if (message.type === "rejoinRoom") {
      handleRejoinRoom(socket, message);
      return;
    }

    const spectatorFound = findSpectator(socket);
    if (spectatorFound) {
      if (message.type === "leaveRoom") {
        handleLeaveRoom(socket, spectatorFound.room, null, spectatorFound.spectator);
        return;
      }
      send(socket, { type: "error", message: "Наблюдатель не может отдавать приказы" });
      return;
    }

    const found = findPlayer(socket);
    if (!found) {
      send(socket, { type: "error", message: "Сначала войдите в комнату" });
      return;
    }

    const { room, player } = found;

    if (message.type === "setMap") {
      handleSetMap(socket, room, player, message);
      return;
    }

    if (message.type === "setSeatKind") {
      handleSetSeatKind(socket, room, player, message);
      return;
    }

    if (message.type === "moveSeat") {
      handleMoveSeat(socket, room, player, message);
      return;
    }

    if (message.type === "setSeatTeam") {
      handleSetSeatTeam(socket, room, player, message);
      return;
    }

    if (message.type === "setSeatColor") {
      handleSetSeatColor(socket, room, player, message);
      return;
    }

    if (message.type === "setBotDifficulty") {
      handleSetBotDifficulty(socket, room, player, message);
      return;
    }

    if (message.type === "setAllowAllyControl") {
      handleSetAllowAllyControl(socket, room, player, message);
      return;
    }

    if (message.type === "setReady") {
      if (room.world) return;
      player.ready = Boolean(message.ready);
      broadcastLobby(room);
      return;
    }

    if (message.type === "startGame") {
      handleStartGame(socket, room, player);
      return;
    }

    if (message.type === "leaveRoom") {
      handleLeaveRoom(socket, room, player, null);
      return;
    }

    if (message.type === "command") {
      if (!room.world || room.world.result) return;
      if (room.pending.length >= 120) return;
      room.pending.push({ player, command: message.command });
      return;
    }
  });

  socket.on("close", () => handleDisconnect(socket));
  socket.on("error", () => handleDisconnect(socket));
});
