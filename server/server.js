// HTTP + WebSocket сервер второй игры.
// В M0 отдаёт статику, /health и приветствие по WebSocket.
import express from "express";
import { WebSocketServer } from "ws";
import fs from "node:fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { BUILD } from "../public/js/build.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const PORT = Number(process.env.PORT || 8092);
const SAVES_DIR = process.env.SAVES_DIR
  ? path.resolve(process.env.SAVES_DIR)
  : path.join(__dirname, "..", "saves");

fs.mkdirSync(SAVES_DIR, { recursive: true });

const app = express();
app.disable("x-powered-by");

app.get("/health", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({
    ok: true,
    game: "v2",
    build: BUILD,
    uptime: Math.round(process.uptime())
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

wss.on("connection", (socket) => {
  socket.send(
    JSON.stringify({
      type: "hello",
      game: "v2",
      build: BUILD,
      serverTime: Date.now()
    })
  );

  socket.on("message", (raw) => {
    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (!message || typeof message.type !== "string") return;

    if (message.type === "ping") {
      socket.send(JSON.stringify({ type: "pong", serverTime: Date.now() }));
    }
  });
});
