#!/usr/bin/env node
// Мини-сервер для просмотра вариантов графики с телефона по локальной сети.
//
// node tools/variants-server.mjs [--port 8095]
//
// Раздаёт public/ (страница /variants/ и картинки /assets/variants/).
// Слушает 0.0.0.0, поэтому доступен с телефона по адресу ПК в LAN.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
const ROOT = path.join(REPO, 'public');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  if (i < 0) return def;
  const next = process.argv[i + 1];
  return next !== undefined && !next.startsWith('--') ? next : def;
}

const PORT = Number(arg('port', process.env.PORT || 8095));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json'
};

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let pathname = decodeURIComponent(url.pathname);

    if (pathname === '/') {
      res.writeHead(302, { Location: '/variants/' });
      res.end();
      return;
    }

    let file = path.resolve(ROOT, `.${pathname}`);
    if (!file.startsWith(ROOT + path.sep) && file !== ROOT) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }

    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) {
      file = path.join(file, 'index.html');
    }
    if (!fs.existsSync(file)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('не найдено: ' + pathname);
      return;
    }

    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (pathname.endsWith('manifest.json')) headers['Cache-Control'] = 'no-store';
    else headers['Cache-Control'] = 'public, max-age=60';

    res.writeHead(200, headers);
    fs.createReadStream(file).pipe(res);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(String(error?.message || error));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Предпросмотр графики: http://127.0.0.1:${PORT}/variants/`);
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        console.log(`  с телефона в LAN: http://${net.address}:${PORT}/variants/`);
      }
    }
  }
});
