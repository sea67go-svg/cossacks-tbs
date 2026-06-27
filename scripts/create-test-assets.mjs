/**
 * Создаёт тестовые PNG и manifest.json для проверки загрузки спрайтов.
 * Файлы попадают под .gitignore — только для локальной проверки.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '../client/assets/cossacks-origin');

const PNG_1X1_BLUE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
  'base64',
);
const PNG_1X1_GREEN = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const dirs = [
  'terrain',
  'buildings',
  'units/p1',
  'units/p2',
];

for (const d of dirs) {
  fs.mkdirSync(path.join(ROOT, d), { recursive: true });
}

const files = {
  'terrain/plain.png': PNG_1X1_GREEN,
  'terrain/plain_alt.png': PNG_1X1_GREEN,
  'terrain/forest.png': PNG_1X1_GREEN,
  'terrain/water.png': PNG_1X1_BLUE,
  'terrain/hill.png': PNG_1X1_GREEN,
  'buildings/town_center.png': PNG_1X1_BLUE,
  'units/p1/musketeer.png': PNG_1X1_BLUE,
  'units/p2/musketeer.png': PNG_1X1_GREEN,
};

for (const [rel, buf] of Object.entries(files)) {
  fs.writeFileSync(path.join(ROOT, rel), buf);
}

const manifest = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'manifest.example.json'), 'utf8'),
);
delete manifest._comment;
fs.writeFileSync(path.join(ROOT, 'manifest.json'), JSON.stringify(manifest, null, 2));

console.log('Тестовые спрайты созданы в client/assets/cossacks-origin/');
console.log('Запустите npm start и обновите страницу.');
