import test from "node:test";
import assert from "node:assert/strict";
import { createMap } from "../public/js/shared/map.js";
import { TERRAIN } from "../public/js/shared/constants.js";
import { OnlineMatch } from "../public/js/online.js";

function makeMatch() {
  const map = createMap(32, 32, 7);
  const match = new OnlineMatch(map);
  match.reset(0);
  return { map, match };
}

test("setMapTiles: одинаковые тайлы не запускают полный rebake", () => {
  const { map, match } = makeMatch();
  const before = match.world.terrainVersion;
  match.setMapTiles(Array.from(map.tiles));
  assert.equal(match.world.terrainVersion, before);
  assert.equal(Boolean(match.world.forceTerrainRebake), false);
  assert.deepEqual(match.world.terrainChanges, []);
});

test("setMapTiles: частичные изменения идут точечным патчем", () => {
  const { map, match } = makeMatch();
  const before = match.world.terrainVersion;
  const tiles = Array.from(map.tiles);
  const index = 5 * map.width + 7;
  tiles[index] = tiles[index] === TERRAIN.DIRT ? TERRAIN.GRASS : TERRAIN.DIRT;
  match.setMapTiles(tiles);
  assert.equal(match.world.terrainVersion, before + 1);
  assert.equal(Boolean(match.world.forceTerrainRebake), false);
  assert.deepEqual(match.world.terrainChanges, [{ x: 7, y: 5 }]);
});

test("setMapTiles: массовые изменения включают полный rebake", () => {
  const { map, match } = makeMatch();
  const tiles = Array.from(map.tiles);
  for (let index = 0; index < 100; index++) {
    tiles[index] = tiles[index] === TERRAIN.WATER ? TERRAIN.GRASS : TERRAIN.WATER;
  }
  match.setMapTiles(tiles);
  assert.equal(Boolean(match.world.forceTerrainRebake), true);
  assert.deepEqual(match.world.terrainChanges, []);
});
