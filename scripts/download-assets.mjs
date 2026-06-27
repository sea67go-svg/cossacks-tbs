/**
 * Скачивает спрайты Kenney Medieval RTS (CC0) из зеркала на GitHub.
 * Источник: https://kenney.nl/assets/medieval-rts
 */
import fs from 'fs';
import https from 'https';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '../client/assets/kenney');
const BASE =
  'https://raw.githubusercontent.com/meehow/medievalRTS/master/PNG/Retina';

const FILES = [
  'Tile/medievalTile_01.png',
  'Tile/medievalTile_13.png',
  'Tile/medievalTile_09.png',
  'Tile/medievalTile_15.png',
  'Environment/medievalEnvironment_05.png',
  'Structure/medievalStructure_03.png',
  'Structure/medievalStructure_05.png',
  'Structure/medievalStructure_08.png',
  'Structure/medievalStructure_10.png',
  'Structure/medievalStructure_14.png',
  'Unit/medievalUnit_01.png',
  'Unit/medievalUnit_03.png',
  'Unit/medievalUnit_04.png',
  'Unit/medievalUnit_06.png',
  'Unit/medievalUnit_10.png',
  'Unit/medievalUnit_13.png',
  'Unit/medievalUnit_15.png',
  'Unit/medievalUnit_16.png',
  'Unit/medievalUnit_18.png',
  'Unit/medievalUnit_22.png',
];

function download(url, dest) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const file = fs.createWriteStream(dest);
    https
      .get(url, (res) => {
        if (res.statusCode === 302 || res.statusCode === 301) {
          file.close();
          fs.unlinkSync(dest);
          download(res.headers.location, dest).then(resolve).catch(reject);
          return;
        }
        if (res.statusCode !== 200) {
          reject(new Error(`HTTP ${res.statusCode} for ${url}`));
          return;
        }
        res.pipe(file);
        file.on('finish', () => {
          file.close();
          resolve();
        });
      })
      .on('error', reject);
  });
}

console.log('Kenney Medieval RTS — загрузка спрайтов...');
let ok = 0;
for (const rel of FILES) {
  const url = `${BASE}/${rel}`;
  const dest = path.join(ROOT, rel.replace(/\//g, path.sep));
  process.stdout.write(`  ${rel} ... `);
  try {
    await download(url, dest);
    ok += 1;
    console.log('ok');
  } catch (err) {
    console.log('ошибка:', err.message);
  }
}
console.log(`\nГотово: ${ok}/${FILES.length} файлов в ${ROOT}`);
