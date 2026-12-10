// HTTP + WebSocket сервер второй игры.
// Отдаёт статику, /health, лобби и авторитетную симуляцию онлайн-матчей.
import express from "express";
import { WebSocketServer } from "ws";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { BUILD } from "../public/js/build.js";
import { createMap } from "../public/js/shared/map.js";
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

const MAP_SEED = 20261208;
const MAP_WIDTH = 64;
const MAP_HEIGHT = 64;
const MAX_SLOTS = 4;
const MAX_ROOMS = 50;
const SNAPSHOT_EVERY = 2;
const DISCONNECT_GRACE_MS = 60_000;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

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

function findPlayer(socket) {
  const meta = socket.meta;
  if (!meta?.roomCode) return null;
  const room = rooms.get(meta.roomCode);
  if (!room) return null;
  const player = room.players.find((item) => item.slot === meta.slot);
  return player ? { room, player } : null;
}

function slotsForFormat(format) {
  return format === "2v2" ? MAX_SLOTS : 2;
}

function lobbySlots(room) {
  return Array.from({ length: room.slots }, (_, slot) => {
    const player = room.players.find((item) => item.slot === slot);
    const bot = room.bots.has(slot);
    return {
      slot,
      team: slot % 2,
      type: player ? "human" : bot ? "bot" : "open",
      name: player ? player.name : bot ? "Бот" : null,
      ready: player ? player.ready : bot,
      connected: player ? player.connected : true
    };
  });
}

function lobbyMessage(room) {
  return {
    type: "lobbyState",
    roomCode: room.code,
    hostTeam: 0,
    format: room.format,
    slots: lobbySlots(room),
    map: { width: MAP_WIDTH, height: MAP_HEIGHT, seed: MAP_SEED }
  };
}

function broadcastLobby(room) {
  const message = lobbyMessage(room);
  for (const player of room.players) send(player.ws, message);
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
      team: player.team,
      resources: { ...player.resources },
      techs: { ...player.techs },
      research: player.research ? { ...player.research } : null
    })),
    units: world.units.map((unit) => ({
      id: unit.id,
      type: unit.type,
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
    if (!player.connected) continue;
    send(player.ws, message);
  }
}

function closeRoom(room, reason) {
  if (room.interval) clearInterval(room.interval);
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);

  for (const player of room.players) {
    send(player.ws, { type: "roomClosed", reason });
    if (player.ws) {
      player.ws.meta = { roomCode: null, team: null };
    }
  }

  rooms.delete(room.code);
}

function scheduleCleanup(room) {
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  if (room.players.some((player) => player.connected)) return;

  room.cleanupTimer = setTimeout(() => {
    if (!room.players.some((player) => player.connected)) {
      closeRoom(room, "Комната закрыта: все игроки отключились");
    }
  }, DISCONNECT_GRACE_MS);
}

function startMatch(room) {
  if (room.world) return;

  const map = createMap(MAP_WIDTH, MAP_HEIGHT, MAP_SEED);
  const world = prepareArena(createDemoWorld(map, { ai: false }));
  const botTeams = new Set([...room.bots].map((slot) => slot % 2));

  if (botTeams.has(1)) {
    world.ai = {
      team: 1,
      decisionTimer: 0,
      attackTimer: 0,
      unitToggle: 0,
      truceUntil: world.tick + 6000
    };
  }

  if (room.bots.size > 0) {
    for (const player of world.players) {
      if (player.team === 0) {
        for (const key of Object.keys(player.resources)) {
          player.resources[key] *= 10;
        }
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
      team: player.team,
      format: room.format,
      build: BUILD,
      map: { width: MAP_WIDTH, height: MAP_HEIGHT, seed: MAP_SEED }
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

function ownUnits(world, team, unitIds) {
  if (!Array.isArray(unitIds)) return [];
  const ids = new Set(unitIds.slice(0, 80).filter(Number.isInteger));
  return world.units.filter((unit) => unit.team === team && ids.has(unit.id));
}

function ownVillagers(world, team, unitIds) {
  return ownUnits(world, team, unitIds).filter((unit) => unit.type === "villager");
}

function applyCommand(room, team, command) {
  const world = room.world;
  if (!world || !command || typeof command.action !== "string") return;

  if (command.action === "move") {
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) return;
    issueMove(world, ownUnits(world, team, command.unitIds).map((unit) => unit.id), tx, ty);
    return;
  }

  if (command.action === "gather") {
    const units = ownVillagers(world, team, command.unitIds);
    if (units.length === 0 || !Number.isInteger(command.resourceId)) return;
    issueGather(world, units.map((unit) => unit.id), command.resourceId);
    return;
  }

  if (command.action === "build") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.team !== team || isBuildingComplete(building)) return;
    const units = ownVillagers(world, team, command.unitIds);
    if (units.length === 0) return;
    issueBuild(world, units.map((unit) => unit.id), building.id);
    return;
  }

  if (command.action === "attack") {
    const targetKind = command.targetKind === "building" ? "building" : "unit";
    if (!Number.isInteger(command.targetId)) return;
    issueAttack(
      world,
      ownUnits(world, team, command.unitIds).map((unit) => unit.id),
      targetKind,
      command.targetId
    );
    return;
  }

  if (command.action === "train") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.team !== team) return;
    queueUnit(world, building.id, command.unitType);
    return;
  }

  if (command.action === "research") {
    queueResearch(world, team, command.tech);
    return;
  }

  if (command.action === "rally") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.team !== team) return;
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    setRally(world, building.id, tx, ty);
    return;
  }

  if (command.action === "place") {
    if (!BUILD_ORDER.includes(command.kind)) return;
    const def = BUILDING_DEFS[command.kind];
    if (!def) return;
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    const building = placeBuilding(world, team, command.kind, tx, ty);
    if (!building) return;

    let units = ownVillagers(world, team, command.unitIds);
    if (units.length === 0) {
      // Клиент мог не найти свободного крестьянина — берём ближайших к стройке.
      units = world.units
        .filter((unit) => unit.team === team && unit.type === "villager")
        .sort((first, second) => {
          const firstDistance = Math.abs(first.x / SUB - tx) + Math.abs(first.y / SUB - ty);
          const secondDistance = Math.abs(second.x / SUB - tx) + Math.abs(second.y / SUB - ty);
          return firstDistance - secondDistance;
        })
        .slice(0, 3);
    }
    if (units.length > 0) {
      issueBuild(world, units.map((unit) => unit.id), building.id);
    }
  }
}

function applyPendingCommands(room) {
  const pending = room.pending;
  room.pending = [];

  for (const entry of pending) {
    try {
      applyCommand(room, entry.team, entry.command);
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

  const code = makeRoomCode();
  const format = message.format === "2v2" ? "2v2" : "1v1";
  const player = {
    slot: 0,
    team: 0,
    name: sanitizeName(message.name),
    seatToken: makeSeatToken(),
    ws: socket,
    ready: false,
    connected: true
  };

  const room = {
    code,
    format,
    slots: slotsForFormat(format),
    bots: new Set(),
    players: [player],
    world: null,
    interval: null,
    pending: [],
    prevResources: new Map(),
    tickCounter: 0,
    resultSent: false,
    cleanupTimer: null
  };

  rooms.set(code, room);
  socket.meta = { roomCode: code, team: 0, slot: 0 };

  send(socket, {
    type: "roomCreated",
    roomCode: code,
    team: 0,
    slot: 0,
    seatToken: player.seatToken,
    build: BUILD
  });
  broadcastLobby(room);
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
  if (room.world) {
    send(socket, { type: "error", message: "Матч уже идёт" });
    return;
  }
  const openSlots = [];
  for (let slot = 0; slot < room.slots; slot++) {
    if (room.bots.has(slot)) continue;
    if (room.players.some((player) => player.slot === slot)) continue;
    openSlots.push(slot);
  }

  // Сначала заполняем команду хозяина (слот 2 в 2v2), затем чужую.
  openSlots.sort((first, second) => (first % 2) - (second % 2) || first - second);

  if (openSlots.length === 0) {
    send(socket, { type: "error", message: "В комнате нет свободных мест" });
    return;
  }

  const slot = openSlots[0];
  const team = slot % 2;
  const player = {
    slot,
    team,
    name: sanitizeName(message.name),
    seatToken: makeSeatToken(),
    ws: socket,
    ready: false,
    connected: true
  };

  room.players.push(player);
  socket.meta = { roomCode: code, team, slot };

  send(socket, {
    type: "roomJoined",
    roomCode: code,
    team,
    slot,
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

  const player = room.players.find(
    (item) => item.seatToken === message.seatToken
  );
  if (!player) {
    send(socket, { type: "error", message: "Не удалось вернуться в комнату" });
    return;
  }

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
  socket.meta = { roomCode: room.code, team: player.team, slot: player.slot };

  send(socket, {
    type: "roomJoined",
    roomCode: room.code,
    team: player.team,
    slot: player.slot,
    seatToken: player.seatToken,
    build: BUILD
  });

  if (room.world) {
    send(socket, {
      type: "matchStart",
      roomCode: room.code,
      team: player.team,
      format: room.format,
      build: BUILD,
      map: { width: MAP_WIDTH, height: MAP_HEIGHT, seed: MAP_SEED }
    });
    send(socket, snapshotMessage(room, true));
  } else {
    broadcastLobby(room);
  }
}

function handleDisconnect(socket) {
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
          message: "Соперник отключился. Ждём переподключения…"
        });
      }
    }
  }

  scheduleCleanup(room);
}

wss.on("connection", (socket) => {
  socket.meta = { roomCode: null, team: null };
  socket.rate = { window: Date.now(), count: 0 };

  send(socket, {
    type: "hello",
    game: "v2",
    build: BUILD,
    serverTime: Date.now()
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
      send(socket, { type: "welcome", build: BUILD, serverTime: Date.now() });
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

    const found = findPlayer(socket);
    if (!found) {
      send(socket, { type: "error", message: "Сначала войдите в комнату" });
      return;
    }

    const { room, player } = found;

    if (message.type === "setReady") {
      player.ready = Boolean(message.ready);
      broadcastLobby(room);
      return;
    }

    if (message.type === "setFormat") {
      if (player.team !== 0) {
        send(socket, { type: "error", message: "Формат меняет хозяин комнаты" });
        return;
      }
      if (room.players.length > 1) {
        send(socket, { type: "error", message: "Нельзя менять формат после входа игроков" });
        return;
      }

      room.format = message.format === "2v2" ? "2v2" : "1v1";
      room.slots = slotsForFormat(room.format);
      room.bots.clear();
      broadcastLobby(room);
      return;
    }

    if (message.type === "setSlotBot") {
      if (player.team !== 0) {
        send(socket, { type: "error", message: "Ботов настраивает хозяин комнаты" });
        return;
      }

      const slot = Number(message.slot);
      if (!Number.isInteger(slot) || slot < 1 || slot >= room.slots) return;
      if (slot % 2 === 0) {
        send(socket, { type: "error", message: "Бот не может играть в команде хозяина" });
        return;
      }
      if (room.players.some((item) => item.slot === slot)) return;

      if (message.bot) room.bots.add(slot);
      else room.bots.delete(slot);
      broadcastLobby(room);
      return;
    }

    if (message.type === "startGame") {
      if (player.team !== 0) {
        send(socket, { type: "error", message: "Игру начинает хозяин комнаты" });
        return;
      }

      const slots = lobbySlots(room);
      if (slots.some((slot) => slot.type === "open")) {
        send(socket, { type: "error", message: "Заполните все места: игрок или бот" });
        return;
      }
      if (!room.players.every((item) => item.connected && item.ready)) {
        send(socket, { type: "error", message: "Все игроки должны быть готовы" });
        return;
      }

      for (const team of [0, 1]) {
        const humans = slots.filter((slot) => slot.team === team && slot.type === "human").length;
        const bots = slots.filter((slot) => slot.team === team && slot.type === "bot").length;
        if (humans > 0 && bots > 0) {
          send(socket, {
            type: "error",
            message: "В одной команде нельзя смешивать людей и ботов"
          });
          return;
        }
      }

      startMatch(room);
      return;
    }

    if (message.type === "leaveRoom") {
      closeRoom(room, `${player.name} покинул комнату`);
      return;
    }

    if (message.type === "command") {
      if (!room.world || room.world.result || player.team === null) return;
      if (room.pending.length >= 60) return;
      room.pending.push({ team: player.team, command: message.command });
    }
  });

  socket.on("close", () => handleDisconnect(socket));
  socket.on("error", () => handleDisconnect(socket));
});
