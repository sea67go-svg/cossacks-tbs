import { createInitialState, applyAction, getLegalAttacks, getLegalBuildSites } from '../shared/game.js';
import { BUILDING_TYPES, STARTING_RESOURCES, UNIT_TYPES } from '../shared/constants.js';
import { canPlaceFootprint } from '../shared/buildings.js';
import { createMap, findPlayerBaseLayout, footprintClearOfForest, START_FARM_LUMBER_GAP, START_LUMBER_FOREST_CELLS } from '../shared/map.js';
import { BUILDING_STATS } from '../shared/constants.js';
import { WATER_PRESETS } from '../shared/gameSettings.js';
import { isPeacePeriod, peaceBorderX } from '../shared/peace.js';
import { workerCapacity } from '../shared/workers.js';

let failed = 0;

function assert(label, condition) {
  const ok = Boolean(condition);
  console.log(`${label}:`, ok ? 'ok' : 'FAIL');
  if (!ok) failed += 1;
}

// Peace off allows attacks after war phase begins
const noPeace = createInitialState(1, 'classic', {
  gameSettings: { peaceTurns: 0, resources: 'normal', startMode: 'minimal', mapSize: 'medium', water: 'river' },
});
assert('peaceTurns 0 disables peace', !isPeacePeriod(noPeace));

// Low resources
const lowRes = createInitialState(2, 'classic', {
  gameSettings: { peaceTurns: 4, resources: 'low', startMode: 'minimal', mapSize: 'medium', water: 'river' },
});
assert(
  'low resources reduce starting gold',
  lowRes.players.p1.resources.gold < STARTING_RESOURCES.gold,
);

// Standard start
const standard = createInitialState(3, 'classic', {
  gameSettings: { peaceTurns: 4, resources: 'normal', startMode: 'standard', mapSize: 'medium', water: 'river' },
});
const p1Buildings = standard.buildings.filter((b) => b.owner === 'p1');
const p1Units = standard.units.filter((u) => u.owner === 'p1');
assert('standard has farm', p1Buildings.some((b) => b.type === BUILDING_TYPES.FARM));
assert('standard has barracks', p1Buildings.some((b) => b.type === BUILDING_TYPES.BARRACKS));
assert('standard has musketeer', p1Units.some((u) => u.type === UNIT_TYPES.MUSKETEER));
assert('standard has extra peasant', p1Units.filter((u) => u.type === UNIT_TYPES.PEASANT).length >= 2);

function minChebyshevBetweenBuildings(a, b) {
  const aw = BUILDING_STATS[a.type].w;
  const ah = BUILDING_STATS[a.type].h;
  const bw = BUILDING_STATS[b.type].w;
  const bh = BUILDING_STATS[b.type].h;
  let min = Infinity;
  for (let dy = 0; dy < ah; dy += 1) {
    for (let dx = 0; dx < aw; dx += 1) {
      for (let dy2 = 0; dy2 < bh; dy2 += 1) {
        for (let dx2 = 0; dx2 < bw; dx2 += 1) {
          const d = Math.max(
            Math.abs(a.x + dx - (b.x + dx2)),
            Math.abs(a.y + dy - (b.y + dy2)),
          );
          if (d < min) min = d;
        }
      }
    }
  }
  return min;
}

for (let seed = 0; seed < 50; seed += 1) {
  const startState = createInitialState(seed, 'classic', {
    gameSettings: { peaceTurns: 4, resources: 'normal', startMode: 'standard', mapSize: 'medium', water: 'river' },
  });
  for (const playerId of ['p1', 'p2']) {
    const farm = startState.buildings.find(
      (b) => b.owner === playerId && b.type === BUILDING_TYPES.FARM,
    );
    const lumber = startState.buildings.find(
      (b) => b.owner === playerId && b.type === BUILDING_TYPES.LUMBER_MILL,
    );
    const barracks = startState.buildings.find(
      (b) => b.owner === playerId && b.type === BUILDING_TYPES.BARRACKS,
    );
    if (!farm) continue;
    const { w, h } = BUILDING_STATS[BUILDING_TYPES.FARM];
    assert(
      `seed ${seed} ${playerId} farm not on forest`,
      footprintClearOfForest(startState.map, farm.x, farm.y, w, h, 1),
    );
    if (lumber) {
      assert(
        `seed ${seed} ${playerId} farm away from lumber`,
        minChebyshevBetweenBuildings(farm, lumber) >= START_FARM_LUMBER_GAP,
      );
      assert(
        `seed ${seed} ${playerId} lumber forest cells`,
        workerCapacity(startState, lumber) === START_LUMBER_FOREST_CELLS,
      );
    }
    if (barracks) {
      const bw = BUILDING_STATS[BUILDING_TYPES.BARRACKS].w;
      const bh = BUILDING_STATS[BUILDING_TYPES.BARRACKS].h;
      assert(
        `seed ${seed} ${playerId} barracks not in forest`,
        footprintClearOfForest(startState.map, barracks.x, barracks.y, bw, bh, 0),
      );
      if (lumber) {
        assert(
          `seed ${seed} ${playerId} barracks away from lumber`,
          minChebyshevBetweenBuildings(barracks, lumber) >= START_FARM_LUMBER_GAP,
        );
      }
    }
  }
}

// Map sizes and water presets
for (const mapSize of ['small', 'medium', 'large']) {
  const state = createInitialState(10, 'classic', {
    gameSettings: { peaceTurns: 4, resources: 'normal', startMode: 'minimal', mapSize, water: 'river' },
  });
  assert(`${mapSize} map has tiles`, state.map.tiles.length > 0);
  assert(`${mapSize} border half`, peaceBorderX(state) === Math.floor(state.map.width / 2));
}

for (const water of WATER_PRESETS) {
  const map = createMap(42, { gameSettings: { mapSize: 'medium', water } });
  assert(`water preset ${water}`, map.tiles.length > 0);
}

// Town hall sites (internal spawn layout)
const mapSites = createMap(55, { gameSettings: { mapSize: 'medium', water: 'river' } });
const leftLayout = findPlayerBaseLayout(mapSites, 'left', 3, 2);
const rightLayout = findPlayerBaseLayout(mapSites, 'right', 3, 2);
assert('left spawn layout', leftLayout.townX >= 0);
assert('right spawn layout', rightLayout.townX >= 0);

// Build cluster radius
let buildState = createInitialState(20);
const peasant = buildState.units.find((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT);
const town = buildState.buildings.find((b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER);
peasant.x = town.x + 5;
peasant.y = town.y + 5;
const farFarmOk = canPlaceFootprint(
  buildState.map,
  buildState.buildings,
  buildState.units,
  peasant.x,
  peasant.y,
  BUILDING_TYPES.FARM,
  { ownerId: 'p1' },
);
assert('farm far from base rejected', !farFarmOk);

peasant.x = town.x + 2;
peasant.y = town.y;
const nearSites = getLegalBuildSites(buildState, peasant.id, BUILDING_TYPES.FARM);
assert('farm near base has legal sites', nearSites.length > 0);

let tcOk = false;
const border = peaceBorderX(buildState);
for (let y = 0; y < buildState.map.height && !tcOk; y += 1) {
  for (let x = 0; x < border && !tcOk; x += 1) {
    tcOk = canPlaceFootprint(
      buildState.map,
      buildState.buildings,
      buildState.units,
      x,
      y,
      BUILDING_TYPES.TOWN_CENTER,
      { ownerId: 'p1' },
    );
  }
}
assert('town center anywhere without cluster rule', tcOk);

if (buildState.map.goldDeposits?.length) {
  const deposit = buildState.map.goldDeposits[0];
  const farMineOk = canPlaceFootprint(
    buildState.map,
    buildState.buildings,
    buildState.units,
    deposit.x,
    deposit.y,
    BUILDING_TYPES.GOLD_MINE,
    { ownerId: 'p1' },
  );
  assert('gold mine on deposit without cluster rule', farMineOk);
}

// Tower auto-fire
let towerState = createInitialState(30, 'classic', {
  gameSettings: { peaceTurns: 0, resources: 'normal', startMode: 'minimal', mapSize: 'medium', water: 'none' },
});
towerState.turn = 5;
towerState.currentPlayer = 'p1';
towerState.peaceTurnsUsed = { p1: 0, p2: 0 };

const enemy = towerState.units.find((u) => u.owner === 'p2');
const beforeHp = enemy.hp;
towerState.buildings.push({
  id: 'tower_test',
  type: BUILDING_TYPES.WATCHTOWER,
  owner: 'p1',
  x: enemy.x - 1,
  y: enemy.y,
  hp: 12,
  acted: false,
});
towerState.units = towerState.units.filter((u) => u.owner !== 'p1' || u.type === UNIT_TYPES.PEASANT);

const endTurn = applyAction(towerState, 'p1', { type: 'end_turn' });
assert('tower end turn ok', endTurn.ok);
assert('tower damaged enemy', endTurn.state.units.find((u) => u.id === enemy.id).hp < beforeHp);

console.log(`\n${failed === 0 ? 'All game-settings tests passed' : `${failed} failed`}`);
process.exit(failed > 0 ? 1 : 0);
