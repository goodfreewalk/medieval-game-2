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
  UNIT_DEFS,
  BUILD_ORDER,
  TICK_MS,
  createDemoWorld,
  prepareArena,
  tickWorld,
  issueMove,
  issueGather,
  issueBuild,
  issueAttack,
  issueDefend,
  placeBuilding,
  queueUnit,
  cancelQueueUnit,
  queueResearch,
  setRally,
  isBuildingComplete,
  buildingById,
  canCommandUnit,
  transferResources,
  removePlayerAssets,
  applyHelperCommand,
  applyManualControl,
  ensureHelpers,
  celebrateTransfer,
  tradeAtMarket,
  removeOwnUnit,
  removeOwnBuilding,
  SUB,
  getUnitWork,
  getUnitGatherType,
  worldChecksum
} from "../public/js/shared/world.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 8092);
const SAVES_DIR = process.env.SAVES_DIR
  ? path.resolve(process.env.SAVES_DIR)
  : path.join(__dirname, "..", "saves");
const PERF_LOG_DIR = process.env.PERF_LOG_DIR
  ? path.resolve(process.env.PERF_LOG_DIR)
  : path.join(__dirname, "..", "logs");

fs.mkdirSync(SAVES_DIR, { recursive: true });
fs.mkdirSync(PERF_LOG_DIR, { recursive: true });

// Последний страховочный обработчик: логируем необработанные ошибки, не роняя
// процесс со всеми активными комнатами (pm2 всё равно перезапустит при падении).
process.on("uncaughtException", (error) => {
  console.error("[v2] uncaughtException:", error);
});
process.on("unhandledRejection", (reason) => {
  console.error("[v2] unhandledRejection:", reason);
});

const MAX_PLAYERS = 6;
const MAX_SPECTATORS = 4;
const MAX_ROOMS = 50;
const SNAPSHOT_EVERY = 2;
// Если сокет не успевает принимать снапшоты (медленный канал), не копим
// устаревшие кадры в очереди: пропускаем обычные снапшоты до её разгрузки.
const SNAPSHOT_BACKLOG_LIMIT = 32 * 1024;
const DISCONNECT_GRACE_MS = 60_000;
const BOT_TRUCE_TICKS = 6000;
const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BOT_DIFFICULTIES = ["easy", "medium", "hard"];
const RAID_MAP_ID = "frontier";
const RAID_MAX_SEATS = 2;
const SAVE_VERSION = 1;
const MAX_SAVES = 50;
const SAVE_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const rooms = new Map();
// Старые коды комнат после потери хозяина ведут в переименованную комнату.
const codeRedirects = new Map();
const CODE_REDIRECT_MS = 10 * 60_000;

function resolveRoomCode(code) {
  const room = rooms.get(code);
  if (room) return { room, code };
  const redirect = codeRedirects.get(code);
  if (!redirect) return { room: null, code };
  if (Date.now() > redirect.expiresAt) {
    codeRedirects.delete(code);
    return { room: null, code };
  }
  return { room: rooms.get(redirect.code) || null, code: redirect.code };
}

function savePath(code) {
  return path.join(SAVES_DIR, `${code}.json`);
}

function serializeWorld(world) {
  return {
    map: {
      ...world.map,
      tiles: Array.from(world.map.tiles)
    },
    blocked: Array.from(world.blocked),
    buildings: world.buildings.map((building) => ({
      ...building,
      queue: building.queue.map((item) => ({ ...item }))
    })),
    units: world.units.map((unit) => ({
      ...unit,
      path: unit.path.map((point) => ({ ...point }))
    })),
    resourceNodes: world.resourceNodes.map((node) => ({ ...node })),
    players: world.players.map((player) => ({
      ...player,
      resources: { ...player.resources },
      techs: { ...player.techs },
      research: player.research ? { ...player.research } : null,
      researchQueue: Array.isArray(player.researchQueue)
        ? [...player.researchQueue]
        : [],
      market: { food: 0, wood: 0, stone: 0, iron: 0, ...(player.market || {}) }
    })),
    deposits: world.deposits || [],
    effects: world.effects.map((effect) => ({ ...effect })),
    result: world.result,
    ai: Array.isArray(world.ai) ? world.ai.map((ai) => ({ ...ai })) : null,
    passiveOwners: Array.from(world.passiveOwners || []),
    nextUnitId: world.nextUnitId,
    nextBuildingId: world.nextBuildingId,
    nextResourceId: world.nextResourceId,
    terrainVersion: world.terrainVersion,
    tick: world.tick,
    assistCursor: world.assistCursor || 0,
    mode: world.mode || "standard",
    raids: world.raids ? JSON.parse(JSON.stringify(world.raids)) : null
  };
}

function deserializeWorld(data) {
  const map = {
    ...data.map,
    tiles: Uint8Array.from(data.map.tiles || [])
  };
  const world = {
    ...data,
    map,
    blocked: Uint8Array.from(data.blocked || []),
    resourceByTile: new Map(),
    passiveOwners: new Set(data.passiveOwners || []),
    terrainChanges: [],
    buildings: data.buildings.map((building) => ({
      ...building,
      queue: building.queue ? building.queue.map((item) => ({ ...item })) : []
    })),
    units: data.units.map((unit) => ({
      ...unit,
      path: unit.path ? unit.path.map((point) => ({ ...point })) : []
    })),
    resourceNodes: data.resourceNodes.map((node) => ({
      ...node,
      tier: node.tier === "rich" ? "normal" : node.tier,
      depositId: null,
      speedMultiplier: node.tier === "rich" ? 1 : node.speedMultiplier
    })),
    players: data.players.map((player) => ({
      ...player,
      resources: { ...player.resources },
      techs: { ...player.techs },
      research: player.research ? { ...player.research } : null,
      researchQueue: Array.isArray(player.researchQueue)
        ? [...player.researchQueue]
        : [],
      market: { food: 0, wood: 0, stone: 0, iron: 0, ...(player.market || {}) }
    })),
    effects: data.effects ? data.effects.map((effect) => ({ ...effect })) : [],
    ai: Array.isArray(data.ai) ? data.ai.map((ai) => ({ ...ai })) : null,
    mode: data.mode || "standard",
    raids: data.raids || null
  };
  for (const node of world.resourceNodes) {
    world.resourceByTile.set(node.ty * map.width + node.tx, node);
    // В старых сохранениях руда перекрывала проход; теперь она проходима.
    // Клетки под обычными зданиями (например, фермой) остаются закрытыми.
    const covered = world.buildings.some(
      (building) =>
        building.kind !== "mine" &&
        building.kind !== "farm" &&
        node.tx >= building.tx &&
        node.tx < building.tx + building.w &&
        node.ty >= building.ty &&
        node.ty < building.ty + building.h
    );
    if (!covered) world.blocked[node.ty * map.width + node.tx] = 0;
  }
  // Поля ферм проходимы (в старых сохранениях клетки могли остаться закрытыми).
  for (const building of world.buildings) {
    if (building.kind !== "farm") continue;
    for (let y = building.ty; y < building.ty + building.h; y++) {
      for (let x = building.tx; x < building.tx + building.w; x++) {
        if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
        world.blocked[y * map.width + x] = 0;
      }
    }
  }
  return world;
}

function readSave(code) {
  try {
    const raw = fs.readFileSync(savePath(code), "utf8");
    const save = JSON.parse(raw);
    if (!save || save.version !== SAVE_VERSION || !save.world) return null;
    return save;
  } catch {
    return null;
  }
}

const SAVES_CACHE_TTL_MS = 1500;
let savesCache = { at: 0, saves: [] };

function invalidateSavesCache() {
  savesCache.at = 0;
}

function listSaves() {
  const now = Date.now();
  if (savesCache.at && now - savesCache.at < SAVES_CACHE_TTL_MS) {
    return savesCache.saves;
  }
  cleanOldSaves();
  try {
    const files = fs.readdirSync(SAVES_DIR).filter((file) => file.endsWith(".json"));
    const saves = [];
    for (const file of files) {
      try {
        const save = JSON.parse(fs.readFileSync(path.join(SAVES_DIR, file), "utf8"));
        if (!save || save.version !== SAVE_VERSION) continue;
        const active = rooms.get(save.code);
        let joinable = false;
        let openSeats = 0;
        if (active && !active.world) {
          openSeats = Array.from({ length: active.maxSeats }, (_, slot) => slot).filter(
            (slot) => seatKind(active, slot) === "open"
          ).length;
          const hasSavedSeat = active.players.some(
            (player) =>
              player.slot !== (active.hostSlot ?? 0) &&
              !player.connected &&
              !player.removed
          );
          joinable = openSeats > 0 || hasSavedSeat;
        }
        saves.push({
          roomCode: save.code,
          savedAt: save.savedAt,
          mapId: save.mapId,
          mapName: save.mapName || save.mapId,
          hostName: save.hostName,
          hostSlot: save.hostSlot,
          seats: save.seats?.length || 0,
          active: Boolean(active && active.world && !active.world.result),
          loaded: Boolean(active && !active.world),
          joinable,
          openSeats
        });
      } catch {
        // ignore broken save
      }
    }
    saves.sort((first, second) => second.savedAt - first.savedAt);
    const result = saves.slice(0, MAX_SAVES);
    savesCache = { at: now, saves: result };
    return result;
  } catch {
    return savesCache.saves;
  }
}

function cleanOldSaves() {
  try {
    const files = fs
      .readdirSync(SAVES_DIR)
      .filter((file) => file.endsWith(".json"))
      .map((file) => ({
        file,
        time: fs.statSync(path.join(SAVES_DIR, file)).mtimeMs
      }))
      .sort((first, second) => second.time - first.time);
    for (const entry of files.slice(MAX_SAVES)) {
      fs.unlinkSync(path.join(SAVES_DIR, entry.file));
    }
    const cutoff = Date.now() - SAVE_TTL_MS;
    for (const entry of files) {
      if (entry.time >= cutoff) continue;
      const code = entry.file.replace(/\.json$/i, "");
      if (rooms.has(code)) continue;
      const filePath = path.join(SAVES_DIR, entry.file);
      if (!fs.existsSync(filePath)) continue;
      fs.unlinkSync(filePath);
    }
  } catch {
    // ignore
  }
}

const app = express();
app.disable("x-powered-by");

// Диагностика производительности с клиента (?perf=1 на тестовой версии).
// Пишем батчи в logs/perf-YYYY-MM-DD.jsonl, чтобы разбирать подвисания с телефона.
function perfLogFile(req) {
  const dayParam = String(req.query.day || "");
  const day = /^\d{4}-\d{2}-\d{2}$/.test(dayParam)
    ? dayParam
    : new Date().toISOString().slice(0, 10);
  return path.join(PERF_LOG_DIR, `perf-${day}.jsonl`);
}

app.post("/api/client-perf", express.json({ limit: "512kb" }), (req, res) => {
  if (req.query.perf !== "1") {
    res.status(204).end();
    return;
  }
  const body = req.body;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    res.status(400).json({ ok: false });
    return;
  }
  const line = JSON.stringify({
    receivedAt: new Date().toISOString(),
    remote: req.ip,
    ...body
  });
  fs.appendFile(perfLogFile(req), `${line}\n`, (error) => {
    if (error) console.error("[v2] perf log write failed:", error.message);
  });
  res.json({ ok: true });
});

app.get("/api/client-perf/log", (req, res) => {
  if (req.query.key !== "bz2-diag-2026") {
    res.status(404).end();
    return;
  }
  try {
    const text = fs.readFileSync(perfLogFile(req), "utf8");
    const session = String(req.query.session || "");
    const limit = Math.min(5000, Math.max(1, Number(req.query.limit) || 300));
    let lines = text.trim() ? text.trim().split("\n") : [];
    if (session) lines = lines.filter((line) => line.includes(`"sessionId":"${session}"`));
    res.type("text/plain; charset=utf-8").send(lines.slice(-limit).join("\n"));
  } catch {
    res.type("text/plain; charset=utf-8").send("");
  }
});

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

const wss = new WebSocketServer({
  server: httpServer,
  maxPayload: 64 * 1024,
  // Снапшоты — повторяющийся JSON; сжатие сильно уменьшает трафик на мобильных
  // и медленных каналах (браузер поддерживает permessage-deflate автоматически).
  perMessageDeflate: {
    threshold: 512,
    zlibDeflateOptions: { level: 1 },
    clientNoContextTakeover: true,
    serverNoContextTakeover: true
  }
});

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
    team: room.mode === "raids" ? 1 : human?.team ?? bot?.team ?? defaultTeam(slot),
    color:
      human?.color ??
      bot?.color ??
      (room.mode === "raids"
        ? roomPalette(room)[slot % roomPalette(room).length].id
        : defaultColor(slot)),
    colorLocked: human ? Boolean(human.colorLocked) : Boolean(bot?.colorLocked),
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
    hostSlot: room.hostSlot ?? 0,
    resumeMode: Boolean(room.resumeMode),
    mode: room.mode || "standard",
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

function roomPalette(room) {
  // В «Набегах» красный закреплён за нападающими.
  return room.mode === "raids"
    ? PLAYER_COLORS.filter((color) => color.id !== "red")
    : PLAYER_COLORS;
}

function nextFreeColor(room, excludeSlots = []) {
  const excluded = new Set(excludeSlots);
  const used = new Set();
  for (const player of room.players) {
    if (!excluded.has(player.slot)) used.add(player.color);
  }
  for (const [slot, bot] of room.bots) {
    if (!excluded.has(slot)) used.add(bot.color);
  }
  const palette = roomPalette(room);
  return palette.find((color) => !used.has(color.id))?.id || palette[0].id;
}

function firstFreeColor(room, slot) {
  const palette = roomPalette(room);
  const preferred =
    palette.find((color) => color.id === defaultColor(slot))?.id || palette[0].id;
  const used = new Set(
    [...room.players, ...room.bots.values()].map((item) => item.color)
  );
  if (!used.has(preferred)) return preferred;
  return palette.find((color) => !used.has(color.id))?.id || preferred;
}

function sanitizeRaidsColors(room) {
  const palette = roomPalette(room);
  const used = new Set();
  for (const player of [...room.players].sort((first, second) => first.slot - second.slot)) {
    let color = player.color;
    if (!palette.some((item) => item.id === color) || used.has(color)) {
      const preferred = palette[player.slot % palette.length].id;
      color = !used.has(preferred)
        ? preferred
        : palette.find((item) => !used.has(item.id))?.id || preferred;
      player.color = color;
    }
    used.add(color);
  }
}

function applyRaidsRoom(room) {
  room.mode = "raids";
  room.mapId = RAID_MAP_ID;
  room.maxSeats = RAID_MAX_SEATS;
  room.bots.clear();
  room.closed.clear();
  for (const player of room.players) {
    player.team = 1;
    player.colorLocked = false;
  }
  sanitizeRaidsColors(room);
}

function applyStandardRoom(room) {
  room.mode = "standard";
  const preset = getMapPreset(room.mapId);
  room.maxSeats = preset.maxPlayers;
  room.bots.clear();
  room.closed.clear();
  for (const player of room.players) {
    player.team = defaultTeam(player.slot);
    player.color = defaultColor(player.slot);
    player.colorLocked = false;
  }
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
    hostSlot: room.hostSlot ?? 0,
    mode: world.mode || "standard",
    raids: world.raids || null,
    players: world.players.map((player) => ({
      id: player.id,
      team: player.team,
      color: player.color,
      name: player.name,
      bot: player.bot,
      raider: Boolean(player.raider),
      difficulty: player.difficulty,
      allowAllyControl: player.allowAllyControl,
      resources: { ...player.resources },
      techs: { ...player.techs },
      research: player.research ? { ...player.research } : null,
      researchQueue: Array.isArray(player.researchQueue)
        ? [...player.researchQueue]
        : [],
      market: { food: 0, wood: 0, stone: 0, iron: 0, ...(player.market || {}) },
      marketCooldown: player.marketCooldown || 0,
      age: player.age || 0,
      helpers: player.bot ? player.helpers || null : ensureHelpers(player)
    })),
    units: world.units.map((unit) => {
      const work = getUnitWork(world, unit);
      return {
        id: unit.id,
        type: unit.type,
        owner: unit.owner,
        team: unit.team,
        x: unit.x,
        y: unit.y,
        hp: unit.hp,
        maxHp: unit.maxHp,
        cooldown: unit.cooldown || 0,
        carry: unit.carry,
        carryType: unit.carryType,
        hidden: Boolean(unit.hidden),
        manual: Boolean(unit.manual),
        defendOrder: unit.defendOrder ? { ...unit.defendOrder } : null,
        task: unit.task?.type || null,
        taskPhase: unit.task?.phase || null,
        gatherNodeId: unit.task?.type === "gather" ? unit.task.resourceId : null,
        gatherType: getUnitGatherType(world, unit),
        work: work?.action || null,
        workX: work?.x ?? null,
        workY: work?.y ?? null,
        moving: unit.path.length > 0
      };
    }),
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
    commandAcks: room.ackedCommands?.size
      ? Object.fromEntries(room.ackedCommands)
      : undefined,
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
  const raw = JSON.stringify(message);
  const deliver = (socket) => {
    if (!socket || socket.readyState !== 1) return;
    if (
      !fullResources &&
      !message.result &&
      (socket.bufferedAmount || 0) > SNAPSHOT_BACKLOG_LIMIT
    ) {
      return;
    }
    socket.send(raw);
  };
  for (const player of room.players) {
    if (player.connected) deliver(player.ws);
  }
  for (const spectator of room.spectators) {
    if (spectator.connected) deliver(spectator.ws);
  }
}

function closeRoom(room, reason, code = null) {
  if (room.interval) clearInterval(room.interval);
  if (room.cleanupTimer) clearTimeout(room.cleanupTimer);
  for (const entry of room.disconnectTimers?.values() || []) clearTimeout(entry.timer);
  for (const entry of room.pendingReturns?.values() || []) clearTimeout(entry.timer);
  for (const entry of room.pendingJoins?.values() || []) clearTimeout(entry.timer);
  room.disconnectTimers?.clear();
  room.pendingReturns?.clear();
  room.pendingJoins?.clear();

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

function roomMessage(room, message) {
  for (const player of room.players) {
    if (player.connected) send(player.ws, message);
  }
  for (const spectator of room.spectators) {
    if (spectator.connected) send(spectator.ws, message);
  }
}

function hostMessage(room, message) {
  const host = room.players.find((player) => player.slot === (room.hostSlot ?? 0));
  if (host?.connected) send(host.ws, message);
}

function clearDisconnectTimer(room, player) {
  const entry = room.disconnectTimers.get(player.slot);
  if (entry) {
    clearTimeout(entry.timer);
    room.disconnectTimers.delete(player.slot);
  }
  player.disconnectDeadline = null;
}

function setPassive(room, player, passive) {
  player.passive = Boolean(passive);
  if (room.world) {
    if (!room.world.passiveOwners) room.world.passiveOwners = new Set();
    if (player.passive) room.world.passiveOwners.add(player.slot);
    else room.world.passiveOwners.delete(player.slot);
  }
}

function startDisconnectGrace(room, player, graceMs, kind) {
  clearDisconnectTimer(room, player);
  if (room.world) setPassive(room, player, true);
  player.ready = false;
  player.connected = false;
  player.disconnectKind = kind;
  player.returnRequiresApproval = false;
  player.blocked = false;
  room.returnAttempts.delete(player.slot);
  const deadline = Date.now() + graceMs;
  player.disconnectDeadline = deadline;

  const timer = setTimeout(() => handleGraceExpired(room, player), graceMs);
  room.disconnectTimers.set(player.slot, { timer, deadline, kind });

  roomMessage(room, {
    type: "disconnectState",
    seat: player.slot,
    name: player.name,
    deadline,
    graceMs,
    kind,
    host: player.slot === (room.hostSlot ?? 0)
  });
}

function detachBot(room, slot) {
  if (!room.world) return;
  room.gameBots?.delete(slot);
  room.bots.delete(slot);
  if (Array.isArray(room.world.ai)) {
    room.world.ai = room.world.ai.filter((ai) => ai.owner !== slot);
    if (room.world.ai.length === 0) room.world.ai = null;
  }
  const player = room.world.players.find((item) => item.id === slot);
  if (player) player.bot = false;
}

function attachBot(room, slot) {
  if (!room.world) return;
  const player = room.world.players.find((item) => item.id === slot);
  if (!player) return;
  player.bot = true;
  player.difficulty = player.difficulty || "medium";
  room.gameBots?.add(slot);
  const list = Array.isArray(room.world.ai) ? room.world.ai : [];
  if (!list.some((ai) => ai.owner === slot)) {
    list.push({
      owner: slot,
      team: player.team,
      difficulty: player.difficulty,
      decisionTimer: (slot * 9) % 30,
      attackTimer: 0,
      unitToggle: 0,
      villagerCursor: 0,
      truceUntil: 0
    });
  }
  room.world.ai = list;
}

function removeLivePlayer(room, player) {
  player.removed = true;
  player.connected = false;
  player.passive = false;
  clearDisconnectTimer(room, player);
  const pendingReturn = room.pendingReturns.get(player.slot);
  if (pendingReturn) {
    clearTimeout(pendingReturn.timer);
    room.pendingReturns.delete(player.slot);
    if (pendingReturn.socket) {
      send(pendingReturn.socket, {
        type: "error",
        code: "removed",
        message: "Хозяин убрал игрока из игры"
      });
      pendingReturn.socket.meta = { roomCode: null };
    }
  }
  room.returnAttempts.delete(player.slot);
  room.gameBots?.delete(player.slot);
  room.bots.delete(player.slot);
  if (room.world) {
    removePlayerAssets(room.world, player.slot);
    room.world.passiveOwners?.delete(player.slot);
  }
  room.players = room.players.filter((item) => item !== player);
  roomMessage(room, {
    type: "playerRemoved",
    seat: player.slot,
    name: player.name
  });
}

function chooseNewHost(room) {
  const candidates = room.players
    .filter((player) => player.connected && player.slot !== (room.hostSlot ?? 0))
    .sort((first, second) => first.slot - second.slot);
  return candidates[0] || null;
}

function handleHostLoss(room, host) {
  if (host.removed) return;
  clearDisconnectTimer(room, host);
  removePlayerAssets(room.world, host.slot);
  host.removed = true;
  host.connected = false;
  host.passive = false;
  room.players = room.players.filter((player) => player !== host);
  room.gameBots?.delete(host.slot);
  room.bots.delete(host.slot);
  room.world?.passiveOwners?.delete(host.slot);

  const newHost = chooseNewHost(room);
  if (!newHost) {
    closeRoom(room, "Хозяин покинул игру", "hostLeft");
    return;
  }

  const oldCode = room.code;
  let newCode = makeRoomCode();
  while (rooms.has(newCode)) newCode = makeRoomCode();
  rooms.delete(oldCode);
  room.code = newCode;
  room.hostSlot = newHost.slot;
  rooms.set(newCode, room);
  codeRedirects.set(oldCode, {
    code: newCode,
    expiresAt: Date.now() + CODE_REDIRECT_MS
  });

  for (const player of room.players) {
    if (player.ws) player.ws.meta = { roomCode: newCode, slot: player.slot };
  }
  for (const spectator of room.spectators) {
    if (spectator.ws) spectator.ws.meta = { roomCode: newCode, spectatorId: spectator.id };
  }

  roomMessage(room, {
    type: "hostLost",
    oldCode,
    roomCode: newCode,
    hostSlot: newHost.slot,
    hostName: host.name,
    message: `Хозяин ${host.name} выбыл. Новый хозяин — ${newHost.name}. Код комнаты изменён.`
  });
}

function handleGraceExpired(room, player) {
  if (player.connected || player.removed) return;
  room.disconnectTimers.delete(player.slot);

  if (player.slot === (room.hostSlot ?? 0)) {
    handleHostLoss(room, player);
    return;
  }

  player.awaitingDecision = true;
  player.returnRequiresApproval = true;
  hostMessage(room, {
    type: "playerTimeout",
    seat: player.slot,
    name: player.name
  });
  roomMessage(room, {
    type: "playerGraceExpired",
    seat: player.slot,
    name: player.name
  });
}

function handleHostSeatAction(room, host, message) {
  if (host.slot !== (room.hostSlot ?? 0)) return;
  const seat = Number(message.seat);
  const player = room.players.find((item) => item.slot === seat);
  if (!player || player.connected || player.removed) return;
  const action = message.action;

  if (action === "remove") {
    removeLivePlayer(room, player);
    return;
  }

  if (action === "passive") {
    player.awaitingDecision = false;
    player.returnRequiresApproval = true;
    player.botTakeover = false;
    detachBot(room, seat);
    setPassive(room, player, true);
    roomMessage(room, { type: "seatUpdated", seat, mode: "passive" });
    return;
  }

  if (action === "bot") {
    player.awaitingDecision = false;
    player.returnRequiresApproval = true;
    player.botTakeover = true;
    setPassive(room, player, false);
    attachBot(room, seat);
    roomMessage(room, { type: "seatUpdated", seat, mode: "bot" });
  }
}

function resolveReturnRequest(room, host, message) {
  if (host.slot !== (room.hostSlot ?? 0)) return;
  const seat = Number(message.seat);
  const pending = room.pendingReturns.get(seat);
  const player = room.players.find((item) => item.slot === seat);
  if (!pending || !player) return;

  clearTimeout(pending.timer);
  room.pendingReturns.delete(seat);
  hostMessage(room, { type: "returnRequestClosed", seat });
  const approve = Boolean(message.approve);

  if (approve && !player.removed) {
    detachBot(room, seat);
    player.awaitingDecision = false;
    player.connected = true;
    player.ws = pending.socket;
    player.ws.meta = { roomCode: room.code, slot: seat };
    setPassive(room, player, false);
    player.returnRequiresApproval = false;
    player.blocked = false;
    player.botTakeover = false;
    room.returnAttempts.delete(seat);
    send(player.ws, {
      type: "returnApproved",
      roomCode: room.code,
      seat,
      slot: seat,
      team: player.team,
      color: player.color,
      hostSlot: room.hostSlot ?? 0,
      seatToken: player.seatToken,
      build: BUILD,
      mode: room.mode || "standard",
      map: matchMapMessage(room.world.map)
    });
    send(player.ws, snapshotMessage(room, true));
    roomMessage(room, {
      type: "disconnectCleared",
      seat,
      name: player.name
    });
    return;
  }

  const attempts = (room.returnAttempts.get(seat) || 0) + 1;
  room.returnAttempts.set(seat, attempts);
  send(pending.socket, {
    type: "returnDenied",
    seat,
    attempts,
    remaining: Math.max(0, 2 - attempts),
    blocked: attempts >= 2
  });
  pending.socket.meta = { roomCode: null };
  if (attempts >= 2) player.blocked = true;
}


function matchMapMessage(map) {
  return {
    id: map.id || "duel",
    name: map.name || "Карта",
    width: map.width,
    height: map.height,
    seed: map.seed,
    spawns: map.spawns,
    ...(map.raid ? { raid: map.raid } : {})
  };
}

function applyResumeSeats(room, world) {
  const seats = lobbySeats(room).filter(
    (seat) => seat.kind === "human" || seat.kind === "bot"
  );
  const active = new Set(seats.map((seat) => seat.slot));

  for (const player of [...world.players]) {
    // Набегающие — служебная сторона режима, их не удаляем при возврате в матч.
    if (player.raider) continue;
    if (!active.has(player.id)) removePlayerAssets(world, player.id);
  }

  const oldAi = new Map((world.ai || []).map((ai) => [ai.owner, ai]));
  const nextAi = [];

  for (const seat of seats) {
    const player = world.players.find((item) => item.id === seat.slot);
    if (!player) continue;
    player.team = room.mode === "raids" ? 1 : seat.team;
    player.color = seat.color;
    player.name = seat.name;
    player.bot = seat.kind === "bot";
    player.difficulty = seat.difficulty || "medium";
    player.allowAllyControl = Boolean(seat.allowAllyControl);
    player.passive = false;
    if (player.bot) {
      const existing = oldAi.get(seat.slot);
      nextAi.push({
        owner: seat.slot,
        team: seat.team,
        difficulty: player.difficulty,
        decisionTimer: existing?.decisionTimer || (seat.slot * 9) % 30,
        attackTimer: existing?.attackTimer || 0,
        unitToggle: existing?.unitToggle || 0,
        villagerCursor: existing?.villagerCursor || 0,
        truceUntil: existing?.truceUntil || 0
      });
    }
  }

  world.ai = nextAi.length > 0 ? nextAi : null;
  world.passiveOwners = new Set();
}

function startMatch(room, resumeWorld = null) {
  if (room.world) return;

  const raidsMode = room.mode === "raids";
  const seats = lobbySeats(room).filter((seat) =>
    raidsMode ? seat.kind === "human" : seat.kind === "human" || seat.kind === "bot"
  );
  const activeTeams = new Set(seats.map((seat) => seat.team));

  if (raidsMode) {
    if (seats.length < 1 || seats.length > RAID_MAX_SEATS) return;
  } else {
    if (seats.length < 2) {
      return;
    }
    if (activeTeams.size < 2) {
      return;
    }
  }

  let world;
  if (resumeWorld) {
    world = resumeWorld;
    applyResumeSeats(room, world);
    if (raidsMode) world.mode = "raids";
  } else if (raidsMode) {
    const map = createPresetMap(RAID_MAP_ID);
    const specs = seats.map((seat) => ({
      id: seat.slot,
      team: 1,
      color: seat.color,
      name: seat.name,
      bot: false,
      difficulty: "medium",
      allowAllyControl: seat.allowAllyControl
    }));
    world = prepareArena(
      createDemoWorld(map, {
        seats: specs,
        ai: false,
        raids: { playerCount: specs.length }
      })
    );
  } else {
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

    world = prepareArena(createDemoWorld(map, { seats: specs, ai: false }));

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
  }

  room.gameBots = raidsMode
    ? new Set()
    : new Set(seats.filter((seat) => seat.kind === "bot").map((seat) => seat.slot));
  room.savedWorld = null;
  room.resumeMode = false;
  room.world = world;
  room.pending = [];
  room.ackedCommands = new Map();
  room.prevResources = new Map();
  room.tickCounter = 0;
  room.resultSent = false;

  for (const player of room.players) {
    if (!player.connected) continue;
    send(player.ws, {
      type: "matchStart",
      roomCode: room.code,
      hostSlot: room.hostSlot ?? 0,
      seat: player.slot,
      slot: player.slot,
      team: player.team,
      color: player.color,
      spectator: false,
      build: BUILD,
      mode: room.mode || "standard",
      map: matchMapMessage(world.map)
    });
  }

  for (const spectator of room.spectators) {
    if (!spectator.connected) continue;
    send(spectator.ws, {
      type: "matchStart",
      roomCode: room.code,
      hostSlot: room.hostSlot ?? 0,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      mode: room.mode || "standard",
      map: matchMapMessage(world.map)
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

// Управление союзными войсками — только ручное: приказ союзника переводит
// бойца в ручной режим и выводит его из-под военачальника владельца.
function markAllyManualOrder(world, player, units) {
  for (const unit of units) {
    if (!unit || unit.owner === player.slot) continue;
    unit.manual = true;
    unit.warlordDefense = false;
  }
}

function applyCommand(room, player, command) {
  const world = room.world;
  if (!world || !command || typeof command.action !== "string") return;

  if (command.action === "move") {
    const tx = command.tx | 0;
    const ty = command.ty | 0;
    if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) return;
    const units = commandableUnits(world, player, command.unitIds);
    markAllyManualOrder(world, player, units);
    issueMove(world, units.map((unit) => unit.id), tx, ty);
    return;
  }

  if (command.action === "gather") {
    const units = commandableUnits(world, player, command.unitIds).filter(
      (unit) => unit.type === "villager"
    );
    if (units.length === 0 || !Number.isInteger(command.resourceId)) return;
    markAllyManualOrder(world, player, units);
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
    markAllyManualOrder(world, player, units);
    issueBuild(world, units.map((unit) => unit.id), building.id);
    return;
  }

  if (command.action === "attack") {
    const targetKind = command.targetKind === "building" ? "building" : "unit";
    if (!Number.isInteger(command.targetId)) return;
    const units = commandableUnits(world, player, command.unitIds);
    markAllyManualOrder(world, player, units);
    issueAttack(world, units.map((unit) => unit.id), targetKind, command.targetId);
    return;
  }

  if (command.action === "defend") {
    const units = commandableUnits(world, player, command.unitIds).filter(
      (unit) => Boolean(UNIT_DEFS[unit.type]?.military)
    );
    if (units.length === 0) return;
    const ids = units.map((unit) => unit.id);
    if (command.targetKind === "building") {
      const building = buildingById(world, Number(command.targetId));
      if (!building || building.team !== player.team) return;
      issueDefend(world, ids, { kind: "building", id: building.id });
      return;
    }
    if (command.targetKind === "unit") {
      const target = world.units.find(
        (unit) => unit.id === Number(command.targetId) && unit.team === player.team
      );
      if (!target) return;
      issueDefend(world, ids, { kind: "unit", id: target.id });
      return;
    }
    const tx = Number(command.tx) | 0;
    const ty = Number(command.ty) | 0;
    if (tx < 0 || ty < 0 || tx >= world.map.width || ty >= world.map.height) return;
    issueDefend(world, ids, { kind: "point", x: tx, y: ty });
    return;
  }

  if (command.action === "train") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.owner !== player.slot) return;
    queueUnit(world, building.id, command.unitType);
    return;
  }

  if (command.action === "cancelTrain") {
    const building = buildingById(world, command.buildingId);
    if (!building || building.owner !== player.slot) return;
    cancelQueueUnit(world, building.id, command.unitType);
    return;
  }

  if (command.action === "research") {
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

  if (command.action === "manual") {
    if (!Array.isArray(command.unitIds)) return;
    const units = commandableUnits(world, player, command.unitIds);
    if (units.length === 0) return;
    applyManualControl(
      world,
      player.slot,
      units.map((unit) => unit.id),
      Boolean(command.manual)
    );
    return;
  }

  if (command.action === "helper") {
    if (!["manager", "warlord", "organizer"].includes(command.helper)) return;
    applyHelperCommand(
      world,
      player.slot,
      command.helper,
      command.command,
      command.payload || {}
    );
    return;
  }

  if (command.action === "trade") {
    const result = tradeAtMarket(
      world,
      player.slot,
      Number(command.marketId),
      command.resource,
      command.direction,
      command.lots
    );
    if (result) {
      send(player.ws, {
        type: "notice",
        code: "tradeDone",
        params: {
          resource: result.resource,
          amount: result.amount,
          gold: result.gold,
          direction: result.direction
        },
        message: "Сделка на рынке совершена"
      });
    }
    return;
  }

  if (command.action === "demolish") {
    if (command.targetKind === "building") {
      removeOwnBuilding(world, player.slot, Number(command.buildingId));
    } else if (Array.isArray(command.unitIds)) {
      for (const id of command.unitIds) {
        removeOwnUnit(world, player.slot, Number(id));
      }
    }
    return;
  }

  if (command.action === "transfer") {    const target = Number(command.toSeat);
    if (!Number.isInteger(target)) return;
    if (transferResources(world, player.slot, target, command.amounts)) {
      celebrateTransfer(world, player.slot);
      celebrateTransfer(world, target);
      const recipient = room.players.find((item) => item.slot === target);
      send(player.ws, {
        type: "notice",
        code: "transferSent",
        params: { name: recipient?.name || "" },
        message: "Ресурсы отправлены союзнику"
      });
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
            !unit.manual &&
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
    markAllyManualOrder(world, player, units);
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
    if (Number.isInteger(entry.seq)) {
      if (!room.ackedCommands) room.ackedCommands = new Map();
      const slot = entry.player?.slot;
      const prev = room.ackedCommands.get(slot);
      const session = entry.session || null;
      if (
        !prev ||
        prev.session !== session ||
        entry.seq > prev.seq
      ) {
        room.ackedCommands.set(slot, { session, seq: entry.seq });
      }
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

  const wantedMode = message.mode === "raids" ? "raids" : "standard";
  const preset = getMapPreset(wantedMode === "raids" ? RAID_MAP_ID : message.mapId);
  const code = makeRoomCode();
  const player = {
    slot: 0,
    team: wantedMode === "raids" ? 1 : defaultTeam(0),
    color: defaultColor(0),
    colorLocked: false,
    allowAllyControl: false,
    passive: false,
    blocked: false,
    removed: false,
    name: sanitizeName(message.name),
    seatToken: makeSeatToken(),
    ws: socket,
    ready: false,
    connected: true
  };

  const room = {
    code,
    originalCode: code,
    hostSlot: 0,
    mode: wantedMode,
    mapId: wantedMode === "raids" ? RAID_MAP_ID : preset.id,
    maxSeats: wantedMode === "raids" ? RAID_MAX_SEATS : preset.maxPlayers,
    players: [player],
    bots: new Map(),
    closed: new Set(),
    gameBots: new Set(),
    spectators: [],
    disconnectTimers: new Map(),
    returnAttempts: new Map(),
    pendingReturns: new Map(),
    pendingJoins: new Map(),
    joinAttempts: new Map(),
    joinBlocked: new Set(),
    pendingSpectators: new Map(),
    world: null,
    interval: null,
    pending: [],
    ackedCommands: new Map(),
    prevResources: new Map(),
    tickCounter: 0,
    resultSent: false,
    cleanupTimer: null
  };

  if (wantedMode === "raids") {
    applyRaidsRoom(room);
  }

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
      hostSlot: room.hostSlot ?? 0,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      mode: room.mode || "standard",
      map: matchMapMessage(room.world.map)
    });
    send(socket, snapshotMessage(room, true));
  } else {
    send(socket, lobbyMessage(room));
    broadcastLobby(room);
  }
}

function pickJoinSlot(room, openSlots) {
  // Игроки занимают первое свободное место по порядку: 2, 3, 4...
  return openSlots[0];
}

function handleSaveGame(socket, room, player) {
  if (!room.world) {
    send(socket, { type: "error", message: "Сохранить можно только идущую игру" });
    return;
  }
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Игру сохраняет хозяин комнаты" });
    return;
  }

  const seats = lobbySeats(room).map((seat) => {
    const human = room.players.find((item) => item.slot === seat.slot);
    const worldPlayer = room.world?.players.find((item) => item.id === seat.slot);
    if (human?.botTakeover) {
      return {
        ...seat,
        kind: "bot",
        name: botName(seat.slot),
        difficulty: worldPlayer?.difficulty || "medium",
        seatToken: null
      };
    }
    return {
      ...seat,
      seatToken: human?.seatToken || null
    };
  });

  const preset = getMapPreset(room.mapId);
  const save = {
    version: SAVE_VERSION,
    savedAt: Date.now(),
    code: room.code,
    originalCode: room.originalCode || room.code,
    mapId: room.mapId,
    mapName: preset.name,
    maxSeats: room.maxSeats,
    hostSlot: room.hostSlot ?? 0,
    hostName: player.name,
    hostToken: player.seatToken,
    mode: room.mode || "standard",
    seats,
    world: serializeWorld(room.world)
  };

  try {
    fs.writeFileSync(savePath(room.code), JSON.stringify(save));
    invalidateSavesCache();
    cleanOldSaves();
    send(socket, {
      type: "saveOk",
      roomCode: room.code,
      token: player.seatToken,
      savedAt: save.savedAt,
      mapId: save.mapId,
      mapName: save.mapName
    });
    roomMessage(room, {
      type: "saveAvailable",
      roomCode: room.code,
      savedAt: save.savedAt,
      mapId: save.mapId,
      mapName: save.mapName
    });
    for (const member of room.players) {
      if (member.slot === player.slot || !member.connected || !member.ws) continue;
      send(member.ws, {
        type: "saveSeatToken",
        roomCode: room.code,
        token: member.seatToken,
        seat: member.slot
      });
    }
  } catch (error) {
    send(socket, { type: "error", message: `Не удалось сохранить игру: ${error.message}` });
  }
}

function handleListSaves(socket) {
  send(socket, { type: "savesList", saves: listSaves() });
}

function handleDeleteSave(socket, message) {
  const code = String(message.roomCode || "").trim().toUpperCase();
  const save = readSave(code);
  if (!save) {
    send(socket, { type: "error", message: "Сохранение не найдено" });
    return;
  }
  if (save.hostToken !== message.seatToken) {
    send(socket, {
      type: "error",
      code: "saveForbidden",
      message: "Удалить сохранение может только хозяин"
    });
    return;
  }
  try {
    fs.unlinkSync(savePath(code));
    invalidateSavesCache();
    send(socket, { type: "saveDeleted", roomCode: code });
  } catch (error) {
    send(socket, { type: "error", message: `Не удалось удалить сохранение: ${error.message}` });
  }
}

function handleLoadSave(socket, message) {
  if (socket.meta?.roomCode) {
    send(socket, { type: "error", message: "Сначала выйдите из текущей комнаты" });
    return;
  }
  const code = String(message.roomCode || "").trim().toUpperCase();
  const save = readSave(code);
  if (!save) {
    send(socket, { type: "error", message: "Сохранение не найдено" });
    return;
  }
  if (save.hostToken !== message.seatToken) {
    send(socket, { type: "error", message: "Загрузить сохранение может только хозяин" });
    return;
  }
  if (rooms.has(code)) {
    const existing = rooms.get(code);
    if (existing.world?.result) {
      // Завершённую игру можно переиграть из сохранения.
      closeRoom(existing, "Сохранение загружается заново", "saveReload");
    } else {
      send(socket, { type: "error", message: "Комната с этим кодом уже открыта" });
      return;
    }
  }

  const savedMode = save.mode === "raids" ? "raids" : "standard";
  const preset = getMapPreset(savedMode === "raids" ? RAID_MAP_ID : save.mapId);
  const room = {
    code,
    originalCode: save.originalCode || code,
    hostSlot: save.hostSlot ?? 0,
    mode: savedMode,
    mapId: savedMode === "raids" ? RAID_MAP_ID : preset.id,
    maxSeats:
      savedMode === "raids" ? RAID_MAX_SEATS : save.maxSeats ?? preset.maxPlayers,
    players: [],
    bots: new Map(),
    closed: new Set(),
    gameBots: new Set(),
    spectators: [],
    disconnectTimers: new Map(),
    returnAttempts: new Map(),
    pendingReturns: new Map(),
    pendingJoins: new Map(),
    joinAttempts: new Map(),
    joinBlocked: new Set(),
    pendingSpectators: new Map(),
    world: null,
    savedWorld: deserializeWorld(save.world),
    resumeMode: true,
    interval: null,
    pending: [],
    ackedCommands: new Map(),
    prevResources: new Map(),
    tickCounter: 0,
    resultSent: false,
    cleanupTimer: null
  };

  for (const seat of save.seats || []) {
    if (seat.slot === room.hostSlot) {
      room.players.push({
        slot: seat.slot,
        team: seat.team,
        color: seat.color,
        colorLocked: Boolean(seat.colorLocked),
        allowAllyControl: Boolean(seat.allowAllyControl),
        passive: false,
        blocked: false,
        removed: false,
        name: sanitizeName(seat.name || save.hostName),
        seatToken: save.hostToken,
        ws: socket,
        ready: true,
        connected: true
      });
      continue;
    }
    if (seat.kind === "bot") {
      room.bots.set(seat.slot, {
        team: seat.team,
        color: seat.color,
        colorLocked: Boolean(seat.colorLocked),
        difficulty: seat.difficulty || "medium",
        allowAllyControl: Boolean(seat.allowAllyControl)
      });
      continue;
    }
    if (seat.kind === "closed") {
      room.closed.add(seat.slot);
      continue;
    }
    if (seat.kind === "human" && seat.seatToken) {
      room.players.push({
        slot: seat.slot,
        team: seat.team,
        color: seat.color,
        colorLocked: Boolean(seat.colorLocked),
        allowAllyControl: Boolean(seat.allowAllyControl),
        passive: false,
        blocked: false,
        removed: false,
        name: sanitizeName(seat.name),
        seatToken: seat.seatToken,
        ws: null,
        ready: false,
        connected: false
      });
    }
  }

  if (savedMode === "raids") {
    room.maxSeats = RAID_MAX_SEATS;
    room.bots.clear();
    for (const player of room.players) player.team = 1;
    sanitizeRaidsColors(room);
    if (room.savedWorld) room.savedWorld.mode = "raids";
  }

  rooms.set(code, room);
  try {
    const now = new Date();
    fs.utimesSync(savePath(code), now, now);
  } catch {
    // ignore
  }
  socket.meta = { roomCode: code, slot: room.hostSlot };
  send(socket, {
    type: "saveLoaded",
    roomCode: code,
    hostSlot: room.hostSlot ?? 0,
    seat: room.hostSlot,
    slot: room.hostSlot,
    team: room.players.find((item) => item.slot === room.hostSlot)?.team,
    color: room.players.find((item) => item.slot === room.hostSlot)?.color,
    seatToken: save.hostToken,
    build: BUILD
  });
  broadcastLobby(room);
}

function findJoinableSeat(room) {
  if (!room.world) return null;
  const slots = new Set([...room.bots.keys(), ...(room.gameBots || [])]);
  for (const player of room.players) {
    if (player.passive && !player.connected && !player.removed) {
      slots.add(player.slot);
    }
  }
  const available = [...slots]
    .filter((slot) => room.world.players.some((player) => player.id === slot))
    .sort((first, second) => first - second);
  return available[0] ?? null;
}

function requestJoin(room, socket, name, wants, seat = null) {
  const key = name.toLowerCase();
  if (room.joinBlocked?.has(key)) {
    send(socket, { type: "error", message: "Хозяин отклонил вход два раза" });
    return;
  }
  const attempts = room.joinAttempts?.get(key) || 0;
  if (attempts >= 2) {
    room.joinBlocked?.add(key);
    send(socket, { type: "error", message: "Хозяин отклонил вход два раза" });
    return;
  }
  if (wants === "spectator" && room.spectators.length >= MAX_SPECTATORS) {
    send(socket, { type: "error", message: "Наблюдателей уже 4" });
    return;
  }

  const requestId = crypto.randomBytes(4).toString("hex");
  const expiresAt = Date.now() + 20_000;
  socket.meta = { roomCode: room.code, joinRequestId: requestId };
  const timer = setTimeout(() => {
    resolveJoinRequest(room, { slot: room.hostSlot ?? 0 }, {
      requestId,
      approve: false
    });
  }, 20_000);

  room.pendingJoins.set(requestId, {
    requestId,
    socket,
    name,
    wants,
    seat,
    expiresAt,
    timer
  });
  send(socket, { type: "joinPending", requestId, expiresAt, wants });
  hostMessage(room, {
    type: "joinRequest",
    requestId,
    name,
    wants,
    seat,
    expiresAt
  });
}

function resolveJoinRequest(room, host, message) {
  if (host.slot !== (room.hostSlot ?? 0)) return;
  const requestId = message.requestId;
  const pending = room.pendingJoins.get(requestId);
  if (!pending) return;

  clearTimeout(pending.timer);
  room.pendingJoins.delete(requestId);
  hostMessage(room, { type: "joinRequestClosed", requestId });
  const approve = Boolean(message.approve);
  const key = pending.name.toLowerCase();

  if (!approve) {
    const attempts = (room.joinAttempts.get(key) || 0) + 1;
    room.joinAttempts.set(key, attempts);
    if (attempts >= 2) room.joinBlocked.add(key);
    send(pending.socket, {
      type: "joinDenied",
      attempts,
      remaining: Math.max(0, 2 - attempts),
      blocked: attempts >= 2
    });
    pending.socket.meta = { roomCode: null };
    return;
  }

  if (pending.wants === "spectator") {
    if (room.spectators.length >= MAX_SPECTATORS) {
      send(pending.socket, { type: "error", message: "Наблюдателей уже 4" });
      pending.socket.meta = { roomCode: null };
      return;
    }
    const spectator = {
      id: room.spectators.length > 0
        ? Math.max(...room.spectators.map((item) => item.id)) + 1
        : 1,
      name: pending.name,
      token: makeSeatToken(),
      ws: pending.socket,
      connected: true
    };
    room.spectators.push(spectator);
    pending.socket.meta = { roomCode: room.code, spectatorId: spectator.id };
    send(pending.socket, {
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
    send(pending.socket, {
      type: "matchStart",
      roomCode: room.code,
      hostSlot: room.hostSlot ?? 0,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      mode: room.mode || "standard",
      map: matchMapMessage(room.world.map)
    });
    send(pending.socket, snapshotMessage(room, true));
    return;
  }

  const seat = pending.seat ?? findJoinableSeat(room);
  const worldPlayer = room.world?.players.find((item) => item.id === seat);
  if (seat === null || !worldPlayer) {
    send(pending.socket, { type: "joinDenied", attempts: 1, remaining: 1, blocked: false });
    pending.socket.meta = { roomCode: null };
    return;
  }

  // Место могло быть пассивным: новый игрок забирает владение без сброса армии.
  const oldPlayer = room.players.find((item) => item.slot === seat);
  if (oldPlayer) {
    if ((!oldPlayer.passive && !oldPlayer.botTakeover) || oldPlayer.connected) {
      send(pending.socket, { type: "joinDenied", attempts: 1, remaining: 1, blocked: false });
      pending.socket.meta = { roomCode: null };
      return;
    }
    const pendingReturn = room.pendingReturns.get(seat);
    if (pendingReturn) {
      clearTimeout(pendingReturn.timer);
      room.pendingReturns.delete(seat);
      send(pendingReturn.socket, {
        type: "error",
        code: "seatTaken",
        message: "Место занято другим игроком"
      });
      pendingReturn.socket.meta = { roomCode: null };
    }
    room.players = room.players.filter((item) => item !== oldPlayer);
    room.returnAttempts.delete(seat);
    room.world?.passiveOwners?.delete(seat);
  }

  const bot = room.bots.get(seat);
  detachBot(room, seat);
  worldPlayer.bot = false;
  worldPlayer.name = pending.name;
  const player = {
    slot: seat,
    team: worldPlayer.team,
    color: worldPlayer.color ?? bot?.color ?? defaultColor(seat),
    colorLocked: false,
    allowAllyControl: false,
    passive: false,
    blocked: false,
    removed: false,
    name: pending.name,
    seatToken: makeSeatToken(),
    ws: pending.socket,
    ready: true,
    connected: true
  };
  room.players.push(player);
  pending.socket.meta = { roomCode: room.code, slot: seat };

  send(pending.socket, {
    type: "roomJoined",
    roomCode: room.code,
    seat,
    slot: seat,
    team: player.team,
    color: player.color,
    seatToken: player.seatToken,
    build: BUILD
  });
  send(pending.socket, {
    type: "matchStart",
    roomCode: room.code,
    hostSlot: room.hostSlot ?? 0,
    seat,
    slot: seat,
    team: player.team,
    color: player.color,
    spectator: false,
    build: BUILD,
    mode: room.mode || "standard",
    map: matchMapMessage(room.world.map)
  });
  send(pending.socket, snapshotMessage(room, true));
  roomMessage(room, {
    type: "playerJoined",
    seat,
    name: player.name
  });
}

function claimSavedSeat(socket, room, player, name) {
  player.name = name;
  player.seatToken = makeSeatToken();
  player.ws = socket;
  player.connected = true;
  player.ready = false;
  player.passive = false;
  player.blocked = false;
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
  broadcastLobby(room);
}

function handleJoinRoom(socket, message) {
  if (socket.meta?.roomCode) {
    send(socket, { type: "error", message: "Вы уже в комнате" });
    return;
  }

  const resolved = resolveRoomCode(String(message.roomCode || "").trim().toUpperCase());
  const room = resolved.room;
  if (!room) {
    send(socket, { type: "error", code: "roomNotFound", message: "Комната не найдена" });
    return;
  }

  if (room.world) {
    const name = sanitizeName(message.name);
    if (message.asSpectator) {
      requestJoin(room, socket, name, "spectator");
      return;
    }
    const botSeat = findJoinableSeat(room);
    if (botSeat !== null) {
      requestJoin(room, socket, name, "player", botSeat);
      return;
    }
    send(socket, {
      type: "error",
      message: "Свободных мест нет. Можно войти наблюдателем с разрешения хозяина"
    });
    return;
  }

  if (message.asSpectator) {
    handleJoinSpectator(socket, room, message);
    return;
  }

  const openSlots = [];
  for (let slot = 0; slot < room.maxSeats; slot++) {
    if (seatKind(room, slot) !== "open") continue;
    openSlots.push(slot);
  }

  const name = sanitizeName(message.name);
  const saveToken = String(message.saveToken || "");
  if (room.resumeMode) {
    const savedSeats = room.players
      .filter(
        (item) =>
          item.slot !== (room.hostSlot ?? 0) &&
          !item.connected &&
          !item.removed
      )
      .sort((first, second) => first.slot - second.slot);
    const target = saveToken
      ? savedSeats.find((item) => item.seatToken === saveToken)
      : null;
    if (target) {
      claimSavedSeat(socket, room, target, name);
      return;
    }
  }

  if (openSlots.length === 0) {
    send(socket, {
      type: "error",
      code: room.resumeMode ? "savedSeatMissing" : null,
      message: room.resumeMode
        ? "Ваше сохранённое место не найдено. Попросите хозяина открыть место"
        : "В комнате нет свободных мест"
    });
    return;
  }

  const slot = pickJoinSlot(room, openSlots);
  const player = {
    slot,
    team: room.mode === "raids" ? 1 : defaultTeam(slot),
    color: firstFreeColor(room, slot),
    colorLocked: false,
    allowAllyControl: false,
    passive: false,
    blocked: false,
    removed: false,
    name,
    seatToken: makeSeatToken(),
    ws: socket,
    ready: false,
    connected: true
  };

  room.players.push(player);
  socket.meta = { roomCode: room.code, slot };

  send(socket, {
    type: "roomJoined",
    roomCode: room.code,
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
  const resolved = resolveRoomCode(String(message.roomCode || "").trim().toUpperCase());
  const room = resolved.room;
  if (!room) {
    send(socket, { type: "error", code: "roomNotFound", message: "Комната уже закрыта" });
    return;
  }

  const player = room.players.find((item) => item.seatToken === message.seatToken);
  if (player) {
    if (player.removed) {
      send(socket, { type: "error", code: "removed", message: "Вас убрали из этой игры" });
      return;
    }
    if (player.blocked) {
      send(socket, {
        type: "error",
        code: "blocked",
        message: "Возврат заблокирован после двух отказов"
      });
      return;
    }

    const entry = room.disconnectTimers.get(player.slot);
    const withinGrace =
      Boolean(entry) && Date.now() <= entry.deadline && !player.awaitingDecision;
    const autoReturn =
      !room.world ||
      withinGrace ||
      (!player.returnRequiresApproval &&
        !player.passive &&
        !player.awaitingDecision &&
        !entry);

    if (!autoReturn) {
      const attempts = room.returnAttempts.get(player.slot) || 0;
      if (attempts >= 2) {
        send(socket, {
          type: "error",
          code: "blocked",
          message: "Возврат заблокирован после двух отказов"
        });
        return;
      }
      if (room.pendingReturns.has(player.slot)) {
        send(socket, {
          type: "error",
          code: "returnPending",
          message: "Запрос на возврат уже отправлен"
        });
        return;
      }

      const expiresAt = Date.now() + 20_000;
      player.pendingWs = socket;
      socket.meta = { roomCode: room.code, slot: player.slot, pending: true };
      const timer = setTimeout(() => {
        const host = room.players.find(
          (item) => item.slot === (room.hostSlot ?? 0)
        ) || { slot: room.hostSlot ?? 0 };
        resolveReturnRequest(room, host, { seat: player.slot, approve: false });
      }, 20_000);
      room.pendingReturns.set(player.slot, { socket, timer, expiresAt });

      send(socket, {
        type: "returnPending",
        roomCode: room.code,
        seat: player.slot,
        expiresAt,
        attempts
      });
      hostMessage(room, {
        type: "returnRequest",
        seat: player.slot,
        name: player.name,
        expiresAt,
        attempt: attempts + 1
      });
      return;
    }

    if (player.ws && player.ws !== socket && player.ws.readyState === 1) {
      try {
        player.ws.close();
      } catch {
        // ignore
      }
    }
    clearDisconnectTimer(room, player);
    player.ws = socket;
    player.connected = true;
    player.passive = false;
    player.awaitingDecision = false;
    player.returnRequiresApproval = false;
    player.blocked = false;
    player.botTakeover = false;
    room.returnAttempts.delete(player.slot);
    if (room.world) setPassive(room, player, false);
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
        hostSlot: room.hostSlot ?? 0,
        seat: player.slot,
        slot: player.slot,
        team: player.team,
        color: player.color,
        spectator: false,
        build: BUILD,
        mode: room.mode || "standard",
        map: matchMapMessage(room.world.map)
      });
      send(socket, snapshotMessage(room, true));
      roomMessage(room, {
        type: "disconnectCleared",
        seat: player.slot,
        name: player.name
      });
    } else {
      broadcastLobby(room);
    }
    return;
  }

  const spectator = room.spectators.find((item) => item.token === message.seatToken);
  if (!spectator) {
    send(socket, { type: "error", code: "rejoinFailed", message: "Не удалось вернуться в комнату" });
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
      hostSlot: room.hostSlot ?? 0,
      seat: null,
      team: null,
      color: null,
      spectator: true,
      build: BUILD,
      mode: room.mode || "standard",
      map: matchMapMessage(room.world.map)
    });
    send(socket, snapshotMessage(room, true));
  } else {
    send(socket, lobbyMessage(room));
    broadcastLobby(room);
  }
}

function handleSetMode(socket, room, player, message) {
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Режим выбирает хозяин комнаты" });
    return;
  }
  if (room.world) return;
  const nextMode = message.mode === "raids" ? "raids" : "standard";
  const currentMode = room.mode || "standard";
  if (nextMode === currentMode) {
    broadcastLobby(room);
    return;
  }
  if (nextMode === "raids") {
    if (room.players.some((item) => item.slot >= RAID_MAX_SEATS)) {
      send(socket, {
        type: "error",
        message: "В «Набегах» могут участвовать не больше двух игроков — освободите места 3–4"
      });
      return;
    }
    applyRaidsRoom(room);
  } else {
    applyStandardRoom(room);
  }
  broadcastLobby(room);
}

function handleSetMap(socket, room, player, message) {
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Карту выбирает хозяин комнаты" });
    return;
  }
  if (room.world) return;
  if (room.mode === "raids") {
    send(socket, { type: "error", message: "В режиме «Набеги» карта фиксирована — Приграничье" });
    return;
  }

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
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Места настраивает хозяин комнаты" });
    return;
  }
  if (room.world) return;

  const slot = Number(message.slot);
  const kind = message.kind;
  if (!Number.isInteger(slot) || slot < 0 || slot === (room.hostSlot ?? 0)) return;
  if (slot >= room.maxSeats) return;
  if (!["open", "bot", "closed"].includes(kind)) return;
  if (room.mode === "raids" && kind === "bot") return;

  const existing = room.players.find((item) => item.slot === slot);
  if (existing) {
    if (existing.connected) return;
    if (message.kind === "bot") {
      room.players = room.players.filter((item) => item !== existing);
      room.bots.set(slot, {
        team: existing.team,
        color: existing.color,
        colorLocked: false,
        difficulty: BOT_DIFFICULTIES.includes(message.difficulty)
          ? message.difficulty
          : "medium",
        allowAllyControl: false
      });
      broadcastLobby(room);
      return;
    }
    room.players = room.players.filter((item) => item !== existing);
  }

  room.bots.delete(slot);
  room.closed.delete(slot);

  if (kind === "bot") {
    room.bots.set(slot, {
      team: defaultTeam(slot),
      color: firstFreeColor(room, slot),
      colorLocked: false,
      difficulty: BOT_DIFFICULTIES.includes(message.difficulty) ? message.difficulty : "medium",
      allowAllyControl: false
    });
  } else if (kind === "closed") {
    room.closed.add(slot);
  }

  broadcastLobby(room);
}

function handleMoveSeat(socket, room, player, message) {
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Места переставляет хозяин комнаты" });
    return;
  }
  if (room.world) return;
  if (room.mode === "raids") return;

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
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Команды настраивает хозяин комнаты" });
    return;
  }
  if (room.world) return;
  if (room.mode === "raids") return;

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

  const hostSlot = room.hostSlot ?? 0;
  const slot = Number(message.slot);
  if (!Number.isInteger(slot) || slot < 0 || slot >= room.maxSeats) return;
  if (player.slot !== hostSlot && player.slot !== slot) return;
  if (!PLAYER_COLORS.some((color) => color.id === message.color)) return;
  if (room.mode === "raids" && message.color === "red") return;

  const human = room.players.find((item) => item.slot === slot);
  const bot = room.bots.get(slot);
  if (!human && !bot) return;

  const isHost = player.slot === hostSlot;
  if (!isHost && human?.colorLocked) {
    send(socket, { type: "error", message: "Цвет закреплён хозяином комнаты" });
    return;
  }

  const chosen = message.color;

  if (isHost) {
    const others = [];
    for (const item of room.players) {
      if (item.slot !== slot && item.color === chosen) others.push(item);
    }
    for (const [botSlot, item] of room.bots) {
      if (botSlot !== slot && item.color === chosen) others.push(item);
    }
    for (let index = 0; index < others.length; index++) {
      const other = others[index];
      const otherSlot =
        other.slot ?? [...room.bots.entries()].find(([, item]) => item === other)?.[0];
      other.color = nextFreeColor(room, [slot, otherSlot]);
    }
    if (human) {
      human.color = chosen;
      human.colorLocked = true;
    }
    if (bot) {
      bot.color = chosen;
      bot.colorLocked = true;
    }
    broadcastLobby(room);
    return;
  }

  const hostPlayer = room.players.find((item) => item.slot === hostSlot);
  const hostColor = hostPlayer?.color;
  const otherHuman = room.players.find(
    (item) => item.slot !== slot && item.color === chosen
  );
  const otherBotEntry = [...room.bots.entries()].find(
    ([botSlot, item]) => botSlot !== slot && item.color === chosen
  );
  const otherSlot = otherHuman?.slot ?? otherBotEntry?.[0];
  const other = otherHuman || otherBotEntry?.[1] || null;

  if (!other) {
    if (human) human.color = chosen;
    if (bot) bot.color = chosen;
    broadcastLobby(room);
    return;
  }

  const blocked =
    chosen === hostColor ||
    Boolean(other.colorLocked) ||
    otherSlot === hostSlot;

  if (blocked) {
    const free = nextFreeColor(room);
    if (human) human.color = free;
    if (bot) bot.color = free;
  } else {
    other.color = nextFreeColor(room, [slot, otherSlot]);
    if (human) human.color = chosen;
    if (bot) bot.color = chosen;
  }
  broadcastLobby(room);
}

function handleSetBotDifficulty(socket, room, player, message) {
  if (player.slot !== (room.hostSlot ?? 0)) return;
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
  if (player.slot !== (room.hostSlot ?? 0)) {
    send(socket, { type: "error", message: "Игру начинает хозяин комнаты" });
    return;
  }
  if (room.world) return;

  if (room.mode === "raids") {
    const seats = lobbySeats(room);
    const humans = seats.filter((seat) => seat.kind === "human");
    if (room.mapId !== RAID_MAP_ID) {
      send(socket, { type: "error", message: "В «Набегах» доступна только карта Приграничье" });
      return;
    }
    if (room.bots.size > 0 || seats.some((seat) => seat.kind === "bot")) {
      send(socket, { type: "error", message: "В «Набегах» нельзя играть с ботами" });
      return;
    }
    if (humans.length < 1 || humans.length > RAID_MAX_SEATS) {
      send(socket, { type: "error", message: "В «Набегах» играет один игрок или двое союзников" });
      return;
    }
    if (
      !humans.every((seat) => seat.connected && seat.ready) ||
      !room.players.every((item) => item.slot < RAID_MAX_SEATS && item.connected && item.ready)
    ) {
      send(socket, { type: "error", message: "Все игроки должны быть готовы" });
      return;
    }
    for (const item of room.players) item.team = 1;
    startMatch(room, room.savedWorld || null);
    return;
  }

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

  startMatch(room, room.savedWorld || null);
}

function handleLeaveRoom(socket, room, player, spectator) {
  if (spectator) {
    room.spectators = room.spectators.filter((item) => item !== spectator);
    socket.meta = { roomCode: null };
    broadcastLobby(room);
    return;
  }

  if (!player) return;

  if (room.world) {
    send(socket, {
      type: "leftRoom",
      roomCode: room.code,
      seat: player.slot,
      seatToken: player.seatToken,
      team: player.team,
      map: matchMapMessage(room.world.map),
      graceMs: 10_000
    });
    player.ws = null;
    socket.meta = { roomCode: null };
    startDisconnectGrace(room, player, 10_000, "exit");
    return;
  }

  if (player.slot === (room.hostSlot ?? 0)) {
    closeRoom(room, "Хозяин покинул комнату", "hostLeft");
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
    scheduleCleanup(room);
    return;
  }

  startDisconnectGrace(room, player, 60_000, "network");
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

setInterval(() => {
  for (const client of wss.clients) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    try {
      client.ping();
    } catch {
      // ignore
    }
  }
}, 30_000);

wss.on("connection", (socket) => {
  socket.meta = { roomCode: null };
  socket.buildOk = false;
  socket.rate = { window: Date.now(), count: 0 };
  socket.isAlive = true;
  socket.on("pong", () => {
    socket.isAlive = true;
  });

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
      if (message.build !== BUILD) {
        send(socket, {
          type: "outdated",
          build: BUILD,
          clientBuild: typeof message.build === "string" ? message.build : null,
          message: "Версия игры устарела — обновите страницу"
        });
        try {
          socket.close(4001, "build mismatch");
        } catch {
          // ignore
        }
        return;
      }
      socket.buildOk = true;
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

    if (!socket.buildOk) {
      send(socket, {
        type: "outdated",
        build: BUILD,
        clientBuild: null,
        message: "Версия игры устарела — обновите страницу"
      });
      try {
        socket.close(4001, "build mismatch");
      } catch {
        // ignore
      }
      return;
    }

    if (message.type === "listSaves") {
      handleListSaves(socket);
      return;
    }

    if (message.type === "deleteSave") {
      handleDeleteSave(socket, message);
      return;
    }

    if (message.type === "loadSave") {
      handleLoadSave(socket, message);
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
    if (!player.connected) return;

    if (message.type === "setMode") {
      handleSetMode(socket, room, player, message);
      return;
    }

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

    if (message.type === "hostSeatAction") {
      handleHostSeatAction(room, player, message);
      return;
    }

    if (message.type === "saveGame") {
      handleSaveGame(socket, room, player);
      return;
    }

    if (message.type === "resolveReturn") {
      resolveReturnRequest(room, player, message);
      return;
    }

    if (message.type === "resolveJoin") {
      resolveJoinRequest(room, player, message);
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
      if (!room.world || room.world.result || !player.connected) return;
      if (room.pending.length >= 120) return;
      room.pending.push({
        player,
        command: message.command,
        session:
          typeof message.session === "string"
            ? message.session.slice(0, 64)
            : null,
        seq: Number.isInteger(message.seq) ? message.seq : null
      });
      return;
    }
  });

  socket.on("close", () => handleDisconnect(socket));
  socket.on("error", () => handleDisconnect(socket));
});
