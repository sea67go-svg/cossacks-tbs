import {
  BUILDING_TYPES,
  DEFEND_DAMAGE_TAKEN_MULT,
  TERRAIN,
  UNIT_TYPES,
  UPGRADE_TYPES,
} from '../shared/constants.js';
import { createInitialState, applyAction, getLegalAttacks } from '../shared/game.js';
import {
  applyUpgradeRetroactive,
  emptyUpgrades,
  getAttackRange,
  getEffectiveUnitStats,
  getHillRangeBonus,
  getIncomingDamageReduction,
  getWorkerYield,
} from '../shared/upgrades.js';

function assert(label, ok) {
  console.log(`${label}: ${ok ? 'ok' : 'FAIL'}`);
  if (!ok) process.exitCode = 1;
}

function musketeerState(upgrades) {
  const state = createInitialState(42);
  state.players.p1.upgrades = { ...emptyUpgrades(), ...upgrades };
  const unit = {
    id: 'u_test',
    type: UNIT_TYPES.MUSKETEER,
    owner: 'p1',
    x: 5,
    y: 5,
    hp: 8,
    maxHp: 8,
    defending: false,
  };
  state.units = [unit];
  return { state, unit };
}

// sharp_steel: +1 attack
{
  const { state, unit } = musketeerState({ [UPGRADE_TYPES.SHARP_STEEL]: true });
  const stats = getEffectiveUnitStats(state, unit);
  assert('sharp steel musketeer attack', stats.attack === 5);
}

// hardened_armor: -1 damage after defend mult
{
  const { state, unit } = musketeerState({ [UPGRADE_TYPES.HARDENED_ARMOR]: true });
  unit.defending = true;
  let damage = 4;
  damage = Math.max(1, Math.round(damage * DEFEND_DAMAGE_TAKEN_MULT));
  damage = Math.max(1, damage - getIncomingDamageReduction(state, unit));
  assert('hardened armor defending musketeer takes 1', damage === 1);
}

// mining_picks: +1 gold per worker
{
  const state = createInitialState(7);
  state.players.p1.upgrades[UPGRADE_TYPES.MINING_PICKS] = true;
  const yieldPer = getWorkerYield(state, 'p1', BUILDING_TYPES.GOLD_MINE);
  assert('mining picks yield gold 5', yieldPer?.gold === 5);
}

// Закалённые копья: retroactive +1 HP pikemen
{
  const state = createInitialState(11);
  const pikeman = {
    id: 'u_pik',
    type: UNIT_TYPES.PIKEMAN,
    owner: 'p1',
    x: 3,
    y: 3,
    hp: 11,
    maxHp: 11,
  };
  state.units = [pikeman];
  applyUpgradeRetroactive(state, 'p1', UPGRADE_TYPES.SMITHY);
  assert('tempered pikes retroactive hp', pikeman.hp === 12 && pikeman.maxHp === 12);
}

// purchase via applyAction
{
  let state = createInitialState(15);
  state.turn = 5;
  state.currentPlayer = 'p1';
  state.peaceTurnsUsed = { p1: 3, p2: 3 };
  const smithy = {
    id: 'b_smith',
    type: BUILDING_TYPES.SMITHY,
    owner: 'p1',
    x: 4,
    y: 4,
    hp: 18,
    acted: false,
  };
  state.buildings.push(smithy);
  state.players.p1.resources = { gold: 200, food: 100, wood: 100 };

  const result = applyAction(state, 'p1', {
    type: 'upgrade',
    buildingId: smithy.id,
    upgradeType: UPGRADE_TYPES.LUMBER_AXES,
  });
  assert('lumber axes purchase ok', result.ok);
  state = result.state;
  assert('lumber axes owned', state.players.p1.upgrades[UPGRADE_TYPES.LUMBER_AXES] === true);
  const lumberYield = getWorkerYield(state, 'p1', BUILDING_TYPES.LUMBER_MILL);
  assert('lumber axes yield wood 3', lumberYield?.wood === 3);
}

// hill range bonus: musketeer +1, cannon +2
{
  const state = createInitialState(33);
  state.players.p1.nationId = 'poland';
  state.turn = 10;
  state.peaceTurnsUsed = { p1: 10, p2: 10 };
  state.currentPlayer = 'p1';

  const hillX = 12;
  const hillY = 12;
  state.map.tiles[hillY][hillX].terrain = TERRAIN.HILL;

  const musketeer = {
    id: 'u_musk_hill',
    type: UNIT_TYPES.MUSKETEER,
    owner: 'p1',
    x: hillX,
    y: hillY,
    hp: 8,
    maxHp: 8,
    acted: false,
    defending: false,
  };
  const cannon = {
    id: 'u_cannon_hill',
    type: UNIT_TYPES.CANNON,
    owner: 'p1',
    x: hillX + 1,
    y: hillY,
    hp: 6,
    maxHp: 6,
    acted: false,
    defending: false,
  };
  const enemyNearMusk = {
    id: 'u_enemy_musk',
    type: UNIT_TYPES.PIKEMAN,
    owner: 'p2',
    x: hillX + 4,
    y: hillY,
    hp: 11,
    maxHp: 11,
  };
  const enemyNearCannon = {
    id: 'u_enemy_cannon',
    type: UNIT_TYPES.PIKEMAN,
    owner: 'p2',
    x: hillX + 1 + 6,
    y: hillY,
    hp: 11,
    maxHp: 11,
  };
  state.units = [musketeer, cannon, enemyNearMusk, enemyNearCannon];

  assert('hill musketeer range bonus +1', getHillRangeBonus(state, musketeer) === 1);
  assert('hill cannon range bonus +2', getHillRangeBonus(state, cannon) === 2);
  assert('hill musketeer attack range 4', getAttackRange(state, musketeer) === 4);
  assert('hill cannon attack range 6', getAttackRange(state, cannon) === 6);
  assert(
    'hill musketeer hits at extended range',
    getLegalAttacks(state, musketeer.id).some((a) => a.targetId === enemyNearMusk.id),
  );
  assert(
    'hill cannon hits at extended range',
    getLegalAttacks(state, cannon.id).some((a) => a.targetId === enemyNearCannon.id),
  );

  musketeer.x = 8;
  musketeer.y = 8;
  state.map.tiles[8][8].terrain = TERRAIN.PLAINS;
  assert('flat musketeer no hill bonus', getHillRangeBonus(state, musketeer) === 0);
  assert(
    'flat musketeer misses at hill-only range',
    !getLegalAttacks(state, musketeer.id).some((a) => a.targetId === enemyNearMusk.id),
  );
}

if (process.exitCode) {
  console.error('\nSome upgrade tests failed.');
  process.exit(1);
}
console.log('\nAll upgrade tests passed.');
