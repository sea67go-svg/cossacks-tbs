import {
  RECRUIT_COSTS,
  RECRUIT_SQUAD_PRESETS,
  UPGRADE_TYPES,
} from './constants.js';
import { findSpawnTile } from './buildings.js';
import { isCellInPeaceZone, isPeacePeriod } from './peace.js';
import { resolveRecruitSpawn } from './rally.js';

function canAfford(resources, cost) {
  return (
    resources.gold >= (cost.gold || 0) &&
    resources.food >= (cost.food || 0) &&
    resources.wood >= (cost.wood || 0)
  );
}

function addCosts(total, cost) {
  total.gold += cost.gold || 0;
  total.food += cost.food || 0;
  total.wood += cost.wood || 0;
}

export function squadTotalCost(state, playerId, preset, getRecruitCost) {
  const total = { gold: 0, food: 0, wood: 0 };
  for (const unitType of preset.units) {
    addCosts(total, getRecruitCost(state, playerId, unitType));
  }
  return total;
}

export function isSquadPresetAvailable(state, playerId, preset) {
  if (preset.requiresGrenade && !state.players[playerId]?.upgrades?.[UPGRADE_TYPES.GRENADE_TECH]) {
    return false;
  }
  return true;
}

export function findSquadSpawnTiles(state, building, unitTypes, playerId) {
  const placed = [];
  const virtualUnits = [...state.units];

  for (const unitType of unitTypes) {
    const rallySpawn = resolveRecruitSpawn(state, playerId, building, unitType);
    let tile = rallySpawn;
    if (tile && virtualUnits.some((u) => u.x === tile.x && u.y === tile.y && u.hp > 0)) {
      tile = null;
    }
    if (!tile) {
      tile = findSpawnTile(state.map, state.buildings, virtualUnits, building);
    }
    if (!tile) return null;
    if (isPeacePeriod(state) && !isCellInPeaceZone(state, playerId, tile.x, tile.y)) {
      return null;
    }
    placed.push(tile);
    virtualUnits.push({
      id: `__squad_${placed.length}`,
      type: unitType,
      owner: playerId,
      x: tile.x,
      y: tile.y,
      hp: 1,
    });
  }

  return placed;
}

export function getLegalRecruitSquads(
  state,
  buildingId,
  playerId,
  { recruitAllowed, getRecruitCost, countPopulation, maxPopulation },
) {
  const building = state.buildings.find((b) => b.id === buildingId);
  if (!building || building.owner !== playerId || building.hp <= 0 || building.acted) {
    return [];
  }

  const presets = RECRUIT_SQUAD_PRESETS[building.type];
  if (!presets?.length) return [];

  const resources = state.players[playerId].resources;
  const options = [];

  for (const preset of presets) {
    if (!isSquadPresetAvailable(state, playerId, preset)) continue;
    if (!preset.units.every((t) => recruitAllowed(state, building, t, playerId))) continue;

    const cost = squadTotalCost(state, playerId, preset, getRecruitCost);
    if (!canAfford(resources, cost)) continue;

    if (countPopulation(state, playerId) + preset.units.length > maxPopulation(state, playerId)) {
      continue;
    }

    const spawns = findSquadSpawnTiles(state, building, preset.units, playerId);
    if (!spawns) continue;

    options.push({
      squadId: preset.id,
      label: preset.label,
      units: [...preset.units],
      cost,
      spawns,
    });
  }

  return options;
}
