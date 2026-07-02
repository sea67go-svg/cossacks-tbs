import {
  createInitialState,
  applyAction,
  maxPopulation,
  hasPopulationRoom,
  countPopulation,
  getLegalAttacks,
  getLegalMoves,
} from '../shared/game.js';
import {
  BUILDING_TYPES,
  POPULATION_BASE,
  POPULATION_PER_TOWN,
  UNIT_TYPES,
} from '../shared/constants.js';
import { SCENARIO_IDS } from '../shared/scenarios.js';
import {
  PEACE_TURNS,
  isActivePlayer,
  isPeacePeriod,
  peaceBorderX,
  peaceTurnLimit,
  playerPeaceTurnsUsed,
} from '../shared/peace.js';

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

const defaultSettings = {
  peaceTurns: 4,
  resources: 'normal',
  startMode: 'minimal',
  mapSize: 'medium',
  water: 'river',
};
const noPeaceSettings = { ...defaultSettings, peaceTurns: 0 };

function finishAllPeaceTurns(state, playerId) {
  let s = state;
  const limit = peaceTurnLimit(s);
  for (let i = 0; i < limit; i += 1) {
    const result = applyAction(s, playerId, { type: 'end_turn' });
    if (!result.ok) return null;
    s = result.state;
  }
  return s;
}

// --- Survival waves only vs AI ---
function finishRound(state) {
  if (isPeacePeriod(state)) {
    let s = finishAllPeaceTurns(state, 'p1');
    if (!s) return null;
    return finishAllPeaceTurns(s, 'p2');
  }
  const result = applyAction(state, state.currentPlayer, { type: 'end_turn' });
  return result.ok ? result.state : null;
}

function advanceToTurn(gameState, targetTurn) {
  let s = gameState;
  while (s && s.turn < targetTurn && !s.winner) {
    s = finishRound(s);
    if (!s) return null;
  }
  return s;
}

const pvpSurvival = advanceToTurn(
  createInitialState(99, SCENARIO_IDS.SURVIVAL, { vsAi: false, gameSettings: noPeaceSettings }),
  3,
);
assert('pvp survival reaches turn 3', pvpSurvival?.turn === 3);
assert('pvp survival no waves', (pvpSurvival?.waveNumber || 0) === 0);

const aiSurvival = advanceToTurn(
  createInitialState(99, SCENARIO_IDS.SURVIVAL, { vsAi: true, gameSettings: noPeaceSettings }),
  3,
);
assert('ai survival reaches turn 3', aiSurvival?.turn === 3);
assert('ai survival spawns wave', (aiSurvival?.waveNumber || 0) > 0);

// --- Peace period ---
let peaceState = createInitialState(55, SCENARIO_IDS.CLASSIC, {
  gameSettings: { ...defaultSettings, peaceTurns: 4 },
});
assert('peace active on turn 1', isPeacePeriod(peaceState));
assert('both players active in peace', isActivePlayer(peaceState, 'p1') && isActivePlayer(peaceState, 'p2'));
assert('peace border is map half', peaceBorderX(peaceState) === Math.floor(peaceState.map.width / 2));

const borderX = peaceBorderX(peaceState);
const p1Unit = peaceState.units.find((u) => u.owner === 'p1');
const peaceMoves = getLegalMoves(peaceState, p1Unit.id);
assert(
  'peace blocks crossing border',
  !peaceMoves.some((m) => m.x >= borderX),
);
assert('peace blocks attacks', getLegalAttacks(peaceState, p1Unit.id).length === 0);

const p1End = applyAction(peaceState, 'p1', { type: 'end_turn' });
assert('p1 can end peace turn', p1End.ok);
assert('p1 still active for next peace turn', isActivePlayer(p1End.state, 'p1'));
assert('p2 still active in parallel', isActivePlayer(p1End.state, 'p2'));
assert('p1 peace used increments', playerPeaceTurnsUsed(p1End.state, 'p1') === 1);

let s = peaceState;
const limit = peaceTurnLimit(peaceState);
for (let i = 0; i < limit; i += 1) {
  const r = applyAction(s, 'p1', { type: 'end_turn' });
  if (!r.ok) break;
  s = r.state;
}
assert('p1 finished all peace turns', playerPeaceTurnsUsed(s, 'p1') === limit);
assert('p1 inactive while waiting', !isActivePlayer(s, 'p1'));
assert('p2 still has peace turns', isActivePlayer(s, 'p2'));

s = finishAllPeaceTurns(s, 'p2');
assert('after both finish peace war starts', s && !isPeacePeriod(s));
assert('war turn number', s && s.turn === limit + 1);
assert('war phase p1 acts first', s && s.currentPlayer === 'p1' && isActivePlayer(s, 'p1'));

// --- Defend (hold position) ---
let defendState = createInitialState(501, 'classic', {
  gameSettings: {
    peaceTurns: 0,
    resources: 'normal',
    startMode: 'minimal',
    mapSize: 'medium',
    water: 'river',
  },
});
defendState.currentPlayer = 'p1';
const defender = {
  id: 'test-defender',
  type: UNIT_TYPES.MUSKETEER,
  owner: 'p1',
  x: 6,
  y: 6,
  hp: 8,
  maxHp: 8,
  moved: false,
  acted: false,
  attacked: false,
  defending: false,
};
const enemy = {
  id: 'test-enemy',
  type: UNIT_TYPES.MUSKETEER,
  owner: 'p2',
  x: 8,
  y: 6,
  hp: 8,
  maxHp: 8,
  moved: false,
  acted: false,
  attacked: false,
  defending: false,
};
defendState.units.push(defender, enemy);

const hold = applyAction(defendState, 'p1', { type: 'defend', unitId: defender.id });
assert('defend action ok', hold.ok);
assert('defender holds position', hold.state.units.find((u) => u.id === defender.id)?.defending);
assert('defend uses action slot', hold.state.units.find((u) => u.id === defender.id)?.acted);

const warState = { ...hold.state, currentPlayer: 'p2' };
const hpBefore = warState.units.find((u) => u.id === defender.id).hp;
const atk = applyAction(warState, 'p2', {
  type: 'attack',
  unitId: enemy.id,
  targetId: defender.id,
});
assert('attack on holder ok', atk.ok);
const hpAfter = atk.state.units.find((u) => u.id === defender.id)?.hp;
assert('defender takes reduced damage', hpBefore - hpAfter <= 2);

const dualState = structuredClone(hold.state);
const dualUnit = dualState.units.find((u) => u.id === defender.id);
dualUnit.moved = false;
dualUnit.acted = false;
dualUnit.defending = false;
const moveThenHold = applyAction(dualState, 'p1', {
  type: 'move',
  unitId: defender.id,
  x: dualUnit.x + 1,
  y: dualUnit.y,
});
assert('move then defend allowed', moveThenHold.ok);
const moveDefend = applyAction(moveThenHold.state, 'p1', {
  type: 'defend',
  unitId: defender.id,
});
assert('defend after move ok', moveDefend.ok);
assert(
  'move and defend same turn',
  moveDefend.state.units.find((u) => u.id === defender.id)?.defending &&
    moveDefend.state.units.find((u) => u.id === defender.id)?.moved,
);

console.log(failed ? 'FAIL' : 'PASS');
process.exit(failed ? 1 : 0);
