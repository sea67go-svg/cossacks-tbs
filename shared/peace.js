import { BUILDING_STATS } from './constants.js';
import { footprintCells } from './buildings.js';
import { resolvePeaceTurns } from './gameSettings.js';

/** Default peace turns when settings absent (legacy tests/replays). */
export const PEACE_TURNS = 8;

export function peaceTurnLimit(state) {
  if (state?.peaceTurns != null) return state.peaceTurns;
  if (state?.gameSettings) return resolvePeaceTurns(state.gameSettings);
  return PEACE_TURNS;
}

export function playerPeaceTurnsUsed(state, playerId) {
  if (state?.peaceTurnsUsed?.[playerId] != null) {
    return state.peaceTurnsUsed[playerId];
  }
  return 0;
}

export function playerPeaceTurnsRemaining(state, playerId) {
  const limit = peaceTurnLimit(state);
  if (limit <= 0) return 0;
  return Math.max(0, limit - playerPeaceTurnsUsed(state, playerId));
}

export function isWarPhase(state) {
  const limit = peaceTurnLimit(state);
  if (limit <= 0) return true;
  return (
    playerPeaceTurnsUsed(state, 'p1') >= limit &&
    playerPeaceTurnsUsed(state, 'p2') >= limit
  );
}

export function isPeacePeriod(state) {
  return !isWarPhase(state) && peaceTurnLimit(state) > 0;
}

/** Calendar turn for waves/scenarios during asymmetric peace. */
export function peaceCalendarTurn(state) {
  return Math.max(
    playerPeaceTurnsUsed(state, 'p1'),
    playerPeaceTurnsUsed(state, 'p2'),
  );
}

export function isWaitingForPeaceOpponent(state, playerId) {
  if (!isPeacePeriod(state)) return false;
  return playerPeaceTurnsRemaining(state, playerId) === 0;
}

export function isActivePlayer(state, playerId) {
  if (state.winner) return false;
  if (isPeacePeriod(state)) {
    return playerPeaceTurnsRemaining(state, playerId) > 0;
  }
  return state.currentPlayer === playerId;
}

export function peaceBorderX(state) {
  const w = state?.map?.width;
  if (Number.isFinite(w) && w > 0) return Math.floor(w / 2);
  return Math.floor(28 / 2);
}

export function peaceZoneForPlayer(state, playerId) {
  const border = peaceBorderX(state);
  const maxX = (state?.map?.width ?? 28) - 1;
  if (playerId === 'p1') {
    return { minX: 0, maxX: border - 1 };
  }
  return { minX: border, maxX };
}

export function isCellInPeaceZone(state, playerId, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const h = state?.map?.height ?? 20;
  if (y < 0 || y >= h) return false;
  const zone = peaceZoneForPlayer(state, playerId);
  return x >= zone.minX && x <= zone.maxX;
}

export function footprintInPeaceZone(state, playerId, buildingType, x, y) {
  const stats = BUILDING_STATS[buildingType];
  if (!stats) return false;
  const cells = footprintCells({ type: buildingType, x, y });
  return cells.every((c) => isCellInPeaceZone(state, playerId, c.x, c.y));
}

export function peaceCellFilter(state, playerId) {
  if (!playerId) return null;
  return (x, y) => isCellInPeaceZone(state, playerId, x, y);
}
