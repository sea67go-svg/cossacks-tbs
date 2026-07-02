import {
  BUILDING_TYPES,
  FARM_WORKERS_PER_PLOT,
  MAX_FARM_FIELDS,
  MAX_MINE_WORKERS,
  UNIT_TYPES,
} from './constants.js';
import {
  buildingAt,
  footprintCells,
  isAdjacentToFootprint,
  isNearPeasantForBuild,
  isWorkerBuilding,
  occupiesCell,
} from './buildings.js';
import { isForestAt, isPassable, manhattan, tileAt } from './map.js';
import { isActivePlayer, isCellInPeaceZone, isPeacePeriod } from './peace.js';

export const WORK_ANIM = {
  MINE: 'mine',
  LUMBER: 'lumber',
  FARM: 'farm',
};

export function farmFields(building) {
  if (building?.type !== BUILDING_TYPES.FARM) return [];
  return building.fields || [];
}

export function isFarmField(building, x, y) {
  return farmFields(building).some((f) => f.x === x && f.y === y);
}

export function farmFieldAt(state, x, y) {
  return (
    state.buildings.find(
      (b) =>
        b.owner &&
        b.type === BUILDING_TYPES.FARM &&
        b.hp > 0 &&
        isFarmField(b, x, y),
    ) ?? null
  );
}

export function isFarmWorkCell(state, building, x, y) {
  if (building.type !== BUILDING_TYPES.FARM) return false;
  return occupiesCell(building, x, y) || isFarmField(building, x, y);
}

export function isLumberWorkCell(state, building, x, y) {
  if (building.type !== BUILDING_TYPES.LUMBER_MILL) return false;
  if (!isForestAt(state.map, x, y)) return false;
  return isNearPeasantForBuild(x, y, building);
}

export function isMineWorkCell(state, building, x, y) {
  if (building.type !== BUILDING_TYPES.GOLD_MINE) return false;
  return occupiesCell(building, x, y) || isNearPeasantForBuild(x, y, building);
}

export function isValidWorkCell(state, building, x, y) {
  if (!building || !isWorkerBuilding(building.type)) return false;
  if (building.type === BUILDING_TYPES.FARM) return isFarmWorkCell(state, building, x, y);
  if (building.type === BUILDING_TYPES.LUMBER_MILL) return isLumberWorkCell(state, building, x, y);
  if (building.type === BUILDING_TYPES.GOLD_MINE) return isMineWorkCell(state, building, x, y);
  return false;
}

/** Точка сбора на рабочей клетке (ферма, лес, шахта) — крестьянин идёт пешком, не появляется сразу. */
export function isRallyWorkerWorkSite(state, playerId, rally) {
  if (!rally) return false;
  for (const building of state.buildings) {
    if (building.owner !== playerId || building.hp <= 0) continue;
    if (!isWorkerBuilding(building.type)) continue;
    if (isValidWorkCell(state, building, rally.x, rally.y)) return true;
  }
  return false;
}

export function isUnitVisibleOnMap(unit) {
  return Boolean(unit && unit.hp > 0 && !unit.insideBuilding);
}

export function isPeasantInside(peasant) {
  return Boolean(peasant?.insideBuilding);
}

export function workerCapacity(state, building) {
  if (!building || building.hp <= 0 || !isWorkerBuilding(building.type)) return 0;
  if (building.type === BUILDING_TYPES.GOLD_MINE) return MAX_MINE_WORKERS;
  if (building.type === BUILDING_TYPES.FARM) {
    return workCellsForBuilding(state, building).length * FARM_WORKERS_PER_PLOT;
  }
  if (building.type === BUILDING_TYPES.LUMBER_MILL) {
    return workCellsForBuilding(state, building).length;
  }
  return 0;
}

/** Peasant can start work: inside, on a work cell, or adjacent (farm/mine only). */
export function canPeasantReachWorkSite(state, peasant, building) {
  if (!peasant || peasant.type !== UNIT_TYPES.PEASANT || peasant.hp <= 0) return false;
  if (!building || building.owner !== peasant.owner || building.hp <= 0) return false;
  if (peasant.insideBuilding === building.id) return true;
  if (isValidWorkCell(state, building, peasant.x, peasant.y)) return true;
  if (occupiesCell(building, peasant.x, peasant.y)) return true;
  return isAdjacentToFootprint(peasant.x, peasant.y, building);
}

export function canPeasantWorkAtBuilding(state, peasant, building) {
  if (!peasant || peasant.type !== UNIT_TYPES.PEASANT || peasant.hp <= 0) return false;
  if (!building || building.owner !== peasant.owner || building.hp <= 0) return false;
  if (peasant.insideBuilding === building.id) return true;
  return canPeasantReachWorkSite(state, peasant, building);
}

export function workAnimationForBuilding(buildingType) {
  if (buildingType === BUILDING_TYPES.GOLD_MINE) return WORK_ANIM.MINE;
  if (buildingType === BUILDING_TYPES.LUMBER_MILL) return WORK_ANIM.LUMBER;
  if (buildingType === BUILDING_TYPES.FARM) return WORK_ANIM.FARM;
  return null;
}

export function getPeasantWorkBuilding(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (!peasant || peasant.hp <= 0) return null;
  if (peasant.insideBuilding) {
    const building = state.buildings.find((b) => b.id === peasant.insideBuilding && b.hp > 0);
    if (building && isWorkerBuilding(building.type)) return building;
  }
  for (const building of state.buildings) {
    if (!isWorkerBuilding(building.type) || building.hp <= 0) continue;
    if (!(building.workers || []).includes(peasantId)) continue;
    if (peasant.insideBuilding === building.id) return building;
  }
  return null;
}

export function countActiveWorkers(state, building) {
  let count = 0;
  for (const id of building.workers || []) {
    const peasant = state.units.find((u) => u.id === id);
    if (peasant && peasant.hp > 0 && peasant.insideBuilding === building.id) count += 1;
  }
  return count;
}

export function canPlaceFarmField(state, farm, x, y) {
  if (farm.type !== BUILDING_TYPES.FARM || farm.hp <= 0) return false;
  if (farmFields(farm).length >= MAX_FARM_FIELDS) return false;
  if (!isPassable(state.map, x, y)) return false;
  if (tileAt(state.map, x, y)?.terrain !== 'plain') return false;
  if (buildingAt(state.buildings, x, y)) return false;
  if (farmFieldAt(state, x, y)) return false;
  if (state.units.some((u) => u.x === x && u.y === y && isUnitVisibleOnMap(u))) return false;

  if (occupiesCell(farm, x, y)) return false;
  if (isPeacePeriod(state) && !isCellInPeaceZone(state, farm.owner, x, y)) return false;

  const touchesFarm = isNearPeasantForBuild(x, y, farm);
  const touchesField = farmFields(farm).some((f) => manhattan({ x, y }, f) === 1);
  return touchesFarm || touchesField;
}

export function workCellsForBuilding(state, building) {
  if (!building || building.hp <= 0) return [];
  const cells = [];
  if (building.type === BUILDING_TYPES.FARM) {
    for (const cell of footprintCells(building)) cells.push(cell);
    for (const field of farmFields(building)) cells.push(field);
    return cells;
  }
  if (building.type === BUILDING_TYPES.GOLD_MINE) {
    for (const cell of footprintCells(building)) cells.push(cell);
    for (const cell of footprintCells(building)) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          if (dx === 0 && dy === 0) continue;
          cells.push({ x: cell.x + dx, y: cell.y + dy });
        }
      }
    }
    return cells;
  }
  if (building.type === BUILDING_TYPES.LUMBER_MILL) {
    const seen = new Set();
    for (const cell of footprintCells(building)) {
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const x = cell.x + dx;
          const y = cell.y + dy;
          if (!isLumberWorkCell(state, building, x, y)) continue;
          const key = `${x},${y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          cells.push({ x, y });
        }
      }
    }
    return cells;
  }
  return cells;
}

export function getLegalFarmExpansions(state, farmId, playerId) {
  const farm = state.buildings.find((b) => b.id === farmId);
  if (
    !farm ||
    farm.owner !== playerId ||
    !isActivePlayer(state, playerId) ||
    farm.type !== BUILDING_TYPES.FARM ||
    farm.hp <= 0
  ) {
    return [];
  }

  const options = [];
  const seen = new Set();
  const seeds = [...footprintCells(farm), ...farmFields(farm)];

  for (const seed of seeds) {
    for (let dy = -1; dy <= 1; dy += 1) {
      for (let dx = -1; dx <= 1; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const x = seed.x + dx;
        const y = seed.y + dy;
        const key = `${x},${y}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (canPlaceFarmField(state, farm, x, y)) {
          options.push({ x, y });
        }
      }
    }
  }
  return options;
}
