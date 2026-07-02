import {
  BUILD_COSTS,
  BUILDING_STATS,
  BUILDING_TYPES,
  FARM_FIELD_COST,
  RECRUIT_COSTS,
  REPAIR_COST,
  UNIT_STATS,
  UNIT_TYPES,
  UPGRADE_COSTS,
  UPGRADE_TYPES,
  UPGRADES_BY_BUILDING,
} from './constants.js';
import {
  applyAction,
  getLegalAttacks,
  getLegalMoves,
  getLegalRepairs,
  getLegalUpgrades,
  getLegalWorkerAssigns,
  getRecruitCost,
  getAttackRange,
} from './game.js';
import { isActivePlayer } from './peace.js';
import {
  buildAnchorsNearPeasant,
  buildingAt,
  canPlaceFootprint,
  countGoldMines,
  goldMineAt,
  isNearPeasantForBuild,
  isPeasantAssigned,
  isWorkerBuilding,
  minDistanceToBuilding,
  workerCount,
  workerCapacity,
} from './buildings.js';
import { hasGoldDeposit, manhattan } from './map.js';
import { findPlayerTown, getLegalRallyTargets } from './rally.js';
import { getLegalFarmExpansions } from './workers.js';

const AI_PLAYER = 'p2';

const RECRUIT_BY_BUILDING = {
  [BUILDING_TYPES.TOWN_CENTER]: [UNIT_TYPES.PEASANT],
  [BUILDING_TYPES.BARRACKS]: [UNIT_TYPES.MUSKETEER, UNIT_TYPES.PIKEMAN],
  [BUILDING_TYPES.STABLE]: [UNIT_TYPES.COSSACK],
  [BUILDING_TYPES.ARTILLERY_YARD]: [UNIT_TYPES.CANNON],
};

const BUILD_PRIORITY = [
  BUILDING_TYPES.GOLD_MINE,
  BUILDING_TYPES.FARM,
  BUILDING_TYPES.LUMBER_MILL,
  BUILDING_TYPES.BRIDGE,
  BUILDING_TYPES.SMITHY,
  BUILDING_TYPES.BARRACKS,
  BUILDING_TYPES.STABLE,
  BUILDING_TYPES.ARTILLERY_YARD,
];

function enemyId(playerId) {
  return playerId === 'p1' ? 'p2' : 'p1';
}

function canAfford(resources, cost) {
  return (
    resources.gold >= (cost.gold || 0) &&
    resources.food >= (cost.food || 0) &&
    resources.wood >= (cost.wood || 0)
  );
}

function armySize(state, playerId) {
  return state.units.filter((u) => u.owner === playerId && u.hp > 0).length;
}

export function getAiPhase(state, playerId = AI_PLAYER) {
  const turn = state.turn;
  const army = armySize(state, playerId);
  const resources = state.players[playerId].resources;

  if (turn <= 5 || army < 6 || resources.gold < 80) return 'early';
  if (turn <= 12 && army < 10) return 'mid';
  return 'late';
}

function enemyTown(state, playerId) {
  return state.buildings.find(
    (b) =>
      b.owner === enemyId(playerId) &&
      b.type === BUILDING_TYPES.TOWN_CENTER &&
      b.hp > 0,
  );
}

function unbuiltDeposits(state) {
  return (state.map.goldDeposits || []).filter(
    (d) => !goldMineAt(state.buildings, d.x, d.y),
  );
}

function recruitOptions(state, playerId) {
  const upgrades = state.players[playerId].upgrades;
  const options = [];
  for (const building of state.buildings) {
    if (building.owner !== playerId || building.hp <= 0) continue;

    let types = RECRUIT_BY_BUILDING[building.type];
    if (!types) continue;

    const townPeasantOnly =
      building.type === BUILDING_TYPES.TOWN_CENTER;
    if (building.acted && !townPeasantOnly) continue;

    if (building.type === BUILDING_TYPES.BARRACKS && upgrades[UPGRADE_TYPES.GRENADE_TECH]) {
      types = [...types, UNIT_TYPES.GRENADIER];
    }
    if (building.type === BUILDING_TYPES.STABLE && upgrades[UPGRADE_TYPES.STABLE_PLUS]) {
      types = [...types, UNIT_TYPES.DRAGOON];
    }

    for (const unitType of types) {
      options.push({
        type: 'recruit',
        buildingId: building.id,
        unitType,
      });
    }
  }
  return options;
}

function rallyOptions(state, playerId) {
  const town = findPlayerTown(state.buildings, playerId);
  if (!town) return [];

  const options = [];
  const targets = getLegalRallyTargets(state, playerId);

  for (const target of targets) {
    const building = state.buildings.find((b) => b.id === target.buildingId);
    if (building && isWorkerBuilding(building.type)) {
      options.push({
        type: 'set_rally',
        buildingId: town.id,
        x: target.x,
        y: target.y,
      });
    }
  }

  if (!town.rally) {
    const mine = state.buildings.find(
      (b) =>
        b.owner === playerId &&
        b.type === BUILDING_TYPES.GOLD_MINE &&
        b.hp > 0,
    );
    if (mine) {
      options.push({
        type: 'set_rally',
        buildingId: town.id,
        x: mine.x,
        y: mine.y,
      });
    }
  }

  return options;
}

function upgradeOptions(state, playerId) {
  const options = [];
  for (const building of state.buildings) {
    if (building.owner !== playerId || !UPGRADES_BY_BUILDING[building.type]) continue;
    if (building.hp <= 0 || building.acted) continue;
    for (const up of getLegalUpgrades(state, building.id, playerId)) {
      options.push({
        type: 'upgrade',
        buildingId: building.id,
        upgradeType: up.upgradeType,
      });
    }
  }
  return options;
}

function buildOptions(state, playerId) {
  const options = [];
  for (const peasant of state.units) {
    if (peasant.owner !== playerId || peasant.type !== UNIT_TYPES.PEASANT) continue;
    if (peasant.moved || peasant.hp <= 0 || isPeasantAssigned(state, peasant.id)) continue;

    for (const buildingType of BUILD_PRIORITY) {
      for (const n of buildAnchorsNearPeasant(peasant.x, peasant.y, buildingType)) {
        if (buildingType === BUILDING_TYPES.GOLD_MINE) {
          if (!hasGoldDeposit(state.map, n.x, n.y)) continue;
        }
        if (!canPlaceFootprint(state.map, state.buildings, state.units, n.x, n.y, buildingType)) {
          continue;
        }
        if (!isNearPeasantForBuild(peasant.x, peasant.y, { type: buildingType, x: n.x, y: n.y })) {
          continue;
        }
        options.push({
          type: 'build',
          peasantId: peasant.id,
          buildingType,
          x: n.x,
          y: n.y,
        });
      }
    }
  }
  return options;
}

function farmExpandOptions(state, playerId) {
  const options = [];
  const resources = state.players[playerId].resources;
  if (!canAfford(resources, FARM_FIELD_COST)) return options;

  for (const farm of state.buildings) {
    if (farm.owner !== playerId || farm.type !== BUILDING_TYPES.FARM || farm.hp <= 0) continue;
    const expansions = getLegalFarmExpansions(state, farm.id, playerId);
    if (!expansions.length) continue;
    const cell = expansions[0];
    options.push({
      type: 'expand_farm',
      farmId: farm.id,
      x: cell.x,
      y: cell.y,
    });
  }
  return options;
}

function workerAssignOptions(state, playerId) {
  const options = [];
  for (const peasant of state.units) {
    if (peasant.owner !== playerId || peasant.type !== UNIT_TYPES.PEASANT) continue;
    for (const assign of getLegalWorkerAssigns(state, peasant.id)) {
      options.push({
        type: 'assign_worker',
        peasantId: peasant.id,
        buildingId: assign.buildingId,
      });
    }
  }
  return options;
}

function repairOptions(state, playerId) {
  const options = [];
  for (const peasant of state.units) {
    if (peasant.owner !== playerId || peasant.type !== UNIT_TYPES.PEASANT) continue;
    for (const repair of getLegalRepairs(state, peasant.id)) {
      options.push({
        type: 'repair',
        peasantId: peasant.id,
        buildingId: repair.buildingId,
      });
    }
  }
  return options;
}

function phaseMultiplier(phase, category) {
  const table = {
    early: { attack: 0.4, move: 0.7, recruit: 0.6, build: 1.3, repair: 1.4, upgrade: 0.3, peasant: 1.5, assign: 1.6 },
    mid: { attack: 0.9, move: 1.0, recruit: 1.2, build: 0.9, repair: 1.0, upgrade: 1.3, peasant: 0.8, assign: 1.1 },
    late: { attack: 1.5, move: 1.2, recruit: 0.8, build: 0.5, repair: 0.7, upgrade: 0.5, peasant: 0.3, assign: 0.6 },
  };
  return table[phase]?.[category] ?? 1;
}

function scoreAttack(state, playerId, unit, target, targetKind, phase) {
  let score = 100 * phaseMultiplier(phase, 'attack');
  if (targetKind === 'building') {
    if (target.type === BUILDING_TYPES.TOWN_CENTER) score += phase === 'late' ? 1200 : 400;
    else if (target.type === BUILDING_TYPES.GOLD_MINE) score += 180;
    else if (target.type === BUILDING_TYPES.BARRACKS) score += 200;
    else score += 120;
    score += Math.max(0, 30 - target.hp) * 3;
  } else {
    const maxHp = target.maxHp || UNIT_STATS[target.type].hp;
    score += 180 + (maxHp - target.hp) * 8;
    if (target.type === UNIT_TYPES.CANNON) score += 80;
    if (target.type === UNIT_TYPES.MUSKETEER) score += 40;
  }

  if (unit.type === UNIT_TYPES.COSSACK && targetKind === 'unit' && target.type === UNIT_TYPES.MUSKETEER) {
    score += 60;
  }
  if (unit.type === UNIT_TYPES.PIKEMAN && targetKind === 'unit' && target.type === UNIT_TYPES.COSSACK) {
    score += 60;
  }
  if (unit.type === UNIT_TYPES.DRAGOON && targetKind === 'unit' && target.type === UNIT_TYPES.MUSKETEER) {
    score += 50;
  }

  const town = enemyTown(state, playerId);
  if (town) {
    score += Math.max(0, 12 - manhattan(target, town)) * (phase === 'late' ? 12 : 5);
  }
  return score;
}

function scoreMove(state, playerId, unit, move, phase) {
  const town = enemyTown(state, playerId);
  if (!town) return 10 * phaseMultiplier(phase, 'move');

  const before = manhattan(unit, town);
  const after = manhattan(move, town);
  let score = (40 + (before - after) * 25) * phaseMultiplier(phase, 'move');

  for (const foe of state.units) {
    if (foe.owner === playerId || foe.hp <= 0) continue;
    const range = getAttackRange(state, { ...unit, x: move.x, y: move.y });
    if (manhattan(move, foe) <= range) score += 70;
  }

  for (const foe of state.buildings) {
    if (foe.owner === playerId || foe.hp <= 0) continue;
    const range = getAttackRange(state, { ...unit, x: move.x, y: move.y });
    if (minDistanceToBuilding(move.x, move.y, foe) <= range) {
      score += foe.type === BUILDING_TYPES.TOWN_CENTER ? 120 : 50;
    }
  }

  if (unit.type === UNIT_TYPES.PEASANT) {
    score -= 15;
    const deposits = unbuiltDeposits(state);
    const nearest = deposits.reduce((best, d) => {
      const dist = manhattan(unit, d);
      return dist < best.dist ? { deposit: d, dist } : best;
    }, { deposit: null, dist: Infinity });
    if (nearest.deposit && nearest.dist <= UNIT_STATS[unit.type].move + 3) {
      const distAfter = manhattan(move, nearest.deposit);
      score += (50 + (nearest.dist - distAfter) * 30) * phaseMultiplier(phase, 'peasant');
    }
    const enemyMine = state.buildings.find(
      (b) =>
        b.owner === enemyId(playerId) &&
        b.type === BUILDING_TYPES.GOLD_MINE &&
        b.hp > 0 &&
        manhattan(unit, b) <= UNIT_STATS[unit.type].move + 3,
    );
    if (enemyMine && phase !== 'early') {
      score += 30;
    }
  }
  return score;
}

function scoreRecruit(state, playerId, action, phase) {
  const resources = state.players[playerId].resources;
  const cost = getRecruitCost(state, playerId, action.unitType);
  if (!canAfford(resources, cost)) return -1;

  const scores = {
    [UNIT_TYPES.MUSKETEER]: 90,
    [UNIT_TYPES.PIKEMAN]: 85,
    [UNIT_TYPES.COSSACK]: 95,
    [UNIT_TYPES.CANNON]: 70,
    [UNIT_TYPES.PEASANT]: 35,
    [UNIT_TYPES.DRAGOON]: 88,
    [UNIT_TYPES.GRENADIER]: 82,
  };
  let score = (scores[action.unitType] || 50) * phaseMultiplier(phase, 'recruit');

  const army = armySize(state, playerId);
  if (army < 5) score += 30;
  if (action.unitType === UNIT_TYPES.PEASANT && phase === 'early') score += 40;
  const recruitBuilding = state.buildings.find((b) => b.id === action.buildingId);
  if (
    action.unitType === UNIT_TYPES.PEASANT &&
    recruitBuilding?.type === BUILDING_TYPES.TOWN_CENTER
  ) {
    score += 20;
    if (findPlayerTown(state.buildings, playerId)?.rally) score += 25;
  }
  if (phase === 'late' && action.unitType === UNIT_TYPES.PEASANT) score -= 30;
  return score;
}

function scoreSetRally(state, playerId, action, phase) {
  const target = buildingAt(state.buildings, action.x, action.y);
  if (!target || !isWorkerBuilding(target.type)) return -1;

  let score = 80 * phaseMultiplier(phase, 'assign');
  if (target.type === BUILDING_TYPES.GOLD_MINE) score += 60;
  if (target.type === BUILDING_TYPES.FARM) score += 35;
  if (target.type === BUILDING_TYPES.LUMBER_MILL) score += 30;
  if (workerCount(target) < Math.ceil(workerCapacity(state, target) / 2)) score += 40;
  return score;
}

function scoreBuild(state, playerId, action, phase) {
  const resources = state.players[playerId].resources;
  const cost = BUILD_COSTS[action.buildingType];
  if (!canAfford(resources, cost)) return -1;

  const scores = {
    [BUILDING_TYPES.GOLD_MINE]: 95,
    [BUILDING_TYPES.FARM]: 75,
    [BUILDING_TYPES.LUMBER_MILL]: 70,
    [BUILDING_TYPES.BRIDGE]: 65,
    [BUILDING_TYPES.BARRACKS]: 55,
    [BUILDING_TYPES.STABLE]: 50,
    [BUILDING_TYPES.ARTILLERY_YARD]: 45,
  };
  let score = (scores[action.buildingType] || 40) * phaseMultiplier(phase, 'build');

  const farms = state.buildings.filter(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.FARM && b.hp > 0,
  ).length;
  if (action.buildingType === BUILDING_TYPES.FARM && farms < 2) score += 40;

  const lumberMills = state.buildings.filter(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.LUMBER_MILL && b.hp > 0,
  ).length;
  const wood = resources.wood;
  if (action.buildingType === BUILDING_TYPES.LUMBER_MILL) {
    if (wood < 60) score += 50;
    if (lumberMills < 2) score += 30;
  }

  const mines = countGoldMines(state.buildings, playerId);
  if (action.buildingType === BUILDING_TYPES.GOLD_MINE) {
    if (mines < 1) score += 80;
    else if (mines < 3) score += 40;
  }

  const town = enemyTown(state, playerId);
  if (town) {
    score -= manhattan({ x: action.x, y: action.y }, town) * 2;
  }
  return score;
}

function scoreRepair(state, playerId, action, phase) {
  const resources = state.players[playerId].resources;
  if (!canAfford(resources, REPAIR_COST)) return -1;

  const building = state.buildings.find((b) => b.id === action.buildingId);
  if (!building) return -1;

  const maxHp = BUILDING_STATS[building.type]?.hp || building.hp;
  const missing = maxHp - building.hp;
  let score = (60 + missing * 4) * phaseMultiplier(phase, 'repair');

  if (building.type === BUILDING_TYPES.TOWN_CENTER) score += 200;
  else if (building.type === BUILDING_TYPES.GOLD_MINE) score += 100;
  else if (building.type === BUILDING_TYPES.BARRACKS) score += 120;
  else if (building.type === BUILDING_TYPES.FARM) score += 40;
  else if (building.type === BUILDING_TYPES.LUMBER_MILL) score += 35;

  if (missing <= 5) score -= 20;
  return score;
}

function scoreAssignWorker(state, playerId, action, phase) {
  const building = state.buildings.find((b) => b.id === action.buildingId);
  if (!building || !isWorkerBuilding(building.type)) return -1;

  const workers = workerCount(building);
  const capacity = workerCapacity(state, building);
  if (workers >= capacity) return -1;

  let score = (70 + (capacity - workers) * 15) * phaseMultiplier(phase, 'assign');

  if (building.type === BUILDING_TYPES.GOLD_MINE) {
    score += workers === 0 ? 120 : 40;
  } else if (building.type === BUILDING_TYPES.FARM) {
    const food = state.players[playerId].resources.food;
    score += food < 50 ? 50 : 20;
    if (workers === 0) score += 30;
  } else if (building.type === BUILDING_TYPES.LUMBER_MILL) {
    const wood = state.players[playerId].resources.wood;
    score += wood < 60 ? 45 : 15;
    if (workers === 0) score += 25;
  }

  if (phase === 'early') score += 20;
  return score;
}

function scoreUpgrade(state, playerId, action, phase) {
  const building = state.buildings.find((b) => b.id === action.buildingId);
  if (!building) return -1;
  const cost = UPGRADE_COSTS[action.upgradeType];
  if (!canAfford(state.players[playerId].resources, cost)) return -1;

  const scores = {
    [UPGRADE_TYPES.IMPROVED_POWDER]: 75,
    [UPGRADE_TYPES.SMITHY]: 65,
    [UPGRADE_TYPES.STABLE_PLUS]: 85,
    [UPGRADE_TYPES.GRENADE_TECH]: 70,
    [UPGRADE_TYPES.SHARP_STEEL]: 72,
    [UPGRADE_TYPES.CAVALRY_BLADES]: 68,
    [UPGRADE_TYPES.HARDENED_ARMOR]: 70,
    [UPGRADE_TYPES.MINING_PICKS]: 88,
    [UPGRADE_TYPES.LUMBER_AXES]: 82,
    [UPGRADE_TYPES.FARM_TOOLS]: 85,
  };
  let score = scores[action.upgradeType] || 60;
  if (
    phase === 'early' &&
    (action.upgradeType === UPGRADE_TYPES.MINING_PICKS ||
      action.upgradeType === UPGRADE_TYPES.FARM_TOOLS ||
      action.upgradeType === UPGRADE_TYPES.LUMBER_AXES)
  ) {
    score += 15;
  }
  return score * phaseMultiplier(phase, 'upgrade');
}

export function pickAiAction(state, playerId = AI_PLAYER) {
  const phase = getAiPhase(state, playerId);
  const candidates = [];

  for (const unit of state.units) {
    if (unit.owner !== playerId || unit.hp <= 0) continue;

    for (const attack of getLegalAttacks(state, unit.id)) {
      const target =
        attack.kind === 'unit'
          ? state.units.find((u) => u.id === attack.targetId)
          : state.buildings.find((b) => b.id === attack.targetId);
      if (!target) continue;
      candidates.push({
        action: { type: 'attack', unitId: unit.id, targetId: attack.targetId },
        score: scoreAttack(state, playerId, unit, target, attack.kind, phase),
      });
    }

    for (const move of getLegalMoves(state, unit.id)) {
      candidates.push({
        action: { type: 'move', unitId: unit.id, x: move.x, y: move.y },
        score: scoreMove(state, playerId, unit, move, phase),
      });
    }
  }

  for (const action of recruitOptions(state, playerId)) {
    const score = scoreRecruit(state, playerId, action, phase);
    if (score >= 0) candidates.push({ action, score });
  }

  for (const action of buildOptions(state, playerId)) {
    const score = scoreBuild(state, playerId, action, phase);
    if (score >= 0) candidates.push({ action, score });
  }

  for (const action of farmExpandOptions(state, playerId)) {
    candidates.push({
      action,
      score: 95 * phaseMultiplier(phase, 'build'),
    });
  }

  for (const action of repairOptions(state, playerId)) {
    const score = scoreRepair(state, playerId, action, phase);
    if (score >= 0) candidates.push({ action, score });
  }

  for (const action of workerAssignOptions(state, playerId)) {
    const score = scoreAssignWorker(state, playerId, action, phase);
    if (score >= 0) candidates.push({ action, score });
  }

  for (const action of rallyOptions(state, playerId)) {
    const score = scoreSetRally(state, playerId, action, phase);
    if (score >= 0) candidates.push({ action, score });
  }

  for (const action of upgradeOptions(state, playerId)) {
    const score = scoreUpgrade(state, playerId, action, phase);
    if (score >= 0) candidates.push({ action, score });
  }

  if (candidates.length === 0) {
    return { type: 'end_turn' };
  }

  candidates.sort((a, b) => b.score - a.score);
  const top = candidates[0].score;
  const best = candidates.filter((c) => c.score >= top - 8);
  return best[Math.floor(Math.random() * best.length)].action;
}

export function runAiTurn(state, playerId = AI_PLAYER, maxActions = 40, options = {}) {
  const { onAction } = options;
  let current = state;
  let steps = 0;

  while (isActivePlayer(current, playerId) && !current.winner && steps < maxActions) {
    const action = pickAiAction(current, playerId);
    const result = applyAction(current, playerId, action);
    if (!result.ok) break;
    current = result.state;
    if (onAction) onAction(playerId, action, current);
    steps += 1;
    if (action.type === 'end_turn') break;
  }

  if (isActivePlayer(current, playerId) && !current.winner) {
    const end = applyAction(current, playerId, { type: 'end_turn' });
    if (end.ok) {
      current = end.state;
      if (onAction) onAction(playerId, { type: 'end_turn' }, current);
    }
  }

  return current;
}

export { AI_PLAYER };
