import { MAP_HEIGHT, MAP_WIDTH, STARTING_RESOURCES, TURN_INCOME } from './constants.js';
import { BATTLE_ARMY_MODES } from './battlePresets.js';

export const PEACE_TURN_OPTIONS = [0, 4, 8, 12];
export const RESOURCE_PRESETS = ['low', 'normal', 'high'];
export const START_MODES = ['minimal', 'standard'];
export const MAP_SIZE_PRESETS = ['small', 'medium', 'large'];
export const WATER_PRESETS = ['none', 'river', 'lakes', 'mediterranean'];
export const BATTLE_ARMY_OPTIONS = [
  BATTLE_ARMY_MODES.MIRROR,
  BATTLE_ARMY_MODES.ASYMMETRIC,
  BATTLE_ARMY_MODES.RANDOM,
];

export const BUILD_CLUSTER_RADIUS = 2;

const RESOURCE_MULTIPLIERS = {
  low: 0.6,
  normal: 1,
  high: 1.5,
};

const MAP_DIMENSIONS = {
  small: { width: 20, height: 14 },
  medium: { width: MAP_WIDTH, height: MAP_HEIGHT },
  large: { width: 36, height: 26 },
};

export const DEFAULT_GAME_SETTINGS = {
  peaceTurns: 8,
  resources: 'normal',
  startMode: 'minimal',
  mapSize: 'medium',
  water: 'river',
  buildRadius: BUILD_CLUSTER_RADIUS,
  battleArmy: BATTLE_ARMY_MODES.RANDOM,
};

export function normalizeGameSettings(raw = {}) {
  const peaceTurns = PEACE_TURN_OPTIONS.includes(raw.peaceTurns)
    ? raw.peaceTurns
    : DEFAULT_GAME_SETTINGS.peaceTurns;
  const resources = RESOURCE_PRESETS.includes(raw.resources)
    ? raw.resources
    : DEFAULT_GAME_SETTINGS.resources;
  const startMode = START_MODES.includes(raw.startMode)
    ? raw.startMode
    : DEFAULT_GAME_SETTINGS.startMode;
  const mapSize = MAP_SIZE_PRESETS.includes(raw.mapSize)
    ? raw.mapSize
    : DEFAULT_GAME_SETTINGS.mapSize;
  const water = WATER_PRESETS.includes(raw.water) ? raw.water : DEFAULT_GAME_SETTINGS.water;
  const battleArmy = BATTLE_ARMY_OPTIONS.includes(raw.battleArmy)
    ? raw.battleArmy
    : DEFAULT_GAME_SETTINGS.battleArmy;

  return {
    peaceTurns,
    resources,
    startMode,
    mapSize,
    water,
    buildRadius: BUILD_CLUSTER_RADIUS,
    battleArmy,
  };
}

export function resolveMapDimensions(settings) {
  const normalized = normalizeGameSettings(settings);
  return { ...MAP_DIMENSIONS[normalized.mapSize] };
}

export function resolvePeaceTurns(settings) {
  return normalizeGameSettings(settings).peaceTurns;
}

export function resourceMultiplier(settings) {
  const key = normalizeGameSettings(settings).resources;
  return RESOURCE_MULTIPLIERS[key] ?? 1;
}

export function scaleResources(base, settings) {
  const mult = resourceMultiplier(settings);
  return {
    gold: Math.round(base.gold * mult),
    food: Math.round(base.food * mult),
    wood: Math.round(base.wood * mult),
  };
}

export function resolveStartingResources(settings) {
  return scaleResources(STARTING_RESOURCES, settings);
}

export function resolveTurnIncome(settings) {
  return scaleResources(TURN_INCOME, settings);
}

export function gameSettingsSummary(settings) {
  const s = normalizeGameSettings(settings);
  const labels = {
    peace: { 0: 'без мира', 4: '4 раунда', 8: '8 раундов', 12: '12 раундов' },
    resources: { low: 'мало', normal: 'норма', high: 'много' },
    startMode: { minimal: 'минимум', standard: 'стандарт' },
    mapSize: { small: 'малая', medium: 'средняя', large: 'большая' },
    water: {
      none: 'без воды',
      river: 'реки',
      lakes: 'озёра',
      mediterranean: 'средиземноморская',
    },
    battleArmy: {
      mirror: 'зеркальные армии',
      asymmetric: 'разные армии',
      random: 'случайные армии',
    },
  };
  const dims = resolveMapDimensions(s);
  return {
    peaceTurns: s.peaceTurns,
    peaceLabel: labels.peace[s.peaceTurns] || `${s.peaceTurns} раунд.`,
    resourcesLabel: labels.resources[s.resources],
    startModeLabel: labels.startMode[s.startMode],
    mapSizeLabel: labels.mapSize[s.mapSize],
    waterLabel: labels.water[s.water],
    battleArmyLabel: labels.battleArmy[s.battleArmy] || s.battleArmy,
    mapWidth: dims.width,
    mapHeight: dims.height,
  };
}
