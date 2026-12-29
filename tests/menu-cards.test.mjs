import test from "node:test";
import assert from "node:assert/strict";
import { savedGameCardState } from "../public/js/menu-cards.js";

const loadedSave = {
  roomCode: "9ZSX",
  active: false,
  loaded: true,
  joinable: true,
  openSeats: 0
};

test("сохранение в загруженном лобби: игрок без токена не может войти", () => {
  const state = savedGameCardState(loadedSave);
  assert.equal(state.canLoad, false);
  assert.equal(state.canJoin, false);
  assert.equal(state.loadedNoSeat, true);
});

test("сохранение в загруженном лобби: вход по токену из карточки возврата", () => {
  const state = savedGameCardState(loadedSave, {
    returnRoomCode: "9ZSX",
    returnSeatToken: "di-seat-token"
  });
  assert.equal(state.canJoin, true);
  assert.equal(state.loadedNoSeat, false);
  assert.equal(state.resumeToken, "di-seat-token");
});

test("сохранение в загруженном лобби: вход по сохранённому токену места", () => {
  const state = savedGameCardState(loadedSave, {
    saveSeatToken: "saved-seat-token"
  });
  assert.equal(state.canJoin, true);
  assert.equal(state.resumeToken, "saved-seat-token");
});

test("токен возврата от другой комнаты не открывает сохранение", () => {
  const state = savedGameCardState(loadedSave, {
    returnRoomCode: "OTHER",
    returnSeatToken: "other-token"
  });
  assert.equal(state.canJoin, false);
  assert.equal(state.loadedNoSeat, true);
});

test("сохранение в загруженном лобби без свободных мест не кликабельно", () => {
  const state = savedGameCardState(
    { ...loadedSave, joinable: false, openSeats: 0 },
    { returnRoomCode: "9ZSX", returnSeatToken: "di-seat-token" }
  );
  assert.equal(state.canJoin, false);
  assert.equal(state.loadedNoSeat, true);
});

test("хозяин может загрузить сохранение, но не входит в уже загруженное", () => {
  const state = savedGameCardState(loadedSave, { hostToken: "host-token" });
  assert.equal(state.canLoad, false);
  assert.equal(state.canJoin, false);
  assert.equal(state.activeForHost, true);
  const closed = savedGameCardState(
    { ...loadedSave, loaded: false, active: false },
    { hostToken: "host-token" }
  );
  assert.equal(closed.canLoad, true);
  assert.equal(closed.canJoin, false);
});
