// Проверка синтаксиса всех JS-модулей проекта.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skip = new Set(["node_modules", ".git", "saves", ".dev-saves", ".gen-cache"]);
const extensions = new Set([".js", ".mjs"]);
const files = [];

function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (extensions.has(path.extname(entry.name))) {
      files.push(full);
    }
  }
}

walk(root);

let failed = 0;
for (const file of files) {
  const result = spawnSync(process.execPath, ["--input-type=module", "--check"], {
    input: fs.readFileSync(file),
    encoding: "utf8"
  });

  if (result.status !== 0) {
    failed += 1;
    console.error(`\n✗ ${path.relative(root, file)}`);
    console.error(result.stderr.trim());
  }
}

if (failed > 0) {
  console.error(`\nОшибок синтаксиса: ${failed}`);
  process.exit(1);
}

console.log(`✓ синтаксис в порядке: ${files.length} файлов`);
