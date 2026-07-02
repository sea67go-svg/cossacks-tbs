import {
  MAP_WIDTH,
  MAP_HEIGHT,
  MINE_COUNT_MAX,
  MINE_COUNT_MIN,
  GOLD_MINE_CLEAR_RADIUS,
  TERRAIN,
  BUILDING_TYPES,
  BUILDING_STATS,
  ROAD_MOVE_COST,
} from './constants.js';
import { normalizeGameSettings, resolveMapDimensions } from './gameSettings.js';

/** Минимум одна пустая клетка между месторождением и ратушей (в т.ч. по диагонали). */
const START_MINE_FOOTPRINT_GAP = 2;
/** Буфер вокруг фермы без леса при старте (как у шахты у ратуши). */
export const START_FARM_FOREST_GAP = 2;
/** Минимум одна пустая клетка между фермой/казармой и лесопилкой при старте. */
export const START_FARM_LUMBER_GAP = 2;
/** Число лесных клеток-добычи у стартовой лесопилки (одинаково для обоих игроков). */
export const START_LUMBER_FOREST_CELLS = 4;

export function mapLayoutParams(width, height) {
  return {
    width,
    height,
    spawnZoneWidth: Math.floor(width / 4),
    spawnYMin: Math.floor(height * 0.2),
    spawnYMax: Math.floor(height * 0.7),
    edgeMarginX: Math.max(2, Math.floor(width * 0.07)),
    edgeMarginY: Math.max(1, Math.floor(height * 0.1)),
    peaceBorderX: Math.floor(width / 2),
  };
}

function mulberry32(seed) {
  return function next() {
    let t = (seed += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function noise2d(rand, x, y, scale) {
  const sx = x / scale;
  const sy = y / scale;
  const ix = Math.floor(sx);
  const iy = Math.floor(sy);
  const fx = sx - ix;
  const fy = sy - iy;
  const h = (a, b) => {
    const n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const a = h(ix, iy);
  const b = h(ix + 1, iy);
  const c = h(ix, iy + 1);
  const d = h(ix + 1, iy + 1);
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function isEdgeCell(layout, x, y) {
  return (
    x < layout.edgeMarginX ||
    x >= layout.width - layout.edgeMarginX ||
    y < layout.edgeMarginY ||
    y >= layout.height - layout.edgeMarginY
  );
}

function mirrorX(layout, x) {
  return layout.width - 1 - x;
}

function generateLeftTerrain(rand, layout, waterPreset) {
  const half = layout.peaceBorderX;
  const forestDensity = 0.25 + rand() * 0.35;
  const hillDensity = 0.06 + rand() * 0.1;
  const left = [];

  const lakes = [];
  if (waterPreset === 'lakes') {
    const lakeCount = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < lakeCount; i += 1) {
      lakes.push({
        cx: layout.spawnZoneWidth + Math.floor(rand() * Math.max(1, half - layout.spawnZoneWidth - 2)),
        cy: layout.spawnYMin + Math.floor(rand() * Math.max(1, layout.spawnYMax - layout.spawnYMin)),
        r: 1 + Math.floor(rand() * 2),
      });
    }
  }

  for (let y = 0; y < layout.height; y += 1) {
    const row = [];
    for (let x = 0; x < half; x += 1) {
      const edge = isEdgeCell(layout, x, y);
      let terrain = TERRAIN.PLAIN;
      let isWater = false;

      if (waterPreset === 'mediterranean') {
        const landStrip = Math.max(3, layout.spawnZoneWidth);
        if (x >= landStrip && x < half - 1) {
          isWater = true;
        }
      } else if (waterPreset === 'lakes') {
        for (const lake of lakes) {
          if (Math.max(Math.abs(x - lake.cx), Math.abs(y - lake.cy)) <= lake.r) {
            isWater = true;
            break;
          }
        }
      }

      if (isWater) {
        terrain = TERRAIN.WATER;
      } else if (!edge) {
        const n = noise2d(rand, x, y, 3.5);
        const n2 = noise2d(rand, x + 50, y + 50, 2.2);
        if (n2 > 1 - hillDensity) {
          terrain = TERRAIN.HILL;
        } else if (n > 1 - forestDensity) {
          terrain = TERRAIN.FOREST;
        } else if (rand() > 0.94) {
          terrain = TERRAIN.HILL;
        } else if (rand() > 0.9) {
          terrain = TERRAIN.FOREST;
        }
      }

      row.push({ x, y, terrain });
    }
    left.push(row);
  }

  return left;
}

function mirrorTerrain(left, layout, rand) {
  const half = layout.peaceBorderX;
  const tiles = [];
  const noiseRate = 0.12;

  for (let y = 0; y < layout.height; y += 1) {
    const row = [];
    for (let x = 0; x < layout.width; x += 1) {
      if (x < half) {
        row.push({ ...left[y][x], x, y });
        continue;
      }
      const srcX = mirrorX(layout, x);
      let terrain = left[y][srcX].terrain;
      if (
        terrain !== TERRAIN.WATER &&
        rand() < noiseRate &&
        !isEdgeCell(layout, x, y)
      ) {
        if (terrain === TERRAIN.PLAIN) {
          terrain = rand() > 0.5 ? TERRAIN.FOREST : TERRAIN.HILL;
        } else if (terrain === TERRAIN.FOREST) {
          terrain = TERRAIN.PLAIN;
        } else if (terrain === TERRAIN.HILL) {
          terrain = rand() > 0.5 ? TERRAIN.PLAIN : TERRAIN.FOREST;
        }
      }
      row.push({ x, y, terrain });
    }
    tiles.push(row);
  }
  return tiles;
}

function clearSpawnZones(tiles, layout) {
  for (let y = 0; y < layout.height; y += 1) {
    for (let x = 0; x < layout.width; x += 1) {
      const nearLeft =
        x < layout.spawnZoneWidth && y >= layout.spawnYMin && y <= layout.spawnYMax;
      const nearRight =
        x >= layout.width - layout.spawnZoneWidth &&
        y >= layout.spawnYMin &&
        y <= layout.spawnYMax;
      if ((nearLeft || nearRight) && tiles[y][x].terrain === TERRAIN.WATER) {
        tiles[y][x].terrain = TERRAIN.PLAIN;
      }
    }
  }
}

function isSpawnZone(layout, x, y) {
  const nearLeft =
    x < layout.spawnZoneWidth && y >= layout.spawnYMin && y <= layout.spawnYMax;
  const nearRight =
    x >= layout.width - layout.spawnZoneWidth &&
    y >= layout.spawnYMin &&
    y <= layout.spawnYMax;
  return nearLeft || nearRight;
}

function paintWater(tiles, layout, x, y) {
  if (x < 0 || x >= layout.width || y < 0 || y >= layout.height) return;
  if (isSpawnZone(layout, x, y)) return;
  tiles[y][x].terrain = TERRAIN.WATER;
}

function paintRiverPath(tiles, layout, path) {
  for (const { x, y } of path) {
    paintWater(tiles, layout, x, y);
  }
}

/** Изгибающийся путь от точки к точке (8 направлений, с лёгким шумом). */
function riverPathBetween(from, to, layout, rand) {
  const { width, height } = layout;
  const maxSteps = width * height;
  let { x, y } = from;
  const cells = [];
  const visited = new Set();

  for (let step = 0; step < maxSteps; step += 1) {
    cells.push({ x, y });
    visited.add(`${x},${y}`);
    if (x === to.x && y === to.y) return cells;

    const moves = [];
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const k = `${nx},${ny}`;
        if (visited.has(k)) continue;
        const manhattan = Math.abs(nx - to.x) + Math.abs(ny - to.y);
        const diagonalBonus = dx !== 0 && dy !== 0 ? -0.2 : 0;
        const wobble = rand() * 0.55;
        moves.push({ nx, ny, score: manhattan + wobble + diagonalBonus });
      }
    }
    if (!moves.length) break;
    moves.sort((a, b) => a.score - b.score);
    const chosen = moves.length > 1 && rand() < 0.28 ? moves[1] : moves[0];
    x = chosen.nx;
    y = chosen.ny;
  }
  return cells;
}

function pickEdgeSource(layout, rand, side) {
  const { width, height, edgeMarginX, edgeMarginY, spawnZoneWidth } = layout;
  const innerLeft = spawnZoneWidth;
  const innerRight = width - spawnZoneWidth - 1;
  const marginY = Math.max(2, edgeMarginY);

  for (let attempt = 0; attempt < 24; attempt += 1) {
    let x;
    let y;
    if (side === 'left') {
      x = edgeMarginX;
      y = marginY + Math.floor(rand() * Math.max(1, height - marginY * 2 - 1));
    } else if (side === 'right') {
      x = width - 1 - edgeMarginX;
      y = marginY + Math.floor(rand() * Math.max(1, height - marginY * 2 - 1));
    } else if (side === 'top-left') {
      x = innerLeft + Math.floor(rand() * Math.max(1, Math.floor((innerRight - innerLeft) * 0.45)));
      y = edgeMarginY;
    } else if (side === 'top-right') {
      x = innerLeft + Math.floor((innerRight - innerLeft) * 0.55) + Math.floor(rand() * Math.max(1, (innerRight - innerLeft) * 0.45));
      y = edgeMarginY;
    } else {
      x = innerLeft + Math.floor(rand() * Math.max(1, innerRight - innerLeft));
      y = edgeMarginY;
    }
    if (!isSpawnZone(layout, x, y)) return { x, y };
  }
  return null;
}

/** Несколько истоков сливаются в приток, приток впадает в русло под углом. */
function carveMergingTributary(tiles, layout, rand, sources, junction) {
  const list = sources.filter(Boolean);
  if (!list.length || !junction) return;

  if (list.length === 1) {
    paintRiverPath(tiles, layout, riverPathBetween(list[0], junction, layout, rand));
    return;
  }

  const [first, second, ...rest] = list;
  const mergePath = riverPathBetween(first, second, layout, rand);
  paintRiverPath(tiles, layout, mergePath);
  const mergePoint = mergePath[mergePath.length - 1] || second;

  for (const extra of rest) {
    paintRiverPath(tiles, layout, riverPathBetween(extra, mergePoint, layout, rand));
  }

  paintRiverPath(tiles, layout, riverPathBetween(mergePoint, junction, layout, rand));
}

/**
 * Схема как на схеме-источнике: исток (верх) → русло (диагональ) → устье (низ);
 * 2 притока (левый/правый берег), у каждого 1–2 истока с края, впадение под углом.
 */
function carveRiverSystem(tiles, layout, rand) {
  const { width, height, spawnZoneWidth } = layout;
  const innerLeft = spawnZoneWidth;
  const innerRight = width - spawnZoneWidth - 1;

  let mouthX = innerLeft + Math.floor(rand() * Math.max(1, innerRight - innerLeft));
  const mouth = { x: mouthX, y: height - 1 };

  let headX = innerLeft + Math.floor(rand() * Math.max(1, innerRight - innerLeft));
  for (let i = 0; i < 10 && Math.abs(headX - mouthX) < 5; i += 1) {
    headX = innerLeft + Math.floor(rand() * Math.max(1, innerRight - innerLeft));
  }
  const head = { x: headX, y: 0 };

  const mainPath = riverPathBetween(head, mouth, layout, rand);
  paintRiverPath(tiles, layout, mainPath);
  if (mainPath.length < 8) return;

  const junctionUpper = mainPath[Math.floor(mainPath.length * 0.28)];
  const junctionLower = mainPath[Math.floor(mainPath.length * 0.58)];

  const rightSources = [
    pickEdgeSource(layout, rand, rand() > 0.5 ? 'right' : 'top-right'),
    rand() > 0.35 ? pickEdgeSource(layout, rand, 'right') : null,
  ].filter(Boolean);

  const leftSources = [
    pickEdgeSource(layout, rand, rand() > 0.5 ? 'left' : 'top-left'),
    rand() > 0.35 ? pickEdgeSource(layout, rand, 'left') : null,
  ].filter(Boolean);

  if (mouthX >= width / 2) {
    carveMergingTributary(tiles, layout, rand, rightSources, junctionUpper);
    carveMergingTributary(tiles, layout, rand, leftSources, junctionLower);
  } else {
    carveMergingTributary(tiles, layout, rand, leftSources, junctionUpper);
    carveMergingTributary(tiles, layout, rand, rightSources, junctionLower);
  }

  if (rand() > 0.55) {
    const extra = pickEdgeSource(layout, rand, rand() > 0.5 ? 'top-left' : 'top-right');
    const extraJunction = mainPath[Math.floor(mainPath.length * (0.4 + rand() * 0.2))];
    if (extra && extraJunction) {
      paintRiverPath(tiles, layout, riverPathBetween(extra, extraJunction, layout, rand));
    }
  }
}

export function isGoldDepositOpenCell(map, x, y, radius = GOLD_MINE_CLEAR_RADIUS) {
  return canPrepareStartingDepositSite(map, x, y, radius);
}

export function canPrepareStartingDepositSite(map, x, y, radius = GOLD_MINE_CLEAR_RADIUS) {
  const center = tileAt(map, x, y);
  if (!center || center.terrain === TERRAIN.WATER) return false;

  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const tile = tileAt(map, x + dx, y + dy);
      if (!tile || tile.terrain === TERRAIN.WATER) return false;
    }
  }
  return true;
}

export function prepareGoldDepositSite(map, x, y, radius = GOLD_MINE_CLEAR_RADIUS) {
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const tile = tileAt(map, x + dx, y + dy);
      if (!tile || tile.terrain === TERRAIN.WATER) continue;
      tile.terrain = TERRAIN.PLAIN;
    }
  }
}

export function goldDepositBlocksBuilding(map, x, y, buildingType = null) {
  for (const deposit of map.goldDeposits || []) {
    const onDeposit = x === deposit.x && y === deposit.y;
    if (onDeposit) {
      if (buildingType === 'gold_mine') continue;
      return true;
    }
    const dist = Math.max(Math.abs(x - deposit.x), Math.abs(y - deposit.y));
    if (dist <= GOLD_MINE_CLEAR_RADIUS) return true;
  }
  return false;
}

function placeGoldDeposits(rand, map, exclude = new Set()) {
  const layout = map.layout;
  const openSites = [];
  for (let y = 0; y < layout.height; y += 1) {
    for (let x = 0; x < layout.width; x += 1) {
      const nearBase = x < layout.spawnZoneWidth || x >= layout.width - layout.spawnZoneWidth;
      if (nearBase) continue;
      if (exclude.has(`${x},${y}`)) continue;
      if (!isGoldDepositOpenCell(map, x, y)) continue;
      openSites.push({ x, y });
    }
  }

  for (let i = openSites.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [openSites[i], openSites[j]] = [openSites[j], openSites[i]];
  }

  const count = Math.min(
    openSites.length,
    MINE_COUNT_MIN + Math.floor(rand() * (MINE_COUNT_MAX - MINE_COUNT_MIN + 1)),
  );
  return openSites.slice(0, count);
}

export function ensureGoldDeposits(map, exclude, randSeed = map.seed) {
  const rand = mulberry32(randSeed + 999);
  const existing = new Set((map.goldDeposits || []).map((d) => `${d.x},${d.y}`));
  for (const key of exclude) existing.add(key);

  let deposits = [...(map.goldDeposits || [])];

  while (deposits.length < MINE_COUNT_MIN) {
    const before = deposits.length;
    const extra = placeGoldDeposits(rand, map, existing);
    for (const pos of extra) {
      const key = `${pos.x},${pos.y}`;
      if (existing.has(key)) continue;
      existing.add(key);
      map.tiles[pos.y][pos.x].gold_deposit = true;
      deposits.push(pos);
    }
    if (deposits.length === before) break;
  }

  map.goldDeposits = deposits;
  return deposits;
}

export function hasGoldDeposit(map, x, y) {
  const tile = tileAt(map, x, y);
  return Boolean(tile?.gold_deposit);
}

export function isForestAt(map, x, y) {
  const tile = tileAt(map, x, y);
  return tile?.terrain === TERRAIN.FOREST;
}

function chebyshevToFootprint(px, py, bx, by, w, h) {
  let best = Infinity;
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const cx = bx + dx;
      const cy = by + dy;
      best = Math.min(best, Math.max(Math.abs(px - cx), Math.abs(py - cy)));
    }
  }
  return best;
}

/** Гарантирует ровно count лесных клеток добычи вокруг стартовой лесопилки. */
export function ensureLumberWorkForest(map, building, count = START_LUMBER_FOREST_CELLS, buildings = []) {
  const stats = BUILDING_STATS[BUILDING_TYPES.LUMBER_MILL];
  const w = stats.w;
  const h = stats.h;
  const { x: bx, y: by } = building;

  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const tile = tileAt(map, bx + dx, by + dy);
      if (tile?.terrain === TERRAIN.FOREST) {
        tile.terrain = TERRAIN.PLAIN;
      }
    }
  }

  const candidates = [];
  const seen = new Set();
  for (let y = by - 2; y <= by + h + 1; y += 1) {
    for (let x = bx - 2; x <= bx + w + 1; x += 1) {
      if (chebyshevToFootprint(x, y, bx, by, w, h) !== 1) continue;
      const tile = tileAt(map, x, y);
      if (!tile || tile.terrain === TERRAIN.WATER) continue;
      if (buildings.some((b) => {
        const bw = BUILDING_STATS[b.type]?.w ?? 1;
        const bh = BUILDING_STATS[b.type]?.h ?? 1;
        return x >= b.x && x < b.x + bw && y >= b.y && y < b.y + bh;
      })) {
        continue;
      }
      const key = `${x},${y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({ x, y });
    }
  }

  candidates.sort((a, b) => a.y - b.y || a.x - b.x);

  for (const cell of candidates) {
    const tile = tileAt(map, cell.x, cell.y);
    if (tile?.terrain === TERRAIN.FOREST) {
      tile.terrain = TERRAIN.PLAIN;
    }
  }

  let planted = 0;
  for (const cell of candidates) {
    if (planted >= count) break;
    const tile = tileAt(map, cell.x, cell.y);
    if (!tile || tile.terrain === TERRAIN.WATER) continue;
    tile.terrain = TERRAIN.FOREST;
    planted += 1;
  }
}

export function footprintNearForest(map, x, y, w, h) {
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const cx = x + dx;
      const cy = y + dy;
      if (isForestAt(map, cx, cy)) return true;
      for (const n of neighbors4(cx, cy)) {
        if (isForestAt(map, n.x, n.y)) return true;
      }
    }
  }
  return false;
}

export function footprintClearOfForest(map, x, y, w, h, gap = START_FARM_FOREST_GAP) {
  const footprint = footprintCellList(x, y, w, h);
  const checked = new Set();
  for (const cell of footprint) {
    for (let dy = -gap; dy <= gap; dy += 1) {
      for (let dx = -gap; dx <= gap; dx += 1) {
        const cx = cell.x + dx;
        const cy = cell.y + dy;
        if (minChebyshevToCells({ x: cx, y: cy }, footprint) >= gap) continue;
        const key = `${cx},${cy}`;
        if (checked.has(key)) continue;
        checked.add(key);
        if (isForestAt(map, cx, cy)) return false;
      }
    }
  }
  return true;
}

export function depositAt(map, x, y) {
  if (!hasGoldDeposit(map, x, y)) return null;
  return { x, y };
}

export function tileAt(map, x, y) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
  return map.tiles[y][x];
}

export function isBridgeTile(buildings, x, y) {
  if (!buildings) return false;
  for (const building of buildings) {
    if (building.hp <= 0 || building.type !== BUILDING_TYPES.BRIDGE) continue;
    const { w, h } = BUILDING_STATS[building.type] || { w: 1, h: 1 };
    if (x >= building.x && x < building.x + w && y >= building.y && y < building.y + h) {
      return true;
    }
  }
  return false;
}

export function isPassable(map, x, y, buildings = null) {
  if (isBridgeTile(buildings, x, y)) return true;
  const tile = tileAt(map, x, y);
  return tile && tile.terrain !== TERRAIN.WATER;
}

function footprintFits(map, x, y, w, h) {
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      if (!isPassable(map, x + dx, y + dy)) return false;
    }
  }
  return true;
}

function footprintCellList(x, y, w, h) {
  const cells = [];
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      cells.push({ x: x + dx, y: y + dy });
    }
  }
  return cells;
}

function findAdjacentPassableTile(map, cells, occupied) {
  for (const cell of cells) {
    for (const n of neighbors4(cell.x, cell.y)) {
      const key = `${n.x},${n.y}`;
      if (occupied.has(key)) continue;
      if (!isPassable(map, n.x, n.y)) continue;
      return n;
    }
  }
  return null;
}

function minManhattanToCells(cell, cells) {
  let min = Infinity;
  for (const c of cells) {
    const d = manhattan(cell, c);
    if (d < min) min = d;
  }
  return min;
}

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function minChebyshevToCells(cell, cells) {
  let min = Infinity;
  for (const c of cells) {
    const d = chebyshev(cell, c);
    if (d < min) min = d;
  }
  return min;
}

export function findNearTownGoldDeposit(map, townX, townY, townW, townH, exclude = new Set()) {
  const footprint = footprintCellList(townX, townY, townW, townH);
  const footprintKeys = new Set(footprint.map((c) => `${c.x},${c.y}`));
  const candidates = [];

  for (const cell of footprint) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const x = cell.x + dx;
        const y = cell.y + dy;
        const key = `${x},${y}`;
        if (footprintKeys.has(key) || exclude.has(key)) continue;
        if (!isPassable(map, x, y)) continue;
        if (!canPrepareStartingDepositSite(map, x, y)) continue;
        if (map.tiles[y][x].gold_deposit) continue;
        if (minChebyshevToCells({ x, y }, footprint) < START_MINE_FOOTPRINT_GAP) continue;
        candidates.push({ x, y });
      }
    }
  }

  const unique = [];
  const seen = new Set();
  for (const c of candidates) {
    const key = `${c.x},${c.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(c);
  }

  unique.sort((a, b) => {
    const chebA = minChebyshevToCells(a, footprint);
    const chebB = minChebyshevToCells(b, footprint);
    if (chebA !== chebB) return chebA - chebB;
    return minManhattanToCells(a, footprint) - minManhattanToCells(b, footprint);
  });

  return unique[0] || null;
}

export function placeStartingGoldDeposit(map, pos) {
  if (!pos) return false;
  prepareGoldDepositSite(map, pos.x, pos.y);
  if (map.tiles[pos.y][pos.x].gold_deposit) return false;
  map.tiles[pos.y][pos.x].gold_deposit = true;
  if (!map.goldDeposits) map.goldDeposits = [];
  const key = `${pos.x},${pos.y}`;
  if (!map.goldDeposits.some((d) => `${d.x},${d.y}` === key)) {
    map.goldDeposits.push({ x: pos.x, y: pos.y });
  }
  return true;
}

function scoreTownCandidate(map, side, townX, townY, townW, townH) {
  const layout = map.layout;
  const isLeft = side === 'left';
  const edgeDist = isLeft ? townX : map.width - 1 - (townX + townW - 1);
  const centerY = map.height / 2;
  const yDist = Math.abs(townY + townH / 2 - centerY);
  return edgeDist * 2 - yDist;
}

function collectTownCandidates(map, side, townW, townH, extraExclude = new Set()) {
  const layout = map.layout;
  const isLeft = side === 'left';
  const yMax = layout.spawnYMax - townH + 1;
  const xStart = isLeft ? 0 : map.width - layout.spawnZoneWidth;
  const xEnd = isLeft ? layout.spawnZoneWidth - townW : map.width - townW;
  const candidates = [];

  for (let y = layout.spawnYMin; y <= yMax; y += 1) {
    for (let x = xStart; x <= xEnd; x += 1) {
      if (!footprintFits(map, x, y, townW, townH)) continue;

      const fp = footprintCellList(x, y, townW, townH);
      const occupied = new Set([...fp.map((c) => `${c.x},${c.y}`), ...extraExclude]);
      const peasant = findAdjacentPassableTile(map, fp, occupied);
      if (!peasant) continue;
      occupied.add(`${peasant.x},${peasant.y}`);

      const goldDeposit = findNearTownGoldDeposit(map, x, y, townW, townH, occupied);
      if (!goldDeposit) continue;

      candidates.push({
        side,
        townX: x,
        townY: y,
        peasant,
        goldDeposit,
        score: scoreTownCandidate(map, side, x, y, townW, townH),
      });
    }
  }

  return candidates;
}

export function findTownHallSites(map, side, count = 3, extraExclude = new Set()) {
  const tcStats = BUILDING_STATS[BUILDING_TYPES.TOWN_CENTER];
  const candidates = collectTownCandidates(map, side, tcStats.w, tcStats.h, extraExclude);
  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, count).map((c) => ({
    side: c.side,
    x: c.townX,
    y: c.townY,
    goldDeposit: c.goldDeposit,
    peasant: c.peasant,
    score: c.score,
  }));
}

export function findPlayerBaseLayout(map, side, townW, townH, extraExclude = new Set()) {
  const sites = findTownHallSites(map, side, 1, extraExclude);
  if (sites.length > 0) {
    const best = sites[0];
    return {
      townX: best.x,
      townY: best.y,
      peasant: best.peasant,
      goldDeposit: best.goldDeposit,
    };
  }

  const layout = map.layout;
  const isLeft = side === 'left';
  const townX = isLeft ? 0 : map.width - townW;
  const townY = Math.max(layout.spawnYMin, Math.floor((map.height - townH) / 2));
  const fp = footprintCellList(townX, townY, townW, townH);
  const occupied = new Set([...fp.map((c) => `${c.x},${c.y}`), ...extraExclude]);
  const peasant = findAdjacentPassableTile(map, fp, occupied) || { x: townX, y: townY - 1 };
  occupied.add(`${peasant.x},${peasant.y}`);
  const goldDeposit = findNearTownGoldDeposit(map, townX, townY, townW, townH, occupied);
  return { townX, townY, peasant, goldDeposit };
}

export function collectLayoutReservedCells(layout, townW, townH) {
  const keys = new Set();
  for (const cell of footprintCellList(layout.townX, layout.townY, townW, townH)) {
    keys.add(`${cell.x},${cell.y}`);
  }
  keys.add(`${layout.peasant.x},${layout.peasant.y}`);
  if (layout.goldDeposit) {
    keys.add(`${layout.goldDeposit.x},${layout.goldDeposit.y}`);
  }
  return keys;
}

export function footprintBufferKeys(townX, townY, townW, townH, gap = START_MINE_FOOTPRINT_GAP) {
  const footprint = footprintCellList(townX, townY, townW, townH);
  const keys = new Set();
  for (const cell of footprint) {
    for (let dy = -gap; dy <= gap; dy += 1) {
      for (let dx = -gap; dx <= gap; dx += 1) {
        const x = cell.x + dx;
        const y = cell.y + dy;
        if (minChebyshevToCells({ x, y }, footprint) < gap) {
          keys.add(`${x},${y}`);
        }
      }
    }
  }
  return keys;
}

export function moveCost(map, x, y, buildings = null, roadTiles = null) {
  if (roadTiles?.has(`${x},${y}`)) return ROAD_MOVE_COST;
  if (isBridgeTile(buildings, x, y)) return 1;
  const tile = tileAt(map, x, y);
  if (!tile) return Infinity;
  if (tile.terrain === TERRAIN.WATER) return Infinity;
  if (tile.terrain === TERRAIN.FOREST) return 2;
  if (tile.terrain === TERRAIN.HILL) return 2;
  return 1;
}

export function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function neighbors4(x, y) {
  return [
    { x: x + 1, y },
    { x: x - 1, y },
    { x, y: y + 1 },
    { x, y: y - 1 },
  ];
}

export function neighbors8(x, y) {
  const out = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      out.push({ x: x + dx, y: y + dy });
    }
  }
  return out;
}

export function reachableTiles(map, fromX, fromY, maxCost, buildings = null, allowCell = null, roadTiles = null) {
  const costs = new Map();
  const queue = [{ x: fromX, y: fromY, cost: 0 }];
  costs.set(`${fromX},${fromY}`, 0);

  while (queue.length > 0) {
    const current = queue.shift();
    for (const n of neighbors4(current.x, current.y)) {
      if (allowCell && !allowCell(n.x, n.y)) continue;
      const step = moveCost(map, n.x, n.y, buildings, roadTiles);
      if (!Number.isFinite(step)) continue;
      const nextCost = current.cost + step;
      if (nextCost > maxCost) continue;
      const key = `${n.x},${n.y}`;
      if (costs.has(key) && costs.get(key) <= nextCost) continue;
      costs.set(key, nextCost);
      queue.push({ x: n.x, y: n.y, cost: nextCost });
    }
  }

  return costs;
}

export function createMap(seed = 42, options = {}) {
  const settings = normalizeGameSettings(options.gameSettings || {});
  const dims =
    options.width && options.height
      ? { width: options.width, height: options.height }
      : resolveMapDimensions(settings);
  const layout = mapLayoutParams(dims.width, dims.height);
  const waterPreset = options.water || settings.water || 'river';
  const rand = mulberry32(seed);

  const leftTerrain = generateLeftTerrain(rand, layout, waterPreset);
  const tiles = mirrorTerrain(leftTerrain, layout, rand);
  clearSpawnZones(tiles, layout);
  if (waterPreset === 'river') {
    carveRiverSystem(tiles, layout, rand);
  }

  const map = {
    width: layout.width,
    height: layout.height,
    tiles,
    goldDeposits: [],
    seed,
    layout,
    waterPreset,
  };

  const goldDeposits = placeGoldDeposits(rand, map);
  for (const pos of goldDeposits) {
    tiles[pos.y][pos.x].gold_deposit = true;
  }
  map.goldDeposits = goldDeposits;

  return map;
}
