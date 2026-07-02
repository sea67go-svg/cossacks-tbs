import { createInitialState, applyAction, getLegalWorkerAssigns } from '../shared/game.js';
import { BUILDING_TYPES, UNIT_TYPES } from '../shared/constants.js';
import {
  countActiveWorkers,
  isUnitVisibleOnMap,
  isValidWorkCell,
  workCellsForBuilding,
  workerCapacity,
} from '../shared/workers.js';
import { canPlaceFootprint, enterWorkerBuilding, isPeasantAssigned, syncWorkerAssignments } from '../shared/buildings.js';
import { stepPeasantTowardRally } from '../shared/rally.js';
import { isPeacePeriod, peaceBorderX } from '../shared/peace.js';

function buildWorkerBuilding(state, type) {
  const peasant = state.units.find((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT);
  for (let y = 0; y < state.map.height; y += 1) {
    for (let x = 0; x < state.map.width; x += 1) {
      if (isPeacePeriod(state) && x >= peaceBorderX(state)) continue;
      if (
        !canPlaceFootprint(state.map, state.buildings, state.units, x, y, type, {
          ownerId: 'p1',
        })
      ) {
        continue;
      }
      peasant.x = x - 1;
      peasant.y = y;
      peasant.moved = false;
      const result = applyAction(state, 'p1', {
        type: 'build',
        peasantId: peasant.id,
        buildingType: type,
        x,
        y,
      });
      if (result.ok) return result.state;
    }
  }
  return null;
}

function recruitPeasant(state) {
  const town = state.buildings.find(
    (b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER,
  );
  return applyAction(state, 'p1', {
    type: 'recruit',
    buildingId: town.id,
    unitType: UNIT_TYPES.PEASANT,
  }).state;
}

function assertWorkerInside(state, peasantId, buildingId, label) {
  const peasant = state.units.find((u) => u.id === peasantId);
  const building = state.buildings.find((b) => b.id === buildingId);
  const checks = {
    insideBuilding: peasant.insideBuilding === building.id,
    atBuildingCoords: peasant.x === building.x && peasant.y === building.y,
    hidden: !isUnitVisibleOnMap(peasant),
    activeWorkers: countActiveWorkers(state, building) === 1,
    assigned: isPeasantAssigned(state, peasantId),
  };
  const ok = Object.values(checks).every(Boolean);
  if (!ok) {
    console.error(`FAIL ${label}`, checks, {
      peasant: { x: peasant.x, y: peasant.y, inside: peasant.insideBuilding },
      building: { x: building.x, y: building.y, workers: building.workers },
    });
  }
  return ok;
}

function testAssignFromPanel(type, seed, placePeasant) {
  let state = createInitialState(seed);
  state = buildWorkerBuilding(state, type);
  if (!state) throw new Error(`Cannot place ${type}`);

  const building = state.buildings.find((b) => b.type === type && b.owner === 'p1');
  state = recruitPeasant(state);
  const worker = state.units.filter((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT).pop();
  worker.moved = false;
  placePeasant(worker, building, state);

  const legal = getLegalWorkerAssigns(state, worker.id);
  const result = applyAction(state, 'p1', {
    type: 'assign_worker',
    peasantId: worker.id,
    buildingId: building.id,
  });

  if (!legal.length) {
    return { type, skipped: true, reason: 'no legal assign from this position' };
  }
  if (!result.ok) {
    return { type, ok: false, reason: result.error };
  }

  const ok = assertWorkerInside(result.state, worker.id, building.id, `${type} panel assign`);
  const healedState = result.state;
  const peasant = healedState.units.find((u) => u.id === worker.id);
  const healedBuilding = healedState.buildings.find((b) => b.id === building.id);
  peasant.insideBuilding = null;
  peasant.x = 1;
  peasant.y = 1;
  healedBuilding.workers = [worker.id];
  syncWorkerAssignments(healedState);
  const healOk = assertWorkerInside(healedState, worker.id, building.id, `${type} sync heal`);

  return {
    type,
    ok: ok && healOk,
    capacity: workerCapacity(healedState, healedBuilding),
    active: countActiveWorkers(healedState, healedBuilding),
  };
}

function testAssignViaMove(type, seed) {
  let state = createInitialState(seed);
  state = buildWorkerBuilding(state, type);
  if (!state) throw new Error(`Cannot place ${type}`);

  const building = state.buildings.find((b) => b.type === type && b.owner === 'p1');
  state = recruitPeasant(state);
  const worker = state.units.filter((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT).pop();
  worker.moved = false;

  const workCell = workCellsForBuilding(state, building)[0];
  if (!workCell) return { type, skipped: true, reason: 'no work cells' };

  worker.x = workCell.x + 1;
  worker.y = workCell.y;
  if (isValidWorkCell(state, building, worker.x, worker.y)) {
    worker.x = workCell.x - 1;
    worker.y = workCell.y;
  }
  if (isValidWorkCell(state, building, worker.x, worker.y)) {
    worker.x = workCell.x;
    worker.y = workCell.y + 1;
  }

  const result = applyAction(state, 'p1', {
    type: 'move',
    unitId: worker.id,
    x: workCell.x,
    y: workCell.y,
  });
  if (!result.ok) {
    return { type, ok: false, reason: result.error || 'move rejected' };
  }

  const ok = assertWorkerInside(result.state, worker.id, building.id, `${type} move assign`);
  return { type, ok };
}

function testLumberRallyAssign(seed) {
  let state = createInitialState(seed);
  state = buildWorkerBuilding(state, BUILDING_TYPES.LUMBER_MILL);
  if (!state) throw new Error('Cannot place lumber_mill');

  const lumber = state.buildings.find((b) => b.type === BUILDING_TYPES.LUMBER_MILL && b.owner === 'p1');
  const town = state.buildings.find(
    (b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER,
  );
  const forestCell = workCellsForBuilding(state, lumber)[0];
  if (!forestCell) return { type: 'lumber_rally', skipped: true, reason: 'no forest work cells' };

  const rallyResult = applyAction(state, 'p1', {
    type: 'set_rally',
    buildingId: town.id,
    x: forestCell.x,
    y: forestCell.y,
  });
  if (!rallyResult.ok) {
    return { type: 'lumber_rally', ok: false, reason: rallyResult.error };
  }
  state = rallyResult.state;

  state = recruitPeasant(state);
  const worker = state.units.filter((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT).pop();
  worker.x = forestCell.x;
  worker.y = forestCell.y;
  worker.moved = false;

  const performWorkerAssign = (s, peasant, building) => {
    enterWorkerBuilding(s, peasant, building);
  };
  stepPeasantTowardRally(state, worker, performWorkerAssign);

  const ok = assertWorkerInside(state, worker.id, lumber.id, 'lumber rally assign');
  return { type: 'lumber_rally', ok };
}

const results = [];

results.push(
  testAssignFromPanel(BUILDING_TYPES.GOLD_MINE, 99, (w, b) => {
    w.x = b.x - 1;
    w.y = b.y;
  }),
);
results.push(
  testAssignFromPanel(BUILDING_TYPES.FARM, 42, (w, b) => {
    w.x = b.x - 1;
    w.y = b.y;
  }),
);
results.push(
  testAssignFromPanel(BUILDING_TYPES.LUMBER_MILL, 42, (w, b) => {
    w.x = b.x - 1;
    w.y = b.y;
  }),
);
results.push(testAssignViaMove(BUILDING_TYPES.FARM, 42));
results.push(testAssignViaMove(BUILDING_TYPES.LUMBER_MILL, 42));
results.push(testAssignViaMove(BUILDING_TYPES.GOLD_MINE, 99));
results.push(testLumberRallyAssign(42));

for (const r of results) {
  console.log(r);
}

const failed = results.filter((r) => r.ok === false);
const passed = results.filter((r) => r.ok === true);
console.log(`\n${passed.length} passed, ${failed.length} failed, ${results.filter((r) => r.skipped).length} skipped`);
process.exit(failed.length ? 1 : 0);
