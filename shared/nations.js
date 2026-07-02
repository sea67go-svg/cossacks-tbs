import {
  BUILDING_TYPES,
  UNIT_TYPES,
  UPGRADE_TYPES,
} from './constants.js';

export const NATION_IDS = {
  RUSSIA: 'russia',
  UKRAINE: 'ukraine',
  POLAND: 'poland',
  SWEDEN: 'sweden',
  OTTOMAN: 'ottoman',
};

export const DEFAULT_NATION_ID = NATION_IDS.UKRAINE;

export const NATION_LIST = [
  NATION_IDS.RUSSIA,
  NATION_IDS.UKRAINE,
  NATION_IDS.POLAND,
  NATION_IDS.SWEDEN,
  NATION_IDS.OTTOMAN,
];

export const NATIONS = {
  [NATION_IDS.RUSSIA]: {
    id: NATION_IDS.RUSSIA,
    name: 'Россия',
    color: '#2f5c3a',
    tagline: 'Артиллерия и удар после марша',
    description:
      'Сильная пушечная школа, богатые леса. Бойцы, походившие и атаковавшие за ход, бьют на +1 сильнее.',
    commanders: ['Борис Шереметев', 'Василий Голицын', 'Фёдор Ромодановский', 'Патрик \u0413\u043e\u0440\u0434\u043e\u043d'],
  },
  [NATION_IDS.UKRAINE]: {
    id: NATION_IDS.UKRAINE,
    name: 'Украина',
    color: '#1e4f8c',
    tagline: 'Чернозём и запорожская конница',
    description:
      'Плодородные земли дают больше провизии. Казаки дешевле и быстрее. Слабее в осадной артиллерии.',
    commanders: [
      'Богдан Хмельницкий',
      'Иван Мазепа',
      'Петр Дорошенко',
      'Иван Сирко',
      'Дмитро Вишневецкий',
    ],
  },
  [NATION_IDS.POLAND]: {
    id: NATION_IDS.POLAND,
    name: 'Речь Посполитая',
    color: '#7a1e32',
    tagline: 'Шляхетская конница и копья',
    description:
      'Сильные казаки и пикинёры против конницы. Мушкетёры выносливее. Меньше казённого золота за ход.',
    commanders: ['\u042f\u043d III \u0421\u043e\u0431\u0435\u0441\u043a\u0438', '\u0421\u0442\u0435\u0444\u0430\u043d \u0427\u0430\u0440\u043d\u0435\u0446\u043a\u0438\u0439', '\u0421\u0442\u0430\u043d\u0438\u0441\u043b\u0430\u0432 \u041a\u043e\u043d\u0435\u0446\u043f\u043e\u043b\u044c\u0441\u043a\u0438\u0439', '\u0421\u0442\u0430\u043d\u0438\u0441\u043b\u0430\u0432 \u0416\u043e\u043b\u043a\u0435\u0432\u0441\u043a\u0438\u0439'],
  },
  [NATION_IDS.SWEDEN]: {
    id: NATION_IDS.SWEDEN,
    name: 'Швеция',
    color: '#2a4a7a',
    tagline: 'Дисциплинированная пехота',
    description:
      'Дешёвые мушкетёры и казармы. «Держать позицию» эффективнее. Мало леса на старте.',
    commanders: ['\u0413\u0443\u0441\u0442\u0430\u0432 \u0410\u0434\u043e\u043b\u044c\u0444', '\u041a\u0430\u0440\u043b X \u0413\u0443\u0441\u0442\u0430\u0432', '\u041a\u0430\u0440\u043b XII', '\u041c\u0430\u0433\u043d\u0443\u0441 \u0421\u0442\u0435\u043d\u0431\u043e\u043a'],
  },
  [NATION_IDS.OTTOMAN]: {
    id: NATION_IDS.OTTOMAN,
    name: 'Османская империя',
    color: '#6b4420',
    tagline: 'Осада и гренадёры',
    description:
      'Гренадёры с начала игры, дешёвые мосты и башни. Богатые шахты. Слабее в полевой кавалерии.',
    commanders: ['\u041a\u0430\u0440\u0430-\u041c\u0443\u0441\u0442\u0430\u0444\u0430', '\u041a\u0451\u043f\u0440\u044e\u043b\u044e \u0424\u0430\u0437\u044b\u043b \u0410\u0445\u043c\u0435\u0434', '\u041a\u0451\u043f\u0440\u044e\u043b\u044e \u041c\u0435\u0445\u043c\u0435\u0434-\u043f\u0430\u0448\u0430', '\u0421\u0438\u043b\u0430\u0445\u0434\u0430\u0440 \u0410\u043b\u0438-\u043f\u0430\u0448\u0430'],
  },
};

export function normalizeNationId(raw) {
  const id = String(raw || '').toLowerCase();
  return NATION_LIST.includes(id) ? id : DEFAULT_NATION_ID;
}

export function getNation(nationId) {
  return NATIONS[normalizeNationId(nationId)];
}

export function randomNationId(excludeId = null) {
  const pool = NATION_LIST.filter((id) => id !== excludeId);
  return pool[Math.floor(Math.random() * pool.length)] || DEFAULT_NATION_ID;
}

export function allCommanderNames() {
  return NATION_LIST.flatMap((id) => NATIONS[id].commanders || []);
}

export function isPresetCommanderName(name) {
  const trimmed = String(name || '').trim();
  if (!trimmed || trimmed === 'Полководец') return true;
  return allCommanderNames().includes(trimmed);
}

export function pickCommanderName(nationId, seed = null) {
  const list = getNation(nationId).commanders || [];
  if (!list.length) return getNation(nationId).name;
  if (seed != null) {
    const index = Math.abs(Number(seed)) % list.length;
    return list[index];
  }
  return list[Math.floor(Math.random() * list.length)];
}

function scaleCost(cost, multiplier) {
  if (!cost || multiplier === 1) return { ...cost };
  return {
    gold: Math.max(0, Math.round((cost.gold || 0) * multiplier)),
    food: Math.max(0, Math.round((cost.food || 0) * multiplier)),
    wood: Math.max(0, Math.round((cost.wood || 0) * multiplier)),
  };
}

const RECRUIT_COST_MULT = {
  [NATION_IDS.RUSSIA]: {
    [UNIT_TYPES.COSSACK]: 1.15,
    [UNIT_TYPES.DRAGOON]: 1.15,
    [UNIT_TYPES.CANNON]: 0.85,
  },
  [NATION_IDS.UKRAINE]: {
    [UNIT_TYPES.COSSACK]: 0.88,
    [UNIT_TYPES.CANNON]: 1.15,
  },
  [NATION_IDS.POLAND]: {
    [UNIT_TYPES.COSSACK]: 0.88,
    [UNIT_TYPES.DRAGOON]: 0.88,
    [UNIT_TYPES.CANNON]: 1.1,
  },
  [NATION_IDS.SWEDEN]: {
    [UNIT_TYPES.MUSKETEER]: 0.9,
  },
  [NATION_IDS.OTTOMAN]: {
    [UNIT_TYPES.GRENADIER]: 0.8,
    [UNIT_TYPES.DRAGOON]: 1.15,
  },
};

const BUILDING_COST_MULT = {
  [NATION_IDS.RUSSIA]: {
    [BUILDING_TYPES.ARTILLERY_YARD]: 0.9,
  },
  [NATION_IDS.UKRAINE]: {
    [BUILDING_TYPES.FARM]: 0.9,
  },
  [NATION_IDS.POLAND]: {
    [BUILDING_TYPES.STABLE]: 0.85,
  },
  [NATION_IDS.SWEDEN]: {
    [BUILDING_TYPES.BARRACKS]: 0.9,
  },
  [NATION_IDS.OTTOMAN]: {
    [BUILDING_TYPES.BRIDGE]: 0.8,
    [BUILDING_TYPES.WATCHTOWER]: 0.9,
  },
};

const STARTING_BONUS = {
  [NATION_IDS.UKRAINE]: { food: 10 },
  [NATION_IDS.SWEDEN]: { wood: -15 },
};

const TURN_INCOME_BONUS = {
  [NATION_IDS.POLAND]: { gold: -2 },
};

const WORKER_YIELD_BONUS = {
  [NATION_IDS.RUSSIA]: { [BUILDING_TYPES.LUMBER_MILL]: { wood: 1 } },
  [NATION_IDS.UKRAINE]: { [BUILDING_TYPES.FARM]: { food: 1 } },
  [NATION_IDS.OTTOMAN]: { [BUILDING_TYPES.GOLD_MINE]: { gold: 1 } },
};

const UPGRADE_COST_DELTA = {
  [NATION_IDS.SWEDEN]: {
    [UPGRADE_TYPES.IMPROVED_POWDER]: { gold: -20 },
  },
};

export function applyNationStartingResources(resources, nationId) {
  const bonus = STARTING_BONUS[normalizeNationId(nationId)] || {};
  return {
    gold: Math.max(0, (resources.gold || 0) + (bonus.gold || 0)),
    food: Math.max(0, (resources.food || 0) + (bonus.food || 0)),
    wood: Math.max(0, (resources.wood || 0) + (bonus.wood || 0)),
  };
}

export function getNationTurnIncomeBonus(nationId) {
  return TURN_INCOME_BONUS[normalizeNationId(nationId)] || {};
}

export function getNationWorkerYieldBonus(nationId, buildingType) {
  const nation = normalizeNationId(nationId);
  return WORKER_YIELD_BONUS[nation]?.[buildingType] || null;
}

export function applyNationRecruitCost(cost, nationId, unitType) {
  const mult = RECRUIT_COST_MULT[normalizeNationId(nationId)]?.[unitType] ?? 1;
  return scaleCost(cost, mult);
}

export function applyNationBuildingCost(cost, nationId, buildingType) {
  const mult = BUILDING_COST_MULT[normalizeNationId(nationId)]?.[buildingType] ?? 1;
  return scaleCost(cost, mult);
}

export function applyNationUpgradeCost(cost, nationId, upgradeType) {
  const delta = UPGRADE_COST_DELTA[normalizeNationId(nationId)]?.[upgradeType];
  if (!delta) return { ...cost };
  return {
    gold: Math.max(0, (cost.gold || 0) + (delta.gold || 0)),
    food: Math.max(0, (cost.food || 0) + (delta.food || 0)),
    wood: Math.max(0, (cost.wood || 0) + (delta.wood || 0)),
  };
}

export function nationGrantsGrenadiers(nationId) {
  return normalizeNationId(nationId) === NATION_IDS.OTTOMAN;
}

export function nationCossackMoveBonus(nationId) {
  return normalizeNationId(nationId) === NATION_IDS.UKRAINE ? 1 : 0;
}

export function nationMusketeerHpBonus(nationId) {
  return normalizeNationId(nationId) === NATION_IDS.POLAND ? 1 : 0;
}

export function nationPikemanVsCavalryMultiplier(nationId) {
  return normalizeNationId(nationId) === NATION_IDS.POLAND ? 2.25 : null;
}

export function nationStrikeAfterMoveBonus(nationId) {
  return normalizeNationId(nationId) === NATION_IDS.RUSSIA ? 1 : 0;
}

export function nationDefendDamageTakenMult(nationId) {
  return normalizeNationId(nationId) === NATION_IDS.SWEDEN ? 0.4 : null;
}

/** Hill range when unit stands on hill; null = use default rules. */
export function nationHillRangeOnHill(nationId, unitType) {
  const nation = normalizeNationId(nationId);
  if (nation === NATION_IDS.UKRAINE) return 0;
  if (unitType === UNIT_TYPES.CANNON) {
    if (nation === NATION_IDS.RUSSIA) return 3;
    if (nation === NATION_IDS.OTTOMAN) return 1;
    return 2;
  }
  return 1;
}

export function nationUsesCustomHillRules(nationId) {
  const nation = normalizeNationId(nationId);
  return nation === NATION_IDS.UKRAINE || nation === NATION_IDS.RUSSIA || nation === NATION_IDS.OTTOMAN;
}

export function buildPlayerProfile(playerId, nationId, resources, commanderName = '') {
  const nation = getNation(nationId);
  const name = commanderName?.trim() || pickCommanderName(nationId);
  return {
    id: playerId,
    name,
    nationId: nation.id,
    nationName: nation.name,
    color: nation.color,
    resources: { ...resources },
    upgrades: null,
    minesHeldStreak: 0,
    totalGoldEarned: resources.gold || 0,
  };
}
