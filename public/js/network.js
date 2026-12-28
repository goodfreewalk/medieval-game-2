import { BUILD } from "./build.js";

// Базовый путь нужен, чтобы игра работала и в корне, и под /v2/.
const basePath = new URL(".", document.baseURI).pathname;
const protocol = location.protocol === "https:" ? "wss:" : "ws:";
const SERVER_URL = `${protocol}//${location.host}${basePath}`;

let socket = null;
const HEARTBEAT_INTERVAL_MS = 3000;
const HEARTBEAT_TIMEOUT_MS = 6000;

let reconnectAttempts = 0;
let reconnectTimer = null;
let heartbeatTimer = null;
let awaitingPong = false;
let awaitingSince = 0;
let stopped = false;
let handlers = {
  onStatus: () => {},
  onMessage: () => {}
};

function connect() {
  if (stopped) return;

  handlers.onStatus("pending", "подключение…");
  socket = new WebSocket(SERVER_URL);

  socket.onopen = () => {
    reconnectAttempts = 0;
    awaitingPong = false;
    awaitingSince = 0;
    // Сначала подтверждаем версию сборки: сервер до clientHello не принимает
    // остальные сообщения (rejoinRoom/listSaves и т.п.), иначе гейт BUILD их отклонит.
    socket.send(JSON.stringify({ type: "clientHello", build: BUILD }));
    handlers.onStatus("online", "сервер онлайн");
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (!socket || socket.readyState !== WebSocket.OPEN) return;
      if (awaitingPong) {
        // Сервер не ответил за 6 секунд (два интервала) — считаем связь потерянной.
        if (Date.now() - awaitingSince >= HEARTBEAT_TIMEOUT_MS) {
          try {
            socket.close();
          } catch {
            // ignore
          }
        }
        return;
      }
      awaitingPong = true;
      awaitingSince = Date.now();
      try {
        socket.send(JSON.stringify({ type: "ping", time: Date.now() }));
      } catch {
        // ignore, onclose переподключит
      }
    }, HEARTBEAT_INTERVAL_MS);
  };

  socket.onmessage = (event) => {
    awaitingPong = false;
    awaitingSince = 0;
    let message;
    try {
      message = JSON.parse(event.data);
    } catch {
      return;
    }
    handlers.onMessage(message);
  };

  socket.onclose = () => {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    awaitingPong = false;
    awaitingSince = 0;
    if (stopped) return;
    reconnectAttempts += 1;
    handlers.onStatus("offline", "сервер недоступен, переподключение…");
    const delay = Math.min(5000, 400 * reconnectAttempts);
    reconnectTimer = setTimeout(connect, delay);
  };

  socket.onerror = () => {
    // onclose выполнит переподключение
  };
}

export function connectNetwork(options = {}) {
  handlers = { ...handlers, ...options };
  connect();
}

export function sendMessage(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(message));
  return true;
}

export function stopNetwork() {
  stopped = true;
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (heartbeatTimer) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
  socket?.close();
}
