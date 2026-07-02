import { BUILDING_TYPES, UNIT_STATS, UNIT_TYPES, isRecruitBuilding } from './constants.js';
import {
  buildingAt,
  canAssignPeasantToBuilding,
  canPeasantWalkOntoWorkerBuilding,
  footprintCells,
  isNearPeasantForBuild,
  isPeasantAssigned,
  isWorkerBuilding,
  occupiesCell,
  workerBuildingAtRallyCell,
} from './buildings.js';
import { isPassable, isBridgeTile, manhattan, reachableTiles } from './map.js';
import { playerRoadSet } from './roads.js';
import { isActivePlayer, isCellInPeaceZone, isPeacePeriod, peaceCellFilter } from './peace.js';
import {
  canPeasantReachWorkSite,
  isRallyWorkerWorkSite,
  isUnitVisibleOnMap,
  workCellsForBuilding,
} from './workers.js';

export function findPlayerTown(buildings, playerId) {
  return (
    buildings.find(
      (b) =>
        b.owner === playerId && b.type === BUILDING_TYPES.TOWN_CENTER && b.hp > 0,
    ) ?? null
  );
}

export function getBuildingRally(building) {
  if (!building?.rally) return null;
  const { x, y } = building.rally;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

export function getTownRally(town) {
  return getBuildingRally(town);
}

export function rallyTargetBuilding(state, rally, ownerId = null) {
  if (!rally) return null;
  if (ownerId) {
    const workerBuilding = workerBuildingAtRallyCell(state, ownerId, rally.x, rally.y);
    if (workerBuilding) return workerBuilding;
  }
  const building = buildingAt(state.buildings, rally.x, rally.y);
  if (!building || building.hp <= 0) return null;
  return building;
}

function isExplored(state, playerId, x, y) {
  const explored = state.explored?.[playerId];
  if (!explored) return true;
  return explored.includes(`${x},${y}`);
}

function entityBlocksRallyStep(state, peasant, x, y) {
  const unit = state.units.find(
    (u) => u.id !== peasant.id && u.x === x && u.y === y && isUnitVisibleOnMap(u),
  );
  if (unit) return true;
  if (isBridgeTile(state.buildings, x, y)) return false;
  const building = buildingAt(state.buildings, x, y);
  if (!building) return false;
  return !canPeasantWalkOntoWorkerBuilding(state, peasant, x, y);
}

export function isValidRallyTarget(state, playerId, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (isPeacePeriod(state) && !isCellInPeaceZone(state, playerId, x, y)) return false;
  if (!isExplored(state, playerId, x, y)) return false;

  const building = buildingAt(state.buildings, x, y);
  if (building) {
    return building.owner === playerId && building.hp > 0;
  }

  return isPassable(state.map, x, y);
}

export function getLegalRallyTargets(state, playerId) {
  if (!isActivePlayer(state, playerId)) return [];

  const targets = [];
  const seen = new Set();

  for (const building of state.buildings) {
    if (building.owner !== playerId || building.hp <= 0) continue;
    for (const cell of footprintCells(building)) {
      const key = `${cell.x},${cell.y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (isValidRallyTarget(state, playerId, cell.x, cell.y)) {
        targets.push({ x: cell.x, y: cell.y, buildingId: building.id });
      }
    }
  }

  const explored = state.explored?.[playerId] || [];
  for (const key of explored) {
    if (seen.has(key)) continue;
    const [x, y] = key.split(',').map(Number);
    if (buildingAt(state.buildings, x, y)) continue;
    if (!isPassable(state.map, x, y)) continue;
    targets.push({ x, y });
    seen.add(key);
  }

  return targets;
}

function chebyshev(ax, ay, bx, by) {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function isAdjacentToRally(peasant, rally) {
  return chebyshev(peasant.x, peasant.y, rally.x, rally.y) === 1;
}

function isRallyOccupiedByOtherUnit(state, peasant, rally) {
  return state.units.some(
    (u) =>
      u.id !== peasant.id &&
      u.x === rally.x &&
      u.y === rally.y &&
      isUnitVisibleOnMap(u),
  );
}

/** На клетке точки сбора или рядом, если целевая клетка занята другим крестьянином. */
export function hasArrivedAtRally(state, peasant, rally) {
  if (!rally) return false;
  if (peasant.x === rally.x && peasant.y === rally.y) return true;
  return isAdjacentToRally(peasant, rally) && isRallyOccupiedByOtherUnit(state, peasant, rally);
}

function clearRallyIfArrived(state, peasant, rally) {
  if (hasArrivedAtRally(state, peasant, rally)) {
    peasant.rallyTarget = null;
    return true;
  }
  return false;
}

function distToRally(state, peasant, rally) {
  const building = rallyTargetBuilding(state, rally, peasant.owner);
  if (building && isWorkerBuilding(building.type)) {
    let best = Infinity;
    for (const cell of workCellsForBuilding(state, building)) {
      best = Math.min(best, manhattan(peasant, cell));
    }
    return best;
  }
  if (building) {
    let best = Infinity;
    for (const cell of footprintCells(building)) {
      best = Math.min(best, manhattan(peasant, cell));
    }
    return best;
  }
  return manhattan(peasant, rally);
}

export function canCancelRallyMarch(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || !isActivePlayer(state, unit.owner) || unit.hp <= 0) return false;
  if (!unit.rallyTarget) return false;
  if (isPeasantAssigned(state, unitId)) return false;
  return true;
}

export function tryRallyWorkerAssign(state, peasant) {
  if (!peasant.rallyTarget || isPeasantAssigned(state, peasant.id)) return null;

  const rally = peasant.rallyTarget;
  const building = workerBuildingAtRallyCell(state, peasant.owner, rally.x, rally.y);
  if (!building || !isWorkerBuilding(building.type)) {
    clearRallyIfArrived(state, peasant, rally);
    return null;
  }

  if (!canAssignPeasantToBuilding(state, peasant, building)) {
    clearRallyIfArrived(state, peasant, rally);
    return null;
  }

  if (!canPeasantReachWorkSite(state, peasant, building)) return null;

  return building;
}

export function stepPeasantTowardRally(state, peasant, performWorkerAssign) {
  if (
    peasant.type !== UNIT_TYPES.PEASANT ||
    peasant.hp <= 0 ||
    !peasant.rallyTarget ||
    isPeasantAssigned(state, peasant.id) ||
    peasant.moved
  ) {
    return false;
  }

  const rally = peasant.rallyTarget;

  const assignBuilding = tryRallyWorkerAssign(state, peasant);
  if (assignBuilding) {
    performWorkerAssign(state, peasant, assignBuilding);
    peasant.rallyTarget = null;
    return true;
  }

  if (!peasant.rallyTarget) {
    return false;
  }

  if (clearRallyIfArrived(state, peasant, rally)) {
    return false;
  }

  const stats = UNIT_STATS[peasant.type];
  const allowCell = isPeacePeriod(state) ? peaceCellFilter(state, peasant.owner) : null;
  const roadTiles = playerRoadSet(state, peasant.owner);
  const costs = reachableTiles(
    state.map,
    peasant.x,
    peasant.y,
    stats.move,
    state.buildings,
    allowCell,
    roadTiles,
  );
  const currentDist = distToRally(state, peasant, rally);

  let best = null;
  for (const [key, cost] of costs.entries()) {
    if (cost === 0) continue;
    const [x, y] = key.split(',').map(Number);
    if (isPeacePeriod(state) && !isCellInPeaceZone(state, peasant.owner, x, y)) continue;
    if (entityBlocksRallyStep(state, peasant, x, y)) continue;

    const dist = distToRally(state, { x, y }, rally);
    if (dist > currentDist) continue;

    if (!best || dist < best.dist || (dist === best.dist && cost < best.cost)) {
      best = { x, y, cost, dist };
    }
  }

  if (!best) {
    clearRallyIfArrived(state, peasant, rally);
    return false;
  }

  peasant.x = best.x;
  peasant.y = best.y;
  peasant.moved = true;

  const arrivedBuilding = tryRallyWorkerAssign(state, peasant);
  if (arrivedBuilding) {
    performWorkerAssign(state, peasant, arrivedBuilding);
    peasant.rallyTarget = null;
  } else {
    clearRallyIfArrived(state, peasant, rally);
  }

  return true;
}

export function processRallyMoves(state, playerId, performWorkerAssign) {
  let moved = 0;
  for (const peasant of state.units) {
    if (peasant.owner !== playerId || peasant.hp <= 0) continue;
    if (stepPeasantTowardRally(state, peasant, performWorkerAssign)) {
      moved += 1;
    }
  }
  return moved;
}

export function applyRallyToNewPeasant(peasant, town) {
  const rally = getBuildingRally(town);
  if (rally) {
    peasant.rallyTarget = { ...rally };
  }
}

/** Бойцы с точки сбора здания идут маршем к цели. */
export function applyRecruitMoveOrder(unit, recruitBuilding) {
  const rally = getBuildingRally(recruitBuilding);
  if (rally && unit.type !== UNIT_TYPES.PEASANT) {
    unit.moveTarget = { ...rally };
  }
}

/** Точка сбора касается отпечатка здания найма (на клетке здания или рядом). */
export function isRallyAdjacentToBuilding(rally, building) {
  if (!rally || !building) return false;
  if (occupiesCell(building, rally.x, rally.y)) return true;
  return isNearPeasantForBuild(rally.x, rally.y, building);
}

function canRecruitSpawnAtRally(state, playerId, unitType, x, y) {
  if (state.units.some((u) => u.x === x && u.y === y && isUnitVisibleOnMap(u))) return false;

  const tileBuilding = buildingAt(state.buildings, x, y);
  if (tileBuilding) {
    if (unitType !== UNIT_TYPES.PEASANT) return false;
    const peasant = { id: '__spawn__', type: UNIT_TYPES.PEASANT, owner: playerId, hp: 1 };
    return canPeasantWalkOntoWorkerBuilding(state, peasant, x, y);
  }

  return isPassable(state.map, x, y);
}

/** Крестьянин из ратуши: появление на точке сбора только если она примыкает к ратуше (не на добыче). */
export function resolveTownPeasantSpawn(state, playerId, town) {
  const rally = getBuildingRally(town);
  if (!rally) return null;
  if (!isNearPeasantForBuild(rally.x, rally.y, town)) return null;
  if (isRallyWorkerWorkSite(state, playerId, rally)) return null;
  if (!canRecruitSpawnAtRally(state, playerId, UNIT_TYPES.PEASANT, rally.x, rally.y)) return null;
  return { x: rally.x, y: rally.y };
}

/** Появление на точке сбора, если она примыкает к зданию найма и клетка свободна. */
export function resolveRecruitSpawn(state, playerId, recruitBuilding, unitType) {
  if (recruitBuilding.type === BUILDING_TYPES.TOWN_CENTER && unitType === UNIT_TYPES.PEASANT) {
    return resolveTownPeasantSpawn(state, playerId, recruitBuilding);
  }

  const rally = getBuildingRally(recruitBuilding);
  if (!rally || !isRecruitBuilding(recruitBuilding.type)) return null;
  if (!isRallyAdjacentToBuilding(rally, recruitBuilding)) return null;
  if (!canRecruitSpawnAtRally(state, playerId, unitType, rally.x, rally.y)) return null;
  return { x: rally.x, y: rally.y };
}
