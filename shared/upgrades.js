import {
  BUILDING_TYPES,
  UNIT_STATS,
  UNIT_TYPES,
  UPGRADE_COSTS,
  UPGRADE_TYPES,
  WORKER_YIELD,
  isCombatUnit,
  TERRAIN,
} from './constants.js';
import { tileAt } from './map.js';
import {
  getNationWorkerYieldBonus,
  nationCossackMoveBonus,
  nationHillRangeOnHill,
  nationMusketeerHpBonus,
  nationUsesCustomHillRules,
  normalizeNationId,
} from './nations.js';

const RANGED_UNIT_TYPES = new Set([
  UNIT_TYPES.MUSKETEER,
  UNIT_TYPES.CANNON,
  UNIT_TYPES.DRAGOON,
  UNIT_TYPES.GRENADIER,
]);
const INFANTRY_TYPES = new Set([
  UNIT_TYPES.MUSKETEER,
  UNIT_TYPES.PIKEMAN,
  UNIT_TYPES.GRENADIER,
]);

const CAVALRY_TYPES = new Set([
  UNIT_TYPES.COSSACK,
  UNIT_TYPES.DRAGOON,
]);

export function emptyUpgrades() {
  return Object.fromEntries(Object.keys(UPGRADE_COSTS).map((type) => [type, false]));
}

export function getEffectiveUnitStats(state, unit) {
  const base = { ...UNIT_STATS[unit.type] };
  const upgrades = state.players[unit.owner]?.upgrades || {};
  const nationId = state.players[unit.owner]?.nationId;

  if (unit.type === UNIT_TYPES.MUSKETEER && upgrades[UPGRADE_TYPES.IMPROVED_POWDER]) {
    base.range += 1;
  }
  if (unit.type === UNIT_TYPES.MUSKETEER) {
    base.hp += nationMusketeerHpBonus(nationId);
  }
  if (unit.type === UNIT_TYPES.PIKEMAN && upgrades[UPGRADE_TYPES.SMITHY]) {
    base.hp += 1;
  }
  if (unit.type === UNIT_TYPES.COSSACK) {
    base.move += nationCossackMoveBonus(nationId);
  }
  if (INFANTRY_TYPES.has(unit.type) && upgrades[UPGRADE_TYPES.SHARP_STEEL]) {
    base.attack += 1;
  }
  if (CAVALRY_TYPES.has(unit.type) && upgrades[UPGRADE_TYPES.CAVALRY_BLADES]) {
    base.attack += 1;
  }

  return base;
}

/** Бонус дальности с холма: стрелковые +1, пушка +2 (модификаторы стран). */
export function getHillRangeBonus(state, unit) {
  if (!state?.map || !RANGED_UNIT_TYPES.has(unit.type)) return 0;
  const tile = tileAt(state.map, unit.x, unit.y);
  if (tile?.terrain !== TERRAIN.HILL) return 0;
  const nationId = state.players[unit.owner]?.nationId;
  if (nationUsesCustomHillRules(nationId)) {
    return nationHillRangeOnHill(nationId, unit.type);
  }
  return unit.type === UNIT_TYPES.CANNON ? 2 : 1;
}

export function getAttackRange(state, unit) {
  const stats = getEffectiveUnitStats(state, unit);
  return (stats.range || 0) + getHillRangeBonus(state, unit);
}

export function getIncomingDamageReduction(state, unit) {
  if (!isCombatUnit(unit.type)) return 0;
  const upgrades = state.players[unit.owner]?.upgrades || {};
  if (upgrades[UPGRADE_TYPES.HARDENED_ARMOR]) return 1;
  return 0;
}

export function getWorkerYield(state, playerId, buildingType) {
  const base = WORKER_YIELD[buildingType];
  if (!base) return null;

  const upgrades = state.players[playerId]?.upgrades || {};
  const nationId = state.players[playerId]?.nationId;
  const yieldPer = { ...base };

  if (buildingType === BUILDING_TYPES.GOLD_MINE && upgrades[UPGRADE_TYPES.MINING_PICKS]) {
    yieldPer.gold = (yieldPer.gold || 0) + 1;
  }
  if (buildingType === BUILDING_TYPES.LUMBER_MILL && upgrades[UPGRADE_TYPES.LUMBER_AXES]) {
    yieldPer.wood = (yieldPer.wood || 0) + 1;
  }
  if (buildingType === BUILDING_TYPES.FARM && upgrades[UPGRADE_TYPES.FARM_TOOLS]) {
    yieldPer.food = (yieldPer.food || 0) + 1;
  }

  const nationBonus = getNationWorkerYieldBonus(nationId, buildingType);
  if (nationBonus?.food) yieldPer.food = (yieldPer.food || 0) + nationBonus.food;
  if (nationBonus?.wood) yieldPer.wood = (yieldPer.wood || 0) + nationBonus.wood;
  if (nationBonus?.gold) yieldPer.gold = (yieldPer.gold || 0) + nationBonus.gold;

  return yieldPer;
}

export function applyUpgradeRetroactive(state, playerId, upgradeType) {
  if (upgradeType !== UPGRADE_TYPES.SMITHY) return;

  for (const unit of state.units) {
    if (unit.owner === playerId && unit.type === UNIT_TYPES.PIKEMAN && unit.hp > 0) {
      unit.maxHp += 1;
      unit.hp += 1;
    }
  }
}

export function getSpawnUnitHp(type, owner, upgrades = {}, nationId = null) {
  const fakeState = { players: { [owner]: { upgrades, nationId } } };
  return getEffectiveUnitStats(fakeState, { type, owner }).hp;
}
