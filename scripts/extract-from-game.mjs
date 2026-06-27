/**
 * Extract sprites from installed Cossacks: Back to War.
 *
 * 1. Unpack all.gsc (and patch*.gs1) → client/assets/cossacks-origin/extracted/
 * 2. Copy .gp files to extracted/gp/
 * 3. Convert .gp → PNG via tools/gp2png (dotnet)
 */
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';
import { extractGscArchive, listGscArchive } from './lib/gsc-archive.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.join(__dirname, '..');

const DEFAULT_GAME = 'C:\\Program Files (x86)\\by Decepticon\\Cossacks Back to War\\bin';

function parseArgs(argv) {
  const args = {
    game: DEFAULT_GAME,
    out: path.join(PROJECT_ROOT, 'client/assets/cossacks-origin/extracted'),
    scheme: 'auto',
    gpOnly: false,
    skipPng: false,
    nation: 'blue',
  };
  for (let i = 2; i < argv.length; i += 1) {
    const key = argv[i];
    const val = argv[i + 1];
    if (key === '--game' && val) { args.game = path.resolve(val); i += 1; }
    else if (key === '--out' && val) { args.out = path.resolve(val); i += 1; }
    else if (key === '--scheme' && val) { args.scheme = val; i += 1; }
    else if (key === '--gp-only') args.gpOnly = true;
    else if (key === '--skip-png') args.skipPng = true;
    else if (key === '--nation' && val) { args.nation = val; i += 1; }
    else if (key === '--help' || key === '-h') args.help = true;
  }
  return args;
}

function printHelp() {
  console.log(`Извлечение спрайтов из установленной игры «Казаки»

Использование:
  node scripts/extract-from-game.mjs [опции]

Опции:
  --game <путь>     Папка bin игры (по умолчанию: ${DEFAULT_GAME})
  --out <папка>     Куда распаковать (по умолчанию: client/assets/cossacks-origin/extracted)
  --scheme auto|default|scheme01   Схема дешифровки (для русских репаков — scheme01)
  --gp-only         Распаковать только .gp файлы из архива
  --skip-png        Не конвертировать в PNG (только распаковка GSC)
  --nation blue|red Цвет нации для PNG (по умолчанию blue)

Пример:
  npm run assets:extract
  npm run assets:extract -- --scheme scheme01
`);
}

function findArchives(gameBin) {
  const names = ['all.gsc', 'patch01.gs1', 'patch02.gs1', 'mods.gs1', 'mods01.gs1', 'mods02.gs1'];
  return names
    .map((n) => path.join(gameBin, n))
    .filter((p) => fs.existsSync(p));
}

function copyGpFiles(extractedDir, gpDir) {
  fs.mkdirSync(gpDir, { recursive: true });
  let copied = 0;
  for (const entry of fs.readdirSync(extractedDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const ext = path.extname(entry.name).toLowerCase();
    if (ext !== '.gp') continue;
    const src = path.join(extractedDir, entry.name);
    const dest = path.join(gpDir, entry.name);
    fs.copyFileSync(src, dest);
    copied += 1;
  }
  return copied;
}

function buildGp2Png() {
  const proj = path.join(PROJECT_ROOT, 'tools/gp2png/Gp2Png.csproj');
  console.log('\nСборка gp2png...');
  const r = spawnSync('dotnet', ['build', proj, '-c', 'Release', '-v', 'q'], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    shell: true,
  });
  if (r.status !== 0) throw new Error('dotnet build failed');
  return path.join(PROJECT_ROOT, 'tools/gp2png/bin/Release/net10.0-windows/gp2png.exe');
}

function convertGpToPng(exe, gpDir, pngDir, palettePath, nation) {
  console.log(`\nКонвертация .gp → PNG (${nation})...`);
  const r = spawnSync(exe, [
    '--gp-dir', gpDir,
    '--out', pngDir,
    '--palette', palettePath,
    '--nation', nation,
    '--frame', '0',
  ], { cwd: PROJECT_ROOT, stdio: 'inherit', shell: true });
  if (r.status !== 0) console.warn('gp2png завершился с ошибками (часть файлов могла не конвертироваться)');
}

function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    printHelp();
    return;
  }

  const gameBin = args.game;
  if (!fs.existsSync(gameBin)) {
    console.error(`Папка игры не найдена: ${gameBin}`);
    process.exit(1);
  }

  const archives = findArchives(gameBin);
  if (archives.length === 0) {
    console.error(`В ${gameBin} нет all.gsc`);
    process.exit(1);
  }

  const outDir = args.out;
  fs.mkdirSync(outDir, { recursive: true });

  console.log(`Игра: ${gameBin}`);
  console.log(`Выход: ${outDir}`);
  console.log(`Архивы: ${archives.map((a) => path.basename(a)).join(', ')}\n`);

  let totalExtracted = 0;
  for (const archive of archives) {
    const base = path.basename(archive, path.extname(archive));
    const archiveOut = path.join(outDir, base);
    console.log(`Распаковка ${path.basename(archive)}...`);

    const preview = listGscArchive(archive);
    console.log(`  записей: ${preview.header.entries}, ключ: 0x${preview.header.cryptKey.toString(16)}`);

    const gpFilter = args.gpOnly
      ? (name) => /\.gp$/i.test(name) || /AGEW_1\.PAL$/i.test(name) || name === 'AGEW_1.PAL'
      : null;

    const result = extractGscArchive(archive, archiveOut, {
      filter: gpFilter,
      decryptScheme: args.scheme,
      onProgress: ({ extracted, total, last }) => {
        process.stdout.write(`\r  ${extracted}/${total}  ${last.slice(0, 40).padEnd(40)}`);
      },
    });
    console.log(`\n  извлечено: ${result.extracted}, пропущено: ${result.skipped}`);
    totalExtracted += result.extracted;
  }

  const mainExtracted = path.join(outDir, 'all');
  const gpDir = path.join(outDir, 'gp');
  const gpCopied = copyGpFiles(
    fs.existsSync(mainExtracted) ? mainExtracted : outDir,
    gpDir,
  );
  console.log(`\nСкопировано .gp в ${path.relative(PROJECT_ROOT, gpDir)}: ${gpCopied}`);

  const paletteCandidates = [
    path.join(mainExtracted, '0+AGEW_1.PAL'),
    path.join(mainExtracted, 'AGEW_1.PAL'),
    path.join(outDir, 'all', '0+AGEW_1.PAL'),
    path.join(outDir, 'all', 'AGEW_1.PAL'),
  ];
  const palettePath = paletteCandidates.find((p) => fs.existsSync(p));

  if (!args.skipPng && gpCopied > 0) {
    if (!palettePath) {
      console.warn('Палитра 0+AGEW_1.PAL не найдена — пропуск PNG. Используйте --skip-png или проверьте --scheme');
    } else {
      try {
        const exe = buildGp2Png();
        const pngDir = path.join(outDir, 'png', args.nation);
        convertGpToPng(exe, gpDir, pngDir, palettePath, args.nation);
        console.log(`PNG: ${path.relative(PROJECT_ROOT, pngDir)}`);
      } catch (e) {
        console.error(e.message);
        console.log('Сырые .gp доступны в extracted/gp/ — конвертацию можно повторить позже.');
      }
    }
  }

  console.log(`\nГотово. Всего файлов из архивов: ${totalExtracted}`);
  console.log('Для игры: скопируйте нужные PNG в client/assets/cossacks-origin/ и обновите manifest.json');
  console.log('  npm run assets:organize -- --from "<путь к png>" --to client/assets/cossacks-origin/units/p1');
}

main();
