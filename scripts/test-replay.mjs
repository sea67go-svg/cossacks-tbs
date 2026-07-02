import {
  createInitialState,
  applyAction,
} from '../shared/game.js';
import {
  appendReplayAction,
  buildStateFromReplay,
  createReplayRecord,
  finalizeReplay,
  replayPublicState,
} from '../shared/replay.js';
import { SCENARIO_IDS } from '../shared/scenarios.js';
import { UNIT_TYPES } from '../shared/constants.js';

let failed = false;

function assert(label, condition) {
  console.log(`${label}:`, condition ? 'ok' : 'FAIL');
  if (!condition) failed = true;
}

const room = { code: 'TEST' };
let state = createInitialState(42, SCENARIO_IDS.CLASSIC, { vsAi: false });
state.players.p1.name = 'Alpha';
state.players.p2.name = 'Beta';

const replay = createReplayRecord(room, state);

const town = state.buildings.find((b) => b.owner === 'p1');
const actions = [
  { type: 'recruit', buildingId: town.id, unitType: UNIT_TYPES.PEASANT },
  { type: 'end_turn' },
];

let live = state;
for (const action of actions) {
  const result = applyAction(live, 'p1', action);
  assert(`live apply ${action.type}`, result.ok);
  live = result.state;
  appendReplayAction(replay, 'p1', action, live);
}

finalizeReplay(replay, live.winner, 'test complete');
replay.id = 'test-replay';

const replayed = buildStateFromReplay(replay, replay.actions.length - 1);
assert('final turn matches', replayed.turn === live.turn);
assert('final version matches', replayed.version === live.version);
assert('unit count matches', replayed.units.length === live.units.length);
assert('p1 resources match', JSON.stringify(replayed.players.p1.resources) === JSON.stringify(live.players.p1.resources));

const p1View = replayPublicState(replay, 0, 'p1');
const p2View = replayPublicState(replay, 0, 'p2');
assert('p1 view has you', p1View.you === 'p1');
assert('p2 view has you', p2View.you === 'p2');
assert('replay view disables actions', p1View.canAct === false && !p1View.legal);

assert('replay metadata', replay.actions.length === 2);
assert('replay players stored', replay.players.p1 === 'Alpha' && replay.players.p2 === 'Beta');

if (failed) {
  console.error('\nReplay tests FAILED');
  process.exit(1);
}

console.log('\nAll replay tests passed.');
