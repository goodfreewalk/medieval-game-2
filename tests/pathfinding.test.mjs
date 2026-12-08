import test from "node:test";
import assert from "node:assert/strict";
import {
  findPath,
  findNearestWalkable,
  hasLineOfSight
} from "../public/js/shared/pathfinding.js";

function gridFromRows(rows) {
  const height = rows.length;
  const width = rows[0].length;
  return {
    width,
    height,
    isWalkable(x, y) {
      if (x < 0 || y < 0 || x >= width || y >= height) return false;
      return rows[y][x] === ".";
    }
  };
}

test("A* обходит стену через проход", () => {
  const grid = gridFromRows(["..........", "#####.#####", ".........."]);
  const path = findPath(
    grid.width,
    grid.height,
    grid.isWalkable,
    { x: 0, y: 0 },
    { x: 9, y: 0 }
  );

  assert.ok(path);
  assert.ok(path.length > 0);

  let previous = { x: 0, y: 0 };
  for (const tile of path) {
    assert.ok(grid.isWalkable(tile.x, tile.y));
    assert.ok(Math.abs(tile.x - previous.x) <= 1);
    assert.ok(Math.abs(tile.y - previous.y) <= 1);
    previous = tile;
  }

  assert.deepEqual(path[path.length - 1], { x: 9, y: 0 });
});

test("A* не находит путь через сплошную стену", () => {
  const grid = gridFromRows(["..#..", "..#..", "..#.."]);
  const path = findPath(
    grid.width,
    grid.height,
    grid.isWalkable,
    { x: 0, y: 1 },
    { x: 4, y: 1 }
  );

  assert.equal(path, null);
});

test("ближайшая проходимая клетка ищется рядом", () => {
  const grid = gridFromRows([".....", ".....", "....."]);
  const blocked = { width: 5, height: 5, isWalkable: () => false };
  assert.equal(findNearestWalkable(5, 5, blocked.isWalkable, 2, 2, 3), null);

  const target = findNearestWalkable(
    grid.width,
    grid.height,
    (x, y) => x === 2 && y === 2,
    2,
    2,
    4
  );
  assert.deepEqual(target, { x: 2, y: 2 });
});

test("прямая видимость не проходит сквозь угол", () => {
  const isWalkable = (x, y) => !(x === 1 && y === 0) && !(x === 0 && y === 1);
  assert.equal(hasLineOfSight(2, 2, isWalkable, 0, 0, 1, 1), false);
});
