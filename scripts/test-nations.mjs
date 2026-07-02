import {
  BUILDING_TYPES,
  RECRUIT_COSTS,
  STARTING_RESOURCES,
  TERRAIN,
  TURN_INCOME,
  UNIT_TYPES,
} from '../shared/constants.js';
import { applyAction, createInitialState, getRecruitCost } from '../shared/game.js';
import { getHillRangeBonus } from '../shared/upgrades.js';
import {
  NATION_IDS,
  allCommanderNames,
  applyNationRecruitCost,
  applyNationStartingResources,
  getNationTurnIncomeBonus,
  nationGrantsGrenadiers,
  normalizeNationId,
  pickCommanderName,
} from '../shared/nations.js';

function assert(label, ok) {
  console.log(`${label}: ${ok ? 'ok' : 'FAIL'}`);
  if (!ok) process.exitCode = 1;
}

assert('normalize unknown nation', normalizeNationId('unknown') === NATION_IDS.UKRAINE);

{
  const ukraine = applyNationStartingResources(STARTING_RESOURCES, NATION_IDS.UKRAINE);
  assert('ukraine +10 food', ukraine.food === STARTING_RESOURCES.food + 10);
}

{
  const sweden = applyNationStartingResources(STARTING_RESOURCES, NATION_IDS.SWEDEN);
  assert('sweden -15 wood', sweden.wood === STARTING_RESOURCES.wood - 15);
}

{
  const baseCannon = RECRUIT_COSTS[UNIT_TYPES.CANNON].gold;
  const russiaCannon = applyNationRecruitCost(
    RECRUIT_COSTS[UNIT_TYPES.CANNON],
    NATION_IDS.RUSSIA,
    UNIT_TYPES.CANNON,
  ).gold;
  assert('russia cheaper cannon', russiaCannon < baseCannon);
}

{
  const baseCossack = RECRUIT_COSTS[UNIT_TYPES.COSSACK].gold;
  const ukraineCossack = applyNationRecruitCost(
    RECRUIT_COSTS[UNIT_TYPES.COSSACK],
    NATION_IDS.UKRAINE,
    UNIT_TYPES.COSSACK,
  ).gold;
  assert('ukraine cheaper cossack', ukraineCossack < baseCossack);
}

assert('poland -2 gold income', getNationTurnIncomeBonus(NATION_IDS.POLAND).gold === -2);
assert('ottoman grants grenadiers', nationGrantsGrenadiers(NATION_IDS.OTTOMAN));
assert('ukraine no grenadiers by nation', !nationGrantsGrenadiers(NATION_IDS.UKRAINE));

{
  const state = createInitialState(42, 'classic', {
    nations: { p1: NATION_IDS.RUSSIA, p2: NATION_IDS.POLAND },
  });
  assert('init p1 nation', state.players.p1.nationId === NATION_IDS.RUSSIA);
  assert('init p2 nation', state.players.p2.nationId === NATION_IDS.POLAND);
  assert('init nation names', Boolean(state.players.p1.nationName && state.players.p2.nationName));
}

{
  const state = createInitialState(42);
  state.players.p1.nationId = NATION_IDS.RUSSIA;
  const cost = getRecruitCost(state, 'p1', UNIT_TYPES.CANNON);
  assert(
    'getRecruitCost russia cannon',
    cost.gold === applyNationRecruitCost(RECRUIT_COSTS[UNIT_TYPES.CANNON], NATION_IDS.RUSSIA, UNIT_TYPES.CANNON).gold,
  );
}

{
  const state = createInitialState(42, 'classic', {
    nations: { p1: NATION_IDS.UKRAINE, p2: NATION_IDS.SWEDEN },
  });
  const unit = {
    id: 'u_hill',
    type: UNIT_TYPES.MUSKETEER,
    owner: 'p1',
    x: 4,
    y: 4,
    hp: 8,
    maxHp: 8,
  };
  state.units = [unit];
  state.map.tiles[4][4].terrain = TERRAIN.HILL;
  assert('ukraine no hill bonus', getHillRangeBonus(state, unit) === 0);
}

function hillUnitState(nationId, unitType) {
  const state = createInitialState(42, 'classic', {
    nations: { p1: nationId, p2: NATION_IDS.UKRAINE },
  });
  const unit = {
    id: 'u_hill',
    type: unitType,
    owner: 'p1',
    x: 4,
    y: 4,
    hp: 10,
    maxHp: 10,
  };
  state.units = [unit];
  state.map.tiles[4][4].terrain = TERRAIN.HILL;
  return { state, unit };
}

{
  const { state, unit } = hillUnitState(NATION_IDS.RUSSIA, UNIT_TYPES.CANNON);
  assert('russia cannon hill +3', getHillRangeBonus(state, unit) === 3);
}

{
  const { state, unit } = hillUnitState(NATION_IDS.OTTOMAN, UNIT_TYPES.CANNON);
  assert('ottoman cannon hill +1', getHillRangeBonus(state, unit) === 1);
}

{
  const state = createInitialState(42, 'classic', {
    nations: { p1: NATION_IDS.POLAND, p2: NATION_IDS.UKRAINE },
    gameSettings: { peaceTurns: 0 },
  });
  const baseGold = state.players.p1.resources.gold;
  let s = applyAction(state, 'p1', { type: 'end_turn' }).state;
  s = applyAction(s, 'p2', { type: 'end_turn' }).state;
  const expected = baseGold + TURN_INCOME.gold + getNationTurnIncomeBonus(NATION_IDS.POLAND).gold;
  assert('poland turn income applied', s.players.p1.resources.gold === expected);
}

function barracksRecruitState(nationId) {
  const state = createInitialState(42, 'classic', {
    nations: { p1: nationId, p2: NATION_IDS.SWEDEN },
  });
  state.currentPlayer = 'p1';
  const barracks = {
    id: 'b_test',
    type: BUILDING_TYPES.BARRACKS,
    owner: 'p1',
    x: 8,
    y: 8,
    w: 2,
    h: 2,
    hp: 500,
    maxHp: 500,
    acted: false,
  };
  state.buildings.push(barracks);
  state.players.p1.resources = { gold: 999, food: 999, wood: 999 };
  state.population = { current: 1, max: 50 };
  return { state, barracks };
}

{
  const { state, barracks } = barracksRecruitState(NATION_IDS.OTTOMAN);
  const result = applyAction(state, 'p1', {
    type: 'recruit',
    buildingId: barracks.id,
    unitType: UNIT_TYPES.GRENADIER,
  });
  assert('ottoman grenadier recruit ok', result.ok);
}

{
  const { state, barracks } = barracksRecruitState(NATION_IDS.POLAND);
  const result = applyAction(state, 'p1', {
    type: 'recruit',
    buildingId: barracks.id,
    unitType: UNIT_TYPES.GRENADIER,
  });
  assert('poland grenadier blocked without upgrade', !result.ok);
}

// pickCommanderName for nations
assert('pick commander for russia', pickCommanderName(NATION_IDS.RUSSIA, 0) === 'Борис Шереметев');
assert('preset commander names include mazepa', allCommanderNames().includes('Иван Мазепа'));

console.log(process.exitCode ? 'Some tests failed' : 'All nation tests passed');
