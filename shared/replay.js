import { applyAction, createInitialState, publicState } from './game.js';
import { normalizeGameSettings } from './gameSettings.js';

function cloneAction(action) {
  return JSON.parse(JSON.stringify(action));
}

export function createReplayRecord(room, initialState) {
  return {
    id: null,
    roomCode: room.code,
    startedAt: new Date().toISOString(),
    mapSeed: initialState.mapSeed,
    scenario: initialState.scenario,
    vsAi: Boolean(initialState.vsAi),
    gameSettings: initialState.gameSettings,
    players: {
      p1: initialState.players.p1.name,
      p2: initialState.players.p2.name,
    },
    actions: [],
    winner: null,
    endReason: null,
    endedAt: null,
    saved: false,
  };
}

export function appendReplayAction(replay, playerId, action, stateAfter) {
  if (!replay) return;
  replay.actions.push({
    playerId,
    action: cloneAction(action),
    turn: stateAfter.turn,
    stateVersion: stateAfter.version,
    timestamp: Date.now(),
  });
}

export function finalizeReplay(replay, winner, endReason) {
  if (!replay) return;
  replay.winner = winner;
  replay.endReason = endReason || null;
  replay.endedAt = new Date().toISOString();
}

export function buildStateFromReplay(replay, upToActionIndex = -1) {
  let state = createInitialState(replay.mapSeed, replay.scenario, {
    vsAi: replay.vsAi,
    gameSettings: replay.gameSettings,
  });
  state.players.p1.name = replay.players.p1;
  state.players.p2.name = replay.players.p2;

  const lastIndex =
    upToActionIndex < 0 ? replay.actions.length - 1 : Math.min(upToActionIndex, replay.actions.length - 1);

  for (let i = 0; i <= lastIndex; i += 1) {
    const { playerId, action } = replay.actions[i];
    const result = applyAction(state, playerId, action);
    if (!result.ok) {
      throw new Error(`Replay action ${i} failed: ${result.error}`);
    }
    state = result.state;
  }

  return state;
}

export function replayPublicState(replay, actionIndex, viewerId) {
  const state = buildStateFromReplay(replay, actionIndex);
  const view = publicState(state, viewerId);
  delete view.legal;
  view.canAct = false;
  return view;
}

export function replaySummary(replay) {
  const lastAction = replay.actions[replay.actions.length - 1];
  return {
    id: replay.id,
    roomCode: replay.roomCode,
    startedAt: replay.startedAt,
    endedAt: replay.endedAt,
    mapSeed: replay.mapSeed,
    scenario: replay.scenario,
    vsAi: replay.vsAi,
    players: replay.players,
    winner: replay.winner,
    actionCount: replay.actions.length,
    lastTurn: lastAction?.turn ?? 1,
  };
}

export function findLastActionIndexForTurn(replay, turn) {
  let index = -1;
  for (let i = 0; i < replay.actions.length; i += 1) {
    if (replay.actions[i].turn <= turn) index = i;
    else break;
  }
  return index;
}
