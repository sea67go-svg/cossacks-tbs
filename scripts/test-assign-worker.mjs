import { createInitialState, applyAction } from '../shared/game.js';
import { BUILDING_TYPES, UNIT_TYPES } from '../shared/constants.js';
import { canPlaceFootprint, isPeasantAssigned, syncWorkerAssignments } from '../shared/buildings.js';
import { countActiveWorkers, isUnitVisibleOnMap } from '../shared/workers.js';

let state = createInitialState(99);
const peasant = state.units.find((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT);
const deposit = state.map.goldDeposits.find((d) =>
  canPlaceFootprint(state.map, state.buildings, state.units, d.x, d.y, BUILDING_TYPES.GOLD_MINE, {
    ownerId: 'p1',
  }),
);
if (!peasant || !deposit) {
  console.error('Missing peasant or deposit');
  process.exit(1);
}

peasant.x = deposit.x + 1;
peasant.y = deposit.y;
peasant.moved = false;

const buildResult = applyAction(state, 'p1', {
  type: 'build',
  peasantId: peasant.id,
  buildingType: BUILDING_TYPES.GOLD_MINE,
  x: deposit.x,
  y: deposit.y,
});
console.log('build:', buildResult.ok, buildResult.error || '');
if (!buildResult.ok) process.exit(1);

state = buildResult.state;
const mine = state.buildings.find((b) => b.type === BUILDING_TYPES.GOLD_MINE && b.owner === 'p1');
const town = state.buildings.find((b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER);

state = applyAction(state, 'p1', {
  type: 'recruit',
  buildingId: town.id,
  unitType: UNIT_TYPES.PEASANT,
}).state;

const worker = state.units.filter((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT).pop();
worker.x = mine.x - 1;
worker.y = mine.y;
worker.moved = false;

const assignResult = applyAction(state, 'p1', {
  type: 'assign_worker',
  peasantId: worker.id,
  buildingId: mine.id,
});
console.log('assign:', assignResult.ok, assignResult.error || '');

const ns = assignResult.state;
const np = ns.units.find((u) => u.id === worker.id);
const nm = ns.buildings.find((b) => b.id === mine.id);

console.log('--- Results ---');
console.log('coords', np.x, np.y, 'vs mine', nm.x, nm.y);
console.log('insideBuilding', np.insideBuilding, 'expected', nm.id);
console.log('workers', nm.workers);
console.log('visible on map', isUnitVisibleOnMap(np));
console.log('activeWorkers', countActiveWorkers(ns, nm));
console.log('isPeasantAssigned', isPeasantAssigned(ns, np.id));

// Legacy corrupt state should self-heal on sync.
np.insideBuilding = null;
np.x = 3;
np.y = 7;
syncWorkerAssignments(ns);
console.log('healed visible', isUnitVisibleOnMap(np), 'active', countActiveWorkers(ns, nm));

const ok =
  assignResult.ok &&
  np.insideBuilding === nm.id &&
  np.x === nm.x &&
  np.y === nm.y &&
  !isUnitVisibleOnMap(np) &&
  countActiveWorkers(ns, nm) === 1;

console.log(ok ? 'PASS' : 'FAIL');
process.exit(ok ? 0 : 1);
