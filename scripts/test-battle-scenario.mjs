import {
  createInitialState,
  applyAction,
  countCombatUnits,
} from '../shared/game.js';
import { SCENARIO_IDS } from '../shared/scenarios.js';
import { BATTLE_ARMY_MODES, estimateFormationPower } from '../shared/battlePresets.js';
import { BUILDING_TYPES, UNIT_TYPES, isCombatUnit } from '../shared/constants.js';

let failed = false;

function assert(label, condition) {
  console.log(`${label}:`, condition ? 'ok' : 'FAIL');
  if (!condition) failed = true;
}

const battleSettings = {
  peaceTurns: 0,
  mapSize: 'medium',
  water: 'none',
  resources: 'low',
  startMode: 'minimal',
  battleArmy: BATTLE_ARMY_MODES.MIRROR,
};

let mirrorState = createInitialState(101, SCENARIO_IDS.BATTLE, {
  vsAi: true,
  gameSettings: battleSettings,
});

assert('battle scenario id', mirrorState.scenario === SCENARIO_IDS.BATTLE);
assert('battle no peace', mirrorState.peaceTurns === 0);
assert('battle medium map', mirrorState.map.width === 28 && mirrorState.map.height === 20);
assert('battle no town centers', !mirrorState.buildings.some((b) => b.type === BUILDING_TYPES.TOWN_CENTER));
assert('battle no peasants', !mirrorState.units.some((u) => u.type === UNIT_TYPES.PEASANT));
assert('battle has watchtowers', mirrorState.buildings.filter((b) => b.type === BUILDING_TYPES.WATCHTOWER).length === 4);
assert('battle p1 combat units', countCombatUnits(mirrorState, 'p1') === 10);
assert('battle p2 combat units', countCombatUnits(mirrorState, 'p2') === 10);
assert('battle army mode mirror', mirrorState.battleArmyMode === BATTLE_ARMY_MODES.MIRROR);

const p1Combat = mirrorState.units.filter((u) => u.owner === 'p1' && isCombatUnit(u.type));
const p2Combat = mirrorState.units.filter((u) => u.owner === 'p2' && isCombatUnit(u.type));
const p1Types = p1Combat.map((u) => u.type).sort().join(',');
const p2Types = p2Combat.map((u) => u.type).sort().join(',');
assert('mirror armies same composition', p1Types === p2Types);

let asymmetricState = createInitialState(102, SCENARIO_IDS.BATTLE, {
  vsAi: true,
  gameSettings: { ...battleSettings, battleArmy: BATTLE_ARMY_MODES.ASYMMETRIC },
});
assert('asymmetric army mode', asymmetricState.battleArmyMode === BATTLE_ARMY_MODES.ASYMMETRIC);
const asymP1Types = asymmetricState.units
  .filter((u) => u.owner === 'p1' && isCombatUnit(u.type))
  .map((u) => u.type)
  .sort()
  .join(',');
const asymP2Types = asymmetricState.units
  .filter((u) => u.owner === 'p2' && isCombatUnit(u.type))
  .map((u) => u.type)
  .sort()
  .join(',');
assert('asymmetric armies differ', asymP1Types !== asymP2Types);
assert('asymmetric equal unit count', countCombatUnits(asymmetricState, 'p1') === 10);
assert('asymmetric equal unit count p2', countCombatUnits(asymmetricState, 'p2') === 10);

// Power balance documentation check
const mirrorPower = estimateFormationPower({
  units: [
    { type: UNIT_TYPES.MUSKETEER },
    { type: UNIT_TYPES.MUSKETEER },
    { type: UNIT_TYPES.MUSKETEER },
    { type: UNIT_TYPES.MUSKETEER },
    { type: UNIT_TYPES.PIKEMAN },
    { type: UNIT_TYPES.PIKEMAN },
    { type: UNIT_TYPES.PIKEMAN },
    { type: UNIT_TYPES.COSSACK },
    { type: UNIT_TYPES.COSSACK },
    { type: UNIT_TYPES.CANNON },
  ],
  towers: [{}, {}],
});
assert('mirror power hp ~113 with towers', mirrorPower.hp >= 108 && mirrorPower.hp <= 118);
assert('mirror power atk ~46 with towers', mirrorPower.atk >= 44 && mirrorPower.atk <= 48);

// Win condition: wipe enemy army
let wipeState = createInitialState(103, SCENARIO_IDS.BATTLE, {
  vsAi: true,
  gameSettings: battleSettings,
});
wipeState.units = wipeState.units.filter((u) => u.owner !== 'p2');
wipeState.currentPlayer = 'p1';
const wipeTurn = applyAction(wipeState, 'p1', { type: 'end_turn' });
assert('battle army wipe wins', wipeTurn.state.winner === 'p1');

// Town center destruction should NOT matter (no town centers anyway)
assert('battle wipe log mentions army', (wipeTurn.state.log.at(-1) || '').includes('армию'));

// Classic still requires town center
let classicState = createInitialState(104, SCENARIO_IDS.CLASSIC, { vsAi: true });
classicState.units = classicState.units.filter((u) => u.owner !== 'p2');
classicState.currentPlayer = 'p1';
const classicWipe = applyAction(classicState, 'p1', { type: 'end_turn' });
assert('classic army wipe alone does not win', !classicWipe.state.winner);

if (failed) {
  console.error('\nBattle scenario tests FAILED');
  process.exit(1);
}
console.log('\nBattle scenario tests passed');
