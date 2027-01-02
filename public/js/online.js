import { createEmptyWorld, SUB } from "./shared/world.js";
import { TERRAIN } from "./shared/constants.js";

const INTERPOLATION_DELAY_MS = 120;
const SNAPSHOT_HISTORY = 20;

function coveredByBuilding(world, x, y) {
  for (const building of world.buildings) {
    if (x >= building.tx && x < building.tx + building.w && y >= building.ty && y < building.ty + building.h) {
      return true;
    }
  }
  return false;
}

export class OnlineMatch {
  constructor(map) {
    this.map = map;
    this.localTeam = 0;
    this.world = createEmptyWorld(map);
    this.snapshots = [];
    this.lastChecksum = null;
    this.blockedSignature = "";
  }

  reset(team) {
    this.localTeam = team;
    this.world = createEmptyWorld(this.map);
    this.world.mode = "standard";
    this.world.raids = null;
    this.snapshots = [];
    this.lastChecksum = null;
    this.blockedSignature = "";
  }

  rebuildBlocked() {
    const world = this.world;
    world.blocked.fill(0);

    for (const building of world.buildings) {
      if (building.kind === "mine" || building.kind === "farm") continue;
      for (let y = building.ty; y < building.ty + building.h; y++) {
        for (let x = building.tx; x < building.tx + building.w; x++) {
          if (x >= 0 && y >= 0 && x < this.map.width && y < this.map.height) {
            world.blocked[y * this.map.width + x] = 1;
          }
        }
      }
    }
  }

  setMapTiles(tiles) {
    const next = Uint8Array.from(tiles);
    const prev = this.map.tiles;
    const sameLength = Boolean(prev) && prev.length === next.length;
    if (sameLength) {
      let same = true;
      for (let index = 0; index < next.length; index++) {
        if (prev[index] !== next[index]) {
          same = false;
          break;
        }
      }
      // Полный снапшот при реконнекте/входе часто приходит с той же картой:
      // перепекать terrain заново не нужно.
      if (same) return;
    }
    const changes = [];
    if (sameLength) {
      for (let index = 0; index < next.length; index++) {
        if (prev[index] !== next[index]) {
          changes.push({
            x: index % this.map.width,
            y: Math.floor(index / this.map.width)
          });
        }
      }
    }
    const fullRebake = !sameLength || changes.length > 64;
    this.map.tiles = next;
    this.world.terrainVersion += 1;
    if (fullRebake) {
      this.world.terrainChanges = [];
      this.world.forceTerrainRebake = true;
    } else {
      this.world.terrainChanges = changes;
      this.world.forceTerrainRebake = false;
    }
  }

  removeResourceNode(node) {
    const world = this.world;
    const index = node.ty * this.map.width + node.tx;
    const position = world.resourceNodes.findIndex((item) => item.id === node.id);
    if (position >= 0) world.resourceNodes.splice(position, 1);
    world.resourceByTile.delete(index);

    if (
      node.tier !== "normal" ||
      node.source === "farm" ||
      coveredByBuilding(world, node.tx, node.ty)
    ) {
      return;
    }
    this.map.tiles[index] = node.type === "stone" ? TERRAIN.DIRT : TERRAIN.GRASS;
    world.terrainVersion += 1;
    if (Array.isArray(world.terrainChanges)) {
      world.terrainChanges.push({ x: node.tx, y: node.ty });
    }
  }

  upsertResourceNode(data) {
    const world = this.world;
    const index = data.ty * this.map.width + data.tx;
    let node = world.resourceByTile.get(index);

    if (!node) {
      node = {
        id: data.id,
        type: data.type,
        tx: data.tx,
        ty: data.ty,
        amount: data.amount,
        maxAmount: data.amount,
        source: data.source || "map",
        tier: data.tier || "normal",
        depositId: data.depositId || null,
        infinite: Boolean(data.infinite),
        depleted: Boolean(data.depleted),
        speedMultiplier: data.speedMultiplier ?? 1,
        resource: data.resource || (data.type === "fish" ? "food" : data.type)
      };
      world.resourceNodes.push(node);
      world.resourceByTile.set(index, node);
    }

    node.amount = data.amount;
    node.maxAmount = Math.max(node.maxAmount, data.amount);
    node.tier = data.tier || node.tier;
    node.depositId = data.depositId ?? node.depositId;
    node.infinite = Boolean(data.infinite);
    node.depleted = Boolean(data.depleted);
    node.speedMultiplier = data.speedMultiplier ?? 1;
    node.resource = data.resource || node.resource;
  }

  applySnapshot(message, now = performance.now()) {
    const world = this.world;

    world.tick = message.tick;
    world.result = message.result;
    world.effects = message.effects || [];
    world.mode = message.mode || "standard";
    world.raids = message.raids || null;
    this.lastChecksum = message.checksum || null;
    world.players = (message.players || []).map((player) => ({
      id: player.id,
      team: player.team,
      color: player.color,
      name: player.name,
      bot: Boolean(player.bot),
      raider: Boolean(player.raider),
      difficulty: player.difficulty || "medium",
      allowAllyControl: Boolean(player.allowAllyControl),
      resources: { ...player.resources },
      techs: { ...(player.techs || { mining: false, farming: false }) },
      research: player.research ? { ...player.research } : null,
      researchQueue: Array.isArray(player.researchQueue)
        ? [...player.researchQueue]
        : [],
      market: { ...(player.market || {}) },
      marketCooldown: player.marketCooldown || 0,
      age: player.age || 0,
      helpers: player.helpers
        ? {
            manager: {
              ...player.helpers.manager,
              priorities: { ...player.helpers.manager.priorities }
            },
            warlord: { ...player.helpers.warlord },
            organizer: { ...(player.helpers.organizer || {}) }
          }
        : null
    }));

    world.deposits = (message.deposits || []).map((deposit) => ({ ...deposit }));

    if (message.mapTiles) {
      this.setMapTiles(message.mapTiles);
    }

    if (message.resources) {
      world.resourceNodes = [];
      world.resourceByTile = new Map();
      for (const node of message.resources) this.upsertResourceNode(node);
    }

    if (message.removedResources) {
      for (const id of message.removedResources) {
        const node = world.resourceNodes.find((item) => item.id === id);
        if (node) this.removeResourceNode(node);
      }
    }

    if (message.resourceChanges) {
      for (const node of message.resourceChanges) this.upsertResourceNode(node);
    }

    world.buildings = (message.buildings || []).map((building) => ({
      ...building,
      queue: building.queue ? building.queue.map((item) => ({ ...item })) : []
    }));

    const firstResource = world.resourceNodes[0]?.id || 0;
    const lastResource =
      world.resourceNodes[world.resourceNodes.length - 1]?.id || 0;
    const buildingSignature = world.buildings
      .map((building) => `${building.id}:${building.kind}`)
      .join("|");
    const blockedSignature = `${this.map.width}x${this.map.height}:${world.terrainVersion}:${buildingSignature}:${firstResource}:${lastResource}`;
    if (blockedSignature !== this.blockedSignature) {
      this.rebuildBlocked();
      this.blockedSignature = blockedSignature;
    }

    world.units = (message.units || []).map((unit) => ({
      ...unit,
      defendOrder: unit.defendOrder ? { ...unit.defendOrder } : null,
      path: [],
      pathIndex: 0,
      moveCharge: 0,
      task: unit.task || null
    }));

    this.snapshots.push({
      time: now,
      tick: message.tick,
      units: world.units.map((unit) => ({ ...unit }))
    });

    while (this.snapshots.length > SNAPSHOT_HISTORY) {
      this.snapshots.shift();
    }
  }

  update(now = performance.now()) {
    if (this.snapshots.length === 0) return;

    const target = now - INTERPOLATION_DELAY_MS;
    const snapshots = this.snapshots;
    let previous = snapshots[0];
    let next = snapshots[snapshots.length - 1];

    for (let index = 0; index < snapshots.length - 1; index++) {
      if (snapshots[index].time <= target && snapshots[index + 1].time >= target) {
        previous = snapshots[index];
        next = snapshots[index + 1];
        break;
      }
    }

    if (target >= next.time) {
      previous = next;
    } else if (target <= previous.time) {
      next = previous;
    }

    const span = next.time - previous.time;
    const alpha = span > 0 ? Math.max(0, Math.min(1, (target - previous.time) / span)) : 1;
    const previousById = new Map(previous.units.map((unit) => [unit.id, unit]));

    this.world.units = next.units.map((unit) => {
      const old = previousById.get(unit.id);
      return {
        ...unit,
        x: old ? old.x + (unit.x - old.x) * alpha : unit.x,
        y: old ? old.y + (unit.y - old.y) * alpha : unit.y,
        path: [],
        pathIndex: 0,
        moveCharge: 0,
        task: unit.task || null
      };
    });

    const expectedTick =
      previous.tick + Math.round((next.tick - previous.tick) * alpha);
    this.world.tick = Math.max(this.world.tick, expectedTick);
  }

  getUnit(id) {
    return this.world.units.find((unit) => unit.id === id) || null;
  }

  getSubtiles(unit) {
    return { x: unit.x / SUB, y: unit.y / SUB };
  }
}
