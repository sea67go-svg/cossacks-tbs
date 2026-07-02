import { UNIT_STATS, UNIT_TYPES } from './constants.js';
import {
  buildingAt,
  canPeasantWalkOntoWorkerBuilding,
  footprintCells,
} from './buildings.js';
import { isBridgeTile, isPassable, manhattan, reachableTiles } from './map.js';
import { playerRoadSet } from './roads.js';
import { isActivePlayer, isCellInPeaceZone, isPeacePeriod, peaceCellFilter } from './peace.js';
import { isUnitVisibleOnMap } from './workers.js';
import { rallyTargetBuilding } from './rally.js';
import { getEffectiveUnitStats } from './upgrades.js';

function chebyshev(ax, ay, bx, by) {
  return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
}

function isExplored(state, playerId, x, y) {
  const explored = state.explored?.[playerId];
  if (!explored) return true;
  return explored.includes(`${x},${y}`);
}

export function getMarchTarget(unit) {
  if (unit.moveTarget?.x != null && unit.moveTarget?.y != null) {
    return { x: unit.moveTarget.x, y: unit.moveTarget.y };
  }
  if (unit.rallyTarget?.x != null && unit.rallyTarget?.y != null) {
    return { x: unit.rallyTarget.x, y: unit.rallyTarget.y };
  }
  return null;
}

function distToMarchTarget(state, unit, target) {
  const building = rallyTargetBuilding(state, target, unit.owner);
  if (building) {
    let best = Infinity;
    for (const cell of footprintCells(building)) {
      best = Math.min(best, manhattan(unit, cell));
    }
    return best;
  }
  return manhattan(unit, target);
}

function entityBlocksMarchStep(state, unit, x, y) {
  const other = state.units.find(
    (u) => u.id !== unit.id && u.x === x && u.y === y && isUnitVisibleOnMap(u),
  );
  if (other) return true;
  if (isBridgeTile(state.buildings, x, y)) return false;
  const building = buildingAt(state.buildings, x, y);
  if (!building) return false;
  if (unit.type === UNIT_TYPES.PEASANT) {
    return !canPeasantWalkOntoWorkerBuilding(state, unit, x, y);
  }
  return true;
}

export function hasArrivedAtMarchTarget(state, unit, target) {
  if (!target) return false;
  if (unit.x === target.x && unit.y === target.y) return true;
  if (unit.type === UNIT_TYPES.PEASANT) {
    if (chebyshev(unit.x, unit.y, target.x, target.y) !== 1) return false;
    return state.units.some(
      (u) =>
        u.id !== unit.id &&
        u.x === target.x &&
        u.y === target.y &&
        isUnitVisibleOnMap(u),
    );
  }
  return false;
}

export function isValidMoveOrderTarget(state, playerId, unit, x, y) {
  if (!unit || !isActivePlayer(state, playerId) || unit.owner !== playerId) return false;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  if (isPeacePeriod(state) && !isCellInPeaceZone(state, playerId, x, y)) return false;
  if (!isExplored(state, playerId, x, y)) return false;
  if (buildingAt(state.buildings, x, y)) return false;
  return isPassable(state.map, x, y);
}

export function getLegalMoveOrderTargets(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || !isActivePlayer(state, unit.owner) || unit.hp <= 0) return [];
  if (unit.type === UNIT_TYPES.PEASANT && unit.insideBuilding) return [];

  const targets = [];
  const explored = state.explored?.[unit.owner] || [];
  for (const key of explored) {
    const [x, y] = key.split(',').map(Number);
    if (unit.x === x && unit.y === y) continue;
    if (!isValidMoveOrderTarget(state, unit.owner, unit, x, y)) continue;
    targets.push({ x, y });
  }
  return targets;
}

export function pickBestMarchStep(state, unit, target) {
  if (!target || unit.moved || unit.hp <= 0) return null;

  const stats = getEffectiveUnitStats(state, unit);
  const allowCell = isPeacePeriod(state) ? peaceCellFilter(state, unit.owner) : null;
  const roadTiles = playerRoadSet(state, unit.owner);
  const costs = reachableTiles(
    state.map,
    unit.x,
    unit.y,
    stats.move,
    state.buildings,
    allowCell,
    roadTiles,
  );
  const currentDist = distToMarchTarget(state, unit, target);

  let best = null;
  for (const [key, cost] of costs.entries()) {
    if (cost === 0) continue;
    const [x, y] = key.split(',').map(Number);
    if (isPeacePeriod(state) && !isCellInPeaceZone(state, unit.owner, x, y)) continue;
    if (entityBlocksMarchStep(state, unit, x, y)) continue;

    const dist = distToMarchTarget(state, { x, y }, target);
    if (dist > currentDist) continue;

    if (!best || dist < best.dist || (dist === best.dist && cost < best.cost)) {
      best = { x, y, cost, dist };
    }
  }

  return best;
}

export function computeMarchPath(state, unit, target, maxSteps = 64) {
  if (!target) return [];
  const path = [{ x: unit.x, y: unit.y }];
  if (unit.x === target.x && unit.y === target.y) return path;

  const sim = {
    map: state.map,
    buildings: state.buildings,
    units: state.units.map((u) => ({ ...u })),
    explored: state.explored,
    players: state.players,
    peaceTurnsUsed: state.peaceTurnsUsed,
    gameSettings: state.gameSettings,
    turn: state.turn,
    currentPlayer: state.currentPlayer,
  };
  const simUnit = sim.units.find((u) => u.id === unit.id);
  if (!simUnit) return path;

  for (let step = 0; step < maxSteps; step += 1) {
    if (hasArrivedAtMarchTarget(sim, simUnit, target)) break;
    const next = pickBestMarchStep(sim, simUnit, target);
    if (!next) break;
    simUnit.x = next.x;
    simUnit.y = next.y;
    simUnit.moved = false;
    path.push({ x: next.x, y: next.y });
    if (simUnit.x === target.x && simUnit.y === target.y) break;
  }

  return path;
}

export function stepUnitTowardMoveTarget(state, unit) {
  if (!unit.moveTarget || unit.moved || unit.hp <= 0) return false;

  const target = unit.moveTarget;
  if (hasArrivedAtMarchTarget(state, unit, target)) {
    unit.moveTarget = null;
    return false;
  }

  const best = pickBestMarchStep(state, unit, target);
  if (!best) {
    unit.moveTarget = null;
    return false;
  }

  unit.x = best.x;
  unit.y = best.y;
  unit.moved = true;
  unit.defending = false;

  if (hasArrivedAtMarchTarget(state, unit, target)) {
    unit.moveTarget = null;
  }

  return true;
}

export function processMoveOrders(state, playerId) {
  let moved = 0;
  for (const unit of state.units) {
    if (unit.owner !== playerId || unit.hp <= 0 || !unit.moveTarget) continue;
    if (stepUnitTowardMoveTarget(state, unit)) {
      moved += 1;
    }
  }
  return moved;
}

export function canCancelMoveOrder(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || !isActivePlayer(state, unit.owner) || unit.hp <= 0) return false;
  if (!unit.moveTarget) return false;
  return true;
}

export function canCancelMarch(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || !isActivePlayer(state, unit.owner) || unit.hp <= 0) return false;
  return Boolean(unit.moveTarget || unit.rallyTarget);
}
