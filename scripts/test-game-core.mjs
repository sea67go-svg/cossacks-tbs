import {
  createInitialState,
  applyAction,
  maxPopulation,
  hasPopulationRoom,
  countPopulation,
} from '../shared/game.js';
import {
  BUILDING_TYPES,
  POPULATION_BASE,
  POPULATION_PER_TOWN,
  UNIT_TYPES,
} from '../shared/constants.js';
import { SCENARIO_IDS } from '../shared/scenarios.js';

let failed = false;

function assert(label, condition) {
  console.log(`${label}:`, condition ? 'ok' : 'FAIL');
  if (!condition) failed = true;
}

// --- Population cap ---
let state = createInitialState(42);
const expectedMax = POPULATION_BASE + POPULATION_PER_TOWN;
assert('maxPopulation with one town', maxPopulation(state, 'p1') === expectedMax);
assert('starts with room', hasPopulationRoom(state, 'p1'));

while (countPopulation(state, 'p1') < expectedMax) {
  state.units.push({
    id: `fill-${state.units.length}`,
    type: UNIT_TYPES.PEASANT,
    owner: 'p1',
    x: 1,
    y: 1,
    hp: 4,
    maxHp: 4,
    moved: false,
    attacked: false,
  });
}

assert('population at cap', countPopulation(state, 'p1') === expectedMax);
assert('no room at cap', !hasPopulationRoom(state, 'p1'));

state.players.p1.resources = { gold: 9999, food: 9999, wood: 9999 };
state.currentPlayer = 'p1';
const town = state.buildings.find(
  (b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER,
);
const recruitAtCap = applyAction(state, 'p1', {
  type: 'recruit',
  buildingId: town.id,
  unitType: UNIT_TYPES.PEASANT,
});
assert('recruit blocked at cap', !recruitAtCap.ok);
assert(
  'recruit error mentions population',
  (recruitAtCap.error || '').includes('насел'),
);

// --- No alternate win: only town center (and survival hold) ---
let goldState = createInitialState(77, SCENARIO_IDS.GOLD_RUSH, { vsAi: true });
goldState.players.p1.totalGoldEarned = 300;
goldState.players.p1.resources.gold = 25;
goldState.currentPlayer = 'p1';

const goldTurn = applyAction(goldState, 'p1', { type: 'end_turn' });
assert('gold rush: 300 earned does not win', !goldTurn.state.winner);

goldState = createInitialState(78, SCENARIO_IDS.GOLD_RUSH, { vsAi: true });
goldState.players.p1.minesHeldStreak = 5;
goldState.currentPlayer = 'p1';
const mineStreakTurn = applyAction(goldState, 'p1', { type: 'end_turn' });
assert('gold rush: mine streak does not win', !mineStreakTurn.state.winner);

let armyState = createInitialState(79, SCENARIO_IDS.CLASSIC, { vsAi: true });
armyState.units = armyState.units.filter((u) => u.owner !== 'p2');
armyState.currentPlayer = 'p1';
const armyWipe = applyAction(armyState, 'p1', { type: 'end_turn' });
assert('classic: wiping enemy army does not win', !armyWipe.state.winner);

// --- Survival waves only vs AI ---
function advanceToTurnThree(gameState) {
  let s = gameState;
  for (let i = 0; i < 4; i += 1) {
    const result = applyAction(s, s.currentPlayer, { type: 'end_turn' });
    if (!result.ok) return null;
    s = result.state;
  }
  return s;
}

const pvpSurvival = advanceToTurnThree(
  createInitialState(99, SCENARIO_IDS.SURVIVAL, { vsAi: false }),
);
assert('pvp survival reaches turn 3', pvpSurvival?.turn === 3);
assert('pvp survival no waves', (pvpSurvival?.waveNumber || 0) === 0);

const aiSurvival = advanceToTurnThree(
  createInitialState(99, SCENARIO_IDS.SURVIVAL, { vsAi: true }),
);
assert('ai survival reaches turn 3', aiSurvival?.turn === 3);
assert('ai survival spawns wave', (aiSurvival?.waveNumber || 0) > 0);

console.log(failed ? 'FAIL' : 'PASS');
process.exit(failed ? 1 : 0);
