import { MAP_WIDTH, MAP_HEIGHT, MINE_COUNT_MAX, MINE_COUNT_MIN, GOLD_MINE_CLEAR_RADIUS, TERRAIN, BUILDING_TYPES, BUILDING_STATS } from './constants.js';

const SPAWN_ZONE_WIDTH = Math.floor(MAP_WIDTH / 4);
const SPAWN_Y_MIN = Math.floor(MAP_HEIGHT * 0.2);
const SPAWN_Y_MAX = Math.floor(MAP_HEIGHT * 0.7);
const EDGE_MARGIN_X = Math.max(2, Math.floor(MAP_WIDTH * 0.07));
const EDGE_MARGIN_Y = Math.max(1, Math.floor(MAP_HEIGHT * 0.1));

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

export function createMap(seed = 42) {
  const rand = mulberry32(seed);
  const tiles = [];

  const riverX = SPAWN_ZONE_WIDTH + Math.floor(rand() * (MAP_WIDTH - SPAWN_ZONE_WIDTH * 2));
  const riverWavy = rand() > 0.4;
  const riverWidth = rand() > 0.7 ? 2 : 1;
  const forestDensity = 0.25 + rand() * 0.35;
  const hillDensity = 0.06 + rand() * 0.1;

  for (let y = 0; y < MAP_HEIGHT; y += 1) {
    const row = [];
    for (let x = 0; x < MAP_WIDTH; x += 1) {
      const edge =
        x < EDGE_MARGIN_X ||
        x >= MAP_WIDTH - EDGE_MARGIN_X ||
        y < EDGE_MARGIN_Y ||
        y >= MAP_HEIGHT - EDGE_MARGIN_Y;
      const wave = riverWavy ? Math.round(Math.sin(y * 0.8 + rand() * 0.01) * 1.2) : 0;
      const rx = riverX + wave;
      const river =
        Math.abs(x - rx) < riverWidth &&
        y > EDGE_MARGIN_Y &&
        y < MAP_HEIGHT - EDGE_MARGIN_Y - 1;

      const n = noise2d(rand, x, y, 3.5);
      const n2 = noise2d(rand, x + 50, y + 50, 2.2);

      let terrain = TERRAIN.PLAIN;
      if (river) {
        terrain = TERRAIN.WATER;
      } else if (!edge && n2 > 1 - hillDensity) {
        terrain = TERRAIN.HILL;
      } else if (!edge && n > 1 - forestDensity) {
        terrain = TERRAIN.FOREST;
      } else if (!edge && rand() > 0.94) {
        terrain = TERRAIN.HILL;
      } else if (!edge && rand() > 0.9) {
        terrain = TERRAIN.FOREST;
      }

      row.push({ x, y, terrain });
    }
    tiles.push(row);
  }

  clearSpawnZones(tiles);
  const goldDeposits = placeGoldDeposits(rand, tiles);

  for (const pos of goldDeposits) {
    tiles[pos.y][pos.x].gold_deposit = true;
  }

  return { width: MAP_WIDTH, height: MAP_HEIGHT, tiles, goldDeposits, seed };
}

function clearSpawnZones(tiles) {
  for (let y = 0; y < MAP_HEIGHT; y += 1) {
    for (let x = 0; x < MAP_WIDTH; x += 1) {
      const nearLeft = x < SPAWN_ZONE_WIDTH && y >= SPAWN_Y_MIN && y <= SPAWN_Y_MAX;
      const nearRight =
        x >= MAP_WIDTH - SPAWN_ZONE_WIDTH && y >= SPAWN_Y_MIN && y <= SPAWN_Y_MAX;
      if ((nearLeft || nearRight) && tiles[y][x].terrain === TERRAIN.WATER) {
        tiles[y][x].terrain = TERRAIN.PLAIN;
      }
    }
  }
}

function isOpenTerrain(terrain) {
  return terrain === TERRAIN.PLAIN;
}

/** Месторождение в открытой равнине без воды, леса и холмов вокруг. */
export function isGoldDepositOpenCell(map, x, y, radius = GOLD_MINE_CLEAR_RADIUS) {
  const center = tileAt(map, x, y);
  if (!center || !isOpenTerrain(center.terrain)) return false;

  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const tile = tileAt(map, x + dx, y + dy);
      if (!tile) return false;
      if (!isOpenTerrain(tile.terrain)) return false;
    }
  }
  return true;
}

/** Стартовое месторождение: можно расчистить лес/холмы, но не воду. */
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

/** Расчищает клетку месторождения и соседей от леса и холмов. */
export function prepareGoldDepositSite(map, x, y, radius = GOLD_MINE_CLEAR_RADIUS) {
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const tile = tileAt(map, x + dx, y + dy);
      if (!tile || tile.terrain === TERRAIN.WATER) continue;
      tile.terrain = TERRAIN.PLAIN;
    }
  }
}

/** Запрет строительства вокруг месторождения (шахта — только на клетке руды). */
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

function placeGoldDeposits(rand, tiles, exclude = new Set()) {
  const openPlain = [];
  for (let y = 0; y < MAP_HEIGHT; y += 1) {
    for (let x = 0; x < MAP_WIDTH; x += 1) {
      const nearBase = x < SPAWN_ZONE_WIDTH || x >= MAP_WIDTH - SPAWN_ZONE_WIDTH;
      if (nearBase) continue;
      if (exclude.has(`${x},${y}`)) continue;
      if (!isGoldDepositOpenCell({ width: MAP_WIDTH, height: MAP_HEIGHT, tiles }, x, y)) continue;
      openPlain.push({ x, y });
    }
  }

  for (let i = openPlain.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [openPlain[i], openPlain[j]] = [openPlain[j], openPlain[i]];
  }

  const count = Math.min(
    openPlain.length,
    MINE_COUNT_MIN + Math.floor(rand() * (MINE_COUNT_MAX - MINE_COUNT_MIN + 1)),
  );
  return openPlain.slice(0, count);
}

/** Добирает месторождения, если после исключений их стало меньше минимума. */
export function ensureGoldDeposits(map, exclude, randSeed = map.seed) {
  const rand = mulberry32(randSeed + 999);
  const existing = new Set(
    (map.goldDeposits || []).map((d) => `${d.x},${d.y}`),
  );
  for (const key of exclude) existing.add(key);

  let deposits = [...(map.goldDeposits || [])];

  while (deposits.length < MINE_COUNT_MIN) {
    const before = deposits.length;
    const extra = placeGoldDeposits(rand, map.tiles, existing);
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

/** Лесопилка: лес внутри отпечатка или в 4-соседстве с любой клеткой отпечатка. */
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

export function depositAt(map, x, y) {
  if (!hasGoldDeposit(map, x, y)) return null;
  return { x, y };
}

export function tileAt(map, x, y) {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return null;
  return map.tiles[y][x];
}

/** Walkable bridge segment on water (building footprint). */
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

/** Минимум одна пустая клетка между месторождением и ратушей (в т.ч. по диагонали). */
const START_MINE_FOOTPRINT_GAP = 2;

/** Клетка для стартового месторождения: через одну клетку от ратуши, открытая равнина. */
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

/** Расположение базы игрока: ратуша и крестьянин на суше. */
export function findPlayerBaseLayout(map, side, townW, townH, extraExclude = new Set()) {
  const isLeft = side === 'left';
  const yMax = SPAWN_Y_MAX - townH + 1;
  const xStart = isLeft ? 0 : map.width - SPAWN_ZONE_WIDTH;
  const xEnd = isLeft ? SPAWN_ZONE_WIDTH - townW : map.width - townW;
  const candidates = [];

  for (let y = SPAWN_Y_MIN; y <= yMax; y += 1) {
    for (let x = xStart; x <= xEnd; x += 1) {
      if (!footprintFits(map, x, y, townW, townH)) continue;

      const fp = footprintCellList(x, y, townW, townH);
      const occupied = new Set([...fp.map((c) => `${c.x},${c.y}`), ...extraExclude]);
      const peasant = findAdjacentPassableTile(map, fp, occupied);
      if (!peasant) continue;
      occupied.add(`${peasant.x},${peasant.y}`);

      const goldDeposit = findNearTownGoldDeposit(map, x, y, townW, townH, occupied);
      if (!goldDeposit) continue;

      const edgeDist = isLeft ? x : map.width - 1 - (x + townW - 1);
      const centerY = map.height / 2;
      const yDist = Math.abs(y + townH / 2 - centerY);
      candidates.push({ townX: x, townY: y, peasant, goldDeposit, score: edgeDist * 2 - yDist });
    }
  }

  if (candidates.length === 0) {
    const townX = isLeft ? 0 : map.width - townW;
    const townY = Math.max(SPAWN_Y_MIN, Math.floor((map.height - townH) / 2));
    const fp = footprintCellList(townX, townY, townW, townH);
    const occupied = new Set([...fp.map((c) => `${c.x},${c.y}`), ...extraExclude]);
    const peasant = findAdjacentPassableTile(map, fp, occupied) || { x: townX, y: townY - 1 };
    occupied.add(`${peasant.x},${peasant.y}`);
    const goldDeposit = findNearTownGoldDeposit(map, townX, townY, townW, townH, occupied);
    return { townX, townY, peasant, goldDeposit };
  }

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    townX: best.townX,
    townY: best.townY,
    peasant: best.peasant,
    goldDeposit: best.goldDeposit,
  };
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

/** Клетки вокруг отпечатка ратуши, где не должно быть посторонних месторождений. */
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

export function moveCost(map, x, y, buildings = null) {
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

export function reachableTiles(map, fromX, fromY, maxCost, buildings = null) {
  const costs = new Map();
  const queue = [{ x: fromX, y: fromY, cost: 0 }];
  costs.set(`${fromX},${fromY}`, 0);

  while (queue.length > 0) {
    const current = queue.shift();
    for (const n of neighbors4(current.x, current.y)) {
      const step = moveCost(map, n.x, n.y, buildings);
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
