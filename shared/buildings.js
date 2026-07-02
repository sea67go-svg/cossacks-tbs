import {
  BUILDING_STATS,
  BUILDING_TYPES,
  UNIT_TYPES,
  WORKER_BUILDING_TYPES,
  WORKER_YIELD,
  TERRAIN,
} from './constants.js';
import { BUILD_CLUSTER_RADIUS } from './gameSettings.js';
import { footprintNearForest, goldDepositBlocksBuilding, hasGoldDeposit, isPassable, tileAt } from './map.js';
import {
  canPeasantReachWorkSite,
  countActiveWorkers,
  farmFieldAt,
  isUnitVisibleOnMap,
  isValidWorkCell,
  workerCapacity as computeWorkerCapacity,
} from './workers.js';

export function footprint(type) {
  const stats = BUILDING_STATS[type];
  return { w: stats?.w ?? 1, h: stats?.h ?? 1 };
}

export function occupiesCell(building, x, y) {
  const { w, h } = footprint(building.type);
  return x >= building.x && x < building.x + w && y >= building.y && y < building.y + h;
}

export function buildingAt(buildings, x, y) {
  return buildings.find((b) => b.hp > 0 && occupiesCell(b, x, y)) ?? null;
}

export function goldMineAt(buildings, x, y) {
  const b = buildingAt(buildings, x, y);
  return b?.type === BUILDING_TYPES.GOLD_MINE ? b : null;
}

export function bridgeAt(buildings, x, y) {
  const b = buildingAt(buildings, x, y);
  return b?.type === BUILDING_TYPES.BRIDGE ? b : null;
}

function isLandTile(map, x, y) {
  const tile = tileAt(map, x, y);
  return tile && tile.terrain !== TERRAIN.WATER;
}

/** Single-tile bridge on water with dry land on opposite banks (E–W or N–S). */
export function canPlaceBridge(map, buildings, units, x, y) {
  const tile = tileAt(map, x, y);
  if (!tile || tile.terrain !== TERRAIN.WATER) return false;
  if (goldDepositBlocksBuilding(map, x, y, BUILDING_TYPES.BRIDGE)) return false;
  if (buildingAt(buildings, x, y)) return false;
  if (units.some((u) => u.x === x && u.y === y && isUnitVisibleOnMap(u))) return false;

  const eastWest = isLandTile(map, x - 1, y) && isLandTile(map, x + 1, y);
  const northSouth = isLandTile(map, x, y - 1) && isLandTile(map, x, y + 1);
  return eastWest || northSouth;
}

/** Ориентация моста: ns — берега сверху/снизу, ew — слева/справа. */
export function bridgeOrientation(map, x, y) {
  const northSouth = isLandTile(map, x, y - 1) && isLandTile(map, x, y + 1);
  const eastWest = isLandTile(map, x - 1, y) && isLandTile(map, x + 1, y);
  if (northSouth && !eastWest) return 'ns';
  if (eastWest && !northSouth) return 'ew';
  return northSouth ? 'ns' : 'ew';
}

function roadTileAt(state, ownerId, x, y) {
  const tiles = state?.roads?.[ownerId];
  return Boolean(tiles?.includes(`${x},${y}`));
}

function isNearRoad(state, ownerId, x, y, w, h, radius = BUILD_CLUSTER_RADIUS) {
  if (!state?.roads) return false;
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const cx = x + dx;
      const cy = y + dy;
      for (let oy = -radius; oy <= radius; oy += 1) {
        for (let ox = -radius; ox <= radius; ox += 1) {
          if (Math.max(Math.abs(ox), Math.abs(oy)) > radius) continue;
          if (roadTileAt(state, ownerId, cx + ox, cy + oy)) return true;
        }
      }
    }
  }
  return false;
}

export function footprintCells(building) {
  const { w, h } = footprint(building.type);
  const cells = [];
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      cells.push({ x: building.x + dx, y: building.y + dy });
    }
  }
  return cells;
}

export function minDistanceToBuilding(ax, ay, building) {
  const { w, h } = footprint(building.type);
  let best = Infinity;
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const d = Math.abs(ax - (building.x + dx)) + Math.abs(ay - (building.y + dy));
      if (d < best) best = d;
    }
  }
  return best;
}

export function isAdjacentToFootprint(px, py, building) {
  return minDistanceToBuilding(px, py, building) === 1;
}

export function minChebyshevDistanceToBuilding(ax, ay, building) {
  const { w, h } = footprint(building.type);
  let best = Infinity;
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const d = Math.max(
        Math.abs(ax - (building.x + dx)),
        Math.abs(ay - (building.y + dy)),
      );
      if (d < best) best = d;
    }
  }
  return best;
}

export function isNearPeasantForBuild(px, py, building) {
  return minChebyshevDistanceToBuilding(px, py, building) === 1;
}

export function buildAnchorsNearPeasant(px, py, buildingType) {
  const { w, h } = footprint(buildingType);
  const seen = new Set();
  const anchors = [];
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      const fc = { x: px + dx, y: py + dy };
      for (let ay = fc.y - h + 1; ay <= fc.y; ay += 1) {
        for (let ax = fc.x - w + 1; ax <= fc.x; ax += 1) {
          const key = `${ax},${ay}`;
          if (seen.has(key)) continue;
          seen.add(key);
          anchors.push({ x: ax, y: ay });
        }
      }
    }
  }
  return anchors;
}

export function isNearFriendlyBuilding(buildings, ownerId, x, y, w, h, radius = BUILD_CLUSTER_RADIUS) {
  const friendly = buildings.filter((b) => b.owner === ownerId && b.hp > 0);
  if (friendly.length === 0) return false;

  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const cx = x + dx;
      const cy = y + dy;
      for (const building of friendly) {
        if (minChebyshevDistanceToBuilding(cx, cy, building) <= radius) {
          return true;
        }
      }
    }
  }
  return false;
}

export function canPlaceFootprint(map, buildings, units, x, y, type, options = {}) {
  const { w, h } = footprint(type);

  if (type === BUILDING_TYPES.BRIDGE) {
    return canPlaceBridge(map, buildings, units, x, y);
  }

  if (type === BUILDING_TYPES.GOLD_MINE) {
    if (!hasGoldDeposit(map, x, y)) return false;
    if (goldMineAt(buildings, x, y)) return false;
  }

  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      const cx = x + dx;
      const cy = y + dy;
      if (!isPassable(map, cx, cy)) return false;
      if (goldDepositBlocksBuilding(map, cx, cy, type)) return false;
      if (buildingAt(buildings, cx, cy)) return false;
      if (units.some((u) => u.x === cx && u.y === cy && isUnitVisibleOnMap(u))) return false;
    }
  }

  if (type === BUILDING_TYPES.LUMBER_MILL && !footprintNearForest(map, x, y, w, h)) {
    return false;
  }

  if (
    type !== BUILDING_TYPES.BRIDGE &&
    type !== BUILDING_TYPES.TOWN_CENTER &&
    type !== BUILDING_TYPES.GOLD_MINE &&
    !options.skipClusterCheck
  ) {
    const ownerId = options.ownerId;
    const radius = options.buildRadius ?? BUILD_CLUSTER_RADIUS;
    const nearBuilding = ownerId && isNearFriendlyBuilding(buildings, ownerId, x, y, w, h, radius);
    const nearRoad =
      options.state && ownerId && isNearRoad(options.state, ownerId, x, y, w, h, radius);
    if (!nearBuilding && !nearRoad) {
      return false;
    }
  }

  return true;
}

export function findSpawnTile(map, buildings, units, building) {
  const dirs = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];

  const tryTile = (sx, sy) => {
    if (
      isPassable(map, sx, sy) &&
      !buildingAt(buildings, sx, sy) &&
      !units.some((u) => u.x === sx && u.y === sy && isUnitVisibleOnMap(u))
    ) {
      return { x: sx, y: sy };
    }
    return null;
  };

  const origin = { x: building.x, y: building.y };
  const seen = new Set();
  const queue = [{ x: origin.x, y: origin.y, dist: 0 }];
  seen.add(`${origin.x},${origin.y}`);

  while (queue.length > 0) {
    const current = queue.shift();
    if (current.dist > 0) {
      const hit = tryTile(current.x, current.y);
      if (hit) return hit;
    }
    if (current.dist >= 3) continue;

    for (const [dx, dy] of dirs) {
      const nx = current.x + dx;
      const ny = current.y + dy;
      const key = `${nx},${ny}`;
      if (seen.has(key)) continue;
      if (!isPassable(map, nx, ny) && !buildingAt(buildings, nx, ny)) continue;
      seen.add(key);
      queue.push({ x: nx, y: ny, dist: current.dist + 1 });
    }
  }

  for (const cell of footprintCells(building)) {
    for (const [dx, dy] of dirs) {
      const hit = tryTile(cell.x + dx, cell.y + dy);
      if (hit) return hit;
    }
  }

  return null;
}

export function countGoldMines(buildings, playerId) {
  return buildings.filter(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.GOLD_MINE && b.hp > 0,
  ).length;
}

export function isWorkerBuilding(type) {
  return WORKER_BUILDING_TYPES.includes(type);
}

export function buildingWorkers(building) {
  return building.workers || [];
}

export function workerCount(building) {
  return buildingWorkers(building).length;
}

export function workerCapacity(state, building) {
  return computeWorkerCapacity(state, building);
}

export function workerYieldPerPeasant(buildingType) {
  return WORKER_YIELD[buildingType] || null;
}

export function findPeasantAssignment(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (!peasant?.insideBuilding) return null;
  return (
    state.buildings.find(
      (b) =>
        b.id === peasant.insideBuilding &&
        b.hp > 0 &&
        isWorkerBuilding(b.type),
    ) ?? null
  );
}

export function isPeasantAssigned(state, peasantId) {
  return findPeasantAssignment(state, peasantId) !== null;
}

export function canAssignPeasantToBuilding(state, peasant, building) {
  if (!peasant || peasant.type !== UNIT_TYPES.PEASANT || peasant.hp <= 0) return false;
  if (!building || building.owner !== peasant.owner || building.hp <= 0) return false;
  if (!isWorkerBuilding(building.type)) return false;
  if (isPeasantAssigned(state, peasant.id)) return false;
  if (countActiveWorkers(state, building) >= workerCapacity(state, building)) return false;
  return canPeasantReachWorkSite(state, peasant, building);
}

/** Worker building for a rally or work cell (footprint, farm field, lumber forest). */
export function workerBuildingAtRallyCell(state, ownerId, x, y) {
  const onBuilding = buildingAt(state.buildings, x, y);
  if (
    onBuilding &&
    onBuilding.owner === ownerId &&
    onBuilding.hp > 0 &&
    isWorkerBuilding(onBuilding.type)
  ) {
    return onBuilding;
  }

  const fieldFarm = farmFieldAt(state, x, y);
  if (fieldFarm && fieldFarm.owner === ownerId && fieldFarm.hp > 0) {
    return fieldFarm;
  }

  for (const building of state.buildings) {
    if (building.owner !== ownerId || building.hp <= 0) continue;
    if (!isWorkerBuilding(building.type)) continue;
    if (isValidWorkCell(state, building, x, y)) return building;
  }

  return null;
}

export function findWorkBuildingAtCell(state, peasant, x, y) {
  const onBuilding = buildingAt(state.buildings, x, y);
  if (
    onBuilding &&
    canAssignPeasantToBuilding(state, peasant, onBuilding) &&
    isValidWorkCell(state, onBuilding, x, y)
  ) {
    return onBuilding;
  }

  const fieldFarm = farmFieldAt(state, x, y);
  if (
    fieldFarm &&
    canAssignPeasantToBuilding(state, peasant, fieldFarm) &&
    isValidWorkCell(state, fieldFarm, x, y)
  ) {
    return fieldFarm;
  }

  for (const building of state.buildings) {
    if (building.type !== BUILDING_TYPES.LUMBER_MILL || building.hp <= 0) continue;
    if (!canAssignPeasantToBuilding(state, peasant, building)) continue;
    if (isValidWorkCell(state, building, x, y)) return building;
  }

  return null;
}

export function canPeasantWalkOntoWorkerBuilding(state, peasant, x, y) {
  const workBuilding = findWorkBuildingAtCell(state, peasant, x, y);
  if (!workBuilding) return false;
  const blocked = state.units.some(
    (u) => u.id !== peasant.id && u.x === x && u.y === y && isUnitVisibleOnMap(u),
  );
  return !blocked;
}

function clearPeasantFromOtherBuildings(state, peasant, keepBuildingId = null) {
  for (const other of state.buildings) {
    if (!other.workers?.length) continue;
    if (other.id === keepBuildingId) continue;
    if (!other.workers.includes(peasant.id)) continue;
    other.workers = other.workers.filter((id) => id !== peasant.id);
  }
  if (peasant.insideBuilding && peasant.insideBuilding !== keepBuildingId) {
    peasant.insideBuilding = null;
    delete peasant.exitX;
    delete peasant.exitY;
  }
}

export function enterWorkerBuilding(state, peasant, building) {
  clearPeasantFromOtherBuildings(state, peasant, building.id);

  const others = state.units.filter((u) => u.id !== peasant.id && isUnitVisibleOnMap(u));
  const exit = findSpawnTile(state.map, state.buildings, others, building);
  if (exit) {
    peasant.exitX = exit.x;
    peasant.exitY = exit.y;
  } else {
    delete peasant.exitX;
    delete peasant.exitY;
  }
  if (!building.workers) building.workers = [];
  if (!building.workers.includes(peasant.id)) {
    building.workers.push(peasant.id);
  }
  peasant.insideBuilding = building.id;
  peasant.x = building.x;
  peasant.y = building.y;
  peasant.rallyTarget = null;
}

export function releaseWorkerFromBuilding(state, peasant, building) {
  if (!building.workers) building.workers = [];
  building.workers = building.workers.filter((id) => id !== peasant.id);
  peasant.insideBuilding = null;

  const others = state.units.filter((u) => u.id !== peasant.id && isUnitVisibleOnMap(u));
  const spawn =
    peasant.exitX != null && peasant.exitY != null
      ? { x: peasant.exitX, y: peasant.exitY }
      : findSpawnTile(state.map, state.buildings, others, building);
  delete peasant.exitX;
  delete peasant.exitY;

  if (spawn) {
    peasant.x = spawn.x;
    peasant.y = spawn.y;
  }
}

export function syncWorkerAssignments(state) {
  const alivePeasants = new Set(
    state.units
      .filter((u) => u.type === UNIT_TYPES.PEASANT && u.hp > 0)
      .map((u) => u.id),
  );

  for (const building of state.buildings) {
    if (!isWorkerBuilding(building.type)) continue;
    if (!building.workers) building.workers = [];

    if (building.hp <= 0) {
      for (const id of [...building.workers]) {
        if (!alivePeasants.has(id)) continue;
        const peasant = state.units.find((u) => u.id === id);
        if (peasant) releaseWorkerFromBuilding(state, peasant, building);
      }
      building.workers = [];
      continue;
    }

    // Legacy lists: peasant marked as worker but still outside the building.
    for (const id of [...building.workers]) {
      if (!alivePeasants.has(id)) continue;
      const peasant = state.units.find((u) => u.id === id);
      if (!peasant) continue;
      if (peasant.insideBuilding !== building.id) {
        enterWorkerBuilding(state, peasant, building);
      }
    }
  }

  for (const peasant of state.units) {
    if (!peasant.insideBuilding || peasant.hp <= 0) continue;
    const building = state.buildings.find(
      (b) => b.id === peasant.insideBuilding && b.hp > 0 && isWorkerBuilding(b.type),
    );
    if (!building) {
      peasant.insideBuilding = null;
      delete peasant.exitX;
      delete peasant.exitY;
      continue;
    }
    peasant.x = building.x;
    peasant.y = building.y;
    if (!building.workers) building.workers = [];
    if (!building.workers.includes(peasant.id)) {
      building.workers.push(peasant.id);
    }
  }

  for (const building of state.buildings) {
    if (!isWorkerBuilding(building.type) || building.hp <= 0) continue;
    if (!building.workers) building.workers = [];
    building.workers = building.workers.filter((id) => {
      if (!alivePeasants.has(id)) return false;
      const peasant = state.units.find((u) => u.id === id);
      return Boolean(peasant && peasant.insideBuilding === building.id);
    });
  }
}
