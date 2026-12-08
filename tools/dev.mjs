// Запуск локального контура: портал + первая игра + вторая игра.
// Первая игра берётся из соседней папки ../medieval-game, если она есть.
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const v1Dir = path.resolve(root, "..", "medieval-game");

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once("error", () => resolve(false));
    probe.once("listening", () => probe.close(() => resolve(true)));
    probe.listen(port);
  });
}

async function pickGatewayPort() {
  if (process.env.GATEWAY_PORT) return process.env.GATEWAY_PORT;
  // 8091 и 8092 заняты играми, их пропускаем.
  const reserved = new Set([8091, 8092]);
  for (let port = 8090; port < 8110; port++) {
    if (reserved.has(port)) continue;
    if (await portIsFree(port)) {
      if (port !== 8090) console.warn(`[dev] порт 8090 занят, использую ${port}`);
      return String(port);
    }
  }
  return "8090";
}

const gatewayPort = await pickGatewayPort();
const v1Entry = path.join(v1Dir, "server", "index.js");
const v2Entry = path.join(root, "server", "index.js");
const gatewayEntry = path.join(root, "gateway", "dev-gateway.mjs");

const children = [];
let stopping = false;

function run(name, entry, cwd, env) {
  const child = spawn(process.execPath, [entry], {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
    windowsHide: true
  });

  children.push({ name, child });

  child.on("error", (error) => {
    console.error(`[dev] не удалось запустить ${name}: ${error.message}`);
  });

  child.on("exit", (code, signal) => {
    if (stopping) return;
    console.log(`[dev] ${name} завершился (code=${code}, signal=${signal})`);
    if (name === "gateway") stopAll();
  });

  return child;
}

function stopAll() {
  if (stopping) return;
  stopping = true;
  console.log("\n[dev] останавливаю контур…");

  for (const { child } of children) {
    if (child.exitCode !== null) continue;
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true
      });
    } else {
      child.kill("SIGTERM");
    }
  }

  setTimeout(() => process.exit(0), 400);
}

process.on("SIGINT", stopAll);
process.on("SIGTERM", stopAll);

if (fs.existsSync(v1Entry)) {
  console.log("[dev] первая игра: ../medieval-game → порт 8091");
  run("v1", v1Entry, v1Dir, {
    PORT: "8091",
    SAVES_DIR: path.join(v1Dir, ".dev-saves")
  });
} else {
  console.warn("[dev] папка ../medieval-game не найдена — /v1/ будет недоступен");
}

console.log("[dev] вторая игра → порт 8092");
run("v2", v2Entry, root, {
  PORT: "8092",
  SAVES_DIR: path.join(root, ".dev-saves")
});

console.log(`[dev] шлюз и портал → http://localhost:${gatewayPort}/`);
run("gateway", gatewayEntry, root, {
  PORT: gatewayPort,
  V1_URL: "http://127.0.0.1:8091",
  V2_URL: "http://127.0.0.1:8092"
});
