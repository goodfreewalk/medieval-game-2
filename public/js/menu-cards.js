// Доступность карточки сохранения в меню: учитывает токен хозяина, токен
// сохранённого места и токен из карточки возврата (если это та же комната).

export function savedGameCardState(save, options = {}) {
  const hostToken = options.hostToken || null;
  const saveSeatToken = options.saveSeatToken || null;
  const returnToken =
    options.returnSeatToken && options.returnRoomCode === save.roomCode
      ? options.returnSeatToken
      : null;
  const resumeToken = saveSeatToken || returnToken || null;
  const openSeats = Number(save.openSeats) || 0;
  const joinable = Boolean(save.joinable) || openSeats > 0;
  const canLoad = Boolean(hostToken) && !save.active && !save.loaded;
  const canJoin = Boolean(
    save.loaded &&
      !hostToken &&
      joinable &&
      (resumeToken || openSeats > 0)
  );
  const loadedNoSeat = Boolean(save.loaded && !hostToken && !canJoin);
  const activeForHost = Boolean(hostToken) && Boolean(save.active || save.loaded);
  return {
    token: hostToken,
    resumeToken,
    openSeats,
    joinable,
    canLoad,
    canJoin,
    loadedNoSeat,
    activeForHost
  };
}
