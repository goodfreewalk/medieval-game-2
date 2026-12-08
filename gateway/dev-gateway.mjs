// Локальный шлюз: один адрес для портала, первой и второй игры.
// На VPS ту же маршрутизацию выполняет nginx (см. deploy/nginx).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import httpProxy from "http-proxy";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, "..");
const PORTAL_DIR = path.join(ROOT, "portal");
const PORT = Number(process.env.PORT || 8090);
const V1_URL = process.env.V1_URL || "http://127.0.0.1:8091";
const V2_URL = process.env.V2_URL || "http://127.0.0.1:8092";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2"
};

const proxy = httpProxy.createProxyServer({ ws: true, xfwd: true });

proxy.on("error", (error, req, res) => {
  console.error(`[gateway] ошибка прокси: ${error.message}`);
  if (res && typeof res.writeHead === "function" && !res.headersSent) {
    res.writeHead(502, {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store"
    });
    res.end("Игра не запущена или недоступна.");
  } else if (res && typeof res.destroy === "function") {
    res.destroy();
  }
});

function prefixFor(pathname) {
  if (pathname === "/v1" || pathname.startsWith("/v1/")) {
    return { target: V1_URL, prefix: 3 };
  }
  if (pathname === "/v2" || pathname.startsWith("/v2/")) {
    return { target: V2_URL, prefix: 3 };
  }
  return null;
}

function stripPrefix(req, prefix) {
  const rest = req.url.slice(prefix);
  req.url = rest.startsWith("/") ? rest : `/${rest}`;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function servePortal(req, res) {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = decodeURIComponent(url.pathname);
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const file = path.resolve(PORTAL_DIR, relative);

  if (file !== PORTAL_DIR && !file.startsWith(PORTAL_DIR + path.sep)) {
    res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Запрещено");
    return;
  }

  fs.stat(file, (error, stat) => {
    if (error || !stat.isFile()) {
      res.writeHead(404, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store"
      });
      res.end("Не найдено");
      return;
    }

    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff"
    });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname;

  if (pathname === "/v1" || pathname === "/v2") {
    res.writeHead(301, { Location: `${pathname}/`, "Cache-Control": "no-store" });
    res.end();
    return;
  }

  if (pathname === "/health") {
    sendJson(res, 200, { ok: true, gateway: "dev", v1: V1_URL, v2: V2_URL });
    return;
  }

  const route = prefixFor(pathname);
  if (route) {
    stripPrefix(req, route.prefix);
    proxy.web(req, res, { target: route.target });
    return;
  }

  servePortal(req, res);
});

server.on("upgrade", (req, socket, head) => {
  const url = new URL(req.url || "/", "http://localhost");
  const pathname = url.pathname;
  const route = prefixFor(pathname);

  if (route) {
    stripPrefix(req, route.prefix);
    proxy.ws(req, socket, head, { target: route.target });
    return;
  }

  // Старые вкладки первой игры подключаются к корню — поддерживаем их.
  proxy.ws(req, socket, head, { target: V1_URL });
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`[gateway] порт ${PORT} уже занят. Остановите старый dev-сервер или задайте GATEWAY_PORT.`);
  } else {
    console.error(`[gateway] ошибка запуска: ${error.message}`);
  }
  process.exit(1);
});

server.listen(PORT, () => {
  console.log(`[gateway] портал: http://localhost:${PORT}/`);
  console.log(`[gateway] первая игра: http://localhost:${PORT}/v1/  → ${V1_URL}`);
  console.log(`[gateway] вторая игра: http://localhost:${PORT}/v2/  → ${V2_URL}`);
});
