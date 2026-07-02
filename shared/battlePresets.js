import { BUILDING_STATS, BUILDING_TYPES, UNIT_STATS, UNIT_TYPES } from './constants.js';
import { buildingAt } from './buildings.js';
import { isPassable } from './map.js';

export const BATTLE_ARMY_MODES = {
  MIRROR: 'mirror',
  ASYMMETRIC: 'asymmetric',
  RANDOM: 'random',
};

export const BATTLE_ARMY_MODE_LIST = [
  { id: BATTLE_ARMY_MODES.MIRROR, label: 'Зеркальные (одинаковые)' },
  { id: BATTLE_ARMY_MODES.ASYMMETRIC, label: 'Разные, но равные' },
  { id: BATTLE_ARMY_MODES.RANDOM, label: 'Случайный выбор' },
];

/**
 * Mirror preset (~89 HP / ~40 atk combat units + 2 towers 24 HP / 6 atk):
 * 4 musketeer, 3 pikeman, 2 cossack, 1 cannon.
 */
const MIRROR_FORMATION = {
  units: [
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: -2 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: -1 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: 0 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: 1 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: -2 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: -1 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: 1 },
    { type: UNIT_TYPES.COSSACK, dx: 2, dy: -1 },
    { type: UNIT_TYPES.COSSACK, dx: 2, dy: 1 },
    { type: UNIT_TYPES.CANNON, dx: 3, dy: 0 },
  ],
  towers: [
    { dx: -1, dy: -3 },
    { dx: -1, dy: 3 },
  ],
};

/**
 * Asymmetric presets (~90–91 HP / ~39–40 atk each + 2 towers):
 * p1 infantry: 5 musk, 4 pike, 1 cannon.
 * p2 mixed: 3 musk, 2 pike, 3 cossack, 2 dragoon.
 */
const ASYMMETRIC_P1 = {
  units: [
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: -3 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: -2 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: -1 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: 0 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: 1 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: -2 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: -1 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: 0 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: 1 },
    { type: UNIT_TYPES.CANNON, dx: 2, dy: 0 },
  ],
  towers: [
    { dx: -1, dy: -3 },
    { dx: -1, dy: 3 },
  ],
};

const ASYMMETRIC_P2 = {
  units: [
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: -2 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: 0 },
    { type: UNIT_TYPES.MUSKETEER, dx: 1, dy: 2 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: -1 },
    { type: UNIT_TYPES.PIKEMAN, dx: 0, dy: 1 },
    { type: UNIT_TYPES.COSSACK, dx: 2, dy: -2 },
    { type: UNIT_TYPES.COSSACK, dx: 2, dy: -1 },
    { type: UNIT_TYPES.COSSACK, dx: 2, dy: 1 },
    { type: UNIT_TYPES.DRAGOON, dx: 3, dy: -1 },
    { type: UNIT_TYPES.DRAGOON, dx: 3, dy: 1 },
  ],
  towers: [
    { dx: -1, dy: -3 },
    { dx: -1, dy: 3 },
  ],
};

export function resolveBattleArmyMode(settings, seed = 42) {
  const mode = settings?.battleArmy;
  if (mode === BATTLE_ARMY_MODES.MIRROR || mode === BATTLE_ARMY_MODES.ASYMMETRIC) {
    return mode;
  }
  return seed % 2 === 0 ? BATTLE_ARMY_MODES.MIRROR : BATTLE_ARMY_MODES.ASYMMETRIC;
}

export function battleArmyModeLabel(mode) {
  const found = BATTLE_ARMY_MODE_LIST.find((m) => m.id === mode);
  return found?.label || mode;
}

export function estimateFormationPower(formation) {
  let hp = 0;
  let atk = 0;
  for (const u of formation.units) {
    const stats = UNIT_STATS[u.type];
    hp += stats.hp;
    atk += stats.attack;
  }
  const towerStats = BUILDING_STATS[BUILDING_TYPES.WATCHTOWER];
  for (const _tower of formation.towers || []) {
    hp += towerStats.hp;
    atk += towerStats.attack || 0;
  }
  return { hp, atk };
}

export function battleArmyAnchor(map, playerId) {
  const y = Math.floor(map.height / 2);
  if (playerId === 'p1') {
    return { x: Math.floor(map.width * 0.32), y };
  }
  return { x: Math.floor(map.width * 0.68), y };
}

function resolveOffset(dx, dy, playerId) {
  if (playerId === 'p1') return { dx, dy };
  return { dx: -dx, dy };
}

function cellFree(map, buildings, units, x, y) {
  if (!isPassable(map, x, y, buildings)) return false;
  if (buildingAt(buildings, x, y)) return false;
  if (units.some((u) => u.hp > 0 && u.x === x && u.y === y)) return false;
  return true;
}

function findFreeCell(map, buildings, units, x, y) {
  if (cellFree(map, buildings, units, x, y)) return { x, y };
  for (let radius = 1; radius <= 4; radius += 1) {
    for (let dy = -radius; dy <= radius; dy += 1) {
      for (let dx = -radius; dx <= radius; dx += 1) {
        if (Math.abs(dx) !== radius && Math.abs(dy) !== radius) continue;
        const cx = x + dx;
        const cy = y + dy;
        if (cellFree(map, buildings, units, cx, cy)) return { x: cx, y: cy };
      }
    }
  }
  return null;
}

function applyBattleFormation(state, playerId, formation, spawnUnit, uid) {
  const anchor = battleArmyAnchor(state.map, playerId);
  const towerStats = BUILDING_STATS[BUILDING_TYPES.WATCHTOWER];

  for (const tower of formation.towers || []) {
    const { dx, dy } = resolveOffset(tower.dx, tower.dy, playerId);
    const cell = findFreeCell(
      state.map,
      state.buildings,
      state.units,
      anchor.x + dx,
      anchor.y + dy,
    );
    if (!cell) continue;
    state.buildings.push({
      id: uid('b'),
      type: BUILDING_TYPES.WATCHTOWER,
      owner: playerId,
      x: cell.x,
      y: cell.y,
      hp: towerStats.hp,
      acted: false,
    });
  }

  for (const entry of formation.units) {
    const { dx, dy } = resolveOffset(entry.dx, entry.dy, playerId);
    const cell = findFreeCell(
      state.map,
      state.buildings,
      state.units,
      anchor.x + dx,
      anchor.y + dy,
    );
    if (!cell) continue;
    state.units.push(
      spawnUnit(entry.type, playerId, cell.x, cell.y, state.players[playerId].upgrades),
    );
  }
}

export function setupBattleArmies(state, battleArmySetting, seed, spawnUnit, uid) {
  const mode = resolveBattleArmyMode({ battleArmy: battleArmySetting }, seed);
  if (mode === BATTLE_ARMY_MODES.MIRROR) {
    applyBattleFormation(state, 'p1', MIRROR_FORMATION, spawnUnit, uid);
    applyBattleFormation(state, 'p2', MIRROR_FORMATION, spawnUnit, uid);
  } else {
    applyBattleFormation(state, 'p1', ASYMMETRIC_P1, spawnUnit, uid);
    applyBattleFormation(state, 'p2', ASYMMETRIC_P2, spawnUnit, uid);
  }
  return mode;
}
