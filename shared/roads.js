import { BUILDING_STATS, BUILDING_TYPES, TERRAIN } from './constants.js';
import { buildingAt, footprintCells, occupiesCell } from './buildings.js';
import { isCellInPeaceZone, isPeacePeriod } from './peace.js';
import {
  isBridgeTile,
  isPassable,
  manhattan,
  neighbors4,
  tileAt,
} from './map.js';
const ROAD_NETWORK_TYPES = new Set([
  BUILDING_TYPES.TOWN_CENTER,
  BUILDING_TYPES.BARRACKS,
  BUILDING_TYPES.SMITHY,
  BUILDING_TYPES.STABLE,
  BUILDING_TYPES.ARTILLERY_YARD,
  BUILDING_TYPES.FARM,
  BUILDING_TYPES.LUMBER_MILL,
  BUILDING_TYPES.GOLD_MINE,
  BUILDING_TYPES.WATCHTOWER,
]);

function cellKey(x, y) {
  return `${x},${y}`;
}

function parseKey(key) {
  const [x, y] = key.split(',').map(Number);
  return { x, y };
}

function roadStepCost(map, buildings, x, y, existingRoads) {
  if (existingRoads.has(cellKey(x, y))) return 0.5;
  if (isBridgeTile(buildings, x, y)) return 1;
  const tile = tileAt(map, x, y);
  if (!tile) return Infinity;
  if (tile.terrain === TERRAIN.WATER) return Infinity;
  if (tile.terrain === TERRAIN.FOREST) return 12;
  if (tile.terrain === TERRAIN.HILL) return 2;
  return 1;
}

function canWalkRoad(map, buildings, x, y) {
  if (buildingAt(buildings, x, y)) return false;
  return Number.isFinite(roadStepCost(map, buildings, x, y, new Set()));
}

function pathCost(map, buildings, path, existingRoads) {
  let total = 0;
  for (const p of path) {
    total += roadStepCost(map, buildings, p.x, p.y, existingRoads);
  }
  return total;
}

function reconstructPath(cameFrom, currentKey) {
  const path = [parseKey(currentKey)];
  let key = currentKey;
  while (cameFrom.has(key)) {
    key = cameFrom.get(key);
    path.push(parseKey(key));
  }
  path.reverse();
  return path;
}

export function findRoadPath(map, buildings, from, to, existingRoads = new Set()) {
  const startKey = cellKey(from.x, from.y);
  const goalKey = cellKey(to.x, to.y);
  if (startKey === goalKey) return [from];

  const open = new Set([startKey]);
  const cameFrom = new Map();
  const gScore = new Map([[startKey, 0]]);

  function lowestF() {
    let bestKey = null;
    let bestF = Infinity;
    for (const key of open) {
      const pos = parseKey(key);
      const g = gScore.get(key) ?? Infinity;
      const f = g + manhattan(pos, to);
      if (f < bestF) {
        bestF = f;
        bestKey = key;
      }
    }
    return bestKey;
  }

  while (open.size > 0) {
    const currentKey = lowestF();
    if (!currentKey) break;
    if (currentKey === goalKey) {
      return reconstructPath(cameFrom, currentKey);
    }
    open.delete(currentKey);
    const current = parseKey(currentKey);
    for (const n of neighbors4(current.x, current.y)) {
      const nextKey = cellKey(n.x, n.y);
      if (!canWalkRoad(map, buildings, n.x, n.y)) continue;
      const step = roadStepCost(map, buildings, n.x, n.y, existingRoads);
      const tentative = (gScore.get(currentKey) ?? Infinity) + step;
      if (tentative >= (gScore.get(nextKey) ?? Infinity)) continue;
      cameFrom.set(nextKey, currentKey);
      gScore.set(nextKey, tentative);
      open.add(nextKey);
    }
  }

  return fallbackRoadPath(map, buildings, from, to);
}

function fallbackRoadPath(map, buildings, from, to) {
  const path = [{ x: from.x, y: from.y }];
  let x = from.x;
  let y = from.y;
  const stepX = to.x > from.x ? 1 : to.x < from.x ? -1 : 0;
  while (x !== to.x) {
    x += stepX;
    if (!canWalkRoad(map, buildings, x, y)) return null;
    path.push({ x, y });
  }
  const stepY = to.y > from.y ? 1 : to.y < from.y ? -1 : 0;
  while (y !== to.y) {
    y += stepY;
    if (!canWalkRoad(map, buildings, x, y)) return null;
    path.push({ x, y });
  }
  return path;
}

export function buildingRoadAnchor(building, map, buildings, preferNear) {
  const cells = footprintCells(building);
  const candidates = [];
  const seen = new Set();
  for (const cell of cells) {
    for (const n of neighbors4(cell.x, cell.y)) {
      const key = cellKey(n.x, n.y);
      if (seen.has(key)) continue;
      seen.add(key);
      if (occupiesCell(building, n.x, n.y)) continue;
      if (!isPassable(map, n.x, n.y, buildings)) continue;
      if (buildingAt(buildings, n.x, n.y)) continue;
      candidates.push(n);
    }
  }
  if (!candidates.length) {
    const { w, h } = BUILDING_STATS[building.type] || { w: 1, h: 1 };
    return { x: building.x + Math.floor(w / 2), y: building.y + Math.floor(h / 2) };
  }
  candidates.sort(
    (a, b) => manhattan(a, preferNear) - manhattan(b, preferNear),
  );
  return candidates[0];
}

function roadNetworkBuildings(state, playerId) {
  return state.buildings.filter(
    (b) =>
      b.owner === playerId &&
      b.hp > 0 &&
      ROAD_NETWORK_TYPES.has(b.type),
  );
}

export function rebuildRoadNetwork(state, playerId) {
  if (!state.roads) state.roads = { p1: [], p2: [] };

  const town = state.buildings.find(
    (b) =>
      b.owner === playerId &&
      b.type === BUILDING_TYPES.TOWN_CENTER &&
      b.hp > 0,
  );
  if (!town) {
    const roadSet = new Set();
    mergeManualRoads(state, playerId, roadSet);
    state.roads[playerId] = [...roadSet];
    return;
  }

  const buildings = roadNetworkBuildings(state, playerId);
  const townAnchor = buildingRoadAnchor(town, state.map, state.buildings, {
    x: town.x,
    y: town.y,
  });

  const nodes = buildings
    .filter((b) => b.id !== town.id)
    .map((b) => ({
      id: b.id,
      anchor: buildingRoadAnchor(b, state.map, state.buildings, townAnchor),
    }));

  const roadSet = new Set();
  roadSet.add(cellKey(townAnchor.x, townAnchor.y));

  const connected = [{ id: town.id, anchor: townAnchor }];
  const pending = [...nodes];

  while (pending.length > 0) {
    let best = null;
    for (let i = 0; i < pending.length; i += 1) {
      const node = pending[i];
      for (const hub of connected) {
        const path = findRoadPath(
          state.map,
          state.buildings,
          hub.anchor,
          node.anchor,
          roadSet,
        );
        if (!path || path.length === 0) continue;
        const cost = pathCost(state.map, state.buildings, path, roadSet);
        if (!best || cost < best.cost) {
          best = { i, node, path, cost };
        }
      }
    }
    if (!best) break;
    pending.splice(best.i, 1);
    connected.push({ id: best.node.id, anchor: best.node.anchor });
    for (const p of best.path) roadSet.add(cellKey(p.x, p.y));
    roadSet.add(cellKey(best.node.anchor.x, best.node.anchor.y));
  }

  mergeManualRoads(state, playerId, roadSet);
  state.roads[playerId] = [...roadSet];
}

export function canPlaceRoad(state, playerId, x, y) {
  if (!isPassable(state.map, x, y, state.buildings)) return false;
  if (buildingAt(state.buildings, x, y)) return false;
  if (isRoadTile(state, playerId, x, y)) return false;
  if (isPeacePeriod(state) && !isCellInPeaceZone(state, playerId, x, y)) return false;
  return true;
}

export function addManualRoadTile(state, playerId, x, y) {
  if (!state.manualRoads) state.manualRoads = { p1: [], p2: [] };
  if (!state.roads) state.roads = { p1: [], p2: [] };
  const key = cellKey(x, y);
  if (!state.manualRoads[playerId].includes(key)) {
    state.manualRoads[playerId].push(key);
  }
  if (!state.roads[playerId].includes(key)) {
    state.roads[playerId].push(key);
  }
}

function mergeManualRoads(state, playerId, roadSet) {
  for (const key of state.manualRoads?.[playerId] || []) {
    const { x, y } = parseKey(key);
    if (canPlaceRoad(state, playerId, x, y)) {
      roadSet.add(key);
    }
  }
}

export function playerRoadSet(state, playerId) {
  return new Set(state.roads?.[playerId] || []);
}

export function rebuildAllRoadNetworks(state) {
  rebuildRoadNetwork(state, 'p1');
  rebuildRoadNetwork(state, 'p2');
}

export function filterRoadsForViewer(state, viewerId, explored) {
  const exploredSet = explored instanceof Set ? explored : new Set(explored || []);
  const result = { p1: [], p2: [] };
  for (const playerId of ['p1', 'p2']) {
    const tiles = state.roads?.[playerId] || [];
    result[playerId] = tiles.filter((key) => {
      if (playerId === viewerId) return true;
      const { x, y } = parseKey(key);
      return exploredSet.has(key);
    });
  }
  return result;
}

export function isRoadTile(state, playerId, x, y) {
  const tiles = state.roads?.[playerId];
  return Boolean(tiles?.includes(cellKey(x, y)));
}
