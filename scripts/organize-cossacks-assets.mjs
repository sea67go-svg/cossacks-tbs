/**
 * Копирует уже экспортированные PNG/TGA в client/assets/cossacks-origin/.
 * Не обращается к папке установки игры и ничего не скачивает из сети.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');
const IMAGE_EXT = new Set(['.png', '.tga']);

function parseArgs(argv) {
  const args = { from: null, to: null, map: null, flat: false };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--from' && value) {
      args.from = path.resolve(value);
      i += 1;
    } else if (key === '--to' && value) {
      args.to = path.resolve(value);
      i += 1;
    } else if (key === '--map' && value) {
      args.map = path.resolve(value);
      i += 1;
    } else if (key === '--flat') {
      args.flat = true;
    }
  }
  return args;
}

function walkImages(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkImages(full, files);
    else if (IMAGE_EXT.has(path.extname(entry.name).toLowerCase())) files.push(full);
  }
  return files;
}

function loadMap(mapPath) {
  if (!mapPath || !fs.existsSync(mapPath)) return null;
  return JSON.parse(fs.readFileSync(mapPath, 'utf8'));
}

function destName(srcPath, map, flat) {
  const base = path.basename(srcPath);
  if (map) {
    const mapped = map[base] || map[path.parse(base).name];
    if (mapped) return mapped.endsWith('.png') || mapped.endsWith('.tga') ? mapped : `${mapped}.png`;
  }
  return flat ? base : base;
}

function main() {
  const args = parseArgs(process.argv);
  if (!args.from || !args.to) {
    console.log(`Использование:
  node scripts/organize-cossacks-assets.mjs --from <папка_экспорта> --to <папка_назначения> [--map rename.json] [--flat]

Пример:
  node scripts/organize-cossacks-assets.mjs --from "D:\\cossacks-export\\units" --to client/assets/cossacks-origin/units/p1

rename.json — объект { "исходное_имя.png": "musketeer.png" }
`);
    process.exit(1);
  }

  const fromDir = args.from;
  const toDir = path.isAbsolute(args.to) ? args.to : path.join(PROJECT_ROOT, args.to);

  if (!fs.existsSync(fromDir)) {
    console.error(`Папка не найдена: ${fromDir}`);
    process.exit(1);
  }

  const map = loadMap(args.map);
  const images = walkImages(fromDir);
  if (images.length === 0) {
    console.error(`Нет PNG/TGA в ${fromDir}`);
    process.exit(1);
  }

  fs.mkdirSync(toDir, { recursive: true });
  let copied = 0;

  for (const src of images) {
    const name = destName(src, map, args.flat);
    const dest = path.join(toDir, name);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
    copied += 1;
    console.log(`  ${path.basename(src)} → ${path.relative(PROJECT_ROOT, dest)}`);
  }

  console.log(`\nСкопировано файлов: ${copied}`);
}

main();
