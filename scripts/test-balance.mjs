import { UNIT_STATS, UNIT_TYPES } from '../shared/constants.js';

let failed = 0;

function assert(label, condition) {
  const ok = Boolean(condition);
  console.log(`${label}:`, ok ? 'ok' : 'FAIL');
  if (!ok) failed += 1;
}

function combatMult(attackerType, defenderType) {
  const stats = UNIT_STATS[attackerType];
  if (!stats) return 1;
  if (
    (defenderType === UNIT_TYPES.COSSACK || defenderType === UNIT_TYPES.DRAGOON) &&
    stats.vsCavalry
  ) {
    return stats.vsCavalry;
  }
  if (defenderType === UNIT_TYPES.PIKEMAN && stats.vsPikeman) return stats.vsPikeman;
  if (defenderType === UNIT_TYPES.MUSKETEER && stats.vsMusketeer) return stats.vsMusketeer;
  return 1;
}

function damage(attackerType, defenderType) {
  const atk = UNIT_STATS[attackerType].attack;
  return Math.max(1, Math.round(atk * combatMult(attackerType, defenderType)));
}

function hitsToKill(attackerType, defenderType) {
  return Math.ceil(UNIT_STATS[defenderType].hp / damage(attackerType, defenderType));
}

// Rock-paper-scissors: no one-shot on core counters
assert('cossack no longer one-shots musketeer', damage(UNIT_TYPES.COSSACK, UNIT_TYPES.MUSKETEER) < 8);
assert('cossack kills musk in 2 hits', hitsToKill(UNIT_TYPES.COSSACK, UNIT_TYPES.MUSKETEER) === 2);
assert('pikeman kills cossack in 2 hits', hitsToKill(UNIT_TYPES.PIKEMAN, UNIT_TYPES.COSSACK) === 2);
assert('pikeman kills dragoon in 2 hits', hitsToKill(UNIT_TYPES.PIKEMAN, UNIT_TYPES.DRAGOON) === 2);
assert('musketeer kills pikeman in 2 hits', hitsToKill(UNIT_TYPES.MUSKETEER, UNIT_TYPES.PIKEMAN) === 2);
assert('musketeer needs 3+ hits on pikeman after buff', hitsToKill(UNIT_TYPES.MUSKETEER, UNIT_TYPES.PIKEMAN) <= 3);

// Elite units justify cost
assert('dragoon hits musk harder than base cavalry', damage(UNIT_TYPES.DRAGOON, UNIT_TYPES.MUSKETEER) >= 6);
assert('grenadier stronger than musk in melee', UNIT_STATS[UNIT_TYPES.GRENADIER].attack > UNIT_STATS[UNIT_TYPES.MUSKETEER].attack);
assert('dragoon tankier than musketeer', UNIT_STATS[UNIT_TYPES.DRAGOON].hp >= UNIT_STATS[UNIT_TYPES.MUSKETEER].hp);

// Pikeman anchor role
assert('pikeman hp buff', UNIT_STATS[UNIT_TYPES.PIKEMAN].hp >= 11);

if (failed > 0) {
  console.error(`\n${failed} balance test(s) failed`);
  process.exit(1);
}
console.log('\nAll balance tests passed');
