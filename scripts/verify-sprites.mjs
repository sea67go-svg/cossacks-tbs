/**
 * Verifies manifest sprite paths exist and match UNIT_TYPES / BUILDING_TYPES.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { BUILDING_TYPES, UNIT_TYPES } from '../shared/constants.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '../client/assets/cossacks-origin');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

const unitTypes = new Set(Object.values(UNIT_TYPES));
const buildingTypes = new Set(Object.values(BUILDING_TYPES));

const rows = [];
let errors = 0;

function checkFile(rel, label) {
  const full = path.join(ROOT, rel);
  const ok = fs.existsSync(full);
  if (!ok) errors += 1;
  return { label, file: rel, status: ok ? 'ok' : 'missing' };
}

for (const type of [...unitTypes].sort()) {
  const entry = manifest.units?.[type];
  if (!entry) {
    rows.push({ label: `unit:${type}`, file: '(not in manifest)', status: 'missing' });
    errors += 1;
    continue;
  }
  for (const team of ['p1', 'p2']) {
    const rel = entry[team];
    rows.push(checkFile(rel, `unit:${type}/${team}`));
  }
}

for (const type of [...buildingTypes].sort()) {
  const rel = manifest.buildings?.[type];
  if (!rel) {
    rows.push({ label: `building:${type}`, file: '(not in manifest)', status: 'missing' });
    errors += 1;
    continue;
  }
  rows.push(checkFile(rel, `building:${type}`));
}

if (manifest.terrain?.forestOverlay) {
  rows.push(checkFile(manifest.terrain.forestOverlay, 'terrain:forestOverlay'));
}

const manifestUnits = Object.keys(manifest.units || {});
const manifestBuildings = Object.keys(manifest.buildings || {});

for (const key of manifestUnits) {
  if (!unitTypes.has(key)) {
    console.warn(`WARN: manifest unit "${key}" not in UNIT_TYPES`);
  }
}
for (const key of manifestBuildings) {
  if (!buildingTypes.has(key)) {
    console.warn(`WARN: manifest building "${key}" not in BUILDING_TYPES`);
  }
}

console.log('label\tfile\tstatus');
for (const r of rows) {
  console.log(`${r.label}\t${r.file}\t${r.status}`);
}

if (errors > 0) {
  console.error(`\n${errors} sprite issue(s)`);
  process.exit(1);
}

console.log(`\nAll ${rows.length} sprite paths OK`);
