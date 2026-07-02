import { createInitialState, applyAction } from '../shared/game.js';
import { BUILDING_TYPES, UNIT_TYPES, isRecruitBuilding } from '../shared/constants.js';
import { canPlaceFootprint } from '../shared/buildings.js';
import { isPeacePeriod, peaceBorderX } from '../shared/peace.js';
import { getMarchTarget } from '../shared/march.js';

let failed = false;

function assert(label, condition) {
  console.log(`${label}:`, condition ? 'ok' : 'FAIL');
  if (!condition) failed = true;
}

function buildBuilding(state, type) {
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
      peasant.acted = false;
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

// --- Rally on barracks + recruit march ---
let state = createInitialState(901);
state.players.p1.resources = { gold: 9999, food: 9999, wood: 9999 };
state = buildBuilding(state, BUILDING_TYPES.BARRACKS);
assert('barracks built', Boolean(state));

const barracks = state.buildings.find((b) => b.owner === 'p1' && b.type === BUILDING_TYPES.BARRACKS);
const rallyTile = { x: barracks.x + 5, y: barracks.y };
const setRally = applyAction(state, 'p1', {
  type: 'set_rally',
  buildingId: barracks.id,
  x: rallyTile.x,
  y: rallyTile.y,
});
assert('set rally on barracks', setRally.ok);
state = setRally.state;

const recruit = applyAction(state, 'p1', {
  type: 'recruit',
  buildingId: barracks.id,
  unitType: UNIT_TYPES.MUSKETEER,
});
assert('recruit musketeer at barracks', recruit.ok);
state = recruit.state;

const musketeer = state.units.filter((u) => u.owner === 'p1' && u.type === UNIT_TYPES.MUSKETEER).pop();
assert('musketeer has moveTarget to rally', musketeer?.moveTarget?.x === rallyTile.x);
assert('march target matches rally', getMarchTarget(musketeer)?.x === rallyTile.x);

// --- Move order (reuse musketeer from rally test) ---
musketeer.moveTarget = null;
musketeer.rallyTarget = null;
musketeer.acted = false;
musketeer.moved = false;

const moveOrder = applyAction(state, 'p1', {
  type: 'set_move_order',
  unitId: musketeer.id,
  x: rallyTile.x + 2,
  y: rallyTile.y,
});
assert('set move order', moveOrder.ok);
state = moveOrder.state;
const ordered = state.units.find((u) => u.id === musketeer.id);
assert('move order marks acted', ordered.acted);
assert('move order clears rally', !ordered.rallyTarget);
assert('move target set', ordered.moveTarget?.x === rallyTile.x + 2);

const startX = ordered.x;
const startY = ordered.y;
const endTurn = applyAction(state, 'p1', { type: 'end_turn' });
state = endTurn.state;
const afterMarch = state.units.find((u) => u.id === musketeer.id);
assert(
  'unit marches on turn start',
  afterMarch.x !== startX || afterMarch.y !== startY,
);

// --- Squad recruit ---
state.players.p1.resources = { gold: 9999, food: 9999, wood: 9999 };
barracks.acted = false;
const beforeCount = state.units.filter((u) => u.owner === 'p1' && u.type !== UNIT_TYPES.PEASANT).length;
const squad = applyAction(state, 'p1', {
  type: 'recruit_squad',
  buildingId: barracks.id,
  squadId: 'musket_volley',
});
assert('recruit squad', squad.ok);
state = squad.state;
const afterCount = state.units.filter((u) => u.owner === 'p1' && u.type !== UNIT_TYPES.PEASANT).length;
assert('squad adds 3 units', afterCount === beforeCount + 3);
assert('barracks acted after squad', state.buildings.find((b) => b.id === barracks.id).acted);

// --- Town hall still supports rally ---
const town = state.buildings.find((b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER);
const townRally = applyAction(state, 'p1', {
  type: 'set_rally',
  buildingId: town.id,
  x: town.x + 2,
  y: town.y,
});
assert('town rally still works', townRally.ok);
assert('town is recruit building', isRecruitBuilding(BUILDING_TYPES.TOWN_CENTER));

if (failed) {
  process.exit(1);
}
console.log('test-march-squads: all ok');
