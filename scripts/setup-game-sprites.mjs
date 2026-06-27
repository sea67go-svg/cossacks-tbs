/**
 * Копирует спрайты в client/assets/cossacks-origin/.
 * Юниты — frame 0 из extracted/png; здания — frame 8 (#STANDLO) напрямую из .gp.
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const EXTRACTED = path.join(ROOT, 'client/assets/cossacks-origin/extracted');
const SRC_BLUE = path.join(EXTRACTED, 'png/blue');
const SRC_RED = path.join(EXTRACTED, 'png/red');
const GP_DIR = path.join(EXTRACTED, 'gp');
const DEST = path.join(ROOT, 'client/assets/cossacks-origin');

const UNIT_MAP = {
  musketeer: 'MUSH',
  pikeman: 'KPOM',
  cossack: 'DRAG',
  cannon: 'PUSH',
  peasant: 'KRES',
};

/** Hand-crafted top-down SVG; не перезаписывать при assets:setup. */
const CUSTOM_UNIT_SPRITES = new Set(['musketeer', 'pikeman']);

function hasCustomUnitSprite(id) {
  for (const team of ['p1', 'p2']) {
    const dir = path.join(DEST, 'units', team);
    if (fs.existsSync(path.join(dir, `${id}.svg`))) return true;
    if (fs.existsSync(path.join(dir, `${id}.png`)) && CUSTOM_UNIT_SPRITES.has(id)) return true;
  }
  return false;
}

/** Вид сверху — hand-crafted SVG в buildings/*.svg (не изометрия из .gp). */
const BUILDING_MAP = {
  town_center: 'buildings/town_center.svg',
  barracks: 'buildings/barracks.svg',
  stable: 'buildings/stable.svg',
  artillery_yard: 'buildings/artillery_yard.svg',
  farm: 'buildings/farm.svg',
  lumber_mill: 'buildings/lumber_mill.svg',
};

const TERRAIN_MAP = {};

function copyPng(srcDir, name, destPath) {
  const src = path.join(srcDir, `${name}.png`);
  if (!fs.existsSync(src)) {
    throw new Error(`Нет файла: ${src}`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(src, destPath);
}

function findPalette() {
  const candidates = [
    path.join(EXTRACTED, 'all', '0+AGEW_1.PAL'),
    path.join(EXTRACTED, 'all', 'AGEW_1.PAL'),
    path.join(EXTRACTED, '0+AGEW_1.PAL'),
    path.join(EXTRACTED, 'AGEW_1.PAL'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function findGp2Png() {
  const candidates = [
    path.join(ROOT, 'tools/gp2png/bin/Release/net10.0-windows/gp2png.exe'),
    path.join(ROOT, 'tools/gp2png/bin/Release/net8.0-windows/gp2png.exe'),
  ];
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

function convertGpFrame(gpFile, outPng, palettePath, frame) {
  const exe = findGp2Png();
  if (!exe) throw new Error('gp2png не собран. Запустите: dotnet build tools/gp2png/Gp2Png.csproj -c Release');

  const tmpGp = path.join(DEST, '.tmp-gp');
  const tmpOut = path.join(DEST, '.tmp-png');
  fs.rmSync(tmpGp, { recursive: true, force: true });
  fs.rmSync(tmpOut, { recursive: true, force: true });
  fs.mkdirSync(tmpGp, { recursive: true });
  fs.mkdirSync(tmpOut, { recursive: true });

  const gpName = path.basename(gpFile);
  fs.copyFileSync(gpFile, path.join(tmpGp, gpName));

  const r = spawnSync(
    exe,
    [
      '--gp-dir', tmpGp,
      '--out', tmpOut,
      '--palette', palettePath,
      '--nation', 'blue',
      '--frame', String(frame),
    ],
    { cwd: ROOT, stdio: 'pipe', shell: true },
  );

  const pngName = `${path.basename(gpFile, '.gp')}.png`;
  const converted = path.join(tmpOut, pngName);
  if (r.status !== 0 || !fs.existsSync(converted)) {
    throw new Error(`gp2png: ${gpName} frame ${frame} — ${r.stderr?.toString() || 'ошибка'}`);
  }

  fs.mkdirSync(path.dirname(outPng), { recursive: true });
  fs.copyFileSync(converted, outPng);
  fs.rmSync(tmpGp, { recursive: true, force: true });
  fs.rmSync(tmpOut, { recursive: true, force: true });
}

function verifyBuildingSvgs() {
  for (const [id, rel] of Object.entries(BUILDING_MAP)) {
    const file = path.join(DEST, rel);
    if (!fs.existsSync(file)) {
      throw new Error(`Нет top-down SVG: ${file}`);
    }
    console.log(`building ${id} ← ${rel} (top-down, без GP)`);
  }
}

function main() {
  if (!fs.existsSync(SRC_BLUE)) {
    console.error('Сначала запустите: npm run assets:extract');
    process.exit(1);
  }

  for (const [id, code] of Object.entries(UNIT_MAP)) {
    if (CUSTOM_UNIT_SPRITES.has(id) && hasCustomUnitSprite(id)) {
      console.log(`unit ${id} ← custom sprite (skip GP)`);
      continue;
    }
    copyPng(SRC_BLUE, code, path.join(DEST, 'units/p1', `${id}.png`));
    copyPng(SRC_RED, code, path.join(DEST, 'units/p2', `${id}.png`));
    console.log(`unit ${id} ← ${code}`);
  }

  verifyBuildingSvgs();

  for (const [id, code] of Object.entries(TERRAIN_MAP)) {
    const file = id === 'plainAlt' ? 'plain_alt' : id;
    try {
      copyPng(SRC_BLUE, code, path.join(DEST, 'terrain', `${file}.png`));
      console.log(`terrain ${id} ← ${code}`);
    } catch {
      console.warn(`terrain ${id}: пропуск (${code})`);
    }
  }

  copyPng(SRC_BLUE, 'TREES', path.join(DEST, 'terrain', 'forest_overlay.png'));
  console.log('terrain forest_overlay ← TREES');

  const manifest = {
    useSprites: true,
    buildingSprites: true,
    terrain: {
      forestOverlay: 'terrain/forest_overlay.png',
    },
    buildings: { ...BUILDING_MAP },
    units: Object.fromEntries(
      Object.keys(UNIT_MAP).map((id) => {
        const ext = CUSTOM_UNIT_SPRITES.has(id) && hasCustomUnitSprite(id) ? 'svg' : 'png';
        return [id, { p1: `units/p1/${id}.${ext}`, p2: `units/p2/${id}.${ext}` }];
      }),
    ),
  };
  fs.writeFileSync(
    path.join(DEST, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  console.log('\nmanifest.json → useSprites: true, buildingSprites: true (top-down SVG)');
}

main();
