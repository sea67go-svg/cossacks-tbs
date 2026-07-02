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
  ROAD_BUILD_COST,
  ROADS_PER_PEASANT_TURN,
  STARTING_RESOURCES,
  TOWN_CENTER_VISION_BONUS,
  TURN_INCOME,
  DEFEND_DAMAGE_DEALT_MULT,
  DEFEND_DAMAGE_TAKEN_MULT,
  UNIT_STATS,
  UNIT_TYPES,
  UPGRADE_COSTS,
  UPGRADE_INFO,
  UPGRADE_TYPES,
  UPGRADES_BY_BUILDING,
  isCombatUnit,
  isRecruitBuilding,
} from './constants.js';
import {
  buildingAt,
  buildingWorkers,
  buildAnchorsNearPeasant,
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
  minChebyshevDistanceToBuilding,
  minDistanceToBuilding,
  releaseWorkerFromBuilding,
  syncWorkerAssignments,
  workerBuildingAtRallyCell,
  workerCount,
  workerCapacity,
} from './buildings.js';
import { createMap, manhattan, reachableTiles, findPlayerBaseLayout, collectLayoutReservedCells, ensureGoldDeposits, footprintBufferKeys, footprintClearOfForest, placeStartingGoldDeposit, isBridgeTile, START_FARM_FOREST_GAP, START_FARM_LUMBER_GAP, START_LUMBER_FOREST_CELLS, ensureLumberWorkForest, neighbors8 } from './map.js';
import { filterRoadsForViewer, rebuildAllRoadNetworks, rebuildRoadNetwork, addManualRoadTile, canPlaceRoad, playerRoadSet } from './roads.js';
import {
  applyRallyToNewPeasant,
  applyRecruitMoveOrder,
  canCancelRallyMarch,
  getBuildingRally,
  getLegalRallyTargets,
  isValidRallyTarget,
  processRallyMoves,
  resolveRecruitSpawn,
  stepPeasantTowardRally,
} from './rally.js';
import {
  canCancelMarch,
  canCancelMoveOrder,
  getLegalMoveOrderTargets,
  isValidMoveOrderTarget,
  processMoveOrders,
} from './march.js';
import { getLegalRecruitSquads } from './recruitSquads.js';
import {
  canPeasantReachWorkSite,
  countActiveWorkers,
  getLegalFarmExpansions,
  isUnitVisibleOnMap,
} from './workers.js';
import { SCENARIO_IDS, getScenario } from './scenarios.js';
import {
  battleArmyModeLabel,
  setupBattleArmies,
} from './battlePresets.js';
import {
  normalizeGameSettings,
  resolvePeaceTurns,
  resolveStartingResources,
  resolveTurnIncome,
  gameSettingsSummary,
} from './gameSettings.js';
import {
  applyUpgradeRetroactive,
  emptyUpgrades,
  getEffectiveUnitStats,
  getAttackRange,
  getIncomingDamageReduction,
  getSpawnUnitHp,
  getWorkerYield,
} from './upgrades.js';
import {
  applyNationRecruitCost,
  applyNationBuildingCost,
  applyNationUpgradeCost,
  applyNationStartingResources,
  buildPlayerProfile,
  getNation,
  getNationTurnIncomeBonus,
  nationGrantsGrenadiers,
  nationPikemanVsCavalryMultiplier,
  nationStrikeAfterMoveBonus,
  nationDefendDamageTakenMult,
  normalizeNationId,
  randomNationId,
} from './nations.js';
import {
  footprintInPeaceZone,
  isActivePlayer,
  isCellInPeaceZone,
  isPeacePeriod,
  isWarPhase,
  peaceBorderX,
  peaceCalendarTurn,
  peaceCellFilter,
  peaceTurnLimit,
  playerPeaceTurnsRemaining,
  playerPeaceTurnsUsed,
  isWaitingForPeaceOpponent,
} from './peace.js';

export { getEffectiveUnitStats, getAttackRange } from './upgrades.js';

let nextEntityId = 1;

function uid(prefix) {
  const id = `${prefix}_${nextEntityId}`;
  nextEntityId += 1;
  return id;
}

function cloneResources(resources) {
  return { ...resources };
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

export function getRecruitCost(state, playerId, unitType) {
  const nationId = state.players[playerId]?.nationId;
  let base = { ...RECRUIT_COSTS[unitType] };
  const upgrades = state.players[playerId]?.upgrades || {};
  if (unitType === UNIT_TYPES.COSSACK && upgrades[UPGRADE_TYPES.STABLE_PLUS]) {
    base.gold = Math.max(0, base.gold - 15);
  }
  base = applyNationRecruitCost(base, nationId, unitType);
  return base;
}

export function getBuildingCost(state, playerId, buildingType) {
  const base = BUILD_COSTS[buildingType];
  if (!base) return null;
  const nationId = state.players[playerId]?.nationId;
  return applyNationBuildingCost({ ...base }, nationId, buildingType);
}

export function getUpgradeCost(state, playerId, upgradeType) {
  const base = UPGRADE_COSTS[upgradeType];
  if (!base) return null;
  const nationId = state.players[playerId]?.nationId;
  return applyNationUpgradeCost({ ...base }, nationId, upgradeType);
}

function combatMultiplier(state, attackerType, defenderType, attackerOwner) {
  const stats = UNIT_STATS[attackerType];
  if (!stats) return 1;
  if (
    (defenderType === UNIT_TYPES.COSSACK || defenderType === UNIT_TYPES.DRAGOON) &&
    attackerType === UNIT_TYPES.PIKEMAN
  ) {
    const polandMult = nationPikemanVsCavalryMultiplier(state.players[attackerOwner]?.nationId);
    if (polandMult != null) return polandMult;
  }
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


function candidateAnchorsAround(map, cx, cy, radius) {
  const anchors = [];
  const seen = new Set();
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      const x = cx + dx;
      const y = cy + dy;
      const key = `${x},${y}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (x >= 0 && y >= 0 && x < map.width && y < map.height) {
        anchors.push({ x, y });
      }
    }
  }
  return anchors;
}

function startFootprintTooCloseToBuilding(x, y, w, h, building, minGap) {
  for (let dy = 0; dy < h; dy += 1) {
    for (let dx = 0; dx < w; dx += 1) {
      if (minChebyshevDistanceToBuilding(x + dx, y + dy, building) < minGap) {
        return true;
      }
    }
  }
  return false;
}

function tryPlaceStartBuilding(state, buildings, units, playerId, type, anchors, options = {}) {
  const { w, h } = BUILDING_STATS[type];
  const farmForestGap = options.farmForestGap ?? START_FARM_FOREST_GAP;
  const startFarm = buildings.find(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.FARM && b.hp > 0,
  );
  const startLumber = buildings.find(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.LUMBER_MILL && b.hp > 0,
  );
  for (const anchor of anchors) {
    for (let ay = anchor.y - h + 1; ay <= anchor.y; ay += 1) {
      for (let ax = anchor.x - w + 1; ax <= anchor.x; ax += 1) {
        if (ax < 0 || ay < 0) continue;
        if (
          !canPlaceFootprint(state.map, buildings, units, ax, ay, type, {
            ownerId: playerId,
            skipClusterCheck: false,
          })
        ) {
          continue;
        }
        if (type === BUILDING_TYPES.GOLD_MINE && !state.map.tiles[ay][ax].gold_deposit) {
          continue;
        }
        if (
          type === BUILDING_TYPES.FARM &&
          !footprintClearOfForest(state.map, ax, ay, w, h, farmForestGap)
        ) {
          continue;
        }
        if (
          type === BUILDING_TYPES.BARRACKS &&
          !footprintClearOfForest(state.map, ax, ay, w, h, 0)
        ) {
          continue;
        }
        if (
          type === BUILDING_TYPES.FARM &&
          startLumber &&
          startFootprintTooCloseToBuilding(ax, ay, w, h, startLumber, START_FARM_LUMBER_GAP)
        ) {
          continue;
        }
        if (
          type === BUILDING_TYPES.BARRACKS &&
          startLumber &&
          startFootprintTooCloseToBuilding(ax, ay, w, h, startLumber, START_FARM_LUMBER_GAP)
        ) {
          continue;
        }
        if (
          type === BUILDING_TYPES.LUMBER_MILL &&
          startFarm &&
          startFootprintTooCloseToBuilding(ax, ay, w, h, startFarm, START_FARM_LUMBER_GAP)
        ) {
          continue;
        }
        const building = {
          id: uid('b'),
          type,
          owner: playerId,
          x: ax,
          y: ay,
          hp: BUILDING_STATS[type].hp,
          acted: false,
          workers: isWorkerBuilding(type) ? [] : undefined,
          fields: type === BUILDING_TYPES.FARM ? [] : undefined,
        };
        buildings.push(building);
        if (type === BUILDING_TYPES.LUMBER_MILL) {
          ensureLumberWorkForest(state.map, building, START_LUMBER_FOREST_CELLS, buildings);
        }
        return building;
      }
    }
  }
  return null;
}

function tryPlaceStartBuildingWithFallback(state, buildings, units, playerId, type, centerX, centerY) {
  const radii = [5, 8, 12, 20];
  const forestGaps =
    type === BUILDING_TYPES.FARM ? [START_FARM_FOREST_GAP, 1] : [START_FARM_FOREST_GAP];
  for (const forestGap of forestGaps) {
    for (const radius of radii) {
      const anchors = candidateAnchorsAround(state.map, centerX, centerY, radius);
      const placed = tryPlaceStartBuilding(state, buildings, units, playerId, type, anchors, {
        farmForestGap: forestGap,
      });
      if (placed) return placed;
    }
  }
  return null;
}

function spawnStandardStart(state, playerId, base, townW, townH, upgrades) {
  const { buildings, units, map } = state;
  const townCenter = buildings.find(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.TOWN_CENTER,
  );
  if (!townCenter) return;

  const centerX = townCenter.x + Math.floor(townW / 2);
  const centerY = townCenter.y + Math.floor(townH / 2);

  const peasant2Tile = findSpawnTile(map, buildings, units, townCenter);
  if (peasant2Tile) {
    units.push(spawnUnit(UNIT_TYPES.PEASANT, playerId, peasant2Tile.x, peasant2Tile.y, upgrades));
  }

  if (base.goldDeposit) {
    const mineAnchors = [{ x: base.goldDeposit.x, y: base.goldDeposit.y }];
    tryPlaceStartBuilding(state, buildings, units, playerId, BUILDING_TYPES.GOLD_MINE, mineAnchors);
  }

  tryPlaceStartBuildingWithFallback(
    state,
    buildings,
    units,
    playerId,
    BUILDING_TYPES.LUMBER_MILL,
    centerX,
    centerY,
  );
  tryPlaceStartBuildingWithFallback(
    state,
    buildings,
    units,
    playerId,
    BUILDING_TYPES.FARM,
    centerX,
    centerY,
  );
  const barracks = tryPlaceStartBuildingWithFallback(
    state,
    buildings,
    units,
    playerId,
    BUILDING_TYPES.BARRACKS,
    centerX,
    centerY,
  );

  const spawnFrom = barracks || townCenter;
  const muskTile = findSpawnTile(map, buildings, units, spawnFrom);
  if (muskTile) {
    units.push(spawnUnit(UNIT_TYPES.MUSKETEER, playerId, muskTile.x, muskTile.y, upgrades));
  }

  const lumber = buildings.find(
    (b) => b.owner === playerId && b.type === BUILDING_TYPES.LUMBER_MILL && b.hp > 0,
  );
  if (lumber) {
    ensureLumberWorkForest(map, lumber, START_LUMBER_FOREST_CELLS, buildings);
  }
}

function initPlayers(startingResources, options = {}) {
  const nations = {
    p1: normalizeNationId(options.nations?.p1),
    p2: normalizeNationId(options.nations?.p2),
  };
  if (!options.nations?.p2 && options.vsAi) {
    nations.p2 = randomNationId(nations.p1);
  }
  const players = {};
  for (const pid of ['p1', 'p2']) {
    const res = applyNationStartingResources(startingResources, nations[pid]);
    players[pid] = buildPlayerProfile(pid, nations[pid], res, options.playerNames?.[pid]);
    players[pid].upgrades = emptyUpgrades();
    players[pid].totalGoldEarned = res.gold;
  }
  return players;
}

function nationLogLine(players) {
  return `Стороны: ${players.p1.name} (${getNation(players.p1.nationId).name}) против ${players.p2.name} (${getNation(players.p2.nationId).name}).`;
}

const BATTLE_STARTING_RESOURCES = { gold: 20, food: 10, wood: 10 };

function createBattleInitialState(seed, scenario, options = {}) {
  const gameSettings = normalizeGameSettings({
    ...options.gameSettings,
    peaceTurns: 0,
    mapSize: 'medium',
    water: 'none',
    resources: 'low',
    startMode: 'minimal',
  });
  const map = createMap(seed, { gameSettings });
  const peaceTurns = 0;
  const settingsSummary = gameSettingsSummary(gameSettings);

  const players = initPlayers(BATTLE_STARTING_RESOURCES, options);

  const state = {
    version: 1,
    turn: 1,
    currentPlayer: 'p1',
    phase: 'action',
    scenario: scenario.id,
    mapSeed: seed,
    vsAi: Boolean(options.vsAi),
    gameSettings,
    peaceTurns,
    peaceTurnsUsed: { p1: 0, p2: 0 },
    map,
    players,
    units: [],
    buildings: [],
    roads: { p1: [], p2: [] },
    manualRoads: { p1: [], p2: [] },
    winner: null,
    waveNumber: 0,
    battleArmyMode: null,
    log: [
      `Сценарий: ${scenario.name}. ${scenario.description}`,
      nationLogLine(players),
      `Настройки: карта ${settingsSummary.mapSizeLabel} (${map.width}×${map.height}), вода — ${settingsSummary.waterLabel}, армии — ${settingsSummary.battleArmyLabel}.`,
      'Перемирие отключено — атаки разрешены с первого хода.',
      'Победа — уничтожить все боевые отряды противника. Башни — оборонительные здания.',
    ],
  };

  state.battleArmyMode = setupBattleArmies(
    state,
    gameSettings.battleArmy,
    seed,
    (type, owner, x, y, upgrades) => spawnUnit(type, owner, x, y, upgrades),
    uid,
  );
  state.log.push(`Расстановка армий: ${battleArmyModeLabel(state.battleArmyMode)}.`);

  const expectedCombat = 10;
  const p1Combat = countCombatUnits(state, 'p1');
  const p2Combat = countCombatUnits(state, 'p2');
  if (p1Combat < expectedCombat || p2Combat < expectedCombat) {
    state.log.push(
      `Внимание: неполная расстановка армий (синие ${p1Combat}, красные ${p2Combat} из ${expectedCombat}).`,
    );
    console.error('Battle army setup incomplete', { p1Combat, p2Combat, seed });
  }

  initExplored(state);
  rebuildAllRoadNetworks(state);
  checkWinner(state);
  return state;
}

export function createInitialState(seed = 42, scenarioId = SCENARIO_IDS.CLASSIC, options = {}) {
  const scenario = getScenario(scenarioId);
  if (scenario.id === SCENARIO_IDS.BATTLE) {
    nextEntityId = 1;
    return createBattleInitialState(seed, scenario, options);
  }

  nextEntityId = 1;
  const gameSettings = normalizeGameSettings(options.gameSettings);
  const map = createMap(seed, { gameSettings });
  const startingResources = resolveStartingResources(gameSettings);
  const peaceTurns = resolvePeaceTurns(gameSettings);
  const settingsSummary = gameSettingsSummary(gameSettings);

  const players = initPlayers(startingResources, options);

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
    gameSettings,
    peaceTurns,
    peaceTurnsUsed: { p1: 0, p2: 0 },
    map,
    players,
    units,
    buildings,
    roads: { p1: [], p2: [] },
    manualRoads: { p1: [], p2: [] },
    winner: null,
    waveNumber: 0,
    log: [
      `Сценарий: ${scenario.name}. ${scenario.description}`,
      nationLogLine(players),
      `Настройки: карта ${settingsSummary.mapSizeLabel} (${map.width}×${map.height}), вода — ${settingsSummary.waterLabel}, ресурсы — ${settingsSummary.resourcesLabel}, старт — ${settingsSummary.startModeLabel}.`,
    ],
  };

  if (peaceTurns > 0) {
    state.log.push(
      `Первые ${peaceTurns} ходов перемирия каждому: стройте базу в своей половине (линия x=${peaceBorderX(state)}). Ходы можно отыграть подряд, без ожидания соперника.`,
      'Атаки запрещены, пока оба не завершат все ходы перемирия.',
    );
  } else {
    state.log.push('Перемирие отключено — атаки разрешены с первого хода.');
  }

  if (gameSettings.startMode === 'standard') {
    spawnStandardStart(state, 'p1', p1Base, tcStats.w, tcStats.h, players.p1.upgrades);
    spawnStandardStart(state, 'p2', p2Base, tcStats.w, tcStats.h, players.p2.upgrades);
    state.log.push('Стандартный старт: ферма, лесопилка, шахта, казарма и мушкетёр.');
  }

  initExplored(state);
  syncWorkerAssignments(state);
  rebuildAllRoadNetworks(state);
  return state;
}

function spawnUnit(type, owner, x, y, upgrades = {}) {
  const hp = getSpawnUnitHp(type, owner, upgrades);
  return {
    id: uid('u'),
    type,
    owner,
    x,
    y,
    hp,
    maxHp: hp,
    moved: false,
    acted: false,
    attacked: false,
    defending: false,
    roadsBuiltThisTurn: 0,
    rallyTarget: null,
    moveTarget: null,
  };
}

function processTurnMarches(state, playerId) {
  const rallied = processRallyMoves(state, playerId, performWorkerAssign);
  const marched = processMoveOrders(state, playerId);
  if (rallied > 0) {
    state.log.push(`Крестьяне движутся к точке сбора (${rallied}).`);
  }
  if (marched > 0) {
    state.log.push(`Юниты идут к цели (${marched}).`);
  }
}

function normalizeUnitFlags(unit) {
  if (unit.acted === undefined) {
    unit.acted = Boolean(unit.attacked);
  }
  if (unit.defending === undefined) {
    unit.defending = false;
  }
  if (unit.rallyTarget === undefined) {
    unit.rallyTarget = null;
  }
  if (unit.moveTarget === undefined) {
    unit.moveTarget = null;
  }
  if (unit.roadsBuiltThisTurn === undefined) {
    unit.roadsBuiltThisTurn = 0;
  }
}

function normalizeAllUnits(state) {
  for (const unit of state.units) {
    normalizeUnitFlags(unit);
  }
}

function resetPlayerTurnFlags(state, playerId) {
  for (const unit of state.units) {
    if (unit.owner !== playerId) continue;
    normalizeUnitFlags(unit);
    unit.moved = false;
    unit.acted = false;
    unit.roadsBuiltThisTurn = 0;
    unit.attacked = false;
    unit.defending = false;
  }
  for (const building of state.buildings) {
    if (building.owner !== playerId) continue;
    building.acted = false;
  }
}

function resetTurnFlags(state) {
  for (const unit of state.units) {
    normalizeUnitFlags(unit);
    unit.moved = false;
    unit.acted = false;
    unit.roadsBuiltThisTurn = 0;
    unit.attacked = false;
    unit.defending = false;
  }
  for (const building of state.buildings) {
    building.acted = false;
  }
}

function applyBuildingIncome(state, playerId) {
  for (const building of state.buildings) {
    if (building.owner !== playerId || building.hp <= 0) continue;
    if (!isWorkerBuilding(building.type)) continue;

    const yieldPer = getWorkerYield(state, playerId, building.type);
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

function calendarTurn(state) {
  if (isPeacePeriod(state)) return peaceCalendarTurn(state);
  return state.turn;
}

function spawnSurvivalWave(state) {
  const scenario = getScenario(state.scenario);
  if (state.scenario !== SCENARIO_IDS.SURVIVAL) return;
  if (!state.vsAi) return;
  const turn = calendarTurn(state);
  if (turn % scenario.waveInterval !== 0 || turn === 0) return;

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

export function countCombatUnits(state, playerId) {
  return state.units.filter(
    (u) => u.owner === playerId && u.hp > 0 && isCombatUnit(u.type),
  ).length;
}

function checkBattleWinner(state) {
  for (const playerId of ['p1', 'p2']) {
    if (countCombatUnits(state, playerId) === 0) {
      state.winner = playerId === 'p1' ? 'p2' : 'p1';
      state.log.push(`${state.players[state.winner].name} уничтожили армию противника!`);
      return;
    }
  }
}

function checkWinner(state) {
  if (state.scenario === SCENARIO_IDS.BATTLE) {
    checkBattleWinner(state);
    return;
  }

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

function applyRoundIncome(state, playerId) {
  const player = state.players[playerId];
  const income = resolveTurnIncome(state.gameSettings);
  const nationBonus = getNationTurnIncomeBonus(state.players[playerId]?.nationId);
  player.resources.gold += income.gold + (nationBonus.gold || 0);
  player.resources.food += income.food + (nationBonus.food || 0);
  player.resources.wood += income.wood + (nationBonus.wood || 0);
  trackGoldIncome(state, playerId, income.gold + (nationBonus.gold || 0));
  applyBuildingIncome(state, playerId);
}

function updateVisionForPlayer(state, playerId) {
  const { explored } = computeVision(state, playerId);
  state.explored[playerId] = [...explored];
}

function updateVisionBoth(state) {
  for (const playerId of ['p1', 'p2']) {
    updateVisionForPlayer(state, playerId);
  }
}

function finishPlayerPeaceTurn(next, playerId) {
  const limit = peaceTurnLimit(next);
  const used = playerPeaceTurnsUsed(next, playerId);
  if (used >= limit) {
    return { ok: false, error: 'Вы уже использовали все ходы перемирия.' };
  }

  if (!next.peaceTurnsUsed) next.peaceTurnsUsed = { p1: 0, p2: 0 };
  next.peaceTurnsUsed[playerId] = used + 1;

  applyRoundIncome(next, playerId);
  resetPlayerTurnFlags(next, playerId);
  syncWorkerAssignments(next);

  processTurnMarches(next, playerId);
  spawnSurvivalWave(next);
  updateVisionForPlayer(next, playerId);

  const remaining = limit - next.peaceTurnsUsed[playerId];
  if (remaining > 0) {
    next.log.push(
      `${next.players[playerId].name}: перемирие (${remaining} ход${remaining === 1 ? '' : remaining < 5 ? 'а' : 'ов'} осталось).`,
    );
  } else {
    next.log.push(`${next.players[playerId].name} завершили все ходы перемирия.`);
  }

  if (isWarPhase(next)) {
    transitionToWar(next);
  }

  return { ok: true };
}

function transitionToWar(next) {
  next.turn = peaceTurnLimit(next) + 1;
  next.currentPlayer = 'p1';
  resetTurnFlags(next);
  syncWorkerAssignments(next);
  applyRoundIncome(next, 'p1');
  processTurnMarches(next, 'p1');
  spawnSurvivalWave(next);
  updateVisionForPlayer(next, 'p1');
  next.log.push(`Перемирие окончено! Ход ${next.turn}: ${next.players.p1.name}.`);
  checkScenarioWinner(next);
}

function beginTurn(state) {
  resetTurnFlags(state);
  applyRoundIncome(state, state.currentPlayer);
  syncWorkerAssignments(state);
  processTurnMarches(state, state.currentPlayer);
  spawnSurvivalWave(state);
  state.log.push(`Ход ${state.turn}: ${state.players[state.currentPlayer].name}.`);
  updateVisionForPlayer(state, state.currentPlayer);
  checkScenarioWinner(state);
}

export function getLegalMoves(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (!unit || !isActivePlayer(state, unit.owner) || unit.moved || unit.hp <= 0) {
    return [];
  }
  if (unit.type === UNIT_TYPES.PEASANT && isPeasantAssigned(state, unitId)) {
    return [];
  }

  const stats = getEffectiveUnitStats(state, unit);
  const allowCell = isPeacePeriod(state) ? peaceCellFilter(state, unit.owner) : null;
  const roadTiles = playerRoadSet(state, unit.owner);
  const costs = reachableTiles(
    state.map,
    unit.x,
    unit.y,
    stats.move,
    state.buildings,
    allowCell,
    roadTiles,
  );
  const moves = [];

  for (const [key, cost] of costs.entries()) {
    if (cost === 0) continue;
    const [x, y] = key.split(',').map(Number);
    if (isPeacePeriod(state) && !isCellInPeaceZone(state, unit.owner, x, y)) continue;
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
  if (
    !unit ||
    !isActivePlayer(state, unit.owner) ||
    unit.acted ||
    unit.hp <= 0 ||
    isPeacePeriod(state)
  ) {
    return [];
  }

  const stats = getEffectiveUnitStats(state, unit);
  const range = getAttackRange(state, unit);
  const targets = [];

  for (const other of state.units) {
    if (other.owner === unit.owner || other.hp <= 0) continue;
    if (manhattan(unit, other) <= range) targets.push({ targetId: other.id, kind: 'unit' });
  }

  for (const building of state.buildings) {
    if (building.owner === unit.owner || building.hp <= 0) continue;
    if (minDistanceToBuilding(unit.x, unit.y, building) <= range) {
      targets.push({ targetId: building.id, kind: 'building' });
    }
  }

  return targets;
}

export function getLegalDefend(state, unitId) {
  const unit = state.units.find((u) => u.id === unitId);
  if (
    !unit ||
    !isActivePlayer(state, unit.owner) ||
    unit.acted ||
    unit.hp <= 0 ||
    unit.defending ||
    !isCombatUnit(unit.type) ||
    isPeacePeriod(state)
  ) {
    return [];
  }
  return [{ unitId: unit.id }];
}

export function peasantCanBuildRoad(peasant) {
  if (!peasant || peasant.type !== UNIT_TYPES.PEASANT || peasant.hp <= 0) return false;
  if (peasant.acted) return false;
  return (peasant.roadsBuiltThisTurn || 0) < ROADS_PER_PEASANT_TURN;
}

export function getLegalRoadSites(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (
    !peasant ||
    !isActivePlayer(state, peasant.owner) ||
    peasant.type !== UNIT_TYPES.PEASANT ||
    !peasantCanBuildRoad(peasant) ||
    peasant.hp <= 0 ||
    isPeasantAssigned(state, peasantId)
  ) {
    return [];
  }

  const resources = state.players[peasant.owner].resources;
  if (!canAfford(resources, ROAD_BUILD_COST)) return [];

  const sites = [];
  const seen = new Set();
  for (const n of neighbors8(peasant.x, peasant.y)) {
    const key = `${n.x},${n.y}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (!canPlaceRoad(state, peasant.owner, n.x, n.y)) continue;
    sites.push({ x: n.x, y: n.y });
  }
  return sites;
}

export function getLegalBuildSites(state, peasantId, buildingType) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (
    !peasant ||
    !isActivePlayer(state, peasant.owner) ||
    peasant.type !== UNIT_TYPES.PEASANT ||
    peasant.acted ||
    peasant.hp <= 0 ||
    isPeasantAssigned(state, peasantId)
  ) {
    return [];
  }
  if (!BUILD_COSTS[buildingType]) return [];

  const resources = state.players[peasant.owner].resources;
  const buildCost = getBuildingCost(state, peasant.owner, buildingType);
  if (!buildCost || !canAfford(resources, buildCost)) return [];

  const { w, h } = BUILDING_STATS[buildingType];
  const sites = [];
  const seen = new Set();
  const placeOpts = {
    ownerId: peasant.owner,
    buildRadius: state.gameSettings?.buildRadius ?? 2,
    state,
  };

  for (const anchor of buildAnchorsNearPeasant(peasant.x, peasant.y, buildingType)) {
    for (let ay = anchor.y - h + 1; ay <= anchor.y; ay += 1) {
      for (let ax = anchor.x - w + 1; ax <= anchor.x; ax += 1) {
        const key = `${ax},${ay}`;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!canPlaceFootprint(state.map, state.buildings, state.units, ax, ay, buildingType, placeOpts)) {
          continue;
        }
        if (
          isPeacePeriod(state) &&
          !footprintInPeaceZone(state, peasant.owner, buildingType, ax, ay)
        ) {
          continue;
        }
        const buildTarget = { type: buildingType, x: ax, y: ay };
        if (buildingType === BUILDING_TYPES.GOLD_MINE) {
          if (!isNearPeasantForBuild(peasant.x, peasant.y, buildTarget)) continue;
        } else if (!isNearPeasantForBuild(peasant.x, peasant.y, buildTarget)) {
          continue;
        }
        sites.push({ x: ax, y: ay });
      }
    }
  }

  return sites;
}

export function getLegalRepairs(state, peasantId) {
  const peasant = state.units.find((u) => u.id === peasantId);
  if (
    !peasant ||
    !isActivePlayer(state, peasant.owner) ||
    peasant.type !== UNIT_TYPES.PEASANT ||
    peasant.acted ||
    peasant.hp <= 0 ||
    isPeasantAssigned(state, peasantId)
  ) {
    return [];
  }

  const resources = state.players[peasant.owner].resources;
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
    !isActivePlayer(state, playerId) ||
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
      peasant.acted ||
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
    !isActivePlayer(state, peasant.owner) ||
    peasant.type !== UNIT_TYPES.PEASANT ||
    peasant.acted ||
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
  if (!peasant || !isActivePlayer(state, peasant.owner) || peasant.hp <= 0) {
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
  const canAssign = building.owner === playerId && isActivePlayer(state, playerId);

  const assignable = [];
  if (canAssign && countActiveWorkers(state, building) < workerCapacity(state, building)) {
    for (const peasant of state.units) {
      if (
        peasant.owner !== playerId ||
        peasant.type !== UNIT_TYPES.PEASANT ||
        peasant.acted ||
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
  const allowedTypes = UPGRADES_BY_BUILDING[building?.type];
  if (
    !building ||
    !allowedTypes?.length ||
    building.owner !== playerId ||
    building.hp <= 0 ||
    building.acted ||
    !isActivePlayer(state, playerId)
  ) {
    return [];
  }

  const upgrades = state.players[playerId].upgrades;
  const resources = state.players[playerId].resources;
  const options = [];

  for (const type of allowedTypes) {
    if (upgrades[type]) continue;
    const cost = getUpgradeCost(state, playerId, type);
    if (!cost || !canAfford(resources, cost)) continue;
    options.push({ upgradeType: type, cost, info: UPGRADE_INFO[type] });
  }
  return options;
}

function recruitAllowed(state, building, unitType, playerId) {
  const upgrades = state.players[playerId].upgrades;
  const nationId = state.players[playerId]?.nationId;
  const base = {
    [BUILDING_TYPES.TOWN_CENTER]: [UNIT_TYPES.PEASANT],
    [BUILDING_TYPES.BARRACKS]: [
      UNIT_TYPES.MUSKETEER,
      UNIT_TYPES.PIKEMAN,
      ...(upgrades[UPGRADE_TYPES.GRENADE_TECH] || nationGrantsGrenadiers(nationId)
        ? [UNIT_TYPES.GRENADIER]
        : []),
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

function applyDamageToUnit(state, attackerName, target, rawDamage) {
  let damage = rawDamage;
  if (target.defending) {
    const nationMult = nationDefendDamageTakenMult(state.players[target.owner]?.nationId);
    const mult = nationMult ?? DEFEND_DAMAGE_TAKEN_MULT;
    damage = Math.max(1, Math.round(damage * mult));
  }
  const reduction = getIncomingDamageReduction(state, target);
  if (reduction > 0) {
    damage = Math.max(1, damage - reduction);
  }
  resolveUnitDamage(state, attackerName, target, damage);
}

function resolveBuildingDamage(state, attackerName, target, damage) {
  target.hp -= damage;
  const bName = BUILDING_STATS[target.type].name;
  if (target.hp <= 0) state.log.push(`${attackerName} разрушил ${bName}.`);
  else state.log.push(`${attackerName} повредил ${bName} (−${damage} HP).`);
  syncWorkerAssignments(state);
  checkWinner(state);
}

function resolveUnitDamage(state, attackerName, target, damage) {
  target.hp -= damage;
  if (target.hp <= 0) {
    state.log.push(`${attackerName} уничтожил ${UNIT_STATS[target.type].name}.`);
  } else {
    state.log.push(`${attackerName} ранил ${UNIT_STATS[target.type].name} (−${damage} HP).`);
  }
  syncWorkerAssignments(state);
  checkWinner(state);
}

function towerTargetsInRange(state, tower, ownerId) {
  const stats = BUILDING_STATS[tower.type];
  if (!stats?.attack || !stats?.range) return [];

  const cells = footprintCells(tower);
  const targets = [];

  for (const other of state.units) {
    if (other.owner === ownerId || other.hp <= 0) continue;
    for (const cell of cells) {
      if (manhattan(cell, other) <= stats.range) {
        targets.push({ kind: 'unit', entity: other, dist: manhattan(cell, other) });
        break;
      }
    }
  }

  for (const building of state.buildings) {
    if (building.owner === ownerId || building.hp <= 0) continue;
    for (const cell of cells) {
      if (minDistanceToBuilding(cell.x, cell.y, building) <= stats.range) {
        targets.push({
          kind: 'building',
          entity: building,
          dist: minDistanceToBuilding(cell.x, cell.y, building),
        });
        break;
      }
    }
  }

  targets.sort((a, b) => a.dist - b.dist);
  return targets;
}

function resolveTowerFire(state, playerId) {
  if (isPeacePeriod(state)) return;

  for (const tower of state.buildings) {
    if (tower.owner !== playerId || tower.hp <= 0) continue;
    const stats = BUILDING_STATS[tower.type];
    if (!stats?.attack) continue;

    const targets = towerTargetsInRange(state, tower, playerId);
    if (targets.length === 0) continue;

    const pick = targets[0];
    const damage = stats.attack;
    const towerName = BUILDING_STATS[tower.type].name;

    if (pick.kind === 'unit') {
      applyDamageToUnit(state, towerName, pick.entity, damage);
    } else {
      resolveBuildingDamage(state, towerName, pick.entity, damage);
    }
  }
}

function resolveAttack(state, attacker, target, targetKind) {
  const stats = getEffectiveUnitStats(state, attacker);
  let damage = stats.attack;
  if (attacker.defending) {
    damage = Math.max(1, Math.round(damage * DEFEND_DAMAGE_DEALT_MULT));
  }
  if (attacker.moved && isCombatUnit(attacker.type)) {
    damage += nationStrikeAfterMoveBonus(state.players[attacker.owner]?.nationId);
  }

  if (targetKind === 'unit') {
    damage = Math.round(damage * combatMultiplier(state, attacker.type, target.type, attacker.owner));
    applyDamageToUnit(state, UNIT_STATS[attacker.type].name, target, damage);
  } else {
    resolveBuildingDamage(state, UNIT_STATS[attacker.type].name, target, damage);
  }

  if (stats.splash) {
    for (const near of state.units) {
      if (near.id === target.id || near.hp <= 0) continue;
      if (manhattan(target, near) === 1) {
        applyDamageToUnit(
          state,
          UNIT_STATS[attacker.type].name,
          near,
          Math.round(damage * 0.5),
        );
      }
    }
  }

  attacker.defending = false;
  attacker.acted = true;
  attacker.attacked = true;
  syncWorkerAssignments(state);
  checkWinner(state);
}

export function applyAction(state, playerId, action) {
  if (state.winner) return { ok: false, error: 'Игра уже окончена.' };
  if (!isActivePlayer(state, playerId)) {
    return { ok: false, error: isPeacePeriod(state) ? 'Ожидайте соперника — ваши ходы перемирия закончены.' : 'Сейчас не ваш ход.' };
  }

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
      unit.defending = false;
      unit.rallyTarget = null;
      unit.moveTarget = null;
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
    case 'defend': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit) return { ok: false, error: 'Юнит не найден.' };
      const legal = getLegalDefend(next, unit.id);
      if (!legal.length) return { ok: false, error: 'Нельзя держать позицию.' };
      unit.defending = true;
      unit.acted = true;
      next.log.push(`${UNIT_STATS[unit.type].name} держит позицию (−50% получаемого и наносимого урона).`);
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
      if (isPeacePeriod(next) && !isCellInPeaceZone(next, playerId, spawn.x, spawn.y)) {
        return { ok: false, error: 'В перемирие нельзя выставлять юнитов за линией фронта.' };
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
      if (townPeasant) {
        if (!rallySpawn) {
          applyRallyToNewPeasant(unit, building);
          if (unit.rallyTarget) {
            stepPeasantTowardRally(next, unit, performWorkerAssign);
          }
        }
      } else {
        building.acted = true;
        if (!rallySpawn) {
          applyRecruitMoveOrder(unit, building);
        }
      }
      next.log.push(`Нанят ${UNIT_STATS[action.unitType].name}.`);
      break;
    }
    case 'recruit_squad': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (building.acted) {
        return { ok: false, error: 'Здание уже действовало в этом ходу.' };
      }

      const legal = getLegalRecruitSquads(next, building.id, playerId, {
        recruitAllowed,
        getRecruitCost,
        countPopulation,
        maxPopulation,
      });
      const pick = legal.find((s) => s.squadId === action.squadId);
      if (!pick) return { ok: false, error: 'Отряд недоступен.' };

      const resources = next.players[playerId].resources;
      spend(resources, pick.cost);
      building.acted = true;

      const names = [];
      for (let i = 0; i < pick.units.length; i += 1) {
        const unitType = pick.units[i];
        const spawn = pick.spawns[i];
        const unit = spawnUnit(
          unitType,
          playerId,
          spawn.x,
          spawn.y,
          next.players[playerId].upgrades,
        );
        next.units.push(unit);
        const buildingRally = getBuildingRally(building);
        const spawnedOnRally =
          buildingRally &&
          spawn.x === buildingRally.x &&
          spawn.y === buildingRally.y;
        if (!spawnedOnRally) {
          applyRecruitMoveOrder(unit, building);
        }
        names.push(UNIT_STATS[unitType].name);
      }
      next.log.push(`Нанят отряд: ${names.join(', ')}.`);
      break;
    }
    case 'set_rally': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (!isRecruitBuilding(building.type)) {
        return { ok: false, error: 'Точку сбора можно ставить только у зданий найма.' };
      }
      if (!isValidRallyTarget(next, playerId, action.x, action.y)) {
        return { ok: false, error: 'Нельзя поставить точку сбора здесь.' };
      }
      building.rally = { x: action.x, y: action.y };
      const targetBuilding = workerBuildingAtRallyCell(next, playerId, action.x, action.y);
      if (building.type !== BUILDING_TYPES.TOWN_CENTER) {
        next.log.push(`Точка сбора у ${BUILDING_STATS[building.type].name}: (${action.x}, ${action.y}).`);
      } else if (targetBuilding) {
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
      if (!isRecruitBuilding(building.type)) {
        return { ok: false, error: 'Точку сбора можно снять только у зданий найма.' };
      }
      delete building.rally;
      next.log.push('Точка сбора снята.');
      break;
    }
    case 'cancel_rally_march':
    case 'cancel_march': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit) return { ok: false, error: 'Юнит не найден.' };
      if (!canCancelMarch(next, unit.id)) {
        return { ok: false, error: 'Нельзя отменить марш.' };
      }
      const hadRally = Boolean(unit.rallyTarget);
      const hadMove = Boolean(unit.moveTarget);
      unit.rallyTarget = null;
      unit.moveTarget = null;
      if (hadRally) {
        next.log.push(`${UNIT_STATS[unit.type].name} больше не идёт к точке сбора.`);
      } else if (hadMove) {
        next.log.push(`${UNIT_STATS[unit.type].name} больше не идёт к цели.`);
      }
      break;
    }
    case 'set_move_order': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== playerId) {
        return { ok: false, error: 'Юнит недоступен.' };
      }
      if (unit.acted) return { ok: false, error: 'Юнит уже использовал действие.' };
      if (unit.type === UNIT_TYPES.PEASANT && isPeasantAssigned(next, unit.id)) {
        return { ok: false, error: 'Крестьянин занят на добыче.' };
      }
      if (!isValidMoveOrderTarget(next, playerId, unit, action.x, action.y)) {
        return { ok: false, error: 'Нельзя идти сюда.' };
      }
      unit.moveTarget = { x: action.x, y: action.y };
      unit.rallyTarget = null;
      unit.defending = false;
      unit.acted = true;
      next.log.push(
        `${UNIT_STATS[unit.type].name} идёт к (${action.x}, ${action.y}) — по ${UNIT_STATS[unit.type].move} кл./ход.`,
      );
      break;
    }
    case 'cancel_move_order': {
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit) return { ok: false, error: 'Юнит не найден.' };
      if (!canCancelMoveOrder(next, unit.id)) {
        return { ok: false, error: 'Нет приказа на перемещение.' };
      }
      unit.moveTarget = null;
      next.log.push(`${UNIT_STATS[unit.type].name} больше не идёт к цели.`);
      break;
    }
    case 'upgrade': {
      const building = next.buildings.find((b) => b.id === action.buildingId);
      if (!building || building.owner !== playerId) {
        return { ok: false, error: 'Здание недоступно.' };
      }
      if (!UPGRADES_BY_BUILDING[building.type]) {
        return { ok: false, error: 'Улучшения недоступны в этом здании.' };
      }
      if (building.acted) return { ok: false, error: 'Ратуша уже действовала в этом ходу.' };

      const legal = getLegalUpgrades(next, building.id, playerId);
      const pick = legal.find((u) => u.upgradeType === action.upgradeType);
      if (!pick) return { ok: false, error: 'Улучшение недоступно.' };

      const resources = next.players[playerId].resources;
      spend(resources, pick.cost);
      next.players[playerId].upgrades[action.upgradeType] = true;
      building.acted = true;
      applyUpgradeRetroactive(next, playerId, action.upgradeType);

      next.log.push(`Куплено улучшение: ${UPGRADE_INFO[action.upgradeType].name}.`);
      break;
    }
    case 'build': {
      const peasant = next.units.find((u) => u.id === action.peasantId);
      if (!peasant || peasant.type !== UNIT_TYPES.PEASANT) {
        return { ok: false, error: 'Нужен крестьянин.' };
      }
      if (peasant.acted) return { ok: false, error: 'Крестьянин уже использовал действие.' };
      if (!BUILD_COSTS[action.buildingType]) return { ok: false, error: 'Неизвестное здание.' };

      const resources = next.players[playerId].resources;
      const buildCost = getBuildingCost(next, playerId, action.buildingType);
      if (!buildCost || !canAfford(resources, buildCost)) {
        return { ok: false, error: 'Недостаточно ресурсов.' };
      }
      if (!canPlaceFootprint(next.map, next.buildings, next.units, action.x, action.y, action.buildingType, {
        ownerId: playerId,
        buildRadius: next.gameSettings?.buildRadius ?? 2,
        state: next,
      })) {
        return { ok: false, error: 'Нельзя построить здесь.' };
      }
      if (
        isPeacePeriod(next) &&
        !footprintInPeaceZone(next, playerId, action.buildingType, action.x, action.y)
      ) {
        return { ok: false, error: 'В перемирие нельзя строить за линией фронта.' };
      }
      const buildTarget = { type: action.buildingType, x: action.x, y: action.y };
      if (action.buildingType === BUILDING_TYPES.GOLD_MINE) {
        if (!isNearPeasantForBuild(peasant.x, peasant.y, buildTarget)) {
          return { ok: false, error: 'Крестьянин должен стоять рядом с месторождением.' };
        }
      } else if (!isNearPeasantForBuild(peasant.x, peasant.y, buildTarget)) {
        return { ok: false, error: 'Слишком далеко от крестьянина.' };
      }

      spend(resources, buildCost);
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
      peasant.acted = true;
      next.log.push(`Построена ${BUILDING_STATS[action.buildingType].name}.`);
      rebuildRoadNetwork(next, playerId);
      break;
    }
    case 'build_road': {
      const peasant = next.units.find((u) => u.id === action.peasantId);
      if (!peasant || peasant.type !== UNIT_TYPES.PEASANT) {
        return { ok: false, error: 'Нужен крестьянин.' };
      }
      if (!peasantCanBuildRoad(peasant)) {
        return { ok: false, error: 'Крестьянин уже проложил дороги в этом ходу.' };
      }
      if (!canAfford(next.players[playerId].resources, ROAD_BUILD_COST)) {
        return { ok: false, error: 'Недостаточно ресурсов.' };
      }
      const legal = getLegalRoadSites(next, peasant.id);
      if (!legal.some((s) => s.x === action.x && s.y === action.y)) {
        return { ok: false, error: 'Нельзя проложить дорогу здесь.' };
      }
      spend(next.players[playerId].resources, ROAD_BUILD_COST);
      addManualRoadTile(next, playerId, action.x, action.y);
      peasant.roadsBuiltThisTurn = (peasant.roadsBuiltThisTurn || 0) + 1;
      if (peasant.roadsBuiltThisTurn >= ROADS_PER_PEASANT_TURN) {
        peasant.acted = true;
      }
      next.log.push('Проложена дорога.');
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
      peasant.acted = true;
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
      peasant.acted = true;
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
      if (isPeacePeriod(next)) {
        const result = finishPlayerPeaceTurn(next, playerId);
        if (!result.ok) return result;
      } else {
        resolveTowerFire(next, playerId);
        next.currentPlayer = next.currentPlayer === 'p1' ? 'p2' : 'p1';
        if (next.currentPlayer === 'p1') next.turn += 1;
        beginTurn(next);
      }
      checkWinner(next);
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
    battleArmyMode: state.battleArmyMode || null,
    waveNumber: state.waveNumber || 0,
    map: state.map,
    roads: filterRoadsForViewer(state, viewerId, explored),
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
    peace: {
      active: isPeacePeriod(state),
      limit: peaceTurnLimit(state),
      used: {
        p1: playerPeaceTurnsUsed(state, 'p1'),
        p2: playerPeaceTurnsUsed(state, 'p2'),
      },
      myRemaining: playerPeaceTurnsRemaining(state, viewerId),
      opponentRemaining: playerPeaceTurnsRemaining(
        state,
        viewerId === 'p1' ? 'p2' : 'p1',
      ),
      waitingForOpponent: isWaitingForPeaceOpponent(state, viewerId),
      borderX: peaceBorderX(state),
    },
    gameSettings: state.gameSettings,
    settingsSummary: gameSettingsSummary(state.gameSettings),
    canAct: isActivePlayer(state, viewerId),
    population: {
      current: countPopulation(state, viewerId),
      max: maxPopulation(state, viewerId),
    },
    legal:
      isActivePlayer(state, viewerId) && !state.winner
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
            defend: Object.fromEntries(
              state.units
                .filter((u) => u.owner === viewerId && u.hp > 0)
                .map((u) => [u.id, getLegalDefend(state, u.id)]),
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
                    isRecruitBuilding(b.type) &&
                    b.hp > 0,
                )
                .map((b) => [b.id, getLegalRallyTargets(state, viewerId)]),
            ),
            recruitSquads: Object.fromEntries(
              state.buildings
                .filter(
                  (b) =>
                    b.owner === viewerId &&
                    b.type === BUILDING_TYPES.BARRACKS &&
                    b.hp > 0,
                )
                .map((b) => [
                  b.id,
                  getLegalRecruitSquads(state, b.id, viewerId, {
                    recruitAllowed,
                    getRecruitCost,
                    countPopulation,
                    maxPopulation,
                  }),
                ]),
            ),
            moveOrderTargets: Object.fromEntries(
              state.units
                .filter((u) => u.owner === viewerId && u.hp > 0)
                .map((u) => [u.id, getLegalMoveOrderTargets(state, u.id)]),
            ),
            cancelMarch: Object.fromEntries(
              state.units
                .filter((u) => u.owner === viewerId && u.hp > 0)
                .map((u) => [u.id, canCancelMarch(state, u.id) ? [{ unitId: u.id }] : []]),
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
                    UPGRADES_BY_BUILDING[b.type] &&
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
            buildSites: Object.fromEntries(
              state.units
                .filter(
                  (u) =>
                    u.owner === viewerId && u.hp > 0 && u.type === UNIT_TYPES.PEASANT,
                )
                .map((u) => [
                  u.id,
                  Object.fromEntries(
                    Object.keys(BUILD_COSTS).map((type) => [
                      type,
                      getLegalBuildSites(state, u.id, type),
                    ]),
                  ),
                ]),
            ),
            roadSites: Object.fromEntries(
              state.units
                .filter(
                  (u) =>
                    u.owner === viewerId && u.hp > 0 && u.type === UNIT_TYPES.PEASANT,
                )
                .map((u) => [u.id, getLegalRoadSites(state, u.id)]),
            ),
          }
        : null,
  };
}
