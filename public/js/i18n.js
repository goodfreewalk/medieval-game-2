const STORAGE_KEY = "bz2Language";

export const LANGUAGES = Object.freeze([
  { id: "ru", name: "Русский", short: "RU" },
  { id: "en", name: "English", short: "EN" }
]);

const DICTIONARIES = {
  ru: {
    "app.title": "Королевская власть",
    "app.english": "Royal Power",
    "app.subtitle": "Средневековая стратегия в реальном времени",
    "app.documentTitle": "Королевская власть — Royal Power",
    "build.online": "сборка {build} • {map} • команда {team}",
    "build.spectator": "сборка {build} • {map} • наблюдатель",
    "build.lobby": "сборка {build} • лобби",
    "build.truce": "перемирие {minutes}:{seconds}",
    "language.label": "Язык",
    "menu.save": "Сохранить игру",
    "menu.exit": "Выйти из игры",
    "menu.saveHostOnly": "Сохраняет хозяин",
    "menu.saved": "Игра сохранена",
    "menu.exitConfirm": "Выйти из игры? Вернуться можно в течение 10 секунд.",
    "menu.hostExitConfirm": "Выйти и покинуть комнату? Через 10 секунд вас заменит новый хозяин.",
    "menu.returnCard": "Вернуться в игру",
    "menu.returnNote": "Автоматический возврат ещё {seconds} с.",
    "menu.returnExpired": "Нажмите, чтобы отправить запрос хозяину.",
    "menu.saveCard": "Сохранённая игра",
    "menu.seats": "{n} мест",
    "menu.saveWaitingHost": "Игру загружает хозяин",
    "menu.loadSave": "Загрузить сохранение",
    "menu.joinLoaded": "Войти в сохранённую игру",
    "menu.savedNoSeat": "Нет доступного сохранённого места",
    "menu.hostOnlySave": "Загружает только хозяин",
    "menu.removeSave": "Удалить",
    "menu.deleteSaveTitle": "Удалить это сохранение?",
    "menu.saveDeleted": "Сохранение удалено",
    "menu.saveDeleteActive": "Нельзя удалить сохранение открытой игры",
    "helper.manager": "Управляющий",
    "helper.warlord": "Военачальник",
    "helper.active": "активен",
    "helper.inactive": "выключен",
    "helper.freeVillagers": "Свободных крестьян: {n}",
    "helper.selectIdle": "Выбрать свободных крестьян",
    "helper.distribute": "Распределить по ресурсам",
    "helper.construction": "Отправить всех на стройку",
    "helper.autoBalance": "Автобаланс добычи",
    "helper.autoRepair": "Авторемонт",
    "helper.autoHouse": "Строить дома при нехватке мест",
    "helper.reserve": "Оставлять свободных",
    "helper.priorities": "Приоритеты ресурсов",
    "helper.selectTroops": "Выбрать все войска",
    "helper.defend": "Оборонять селение",
    "helper.attackMode": "Атаковать игрока",
    "helper.split": "Оборона 30% / атака 70%",
    "helper.hold": "Держать позицию",
    "helper.target": "Цель",
    "helper.none": "не выбрана",
    "helper.accumulate": "Собирать до",
    "helper.accumulateSuffix": "войск",
    "helper.retreat": "Отступать при потерях",
    "helper.replenish": "Пополнять оборону",
    "helper.modeHold": "Помощник выключен",
    "host.remove": "Убрать игрока",
    "host.passive": "Оставить на пассиве",
    "host.bot": "Посадить бота",
    "host.allow": "Разрешить",
    "host.deny": "Отклонить",
    "host.timeoutTitle": "{name} не вернулся",
    "host.timeoutNote": "Выберите, что делать с местом.",
    "host.returnTitle": "{name} хочет вернуться",
    "host.returnNote": "Осталось {seconds} секунд. Без ответа — отказ.",
    "host.returnPending": "Запрос отправлен хозяину. Ждём ответа…",
    "host.returnDenied": "Хозяин отклонил возврат. Осталось попыток: {remaining}.",
    "host.returnBlocked": "Возврат в эту игру заблокирован.",
    "host.returnApproved": "Возврат разрешён.",
    "host.removed": "Игрока убрали из игры.",
    "host.joined": "{name} присоединился к игре.",
    "host.lost": "Хозяин выбыл. Комната получила новый код.",
    "disconnect.seconds": "{name}: возврат {seconds} с",
    "disconnect.awaiting": "{name}: ожидает решения хозяина",
    "net.connecting": "подключение…",
    "net.online": "сервер онлайн",
    "net.offline": "сервер недоступен, переподключение…",
    "net.onlineShort": "онлайн",
    "net.connectingShort": "подключение…",
    "net.offlineShort": "нет связи",

    "name.placeholder": "Ваше имя",
    "player.default": "Игрок",
    "room.create": "Создать комнату",
    "room.code": "Код комнаты",
    "room.join": "Войти",
    "room.spectate": "Смотреть как наблюдатель",
    "room.hint": "До 6 игроков и 4 наблюдателей. Карта, места, команды, цвета и боты настраиваются в лобби.",
    "room.label": "Комната",
    "map.label": "Карта:",
    "spectators.label": "Наблюдатели:",
    "spectators.none": "—",
    "ready": "Готов",
    "notReady": "Не готов",
    "startGame": "Начать игру",
    "leave": "Выйти",
    "playAgain": "Играть снова",

    "hud.hint.select": "ЛКМ — выбор и рамка",
    "hud.hint.order": "ПКМ — приказ",
    "hud.hint.camera": "СКМ / WASD — камера",
    "hud.hint.zoom": "Колесо — зум",
    "hud.hint.debug": "F3 — отладка",
    "hud.minimap": "Миникарта",
    "res.food": "Еда",
    "res.wood": "Дерево",
    "res.gold": "Золото",
    "res.stone": "Камень",
    "res.iron": "Железо",
    "res.population": "Население",
    "res.short.food": "ед.",
    "res.short.wood": "дер.",
    "res.short.gold": "зол.",
    "res.short.stone": "кам.",
    "res.short.iron": "жел.",
    "res.short.population": "чел.",

    "map.duel": "Перевал",
    "map.quad": "Четыре замка",
    "map.hex": "Шесть корон",
    "map.option": "{name} ({count} мест)",

    "seat.label": "Место {n}",
    "seat.host": "хозяин",
    "seat.you": "вы",
    "seat.open": "Свободно",
    "seat.waiting": "ждём игрока",
    "seat.closed": "Закрыто",
    "seat.closedNote": "место отключено",
    "seat.bot": "Бот {n}",
    "seat.ready": "готов",
    "seat.notReady": "не готов",
    "seat.disconnected": "отключён",
    "seat.team": "Команда {n}",
    "seat.move": "Переместить…",
    "seat.release": "Открыть место",
    "seat.releaseConfirm": "Открыть это сохранённое место для нового игрока? Старый игрок потеряет место.",
    "seat.kind.open": "Открыто",
    "seat.kind.bot": "Бот",
    "seat.kind.closed": "Закрыто",
    "seat.allyOn": "Союзники управляют войсками",
    "seat.allyOff": "союзное управление выкл.",
    "seat.allyOnShort": "союзное управление вкл.",
    "seat.difficulty": "Сложность бота",
    "seat.teamTitle": "Команда",
    "seat.colorTitle": "Цвет",
    "seat.colorLocked": "Цвет закреплён хозяином",
    "seat.kindTitle": "Тип места",
    "seat.moveTitle": "Переместить игрока",
    "difficulty.easy": "Лёгкий",
    "difficulty.medium": "Средний",
    "difficulty.hard": "Тяжёлый",
    "difficulty.easy.lower": "лёгкий",
    "difficulty.medium.lower": "средний",
    "difficulty.hard.lower": "тяжёлый",
    "color.blue": "Синий",
    "color.red": "Красный",
    "color.green": "Зелёный",
    "color.yellow": "Жёлтый",
    "color.purple": "Фиолетовый",
    "color.orange": "Оранжевый",
    "color.teal": "Бирюзовый",
    "color.black": "Чёрный",

    "lobby.spectator": "Вы наблюдатель. Приказы недоступны.",
    "lobby.watching": "Вы наблюдатель. Ждём начала матча…",
    "lobby.connected": "Подключено. Ожидаем данные комнаты…",
    "lobby.openSeats": "Займите или закройте свободные места.",
    "lobby.needPlayers": "Нужно хотя бы два игрока или бота.",
    "lobby.needTeams": "Нужны минимум две команды.",
    "lobby.waitingReady": "Ожидаем готовности всех игроков.",
    "lobby.canStart": "Можно начинать игру.",
    "lobby.spectatorOffline": "{name} (откл.)",

    "panel.spectatorTitle": "Наблюдатель",
    "panel.spectatorNote": "Вы смотрите матч. Приказы и экономика недоступны.",
    "panel.placementMine": "Ставится на любую клетку золота, железа или камня.",
    "panel.placementFarm": "Ферма требует изученного земледелия.",
    "panel.placementHint": "ЛКМ — поставить · ПКМ или Esc — отмена",
    "panel.cancel": "Отмена",
    "panel.deselect": "Снять выделение",
    "panel.buildTitle": "Пустая клетка {x}:{y}",
    "panel.buildHint": "Выберите здание. Ближайшие свободные крестьяне придут сами.",
    "panel.spacingHint": "Оставьте проход: 2 клетки от ратуши, 1 клетка от зданий и руды.",
    "panel.buildMenu": "Строить",
    "panel.hideBuildMenu": "Скрыть стройку",
    "panel.amount": "Запас: {amount}",
    "panel.rich": "Богатое месторождение 2×2.",
    "panel.richDepleted": "Поверхность истощена: добыча замедлена. Постройте шахту.",
    "panel.fish": "Бесконечное рыбное место, ловят с берега.",
    "panel.mine": "Шахта: бесконечная добыча с нормальной скоростью.",
    "panel.mineBoosted": "Шахта: добыча +50%, пока в месторождении есть запас.",
    "panel.mineDepleted": "Шахта: запас исчерпан, добыча идёт с обычной скоростью.",
    "panel.farm": "Запас фермы, добыча с поля.",
    "panel.berries": "Ягодник: конечный запас.",
    "panel.normal": "Обычная ресурсная клетка.",
    "panel.foreign": "Чужое здание",
    "panel.allyBuilding": "Союзное здание · {name}",
    "panel.transferHint": "Передача ресурсов союзнику:",
    "panel.sendResources": "Отправить ресурсы",
    "panel.underConstruction": "Строится — точка сбора после завершения",
    "panel.rally": "Точка сбора: {x}:{y}",
    "panel.rallyHint": "Клик по карте — точка сбора",
    "panel.buildingProgress": "Строится: {percent}%",
    "panel.queueAfter": "Очередь появится после завершения",
    "panel.damaged": "Повреждено — свободные крестьяне рядом ремонтируют.",
    "panel.buildingReady": "Здание готово",
    "panel.warehouse": "Универсальный склад: сюда можно приносить любые ресурсы.",
    "panel.requires": "нужно: {tech}",
    "panel.ageRequirements": "нужны казарма, 2 дома, лесопилка, мельница и 20 населения",
    "panel.age": "Эпоха: {age}",
    "age.early": "Раннее средневековье",
    "age.castle": "Эпоха замков",
    "market.sell": "Продать {amount} · +{gold} зол.",
    "market.buy": "Купить {amount} · −{gold} зол.",
    "market.cooldown": "Рынок отдыхает: {seconds} с",
    "market.traded": "Сделка совершена",
    "panel.researching": "Исследуется: {tech} — {seconds} с",
    "queue.seconds": "{seconds} с",
    "queue.waiting": "в очереди",
    "queue.cancel": "Отменить последнего",
    "panel.villagers": "Крестьяне: {n}",
    "panel.selected": "Выбрано: {n}",
    "panel.health": "Здоровье: {hp}/{maxHp}",
    "panel.combatStats": "Атака: {attack} · Защита: {armor}",
    "panel.carrying": "Несёт: {amount} {resource}",
    "panel.locked": "{name} 🔒",

    "building.town": "Ратуша",
    "building.house": "Дом",
    "building.warehouse": "Склад",
    "building.market": "Рынок",
    "building.barracks": "Казарма",
    "building.stable": "Конюшня",
    "building.tower": "Башня",
    "building.lumberCamp": "Лесопилка",
    "building.mill": "Мельница",
    "building.mine": "Шахта",
    "building.farm": "Ферма",
    "unit.villager": "Крестьянин",
    "unit.militia": "Ополченец",
    "unit.archer": "Лучник",
    "unit.swordsman": "Мечник",
    "unit.lightCavalry": "Конный ополченец",
    "unit.horseArcher": "Конный лучник",
    "unit.knight": "Тяжёлый рыцарь",
    "tech.mining": "Горное дело",
    "tech.farming": "Земледелие",
    "tech.hardenedAxes": "Закалённые топоры",
    "tech.sawmill": "Пилорама",
    "tech.lumberGuild": "Лесная артель",
    "tech.millstones": "Жернова",
    "tech.cropRotation": "Севооборот",
    "tech.millDrive": "Мельничный привод",
    "tech.castleAge": "Эпоха замков",
    "tech.knighthood": "Рыцарство",
    "tech.mining.desc": "Открывает шахты на рудных клетках.",
    "tech.farming.desc": "Открывает строительство ферм.",

    "resource.food": "Еда",
    "resource.wood": "Дерево",
    "resource.gold": "Золото",
    "resource.stone": "Камень",
    "resource.iron": "Железо",
    "resource.fish": "Рыба",
    "resource.berries": "Ягоды",
    "resource.mine": "Шахта: {resource}",
    "resource.farm": "Ферма: еда",
    "resource.summary.deleted": "поверхность истощена, добыча замедлена",
    "resource.summary.rich": "богатое месторождение 2×2",
    "resource.summary.fish": "добыча с берега",
    "resource.summary.mine": "бесконечная добыча",
    "resource.summary.mineBoosted": "добыча +50%",

    "tile.info": "{x}:{y} • {terrain}{speed}{cover}{extra} • выбрано: {count}",
    "tile.selected": "выбрано: {count}",
    "tile.speed": " · скорость {speed}%",
    "tile.forestCover": " · лес: −{percent}% урона дальних атак",
    "terrain.grass": "Трава",
    "terrain.grass_dark": "Тёмная трава",
    "terrain.dirt": "Земля",
    "terrain.water": "Вода",
    "terrain.forest": "Лес",
    "terrain.rock": "Камни",
    "terrain.gold": "Золото",
    "terrain.iron": "Железо",
    "terrain.berry": "Ягоды",
    "editor.none": "—",

    "gameover.win": "Победа!",
    "gameover.lose": "Поражение",
    "gameover.draw": "Ничья",
    "gameover.spectator": "Матч завершён",
    "gameover.winnerTeam": "Победила команда {team}",
    "gameover.yourWin": "{reason}. Победила команда {team}.",
    "result.lastTown": "Последняя ратуша уцелела",
    "result.allTowns": "Все ратуши уничтожены",
    "gameover.yourTown": "Ваша ратуша уничтожена",

    "toast.noConnection": "Нет связи с сервером",
    "toast.creatingRoom": "Создаём комнату…",
    "toast.joiningRoom": "Подключаемся к комнате…",
    "toast.joiningSpectator": "Подключаемся как наблюдатель…",
    "toast.enterCode": "Введите код комнаты",
    "toast.transferFailed": "Не удалось передать ресурсы: проверьте союзника и суммы",
    "toast.transferReceived": "{name} передал вам ресурсы",
    "toast.transferSent": "Ресурсы отправлены союзнику",
    "toast.opponentDisconnected": "{name} отключился. Ждём переподключения…",
    "toast.roomClosed": "Комната закрыта",
    "toast.error": "Ошибка",
    "toast.matchFinished": "Матч завершён",

    "server.alreadyInRoom": "Вы уже в комнате",
    "server.tooManyRooms": "Слишком много комнат, попробуйте позже",
    "server.spectatorsFull": "Наблюдателей уже 4",
    "server.roomNotFound": "Комната не найдена",
    "server.matchRunning": "Матч уже идёт. Можно войти наблюдателем",
    "server.noSeats": "В комнате нет свободных мест",
    "server.rejoinFailed": "Не удалось вернуться в комнату",
    "server.roomClosed": "Комната уже закрыта",
    "server.hostOnlyMap": "Карту выбирает хозяин комнаты",
    "server.mapTooManyPlayers": "На этой карте не хватает мест для игроков",
    "server.hostOnlySeats": "Места настраивает хозяин комнаты",
    "server.hostOnlyTeams": "Команды настраивает хозяин комнаты",
    "server.colorTaken": "Этот цвет уже занят",
    "server.hostOnlyMove": "Места переставляет хозяин комнаты",
    "server.seatTaken": "Это место уже занято игроком",
    "server.hostOnlyStart": "Игру начинает хозяин комнаты",
    "server.fillSeats": "Заполните все места: игрок, бот или закрыто",
    "server.needTwoPlayers": "Нужно хотя бы два игрока или бота",
    "server.needTwoTeams": "Нужны минимум две команды",
    "server.allReady": "Все игроки должны быть готовы",
    "server.spectatorReadOnly": "Наблюдатель не может отдавать приказы",
    "server.joinFirst": "Сначала войдите в комнату",
    "server.tooManyMessages": "Слишком много сообщений",
    "server.transferFailed": "Не удалось передать ресурсы: проверьте союзника и суммы",
    "server.hostLeft": "Хозяин покинул комнату",
    "server.playerLeft": "Игрок покинул матч",
    "server.allDisconnected": "Комната закрыта: все игроки отключились"
  },
  en: {
    "app.title": "Royal Power",
    "app.english": "Royal Power",
    "app.subtitle": "Medieval real-time strategy",
    "app.documentTitle": "Royal Power",
    "build.online": "build {build} • {map} • team {team}",
    "build.spectator": "build {build} • {map} • spectator",
    "build.lobby": "build {build} • lobby",
    "build.truce": "truce {minutes}:{seconds}",
    "language.label": "Language",
    "menu.save": "Save game",
    "menu.exit": "Leave game",
    "menu.saveHostOnly": "Host saves",
    "menu.saved": "Game saved",
    "menu.exitConfirm": "Leave the game? You can return within 10 seconds.",
    "menu.hostExitConfirm": "Leave and exit the room? In 10 seconds a new host will take over.",
    "menu.returnCard": "Return to game",
    "menu.returnNote": "Auto-return for {seconds}s more.",
    "menu.returnExpired": "Click to send a request to the host.",
    "menu.saveCard": "Saved game",
    "menu.seats": "{n} seats",
    "menu.saveWaitingHost": "The host loads this game",
    "menu.loadSave": "Load save",
    "menu.joinLoaded": "Join saved game",
    "menu.savedNoSeat": "No saved seat available",
    "menu.hostOnlySave": "Only the host can load",
    "menu.removeSave": "Delete",
    "menu.deleteSaveTitle": "Delete this save?",
    "menu.saveDeleted": "Save deleted",
    "menu.saveDeleteActive": "Cannot delete a save of an open game",
    "helper.manager": "Steward",
    "helper.warlord": "Warlord",
    "helper.active": "active",
    "helper.inactive": "off",
    "helper.freeVillagers": "Free villagers: {n}",
    "helper.selectIdle": "Select free villagers",
    "helper.distribute": "Assign to resources",
    "helper.construction": "Send all to construction",
    "helper.autoBalance": "Auto-balance gathering",
    "helper.autoRepair": "Auto-repair",
    "helper.autoHouse": "Build houses when population is low",
    "helper.reserve": "Keep free",
    "helper.priorities": "Resource priorities",
    "helper.selectTroops": "Select all troops",
    "helper.defend": "Defend the settlement",
    "helper.attackMode": "Attack player",
    "helper.split": "Defend 30% / attack 70%",
    "helper.hold": "Hold position",
    "helper.target": "Target",
    "helper.none": "none",
    "helper.accumulate": "Gather until",
    "helper.accumulateSuffix": "troops",
    "helper.retreat": "Retreat when losing",
    "helper.replenish": "Replenish defense",
    "helper.modeHold": "Helper is off",
    "host.remove": "Remove player",
    "host.passive": "Keep passive",
    "host.bot": "Replace with bot",
    "host.allow": "Allow",
    "host.deny": "Deny",
    "host.timeoutTitle": "{name} did not return",
    "host.timeoutNote": "Choose what to do with the seat.",
    "host.returnTitle": "{name} wants to return",
    "host.returnNote": "{seconds} seconds left. No answer means deny.",
    "host.returnPending": "Request sent to host. Waiting…",
    "host.returnDenied": "The host denied the return. Attempts left: {remaining}.",
    "host.returnBlocked": "Return to this game is blocked.",
    "host.returnApproved": "Return allowed.",
    "host.removed": "The player was removed from the game.",
    "host.joined": "{name} joined the game.",
    "host.lost": "The host left. The room has a new code.",
    "disconnect.seconds": "{name}: return in {seconds}s",
    "disconnect.awaiting": "{name}: waiting for host",
    "net.connecting": "connecting…",
    "net.online": "server online",
    "net.offline": "server offline, reconnecting…",
    "net.onlineShort": "online",
    "net.connectingShort": "connecting…",
    "net.offlineShort": "offline",

    "name.placeholder": "Your name",
    "player.default": "Player",
    "room.create": "Create room",
    "room.code": "Room code",
    "room.join": "Join",
    "room.spectate": "Watch as spectator",
    "room.hint": "Up to 6 players and 4 spectators. Map, seats, teams, colors and bots are set up in the lobby.",
    "room.label": "Room",
    "map.label": "Map:",
    "spectators.label": "Spectators:",
    "spectators.none": "—",
    "ready": "Ready",
    "notReady": "Not ready",
    "startGame": "Start game",
    "leave": "Leave",
    "playAgain": "Play again",

    "hud.hint.select": "LMB — select & box",
    "hud.hint.order": "RMB — order",
    "hud.hint.camera": "MMB / WASD — camera",
    "hud.hint.zoom": "Wheel — zoom",
    "hud.hint.debug": "F3 — debug",
    "hud.minimap": "Minimap",
    "res.food": "Food",
    "res.wood": "Wood",
    "res.gold": "Gold",
    "res.stone": "Stone",
    "res.iron": "Iron",
    "res.population": "Population",
    "res.short.food": "food",
    "res.short.wood": "wood",
    "res.short.gold": "gold",
    "res.short.stone": "stone",
    "res.short.iron": "iron",
    "res.short.population": "pop",

    "map.duel": "The Pass",
    "map.quad": "Four Castles",
    "map.hex": "Six Crowns",
    "map.option": "{name} ({count} seats)",

    "seat.label": "Seat {n}",
    "seat.host": "host",
    "seat.you": "you",
    "seat.open": "Open",
    "seat.waiting": "waiting for player",
    "seat.closed": "Closed",
    "seat.closedNote": "seat disabled",
    "seat.bot": "Bot {n}",
    "seat.ready": "ready",
    "seat.notReady": "not ready",
    "seat.disconnected": "disconnected",
    "seat.team": "Team {n}",
    "seat.move": "Move…",
    "seat.release": "Open seat",
    "seat.releaseConfirm": "Open this saved seat for a new player? The old player will lose it.",
    "seat.kind.open": "Open",
    "seat.kind.bot": "Bot",
    "seat.kind.closed": "Closed",
    "seat.allyOn": "Allies may command my troops",
    "seat.allyOff": "ally control off",
    "seat.allyOnShort": "ally control on",
    "seat.difficulty": "Bot difficulty",
    "seat.teamTitle": "Team",
    "seat.colorTitle": "Color",
    "seat.colorLocked": "Color locked by host",
    "seat.kindTitle": "Seat type",
    "seat.moveTitle": "Move player",
    "difficulty.easy": "Easy",
    "difficulty.medium": "Medium",
    "difficulty.hard": "Hard",
    "difficulty.easy.lower": "easy",
    "difficulty.medium.lower": "medium",
    "difficulty.hard.lower": "hard",
    "color.blue": "Blue",
    "color.red": "Red",
    "color.green": "Green",
    "color.yellow": "Yellow",
    "color.purple": "Purple",
    "color.orange": "Orange",
    "color.teal": "Teal",
    "color.black": "Black",

    "lobby.spectator": "You are a spectator. Orders are disabled.",
    "lobby.watching": "You are a spectator. Waiting for the match to start…",
    "lobby.connected": "Connected. Waiting for room data…",
    "lobby.openSeats": "Fill or close the open seats.",
    "lobby.needPlayers": "At least two players or bots are required.",
    "lobby.needTeams": "At least two teams are required.",
    "lobby.waitingReady": "Waiting for all players to get ready.",
    "lobby.canStart": "You can start the game.",
    "lobby.spectatorOffline": "{name} (offline)",

    "panel.spectatorTitle": "Spectator",
    "panel.spectatorNote": "You are watching the match. Orders and economy are disabled.",
    "panel.placementMine": "Can be placed on any gold, iron or stone tile.",
    "panel.placementFarm": "Farm requires researched farming.",
    "panel.placementHint": "LMB — place · RMB or Esc — cancel",
    "panel.cancel": "Cancel",
    "panel.deselect": "Clear selection",
    "panel.buildTitle": "Empty tile {x}:{y}",
    "panel.buildHint": "Choose a building. Nearby free villagers will come automatically.",
    "panel.spacingHint": "Leave a passage: 2 tiles from the town hall, 1 tile from buildings and ore.",
    "panel.buildMenu": "Build",
    "panel.hideBuildMenu": "Hide construction",
    "panel.amount": "Remaining: {amount}",
    "panel.rich": "Rich 2×2 deposit.",
    "panel.richDepleted": "Surface depleted: gathering is slowed. Build a mine.",
    "panel.fish": "Infinite fishing spot, gathered from the shore.",
    "panel.mine": "Mine: infinite gathering at normal speed.",
    "panel.mineBoosted": "Mine: +50% gathering while the deposit still has reserves.",
    "panel.mineDepleted": "Mine: deposit exhausted, gathering at normal speed.",
    "panel.farm": "Farm supply, gathered from the field.",
    "panel.berries": "Berry bush: finite supply.",
    "panel.normal": "Normal resource tile.",
    "panel.foreign": "Foreign building",
    "panel.allyBuilding": "Allied building · {name}",
    "panel.transferHint": "Send resources to ally:",
    "panel.sendResources": "Send resources",
    "panel.underConstruction": "Under construction — rally point after completion",
    "panel.rally": "Rally point: {x}:{y}",
    "panel.rallyHint": "Click the map to set a rally point",
    "panel.buildingProgress": "Building: {percent}%",
    "panel.queueAfter": "Queue will appear after completion",
    "panel.damaged": "Damaged — nearby free villagers are repairing.",
    "panel.buildingReady": "Building ready",
    "panel.warehouse": "Universal warehouse: any resources can be delivered here.",
    "panel.requires": "requires: {tech}",
    "panel.ageRequirements": "requires barracks, 2 houses, lumber camp, mill and 20 population",
    "panel.age": "Age: {age}",
    "age.early": "Early Middle Ages",
    "age.castle": "Castle Age",
    "market.sell": "Sell {amount} · +{gold} gold",
    "market.buy": "Buy {amount} · −{gold} gold",
    "market.cooldown": "Market rests: {seconds}s",
    "market.traded": "Trade completed",
    "panel.researching": "Researching: {tech} — {seconds}s",
    "queue.seconds": "{seconds}s",
    "queue.waiting": "queued",
    "queue.cancel": "Cancel last",
    "panel.villagers": "Villagers: {n}",
    "panel.selected": "Selected: {n}",
    "panel.health": "Health: {hp}/{maxHp}",
    "panel.combatStats": "Attack: {attack} · Defense: {armor}",
    "panel.carrying": "Carrying: {amount} {resource}",
    "panel.locked": "{name} 🔒",

    "building.town": "Town hall",
    "building.house": "House",
    "building.warehouse": "Warehouse",
    "building.market": "Market",
    "building.barracks": "Barracks",
    "building.stable": "Stable",
    "building.tower": "Tower",
    "building.lumberCamp": "Lumber camp",
    "building.mill": "Mill",
    "building.mine": "Mine",
    "building.farm": "Farm",
    "unit.villager": "Villager",
    "unit.militia": "Militia",
    "unit.archer": "Archer",
    "unit.swordsman": "Swordsman",
    "unit.lightCavalry": "Light cavalry",
    "unit.horseArcher": "Horse archer",
    "unit.knight": "Knight",
    "tech.mining": "Mining",
    "tech.farming": "Farming",
    "tech.hardenedAxes": "Hardened axes",
    "tech.sawmill": "Sawmill",
    "tech.lumberGuild": "Lumber guild",
    "tech.millstones": "Millstones",
    "tech.cropRotation": "Crop rotation",
    "tech.millDrive": "Mill drive",
    "tech.castleAge": "Castle age",
    "tech.knighthood": "Knighthood",
    "tech.mining.desc": "Unlocks mines on ore tiles.",
    "tech.farming.desc": "Unlocks farm construction.",

    "resource.food": "Food",
    "resource.wood": "Wood",
    "resource.gold": "Gold",
    "resource.stone": "Stone",
    "resource.iron": "Iron",
    "resource.fish": "Fish",
    "resource.berries": "Berries",
    "resource.mine": "Mine: {resource}",
    "resource.farm": "Farm: food",
    "resource.summary.deleted": "surface depleted, gathering slowed",
    "resource.summary.rich": "rich 2×2 deposit",
    "resource.summary.fish": "gathered from shore",
    "resource.summary.mine": "infinite gathering",
    "resource.summary.mineBoosted": "gathering +50%",

    "tile.info": "{x}:{y} • {terrain}{speed}{cover}{extra} • selected: {count}",
    "tile.selected": "selected: {count}",
    "tile.speed": " · speed {speed}%",
    "tile.forestCover": " · forest: −{percent}% ranged damage",
    "terrain.grass": "Grass",
    "terrain.grass_dark": "Dark grass",
    "terrain.dirt": "Dirt",
    "terrain.water": "Water",
    "terrain.forest": "Forest",
    "terrain.rock": "Rocks",
    "terrain.gold": "Gold",
    "terrain.iron": "Iron",
    "terrain.berry": "Berries",
    "editor.none": "—",

    "gameover.win": "Victory!",
    "gameover.lose": "Defeat",
    "gameover.draw": "Draw",
    "gameover.spectator": "Match finished",
    "gameover.winnerTeam": "Team {team} wins",
    "gameover.yourWin": "{reason}. Team {team} wins.",
    "result.lastTown": "The last town hall survived",
    "result.allTowns": "All town halls were destroyed",
    "gameover.yourTown": "Your town hall was destroyed",

    "toast.noConnection": "No connection to server",
    "toast.creatingRoom": "Creating room…",
    "toast.joiningRoom": "Joining room…",
    "toast.joiningSpectator": "Joining as spectator…",
    "toast.enterCode": "Enter room code",
    "toast.transferFailed": "Transfer failed: check the ally and amounts",
    "toast.transferReceived": "{name} sent you resources",
    "toast.transferSent": "Resources sent to an ally",
    "toast.opponentDisconnected": "{name} disconnected. Waiting for reconnect…",
    "toast.roomClosed": "Room closed",
    "toast.error": "Error",
    "toast.matchFinished": "Match finished",

    "server.alreadyInRoom": "You are already in a room",
    "server.tooManyRooms": "Too many rooms, try later",
    "server.spectatorsFull": "There are already 4 spectators",
    "server.roomNotFound": "Room not found",
    "server.matchRunning": "The match is already running. You can join as a spectator",
    "server.noSeats": "No free seats in the room",
    "server.rejoinFailed": "Could not rejoin the room",
    "server.roomClosed": "The room is already closed",
    "server.hostOnlyMap": "Only the host chooses the map",
    "server.mapTooManyPlayers": "Not enough seats on this map for all players",
    "server.hostOnlySeats": "Only the host configures seats",
    "server.hostOnlyTeams": "Only the host configures teams",
    "server.colorTaken": "This color is already taken",
    "server.hostOnlyMove": "Only the host moves players",
    "server.seatTaken": "This seat is already taken by a player",
    "server.hostOnlyStart": "Only the host starts the game",
    "server.fillSeats": "Fill all seats: player, bot or closed",
    "server.needTwoPlayers": "At least two players or bots are required",
    "server.needTwoTeams": "At least two teams are required",
    "server.allReady": "All players must be ready",
    "server.spectatorReadOnly": "A spectator cannot issue orders",
    "server.joinFirst": "Join a room first",
    "server.tooManyMessages": "Too many messages",
    "server.transferFailed": "Transfer failed: check the ally and amounts",
    "server.hostLeft": "The host left the room",
    "server.playerLeft": "A player left the match",
    "server.allDisconnected": "Room closed: all players disconnected"
  }
};

const SERVER_TEXT_EN = {
  "Вы уже в комнате": "You are already in a room",
  "Слишком много комнат, попробуйте позже": "Too many rooms, try later",
  "Наблюдателей уже 4": "There are already 4 spectators",
  "Комната не найдена": "Room not found",
  "Матч уже идёт. Можно войти наблюдателем": "The match is already running. You can join as a spectator",
  "В комнате нет свободных мест": "No free seats in the room",
  "Не удалось вернуться в комнату": "Could not rejoin the room",
  "Комната уже закрыта": "The room is already closed",
  "Карту выбирает хозяин комнаты": "Only the host chooses the map",
  "На этой карте не хватает мест для игроков": "Not enough seats on this map for all players",
  "Места настраивает хозяин комнаты": "Only the host configures seats",
  "Команды настраивает хозяин комнаты": "Only the host configures teams",
  "Этот цвет уже занят": "This color is already taken",
  "Места переставляет хозяин комнаты": "Only the host moves players",
  "Это место уже занято игроком": "This seat is already taken by a player",
  "Игру начинает хозяин комнаты": "Only the host starts the game",
  "Заполните все места: игрок, бот или закрыто": "Fill all seats: player, bot or closed",
  "Нужно хотя бы два игрока или бота": "At least two players or bots are required",
  "Нужны минимум две команды": "At least two teams are required",
  "Все игроки должны быть готовы": "All players must be ready",
  "Наблюдатель не может отдавать приказы": "A spectator cannot issue orders",
  "Сначала войдите в комнату": "Join a room first",
  "Слишком много сообщений": "Too many messages",
  "Не удалось передать ресурсы: проверьте союзника и суммы": "Transfer failed: check the ally and amounts",
  "Хозяин покинул комнату": "The host left the room",
  "Игрок покинул матч": "A player left the match",
  "Комната закрыта: все игроки отключились": "Room closed: all players disconnected"
};

let current = "ru";
const listeners = new Set();

function normalizeLanguage(language) {
  return LANGUAGES.some((item) => item.id === language) ? language : "ru";
}

try {
  current = normalizeLanguage(localStorage.getItem(STORAGE_KEY) || "ru");
} catch {
  current = "ru";
}

export function getLanguage() {
  return current;
}

export function setLanguage(language) {
  const normalized = normalizeLanguage(language);
  if (normalized === current) {
    applyStaticTranslations();
    return;
  }
  current = normalized;
  try {
    localStorage.setItem(STORAGE_KEY, current);
  } catch {
    // ignore
  }
  document.documentElement.lang = current;
  applyStaticTranslations();
  for (const listener of listeners) listener(current);
}

export function onLanguageChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function t(key, params = {}) {
  const dictionary = DICTIONARIES[current] || DICTIONARIES.ru;
  const template = dictionary[key] ?? DICTIONARIES.ru[key] ?? key;
  return String(template).replace(/\{(\w+)\}/g, (match, name) =>
    params[name] !== undefined ? String(params[name]) : match
  );
}

export function applyStaticTranslations(root = document) {
  for (const element of root.querySelectorAll("[data-i18n]")) {
    element.textContent = t(element.dataset.i18n);
  }
  for (const element of root.querySelectorAll("[data-i18n-placeholder]")) {
    element.placeholder = t(element.dataset.i18nPlaceholder);
  }
  for (const element of root.querySelectorAll("[data-i18n-title]")) {
    element.title = t(element.dataset.i18nTitle);
  }
  for (const element of root.querySelectorAll("[data-i18n-aria]")) {
    element.setAttribute("aria-label", t(element.dataset.i18nAria));
  }
}

export function serverText(message) {
  if (!message) return "";
  if (message.code) {
    const translated = t(`server.${message.code}`, message.params || {});
    if (translated !== `server.${message.code}`) return translated;
  }
  const raw = message.message || message.reason;
  if (current === "en" && raw && SERVER_TEXT_EN[raw]) {
    return SERVER_TEXT_EN[raw];
  }
  if (message.code === "transferReceived") {
    return t("toast.transferReceived", { name: message.params?.name || "" });
  }
  if (message.code === "transferSent") {
    return t("toast.transferSent");
  }
  if (message.code === "tradeDone") {
    return t("market.traded");
  }
  if (message.code === "opponentDisconnected") {
    return t("toast.opponentDisconnected", { name: message.params?.name || "" });
  }
  if (message.params?.name && raw) {
    return `${message.params.name} — ${raw}`;
  }
  return raw || "";
}

export function unitName(type) {
  return t(`unit.${type}`);
}

export function buildingName(kind) {
  return t(`building.${kind}`);
}

export function techName(tech) {
  return t(`tech.${tech}`);
}

export function resourceName(key) {
  return t(`resource.${key}`);
}

export function shortResource(key) {
  return t(`res.short.${key}`);
}

export function mapName(id) {
  return t(`map.${id}`);
}

export function colorName(id) {
  return t(`color.${id}`);
}

export function difficultyName(id) {
  return t(`difficulty.${id}`);
}

export function applyDocumentLanguage() {
  document.documentElement.lang = current;
  document.title = t("app.documentTitle");
}
