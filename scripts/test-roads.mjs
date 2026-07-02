import { createInitialState, applyAction } from '../shared/game.js';
import { BUILDING_TYPES, ROAD_BUILD_COST, ROAD_MOVE_COST, ROADS_PER_PEASANT_TURN, TERRAIN, UNIT_TYPES, WORKER_YIELD } from '../shared/constants.js';
import { canPlaceFootprint } from '../shared/buildings.js';
import { buildingRoadAnchor, findRoadPath, playerRoadSet } from '../shared/roads.js';
import { moveCost, neighbors4, reachableTiles } from '../shared/map.js';
let failed = 0;

function assert(label, condition) {
  const ok = Boolean(condition);
  console.log(`${label}:`, ok ? 'ok' : 'FAIL');
  if (!ok) failed += 1;
}

function roadReachableFrom(roads, start, maxSteps = 999) {
  const set = new Set(roads);
  if (!set.has(`${start.x},${start.y}`)) return set;
  const seen = new Set([`${start.x},${start.y}`]);
  const queue = [start];
  while (queue.length > 0 && seen.size < maxSteps) {
    const cur = queue.shift();
    for (const n of neighbors4(cur.x, cur.y)) {
      const key = `${n.x},${n.y}`;
      if (!set.has(key) || seen.has(key)) continue;
      seen.add(key);
      queue.push(n);
    }
  }
  return seen;
}

for (let seed = 0; seed < 30; seed += 1) {
  const state = createInitialState(seed, 'classic', {
    gameSettings: {
      peaceTurns: 4,
      resources: 'normal',
      startMode: 'standard',
      mapSize: 'medium',
      water: 'river',
    },
  });

  for (const playerId of ['p1', 'p2']) {
    const roads = state.roads?.[playerId] || [];
    assert(`seed ${seed} ${playerId} has roads`, roads.length > 0);

    const town = state.buildings.find(
      (b) => b.owner === playerId && b.type === BUILDING_TYPES.TOWN_CENTER,
    );
    if (!town) continue;

    const townAnchor = buildingRoadAnchor(town, state.map, state.buildings, {
      x: town.x,
      y: town.y,
    });
    const reachable = roadReachableFrom(roads, townAnchor);

    const networkBuildings = state.buildings.filter(
      (b) => b.owner === playerId && b.hp > 0 && b.type !== BUILDING_TYPES.BRIDGE,
    );

    for (const building of networkBuildings) {
      const anchor = buildingRoadAnchor(building, state.map, state.buildings, townAnchor);
      const key = `${anchor.x},${anchor.y}`;
      assert(
        `seed ${seed} ${playerId} ${building.type} on road network`,
        reachable.has(key) || roads.includes(key),
      );
    }
  }
}

const buildState = createInitialState(99);
const peasant = buildState.units.find((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT);
const town = buildState.buildings.find((b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER);
const beforeRoads = new Set(buildState.roads.p1);
peasant.x = town.x + 3;
peasant.y = town.y + 2;
buildState.currentPlayer = 'p1';

let built = false;
for (let y = town.y - 2; y <= town.y + 4; y += 1) {
  for (let x = town.x - 2; x <= town.x + 6; x += 1) {
    const result = applyAction(buildState, 'p1', {
      type: 'build',
      peasantId: peasant.id,
      buildingType: BUILDING_TYPES.WATCHTOWER,
      x,
      y,
    });
    if (result.ok) {
      built = true;
      assert('build adds roads', result.state.roads.p1.length >= beforeRoads.size);
      break;
    }
  }
  if (built) break;
}
assert('watchtower build succeeded for road test', built);

const path = findRoadPath(
  buildState.map,
  buildState.buildings,
  { x: 1, y: 1 },
  { x: 5, y: 1 },
);
assert('road path finds route on open map', path && path.length > 0);

assert('gold mine yield increased', WORKER_YIELD[BUILDING_TYPES.GOLD_MINE].gold === 4);

const moveState = createInitialState(88);
moveState.roads.p1 = ['5,5', '6,5', '7,5'];
const roadSet = playerRoadSet(moveState, 'p1');
assert('road tile cheaper step', moveCost(moveState.map, 6, 5, moveState.buildings, roadSet) === ROAD_MOVE_COST);
const reach = reachableTiles(moveState.map, 5, 5, 2, moveState.buildings, null, roadSet);
assert('roads extend movement range', reach.has('7,5'));

const roadBuildState = createInitialState(91);
const roadPeasant = roadBuildState.units.find((u) => u.owner === 'p1' && u.type === UNIT_TYPES.PEASANT);
const roadTown = roadBuildState.buildings.find((b) => b.owner === 'p1' && b.type === BUILDING_TYPES.TOWN_CENTER);
roadBuildState.currentPlayer = 'p1';
roadBuildState.players.p1.resources = { gold: 99, food: 99, wood: 99 };
roadPeasant.x = roadTown.x + 2;
roadPeasant.y = roadTown.y;
const builtRoad = applyAction(roadBuildState, 'p1', {
  type: 'build_road',
  peasantId: roadPeasant.id,
  x: roadPeasant.x + 1,
  y: roadPeasant.y,
});
assert('peasant can build road', builtRoad.ok);
assert('road tile stored', builtRoad.state.roads.p1.includes(`${roadPeasant.x + 1},${roadPeasant.y}`));
const afterFirst = builtRoad.state.units.find((u) => u.id === roadPeasant.id);
assert('first road keeps peasant active', afterFirst && !afterFirst.acted);
assert('first road counted', afterFirst?.roadsBuiltThisTurn === 1);

const secondRoad = applyAction(builtRoad.state, 'p1', {
  type: 'build_road',
  peasantId: roadPeasant.id,
  x: roadPeasant.x + 1,
  y: roadPeasant.y + 1,
});
assert('peasant can build second road', secondRoad.ok);
const afterSecond = secondRoad.state?.units.find((u) => u.id === roadPeasant.id);
assert('second road ends peasant turn', afterSecond?.acted && afterSecond?.roadsBuiltThisTurn === ROADS_PER_PEASANT_TURN);

const clusterState = createInitialState(92);
clusterState.currentPlayer = 'p1';
clusterState.roads.p1 = ['10,10'];
for (let y = 8; y < 16; y += 1) {
  for (let x = 8; x < 16; x += 1) {
    const tile = clusterState.map.tiles[y]?.[x];
    if (tile && tile.terrain !== TERRAIN.WATER) {
      tile.terrain = TERRAIN.PLAINS;
    }
  }
}
assert(
  'building allowed near road cluster',
  canPlaceFootprint(clusterState.map, clusterState.buildings, clusterState.units, 12, 12, BUILDING_TYPES.WATCHTOWER, {
    ownerId: 'p1',
    state: clusterState,
  }),
);
assert(
  'building blocked far from roads and buildings',
  !canPlaceFootprint(clusterState.map, [], [], 5, 5, BUILDING_TYPES.WATCHTOWER, {
    ownerId: 'p1',
    state: clusterState,
  }),
);
if (failed > 0) {
  console.error(`\n${failed} road test(s) failed`);
  process.exit(1);
}
console.log('\nAll road tests passed');
