import { computeVision } from './game.js';
import { footprint, footprintCells } from './buildings.js';

function cellVisible(state, viewerId, x, y) {
  if (x == null || y == null) return false;
  const { visible } = computeVision(state, viewerId);
  return visible.has(`${x},${y}`);
}

function cellsVisible(state, viewerId, cells) {
  return cells.some((c) => cellVisible(state, viewerId, c.x, c.y));
}

function unitAt(state, unitId) {
  return state.units.find((u) => u.id === unitId);
}

function buildingAtId(state, buildingId) {
  return state.buildings.find((b) => b.id === buildingId);
}

/** Whether a single AI action touches the human player's current vision. */
export function isActionVisibleToViewer(state, viewerId, action) {
  if (!viewerId || !action) return false;

  switch (action.type) {
    case 'move': {
      const unit = unitAt(state, action.unitId);
      if (!unit) return false;
      return (
        cellVisible(state, viewerId, unit.x, unit.y) ||
        cellVisible(state, viewerId, action.x, action.y)
      );
    }
    case 'attack': {
      const unit = unitAt(state, action.unitId);
      if (!unit) return false;
      if (cellVisible(state, viewerId, unit.x, unit.y)) return true;
      const targetUnit = unitAt(state, action.targetId);
      if (targetUnit) return cellVisible(state, viewerId, targetUnit.x, targetUnit.y);
      const targetBuilding = buildingAtId(state, action.targetId);
      return targetBuilding
        ? cellsVisible(state, viewerId, footprintCells(targetBuilding))
        : false;
    }
    case 'build': {
      const peasant = unitAt(state, action.peasantId);
      const { w, h } = footprint(action.buildingType);
      const cells = [];
      for (let dy = 0; dy < h; dy += 1) {
        for (let dx = 0; dx < w; dx += 1) {
          cells.push({ x: action.x + dx, y: action.y + dy });
        }
      }
      return (
        cellsVisible(state, viewerId, cells) ||
        (peasant && cellVisible(state, viewerId, peasant.x, peasant.y))
      );
    }
    case 'build_road':
      return cellVisible(state, viewerId, action.x, action.y);
    case 'recruit':
    case 'recruit_squad':
    case 'upgrade':
    case 'set_rally':
    case 'clear_rally': {
      const building = buildingAtId(state, action.buildingId);
      return building ? cellsVisible(state, viewerId, footprintCells(building)) : false;
    }
    case 'repair': {
      const peasant = unitAt(state, action.peasantId);
      const building = buildingAtId(state, action.buildingId);
      return (
        (peasant && cellVisible(state, viewerId, peasant.x, peasant.y)) ||
        (building && cellsVisible(state, viewerId, footprintCells(building)))
      );
    }
    case 'defend':
    case 'set_move_order':
    case 'cancel_march':
    case 'cancel_rally_march': {
      const unit = unitAt(state, action.unitId);
      return unit ? cellVisible(state, viewerId, unit.x, unit.y) : false;
    }
    case 'assign_worker':
    case 'unassign_worker': {
      const peasant = unitAt(state, action.peasantId);
      const building = buildingAtId(state, action.buildingId);
      return (
        (peasant && cellVisible(state, viewerId, peasant.x, peasant.y)) ||
        (building && cellsVisible(state, viewerId, footprintCells(building)))
      );
    }
    case 'expand_farm': {
      const farm = buildingAtId(state, action.farmId);
      return farm ? cellsVisible(state, viewerId, footprintCells(farm)) : false;
    }
    case 'end_turn':
      return false;
    default:
      return false;
  }
}

/** Comfortable pause (ms) after a visible AI action. */
export function aiActionPaceMs(action) {
  switch (action?.type) {
    case 'move':
      return 520;
    case 'attack':
      return 500;
    case 'build':
    case 'build_road':
      return 580;
    case 'recruit':
    case 'recruit_squad':
      return 520;
    case 'repair':
      return 460;
    default:
      return 420;
  }
}
