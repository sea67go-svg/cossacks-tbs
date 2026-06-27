import {
  BUILD_COSTS,
  BUILDING_STATS,
  BUILDING_TYPES,
  FARM_FIELD_COST,
  POPULATION_BASE,
  POPULATION_PER_TOWN,
  RECRUIT_COSTS,
  REPAIR_COST,
  REPAIR_HP_GAIN,
  STARTING_RESOURCES,
  TOWN_CENTER_VISION_BONUS,
  TURN_INCOME,
  UNIT_STATS,
  UNIT_TYPES,
  UPGRADE_COSTS,
  UPGRADE_INFO,
  UPGRADE_TYPES,
} from './constants.js';
import {
  buildingAt,
  buildingWorkers,
  canAssignPeasantToBuilding,
  canPeasantWalkOntoWorkerBuilding,
  canPlaceFootprint,
  enterWorkerBuilding,
  findPeasantAssignment,
  findSpawnTile,
  findWorkBuildingAtCell,
  footprintCells,
  isAdjacentToFootprint,
  isNearPeasantForBuild,
  isPeasantAssigned,
  isWorkerBuilding,
  minDistanceToBuilding,
  releaseWorkerFromBuilding,
  syncWorkerAssignments,
  workerCount,
  workerCapacity,
  workerYieldPerPeasant,
} from './buildings.js';
import { createMap, manhattan, reachableTiles, findPlayerBaseLayout, collectLayoutReservedCells, ensureGoldDeposits, footprintBufferKeys, placeStartingGoldDeposit, isBridgeTile } from './map.js';
import {
  applyRallyToNewPeasant,
  canCancelRallyMarch,
  getLegalRallyTargets,
  isValidRallyTarget,
  processRallyMoves,
  resolveRecruitSpawn,
  stepPeasantTowardRally,
} from './rally.js';
import {
  canPeasantReachWorkSite,
  countActiveWorkers,
  getLegalFarmExpansions,
  isUnitVisibleOnMap,
} from './workers.js';
import { SCENARIO_IDS, getScenario } from './scenarios.js';

let nextEntityId = 1;

function uid(prefix) {
  const id = `${prefix}_${nextEntityId}`;
  nextEntityId += 1;
  return id;
}

function cloneResources(resources) {
  return { ...resources };
}

function emptyUpgrades() {
  return {
    [UPGRADE_TYPES.IMPROVED_POWDER]: false,
    [UPGRADE_TYPES.SMITHY]: false,
    [UPGRADE_TYPES.STABLE_PLUS]: false,
    [UPGRADE_TYPES.GRENADE_TECH]: false,
  };
}

function canAfford(resources, cost) {
  return (
    resources.gold >= (cost.gold || 0) &&
    resources.food >= (cost.food || 0) &&
    resources.wood >= (cost.wood || 0)
  );
}

function spend(resources, cost) {
  resources.gold -= cost.gold || 0;
  resources.food -= cost.food || 0;
  resources.wood -= cost.wood || 0;
}

function entityAt(state, x, y) {
  const unit = state.units.find((u) => u.x === x && u.y === y && isUnitVisibleOnMap(u));
  if (unit) return { kind: 'unit', entity: unit };
  const building = buildingAt(state.buildings, x, y);
  if (building) return { kind: 'building', entity: building };
  return null;
}

export function getEffectiveUnitStats(state, unit) {
  const base = { ...UNIT_STATS[unit.type] };
  const upgrades = state.players[unit.owner]?.upgrades || {};
  if (unit.type === UNIT_TYPES.MUSKETEER && upgrades[UPGRADE_TYPES.IMPROVED_POWDER]) {
    base.range += 1;
  }
  if (unit.type === UNIT_TYPES.PIKEMAN && upgrades[UPGRADE_TYPES.SMITHY]) {
    base.hp += 1;
  }
  return base;
}

export function getRecruitCost(state, playerId, unitType) {
  const base = { ...RECRUIT_COSTS[unitType] };
  const upgrades = state.players[playerId]?.upgrades || {};
  if (unitType === UNIT_TYPES.COSSACK && upgrades[UPGRADE_TYPES.STABLE_PLUS]) {
    base.gold = Math.max(0, base.gold - 15);
  }
  return base;
}

function combatMultiplier(attackerType, defenderType) {
  const stats = UNIT_STATS[attackerType];
  if (!stats) return 1;
  if (defenderType === UNIT_TYPES.COSSACK && stats.vsCavalry) return stats.vsCavalry;
  if (defenderType === UNIT_TYPES.DRAGOON && stats.vsCavalry) return stats.vsCavalry;
  if (defenderType === UNIT_TYPES.PIKEMAN && stats.vsPikeman) return stats.vsPikeman;
  if (defenderType === UNIT_TYPES.MUSKETEER && stats.vsMusketeer) return stats.vsMusketeer;
  return 1;
}

function visionSources(state, playerId) {
  const sources = [];
  for (const unit of state.units) {
    if (unit.owner !== playerId || unit.hp <= 0) continue;
    const stats = getEffectiveUnitStats(state, unit);
    sources.push({ x: unit.x, y: unit.y, range: stats.vision || stats.range + 1 });
  }
  for (const building of state.buildings) {
    if (building.owner !== playerId || building.hp <= 0) continue;
    const bStats = BUILDING_STATS[building.type];
    let range = bStats?.vision || 2;
    if (building.type === BUILDING_TYPES.TOWN_CENTER) range += TOWN_CENTER_VISION_BONUS;
    for (const cell of footprintCells(building)) {
      sources.push({ x: cell.x, y: cell.y, range });
    }
  }
  return sources;
}

export function computeVision(state, playerId) {
  const visible = new Set();
  const explored = state.explored?.[playerId] ? new Set(state.explored[playerId]) : new Set();

  for (const src of visionSources(state, playerId)) {
    for (let y = 0; y < state.map.height; y += 1) {
      for (let x = 0; x < state.map.width; x += 1) {
        if (manhattan({ x, y }, src) <= src.range) {
          const key = `${x},${y}`;
          visible.add(key);
          explored.add(key);
        }
      }
    }
  }

  return { visible, explored };
}

function initExplored(state) {
  state.explored = { p1: [], p2: [] };
  for (const pid of ['p1', 'p2']) {
    const { explored } = computeVision(state, pid);
    state.explored[pid] = [...explored];
  }
}

export function createInitialState(seed = 42, scenarioId = SCENARIO_IDS.CLASSIC, options = {}) {
  nextEntityId = 1;
  const map = createMap(seed);
  const scenario = getScenario(scenarioId);

  const players = {
    p1: {
      id: 'p1',
      name: 'Синие',
      color: '#3d5a9f',
      resources: cloneResources(STARTING_RESOURCES),
      upgrades: emptyUpgrades(),
      minesHeldStreak: 0,
      totalGoldEarned: STARTING_RESOURCES.gold,
    },
    p2: {
      id: 'p2',
      name: 'Красные',
      color: '#9f3d3d',
      resources: cloneResources(STARTING_RESOURCES),
      upgrades: emptyUpgrades(),
      minesHeldStreak: 0,
      totalGoldEarned: STARTING_RESOURCES.gold,
    },
  };

  const tcStats = BUILDING_STATS[BUILDING_TYPES.TOWN_CENTER];
  const p1Base = findPlayerBaseLayout(map, 'left', tcStats.w, tcStats.h);
  const p2Exclude = new Set();
  if (p1Base.goldDeposit) {
    p2Exclude.add(`${p1Base.goldDeposit.x},${p1Base.goldDeposit.y}`);
  }
  const p2Base = findPlayerBaseLayout(map, 'right', tcStats.w, tcStats.h, p2Exclude);

  placeStartingGoldDeposit(map, p1Base.goldDeposit);
  placeStartingGoldDeposit(map, p2Base.goldDeposit);

  const startingMineKeys = new Set(
    [p1Base.goldDeposit, p2Base.goldDeposit]
      .filter(Boolean)
      .map((d) => `${d.x},${d.y}`),
  );
  const townMineBuffer = new Set([
    ...footprintBufferKeys(p1Base.townX, p1Base.townY, tcStats.w, tcStats.h),
    ...footprintBufferKeys(p2Base.townX, p2Base.townY, tcStats.w, tcStats.h),
  ]);

  const reservedCells = new Set([
    ...collectLayoutReservedCells(p1Base, tcStats.w, tcStats.h),
    ...collectLayoutReservedCells(p2Base, tcStats.w, tcStats.h),
  ]);

  // Убрать посторонние месторождения из зон спавна (стартовые рудники сохраняем)
  map.goldDeposits = map.goldDeposits.filter((pos) => {
    const key = `${pos.x},${pos.y}`;
    if (startingMineKeys.has(key)) return true;
    if (reservedCells.has(key)) return false;
    if (townMineBuffer.has(key)) return false;
    return true;
  });
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const key = `${x},${y}`;
      if (startingMineKeys.has(key)) continue;
      if (reservedCells.has(key)) {
        map.tiles[y][x].gold_deposit = false;
        continue;
      }
      if (townMineBuffer.has(key)) {
        map.tiles[y][x].gold_deposit = false;
      }
    }
  }
  ensureGoldDeposits(map, reservedCells, seed);

  const buildings = [
    {
      id: uid('b'),
      type: BUILDING_TYPES.TOWN_CENTER,
      owner: 'p1',
      x: p1Base.townX,
      y: p1Base.townY,
      hp: tcStats.hp,
      acted: false,
    },
    {
      id: uid('b'),
      type: BUILDING_TYPES.TOWN_CENTER,
      owner: 'p2',
      x: p2Base.townX,
      y: p2Base.townY,
      hp: tcStats.hp,
      acted: false,
    },
  ];

  const units = [
    spawnUnit(UNIT_TYPES.PEASANT, 'p1', p1Base.peasant.x, p1Base.peasant.y, players.p1.upgrades),
    spawnUnit(UNIT_TYPES.PEASANT, 'p2', p2Base.peasant.x, p2Base.peasant.y, players.p2.upgrades),
  ];

  const state = {
    version: 1,
    turn: 1,
    currentPlayer: 'p1',
    phase: 'action',
    scenario: scenario.id,
    mapSeed: seed,
    vsAi: Boolean(options.vsAi),
    map,
    players,
    units,
    buildings,
    winner: null,
    waveNumber: 0,
    log: [`Сценарий: ${scenario.name}. ${scenario.description}`, 'Синие ходят первыми.'],
  };

  initExplored(state);
  syncWorkerAssignments(state);
  return state;
}

function spawnUnit(type, owner, x, y, upgrades = {}) {
  const stats = { ...UNIT_STATS[type] };
  if (type === UNIT_TYPES.PIKEMAN && upgrades[UPGRADE_TYPES.SMITHY]) {
    stats.hp += 1;
  }
  return {
    id: uid('u'),
    type,
    owner,
    x,
    y,
    hp: stats.hp,
    maxHp: stats.hp,
    moved: false,
    attacked: false,
  };
}

function resetTurnFlags(state) {
  for (const unit of state.units) {
    unit.moved = false;
    unit.attacked = false;
  }
  for (const building of state.buildings) {
    building.acted = false;
  }
}

function applyBuildingIncome(state, playerId) {
  for (const building of state.buildings) {
    if (building.owner !== playerId || building.hp <= 0) continue;
    if (!isWorkerBuilding(building.type)) continue;

    const yieldPer = workerYieldPerPeasant(building.type);
    if (!yieldPer) continue;

    const workers = countActiveWorkers(state, building);
    if (workers <= 0) continue;

    const resources = state.players[playerId].resources;
    if (yieldPer.food) resources.food += yieldPer.food * workers;
    if (yieldPer.wood) resources.wood += yieldPer.wood * workers;
    if (yieldPer.gold) {
      const gold = yieldPer.gold * workers;
      resources.gold += gold;
      trackGoldIncome(state, playerId, gold);
    }
  }
}

function trackGoldIncome(state, playerId, amount) {
  if (amount > 0) state.players[playerId].totalGoldEarned += amount;
}

function buildingMaxHp(building) {
  return BUILDING_STATS[building.type]?.hp || building.hp;
}

function isDamagedBuilding(building) {
  return building.hp > 0 && building.hp < buildingMaxHp(building);
}

function spawnSurvivalWave(state) {
  const scenario = getScenario(state.scenario);
  if (state.scenario !== SCENARIO_IDS.SURVIVAL) return;
  if (!state.vsAi) return;
  if (state.turn % scenario.waveInterval !== 0 || state.turn === 0) return;

  state.waveNumber += 1;
  const wave = state.waveNumber;
  const aiOwner = 'p2';
  const town = state.buildings.find(
    (b) => b.owner === aiOwner && b.type === BUILDING_TYPES.TOWN_CENTER && b.hp > 0,
  );
  if (!town) return;

  const spawnTypes = [
    UNIT_TYPES.MUSKETEER,
    UNIT_TYPES.PIKEMAN,
    wave >= 2 ? UNIT_TYPES.COSSACK : null,
    wave >= 4 ? UNIT_TYPES.GRENADIER : null,
  ].filter(Boolean);

  const count = Math.min(2 + Math.floor(wave / 2), 5);
  state.log.push(`Волна ${wave}: противник посылает ${count} бойцов!`);

  for (let i = 0; i < count; i += 1) {
    const type = spawnTypes[i % spawnTypes.length];
    const sx = town.x - 1 - (i % 3);
    const sy = town.y + (i % 2);
    if (!state.units.some((u) => u.x === sx && u.y === sy && u.hp > 0)) {
      state.units.push(spawnUnit(type, aiOwner, sx, sy, state.players[aiOwner].upgrades));
    }
  }
}

function checkScenarioWinner(state) {
  const scenario = getScenario(state.scenario);

  if (state.scenario === SCENARIO_IDS.SURVIVAL && state.vsAi && state.turn >= scenario.turnsToSurvive) {
    state.winner = 'p1';
    state.log.push(`Синие выстояли ${scenario.turnsToSurvive} ходов — победа!`);
  }
}

function checkWinner(state) {
  for (const playerId of ['p1', 'p2']) {
    const town = state.buildings.find(
      (b) => b.owner === playerId && b.type === BUILDING_TYPES.TOWN_CENTER && b.hp > 0,
    );
    if (!town) {
      state.winner = playerId === 'p1' ? 'p2' : 'p1';
      state.log.push(`${state.players[state.winner].name} разрушили вражескую ратушу!`);
      return;
    }
  }

  if (!state.winner) checkScenarioWinner(state);
}

function beginTurn(state) {
  const player = state.players[state.currentPlayer];
  player.resources.gold += TURN_INCOME.gold;
  player.resources.food += TURN_INCOME.food;
  player.resources.wood += TURN_INCOME.wood;
  trackGoldIncome(state, state.currentPlayer, TURN_INCOME.gold);
  applyBuildingIncome(state, state.currentPlayer);
  syncWorkerAssignments(state);
  resetTurnFlags(state);
  const rallied = processRallyMoves(state, state.currentPlayer, performWorkerAssign);
  if (rallied > 0) {
    state.log.push(`Крестьяне движутся к точке сбора (${rallied}).`);
  }
  spawnSurvivalWave(state);
  state.log.push(`Ход ${state.turn}: ${player.name}.`);

  const { explored } = computeVision(state, state.currentPlayer);
  state.explored[state.currentPlayer] = [...explored];

  checkScenarioWinner(state);
}

export function getLegalMoves(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.owner !== state.currentPlayer || unit.moved || unit.hp <= 0) {
    return [];
  }
  if (unit.type === UNIT_TYPES.PEASANT && isPeasantAssigned(state, unitId)) {
    return [];
  }

  const stats = getEffectiveUnitStats(state, unit);
  const costs = reachableTiles(state.map, unit.x, unit.y, stats.move, state.buildings);
  const moves = [];

  for (const [key, cost] of costs.entries()) {
    if (cost === 0) continue;
    const [x, y] = key.split(',').map(Number);
    const occupiedByOther = state.units.some(
      (u) => u.id !== unit.id && u.x === x && u.y === y && isUnitVisibleOnMap(u),
    );
    if (occupiedByOther) continue;

    if (isBridgeTile(state.buildings, x, y)) {
      moves.push({ x, y, cost });
      continue;
    }
    if (!entityAt(state, x, y)) {
      moves.push({ x, y, cost });
      continue;
    }
    if (canPeasantWalkOntoWorkerBuilding(state, unit, x, y)) {
      moves.push({ x, y, cost, work: true });
    }
  }

  return moves;
}

export function getLegalAttacks(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || unit.owner !== state.currentPlayer || unit.attacked || unit.hp <= 0) {
    return [];
  }

  const stats = getEffectiveUnitStats(state, unit);
  const targets = [];

  for (const other of state.units) {
    if (other.owner === unit.owner || other.hp <= 0) continue;
    if (manhattan(unit, other) <= stats.range) targets.push({ targetId: other.id, kind: 'unit' });
  }

  for (const building of state.buildings) {
    if (building.owner === unit.owner || building.hp <= 0) continue;
    if (minDistanceToBuilding(unit.x, unit.y, building) <= stats.range) {
      targets.push({ targetId: building.id, kind: 'building' });
    }
  }

  return targets;
}

export function getLegalRepairs(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (
    !peasant ||
    peasant.owner !== state.currentPlayer ||
    peasant.type !== UNIT_TYPES.PEASANT ||
    peasant.moved ||
    peasant.hp <= 0 ||
    isPeasantAssigned(state, peasantId)
  ) {
    return [];
  }

  const resources = state.players[state.currentPlayer].resources;
  if (!canAfford(resources, REPAIR_COST)) return [];

  const repairs = [];
  for (const building of state.buildings) {
    if (building.owner !== peasant.owner || !isDamagedBuilding(building)) continue;
    if (!isAdjacentToFootprint(peasant.x, peasant.y, building)) continue;
    repairs.push({ buildingId: building.id });
  }
  return repairs;
}

export function getRepairsForBuilding(state, buildingId, playerId) {
  const building = state.buildings.find((b) => b.id === buildingId);
  if (
    !building ||
    building.owner !== playerId ||
    building.owner !== state.currentPlayer ||
    !isDamagedBuilding(building)
  ) {
    return [];
  }

  const resources = state.players[playerId].resources;
  if (!canAfford(resources, REPAIR_COST)) return [];

  const repairs = [];
  for (const peasant of state.units) {
    if (
      peasant.owner !== playerId ||
      peasant.type !== UNIT_TYPES.PEASANT ||
      peasant.moved ||
      peasant.hp <= 0 ||
      isPeasantAssigned(state, peasant.id)
    ) {
      continue;
    }
    if (!isAdjacentToFootprint(peasant.x, peasant.y, building)) continue;
    repairs.push({ peasantId: peasant.id, buildingId: building.id });
  }
  return repairs;
}

export function getLegalWorkerAssigns(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (
    !peasant ||
    peasant.owner !== state.currentPlayer ||
    peasant.type !== UNIT_TYPES.PEASANT ||
    peasant.moved ||
    peasant.hp <= 0 ||
    isPeasantAssigned(state, peasantId)
  ) {
    return [];
  }

  const assigns = [];
  for (const building of state.buildings) {
    if (building.owner !== peasant.owner || building.hp <= 0) continue;
    if (!isWorkerBuilding(building.type)) continue;
    if (countActiveWorkers(state, building) >= workerCapacity(state, building)) continue;
    if (!canPeasantReachWorkSite(state, peasant, building)) continue;
    assigns.push({ buildingId: building.id });
  }
  return assigns;
}

export function getLegalWorkerUnassigns(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (!peasant || peasant.owner !== state.currentPlayer || peasant.hp <= 0) {
    return [];
  }
  const building = findPeasantAssignment(state, peasantId);
  if (!building) return [];
  return [{ buildingId: building.id }];
}

export function getWorkersForBuilding(state, buildingId, playerId) {
  const building = state.buildings.find((b) => b.id === buildingId);
  if (
    !building ||
    building.owner !== playerId ||
    building.hp <= 0 ||
    !isWorkerBuilding(building.type)
  ) {
    return { workers: [], assignable: [], unassignable: [], activeWorkers: 0, capacity: 0 };
  }

  const workerIds = buildingWorkers(building);
  const workers = workerIds
    .map((id) => state.units.find((u) => u.id === id))
    .filter((u) => u && u.hp > 0);
  const activeWorkers = countActiveWorkers(state, building);
  const canAssign = building.owner === state.currentPlayer;

  const assignable = [];
  if (canAssign && countActiveWorkers(state, building) < workerCapacity(state, building)) {
    for (const peasant of state.units) {
      if (
        peasant.owner !== playerId ||
        peasant.type !== UNIT_TYPES.PEASANT ||
        peasant.moved ||
        peasant.hp <= 0 ||
        isPeasantAssigned(state, peasant.id)
      ) {
        continue;
      }
      if (!canPeasantReachWorkSite(state, peasant, building)) continue;
      assignable.push({ peasantId: peasant.id });
    }
  }

  const unassignable = workers
    .filter((u) => u.insideBuilding === building.id)
    .map((u) => ({ peasantId: u.id }));

  return {
    workers: workerIds,
    activeWorkers,
    capacity: workerCapacity(state, building),
    assignable,
    unassignable,
  };
}

export function getLegalUpgrades(state, buildingId, playerId) {
  const building = state.buildings.find((b) => b.id === buildingId);
  if (
    !building ||
    building.owner !== playerId ||
    building.type !== BUILDING_TYPES.TOWN_CENTER ||
    building.hp <= 0 ||
    building.acted ||
    playerId !== state.currentPlayer
  ) {
    return [];
  }

  const upgrades = state.players[playerId].upgrades;
  const resources = state.players[playerId].resources;
  const options = [];

  for (const [type, cost] of Object.entries(UPGRADE_COSTS)) {
    if (upgrades[type]) continue;
    if (!canAfford(resources, cost)) continue;
    options.push({ upgradeType: type, cost, info: UPGRADE_INFO[type] });
  }
  return options;
}

function recruitAllowed(state, building, unitType, playerId) {
  const upgrades = state.players[playerId].upgrades;
  const base = {
    [BUILDING_TYPES.TOWN_CENTER]: [UNIT_TYPES.PEASANT],
    [BUILDING_TYPES.BARRACKS]: [
      UNIT_TYPES.MUSKETEER,
      UNIT_TYPES.PIKEMAN,
      UNIT_TYPES.PEASANT,
      ...(upgrades[UPGRADE_TYPES.GRENADE_TECH] ? [UNIT_TYPES.GRENADIER] : []),
    ],
    [BUILDING_TYPES.STABLE]: [
      UNIT_TYPES.COSSACK,
      ...(upgrades[UPGRADE_TYPES.STABLE_PLUS] ? [UNIT_TYPES.DRAGOON] : []),
    ],
    [BUILDING_TYPES.ARTILLERY_YARD]: [UNIT_TYPES.CANNON],
  };
  return base[building.type]?.includes(unitType) ?? false;
}

function isTownPeasantRecruit(building, unitType) {
  return building.type === BUILDING_TYPES.TOWN_CENTER && unitType === UNIT_TYPES.PEASANT;
}

export function countPopulation(state, playerId) {
  return state.units.filter((u) => u.owner === playerId && u.hp > 0).length;
}

export function maxPopulation(state, playerId) {
  const towns = state.buildings.filter(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.TOWN_CENTER && b.hp > 0,
  ).length;
  return POPULATION_BASE + towns * POPULATION_PER_TOWN;
}

export function hasPopulationRoom(state, playerId) {
  return countPopulation(state, playerId) < maxPopulation(state, playerId);
}

function performWorkerAssign(next, peasant, building) {
  if (!peasant || !building) return;
  enterWorkerBuilding(next, peasant, building);
  next.log.push(
    `Крестьянин внутри ${BUILDING_STATS[building.type].name} (${countActiveWorkers(next, building)}/${workerCapacity(next, building)}).`,
  );
}

function resolveAttack(state, attacker, target, targetKind) {
  const stats = getEffectiveUnitStats(state, attacker);
  let damage = stats.attack;

  if (targetKind === 'unit') {
    damage = Math.round(damage * combatMultiplier(attacker.type, target.type));
    target.hp -= damage;
    if (target.hp <= 0) {
      state.log.push(`${UNIT_STATS[attacker.type].name} уничтожил ${UNIT_STATS[target.type].name}.`);
    } else {
      state.log.push(
        `${UNIT_STATS[attacker.type].name} ранил ${UNIT_STATS[target.type].name} (−${damage} HP).`,
      );
    }
  } else {
    target.hp -= damage;
    const bName = BUILDING_STATS[target.type].name;
    if (target.hp <= 0) state.log.push(`${UNIT_STATS[attacker.type].name} разрушил ${bName}.`);
    else state.log.push(`${UNIT_STATS[attacker.type].name} повредил ${bName} (−${damage} HP).`);
  }

  if (stats.splash) {
    for (const near of state.units) {
      if (near.id === target.id || near.hp <= 0) continue;
      if (manhattan(target, near) === 1) {
        near.hp -= Math.round(damage * 0.5);
      }
    }
  }

  attacker.attacked = true;
  syncWorkerAssignments(state);
  checkWinner(state);
}

export function applyAction(state, playerId, action) {
  if (state.winner) return { ok: false, error: 'Игра уже окончена.' };
  if (playerId !== state.currentPlayer) return { ok: false, error: 'Сейчас не ваш ход.' };

  const next = structuredClone(state);

  switch (action.type) {
    case 'move': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit) return { ok: false, error: 'Юнит не найден.' };
      const legal = getLegalMoves(next, unit.id);
      if (!legal.some((m) => m.x === action.x && m.y === action.y)) {
        return { ok: false, error: 'Недопустимый ход.' };
      }
      unit.x = action.x;
      unit.y = action.y;
      unit.moved = true;
      const workBuilding = findWorkBuildingAtCell(next, unit, action.x, action.y);
      if (unit.type === UNIT_TYPES.PEASANT && workBuilding) {
        performWorkerAssign(next, unit, workBuilding);
      } else {
        next.log.push(`${UNIT_STATS[unit.type].name} переместился.`);
      }
      break;
    }
    case 'attack': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit) return { ok: false, error: 'Юнит не найден.' };
      const legal = getLegalAttacks(next, unit.id);
      const pick = legal.find((t) => t.targetId === action.targetId);
      if (!pick) return { ok: false, error: 'Недопустимая атака.' };
      const target =
        pick.kind === 'unit'
          ? next.units.find((u) => u.id === action.targetId)
          : next.buildings.find((b) => b.id === action.targetId);
      resolveAttack(next, unit, target, pick.kind);
      break;
    }
    case 'recruit': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (!recruitAllowed(next, building, action.unitType, playerId)) {
        return { ok: false, error: 'Этот юнит не нанимается здесь.' };
      }
      const townPeasant = isTownPeasantRecruit(building, action.unitType);
      if (building.acted && !townPeasant) {
        return { ok: false, error: 'Здание уже действовало в этом ходу.' };
      }

      const cost = getRecruitCost(next, playerId, action.unitType);
      const resources = next.players[playerId].resources;
      if (!canAfford(resources, cost)) return { ok: false, error: 'Недостаточно ресурсов.' };
      if (!hasPopulationRoom(next, playerId)) {
        return { ok: false, error: 'Достигнут лимит населения.' };
      }

      const rallySpawn = resolveRecruitSpawn(next, playerId, building, action.unitType);
      const spawn =
        rallySpawn ?? findSpawnTile(next.map, next.buildings, next.units, building);
      if (!spawn) {
        return { ok: false, error: 'Нет места для появления юнита.' };
      }

      spend(resources, cost);
      const unit = spawnUnit(
        action.unitType,
        playerId,
        spawn.x,
        spawn.y,
        next.players[playerId].upgrades,
      );
      next.units.push(unit);
      if (!townPeasant) {
        building.acted = true;
      } else if (!rallySpawn) {
        applyRallyToNewPeasant(unit, building);
        if (unit.rallyTarget) {
          stepPeasantTowardRally(next, unit, performWorkerAssign);
        }
      }
      next.log.push(`Нанят ${UNIT_STATS[action.unitType].name}.`);
      break;
    }
    case 'set_rally': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (building.type !== BUILDING_TYPES.TOWN_CENTER) {
        return { ok: false, error: 'Точку сбора ставит ратуша.' };
      }
      if (!isValidRallyTarget(next, playerId, action.x, action.y)) {
        return { ok: false, error: 'Нельзя поставить точку сбора здесь.' };
      }
      building.rally = { x: action.x, y: action.y };
      const targetBuilding = buildingAt(next.buildings, action.x, action.y);
      if (targetBuilding && isWorkerBuilding(targetBuilding.type)) {
        next.log.push(
          `Точка сбора: ${BUILDING_STATS[targetBuilding.type].name} — новые крестьяне пойдут работать.`,
        );
      } else {
        next.log.push(`Точка сбора установлена (${action.x}, ${action.y}).`);
      }
      break;
    }
    case 'clear_rally': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (building.type !== BUILDING_TYPES.TOWN_CENTER) {
        return { ok: false, error: 'Точку сбора снимает ратуша.' };
      }
      delete building.rally;
      next.log.push('Точка сбора снята.');
      break;
    }
    case 'cancel_rally_march': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit) return { ok: false, error: 'Юнит не найден.' };
      if (!canCancelRallyMarch(next, unit.id)) {
        return { ok: false, error: 'Нельзя отменить марш к точке сбора.' };
      }
      unit.rallyTarget = null;
      next.log.push(`${UNIT_STATS[unit.type].name} больше не идёт к точке сбора.`);
      break;
    }
    case 'upgrade': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (building.type !== BUILDING_TYPES.TOWN_CENTER) {
        return { ok: false, error: 'Улучшения покупаются в ратуше.' };
      }
      if (building.acted) return { ok: false, error: 'Ратуша уже действовала в этом ходу.' };

      const legal = getLegalUpgrades(next, building.id, playerId);
      const pick = legal.find((u) => u.upgradeType === action.upgradeType);
      if (!pick) return { ok: false, error: 'Улучшение недоступно.' };

      const resources = next.players[playerId].resources;
      spend(resources, pick.cost);
      next.players[playerId].upgrades[action.upgradeType] = true;
      building.acted = true;

      if (action.upgradeType === UPGRADE_TYPES.SMITHY) {
        for (const u of next.units) {
          if (u.owner === playerId && u.type === UNIT_TYPES.PIKEMAN && u.hp > 0) {
            u.maxHp += 1;
            u.hp += 1;
          }
        }
      }

      next.log.push(`Куплено улучшение: ${UPGRADE_INFO[action.upgradeType].name}.`);
      break;
    }
    case 'build': {
      const peasant = next.units.find((u) => u.id === action.peasantId);
      if (!peasant || peasant.type !== UNIT_TYPES.PEASANT) {
        return { ok: false, error: 'Нужен крестьянин.' };
      }
      if (peasant.moved) return { ok: false, error: 'Крестьянин уже действовал.' };
      if (!BUILD_COSTS[action.buildingType]) return { ok: false, error: 'Неизвестное здание.' };

      const resources = next.players[playerId].resources;
      if (!canAfford(resources, BUILD_COSTS[action.buildingType])) {
        return { ok: false, error: 'Недостаточно ресурсов.' };
      }
      if (!canPlaceFootprint(next.map, next.buildings, next.units, action.x, action.y, action.buildingType)) {
        return { ok: false, error: 'Нельзя построить здесь.' };
      }
      const buildTarget = { type: action.buildingType, x: action.x, y: action.y };
      if (action.buildingType === BUILDING_TYPES.GOLD_MINE) {
        if (!isNearPeasantForBuild(peasant.x, peasant.y, buildTarget)) {
          return { ok: false, error: 'Крестьянин должен стоять рядом с месторождением.' };
        }
      } else if (!isNearPeasantForBuild(peasant.x, peasant.y, buildTarget)) {
        return { ok: false, error: 'Слишком далеко от крестьянина.' };
      }

      spend(resources, BUILD_COSTS[action.buildingType]);
      next.buildings.push({
        id: uid('b'),
        type: action.buildingType,
        owner: playerId,
        x: action.x,
        y: action.y,
        hp: BUILDING_STATS[action.buildingType].hp,
        acted: false,
        workers: isWorkerBuilding(action.buildingType) ? [] : undefined,
        fields: action.buildingType === BUILDING_TYPES.FARM ? [] : undefined,
      });
      peasant.moved = true;
      next.log.push(`Построена ${BUILDING_STATS[action.buildingType].name}.`);
      break;
    }
    case 'repair': {
      const peasant = next.units.find((u) => u.id === action.peasantId);
      if (!peasant || peasant.type !== UNIT_TYPES.PEASANT) {
        return { ok: false, error: 'Нужен крестьянин.' };
      }
      const legal = getLegalRepairs(next, peasant.id);
      if (!legal.some((r) => r.buildingId === action.buildingId)) {
        return { ok: false, error: 'Нельзя починить это здание.' };
      }
      const building = next.buildings.find((b) => b.id === action.buildingId);
      const resources = next.players[playerId].resources;
      spend(resources, REPAIR_COST);
      const maxHp = buildingMaxHp(building);
      const before = building.hp;
      building.hp = Math.min(maxHp, building.hp + REPAIR_HP_GAIN);
      peasant.moved = true;
      next.log.push(
        `${BUILDING_STATS[building.type].name} отремонтирована (+${building.hp - before} HP).`,
      );
      break;
    }
    case 'assign_worker': {
      const peasant = next.units.find((u) => u.id === action.peasantId);
      if (!peasant || peasant.type !== UNIT_TYPES.PEASANT) {
        return { ok: false, error: 'Нужен крестьянин.' };
      }
      const legal = getLegalWorkerAssigns(next, peasant.id);
      if (!legal.some((a) => a.buildingId === action.buildingId)) {
        return { ok: false, error: 'Нельзя назначить крестьянина сюда.' };
      }
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building) return { ok: false, error: 'Здание не найдено.' };
      performWorkerAssign(next, peasant, building);
      break;
    }
    case 'expand_farm': {
      const farm = next.buildings.find((b) => b.id === action.farmId);
      if (!farm || farm.owner !== playerId || farm.type !== BUILDING_TYPES.FARM || farm.hp <= 0) {
        return { ok: false, error: 'Ферма недоступна.' };
      }
      const legal = getLegalFarmExpansions(next, farm.id, playerId);
      if (!legal.some((c) => c.x === action.x && c.y === action.y)) {
        return { ok: false, error: 'Нельзя расширить участок здесь.' };
      }
      const resources = next.players[playerId].resources;
      if (!canAfford(resources, FARM_FIELD_COST)) {
        return { ok: false, error: 'Недостаточно ресурсов.' };
      }
      spend(resources, FARM_FIELD_COST);
      if (!farm.fields) farm.fields = [];
      farm.fields.push({ x: action.x, y: action.y });
      next.log.push(`Ферма расширена: новый посевной участок (${action.x}, ${action.y}).`);
      break;
    }
    case 'unassign_worker': {
      const peasant = next.units.find((u) => u.id === action.peasantId);
      if (!peasant || peasant.type !== UNIT_TYPES.PEASANT) {
        return { ok: false, error: 'Нужен крестьянин.' };
      }
      const legal = getLegalWorkerUnassigns(next, peasant.id);
      if (!legal.some((a) => a.buildingId === action.buildingId)) {
        return { ok: false, error: 'Крестьянин не работает здесь.' };
      }
      const building = next.buildings.find((b) => b.id === action.buildingId);
      releaseWorkerFromBuilding(next, peasant, building);
      next.log.push(`Крестьянин снят с добычи: ${BUILDING_STATS[building.type].name}.`);
      break;
    }
    case 'end_turn': {
      next.currentPlayer = next.currentPlayer === 'p1' ? 'p2' : 'p1';
      if (next.currentPlayer === 'p1') next.turn += 1;
      beginTurn(next);
      break;
    }
    default:
      return { ok: false, error: 'Неизвестное действие.' };
  }

  syncWorkerAssignments(next);

  for (const pid of ['p1', 'p2']) {
    const { explored } = computeVision(next, pid);
    next.explored[pid] = [...explored];
  }

  next.version += 1;
  return { ok: true, state: next };
}

export function publicState(state, viewerId) {
  const { visible, explored } = computeVision(state, viewerId);
  const isVisible = (x, y) => visible.has(`${x},${y}`);
  const isExplored = (x, y) => explored.has(`${x},${y}`);

  const filteredUnits = state.units.filter((u) => {
    if (u.hp <= 0) return false;
    if (u.owner === viewerId) return true;
    return isVisible(u.x, u.y);
  });

  const filteredBuildings = state.buildings.filter((b) => {
    if (b.hp <= 0) return false;
    if (b.owner === viewerId) return true;
    return footprintCells(b).some((c) => isVisible(c.x, c.y));
  });

  const scenario = getScenario(state.scenario);

  return {
    version: state.version,
    turn: state.turn,
    currentPlayer: state.currentPlayer,
    winner: state.winner,
    scenario: state.scenario,
    scenarioInfo: { name: scenario.name, description: scenario.description },
    waveNumber: state.waveNumber || 0,
    map: state.map,
    players: state.players,
    units: filteredUnits,
    buildings: filteredBuildings,
    fog: {
      visible: [...visible],
      explored: [...explored],
    },
    log: state.log.slice(-10),
    you: viewerId,
    vsAi: Boolean(state.vsAi),
    population: {
      current: countPopulation(state, viewerId),
      max: maxPopulation(state, viewerId),
    },
    legal:
      viewerId === state.currentPlayer && !state.winner
        ? {
            moves: Object.fromEntries(
              state.units
                .filter((u) => u.owner === viewerId && u.hp > 0)
                .map((u) => [u.id, getLegalMoves(state, u.id)]),
            ),
            attacks: Object.fromEntries(
              state.units
                .filter((u) => u.owner === viewerId && u.hp > 0)
                .map((u) => [u.id, getLegalAttacks(state, u.id)]),
            ),
            repairs: Object.fromEntries(
              state.units
                .filter(
                  (u) =>
                    u.owner === viewerId && u.hp > 0 && u.type === UNIT_TYPES.PEASANT,
                )
                .map((u) => [u.id, getLegalRepairs(state, u.id)]),
            ),
            buildingRepairs: Object.fromEntries(
              state.buildings
                .filter((b) => b.owner === viewerId && b.hp > 0)
                .map((b) => [b.id, getRepairsForBuilding(state, b.id, viewerId)]),
            ),
            workerAssigns: Object.fromEntries(
              state.units
                .filter(
                  (u) =>
                    u.owner === viewerId && u.hp > 0 && u.type === UNIT_TYPES.PEASANT,
                )
                .map((u) => [u.id, getLegalWorkerAssigns(state, u.id)]),
            ),
            workerUnassigns: Object.fromEntries(
              state.units
                .filter(
                  (u) =>
                    u.owner === viewerId && u.hp > 0 && u.type === UNIT_TYPES.PEASANT,
                )
                .map((u) => [u.id, getLegalWorkerUnassigns(state, u.id)]),
            ),
            buildingWorkers: Object.fromEntries(
              state.buildings
                .filter((b) => b.owner === viewerId && b.hp > 0 && isWorkerBuilding(b.type))
                .map((b) => [b.id, getWorkersForBuilding(state, b.id, viewerId)]),
            ),
            rallyTargets: Object.fromEntries(
              state.buildings
                .filter(
                  (b) =>
                    b.owner === viewerId &&
                    b.type === BUILDING_TYPES.TOWN_CENTER &&
                    b.hp > 0,
                )
                .map((b) => [b.id, getLegalRallyTargets(state, viewerId)]),
            ),
            cancelRallyMarch: Object.fromEntries(
              state.units
                .filter((u) => u.owner === viewerId && u.hp > 0)
                .map((u) => [u.id, canCancelRallyMarch(state, u.id) ? [{ unitId: u.id }] : []]),
            ),
            upgrades: Object.fromEntries(
              state.buildings
                .filter(
                  (b) =>
                    b.owner === viewerId &&
                    b.type === BUILDING_TYPES.TOWN_CENTER &&
                    b.hp > 0,
                )
                .map((b) => [b.id, getLegalUpgrades(state, b.id, viewerId)]),
            ),
            farmExpansions: Object.fromEntries(
              state.buildings
                .filter(
                  (b) =>
                    b.owner === viewerId &&
                    b.type === BUILDING_TYPES.FARM &&
                    b.hp > 0,
                )
                .map((b) => [b.id, getLegalFarmExpansions(state, b.id, viewerId)]),
            ),
          }
        : null,
  };
}
