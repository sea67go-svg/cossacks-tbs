export const MAP_WIDTH = 28;
export const MAP_HEIGHT = 20;

export const TERRAIN = {
  PLAIN: 'plain',
  FOREST: 'forest',
  WATER: 'water',
  HILL: 'hill',
};

export const BUILDING_TYPES = {
  TOWN_CENTER: 'town_center',
  BARRACKS: 'barracks',
  STABLE: 'stable',
  ARTILLERY_YARD: 'artillery_yard',
  FARM: 'farm',
  LUMBER_MILL: 'lumber_mill',
  GOLD_MINE: 'gold_mine',
  BRIDGE: 'bridge',
  WATCHTOWER: 'watchtower',
  SMITHY: 'smithy',
};

export const UNIT_TYPES = {
  MUSKETEER: 'musketeer',
  PIKEMAN: 'pikeman',
  COSSACK: 'cossack',
  CANNON: 'cannon',
  PEASANT: 'peasant',
  DRAGOON: 'dragoon',
  GRENADIER: 'grenadier',
};

export const UPGRADE_TYPES = {
  IMPROVED_POWDER: 'improved_powder',
  SMITHY: 'smithy',
  STABLE_PLUS: 'stable_plus',
  GRENADE_TECH: 'grenade_tech',
  SHARP_STEEL: 'sharp_steel',
  CAVALRY_BLADES: 'cavalry_blades',
  HARDENED_ARMOR: 'hardened_armor',
  MINING_PICKS: 'mining_picks',
  LUMBER_AXES: 'lumber_axes',
  FARM_TOOLS: 'farm_tools',
};

export const UPGRADE_COSTS = {
  [UPGRADE_TYPES.IMPROVED_POWDER]: { gold: 75, food: 0, wood: 15 },
  [UPGRADE_TYPES.SMITHY]: { gold: 55, food: 0, wood: 25 },
  [UPGRADE_TYPES.STABLE_PLUS]: { gold: 110, food: 0, wood: 45 },
  [UPGRADE_TYPES.GRENADE_TECH]: { gold: 85, food: 15, wood: 5 },
  [UPGRADE_TYPES.SHARP_STEEL]: { gold: 70, food: 0, wood: 20 },
  [UPGRADE_TYPES.CAVALRY_BLADES]: { gold: 85, food: 15, wood: 0 },
  [UPGRADE_TYPES.HARDENED_ARMOR]: { gold: 80, food: 0, wood: 30 },
  [UPGRADE_TYPES.MINING_PICKS]: { gold: 50, food: 0, wood: 20 },
  [UPGRADE_TYPES.LUMBER_AXES]: { gold: 45, food: 0, wood: 25 },
  [UPGRADE_TYPES.FARM_TOOLS]: { gold: 40, food: 10, wood: 10 },
};

export const UPGRADE_INFO = {
  [UPGRADE_TYPES.IMPROVED_POWDER]: {
    name: 'Улучшенный порох',
    description: '+1 дальность мушкетёров',
    category: 'combat',
  },
  [UPGRADE_TYPES.SMITHY]: {
    name: 'Закалённые копья',
    description: '+1 HP пикинёров',
    category: 'defense',
  },
  [UPGRADE_TYPES.STABLE_PLUS]: {
    name: 'Конюшня+',
    description: 'Казаки дешевле, открывает драгунов',
    category: 'combat',
  },
  [UPGRADE_TYPES.GRENADE_TECH]: {
    name: 'Гранаты',
    description: 'Открывает гренадёров в казарме',
    category: 'combat',
  },
  [UPGRADE_TYPES.SHARP_STEEL]: {
    name: 'Острая сталь',
    description: '+1 атака мушкетёров, пикинёров и гренадёров',
    category: 'attack',
  },
  [UPGRADE_TYPES.CAVALRY_BLADES]: {
    name: 'Кавалерийские клинья',
    description: '+1 атака казаков и драгунов',
    category: 'attack',
  },
  [UPGRADE_TYPES.HARDENED_ARMOR]: {
    name: 'Укреплённая броня',
    description: 'Бойцы получают на 1 меньше урона (мин. 1)',
    category: 'defense',
  },
  [UPGRADE_TYPES.MINING_PICKS]: {
    name: 'Шахтёрские кирки',
    description: '+1 золота с работника шахты',
    category: 'economy',
  },
  [UPGRADE_TYPES.LUMBER_AXES]: {
    name: 'Топоры лесорубов',
    description: '+1 древесины с работника лесопилки',
    category: 'economy',
  },
  [UPGRADE_TYPES.FARM_TOOLS]: {
    name: 'Сельские орудия',
    description: '+1 провизии с работника фермы',
    category: 'economy',
  },
};

export const UPGRADE_CATEGORY_LABELS = {
  combat: 'Боевые',
  attack: 'Атака',
  defense: 'Защита',
  economy: 'Экономика',
};

export const UPGRADES_BY_BUILDING = {
  [BUILDING_TYPES.SMITHY]: [
    UPGRADE_TYPES.IMPROVED_POWDER,
    UPGRADE_TYPES.SMITHY,
    UPGRADE_TYPES.GRENADE_TECH,
    UPGRADE_TYPES.SHARP_STEEL,
    UPGRADE_TYPES.CAVALRY_BLADES,
    UPGRADE_TYPES.HARDENED_ARMOR,
    UPGRADE_TYPES.MINING_PICKS,
    UPGRADE_TYPES.LUMBER_AXES,
    UPGRADE_TYPES.FARM_TOOLS,
  ],
  [BUILDING_TYPES.STABLE]: [UPGRADE_TYPES.STABLE_PLUS],
};

export const RECRUIT_SQUAD_PRESETS = {
  [BUILDING_TYPES.BARRACKS]: [
    {
      id: 'infantry_line',
      label: 'Пехотный отряд',
      units: [UNIT_TYPES.MUSKETEER, UNIT_TYPES.MUSKETEER, UNIT_TYPES.PIKEMAN],
    },
    {
      id: 'musket_volley',
      label: 'Залп',
      units: [UNIT_TYPES.MUSKETEER, UNIT_TYPES.MUSKETEER, UNIT_TYPES.MUSKETEER],
    },
    {
      id: 'pike_wall',
      label: 'Копья',
      units: [UNIT_TYPES.PIKEMAN, UNIT_TYPES.PIKEMAN, UNIT_TYPES.PIKEMAN],
    },
    {
      id: 'assault',
      label: 'Штурм',
      units: [UNIT_TYPES.PIKEMAN, UNIT_TYPES.GRENADIER, UNIT_TYPES.GRENADIER],
      requiresGrenade: true,
    },
  ],
};

export const RECRUIT_BUILDING_TYPES = new Set([
  BUILDING_TYPES.TOWN_CENTER,
  BUILDING_TYPES.BARRACKS,
  BUILDING_TYPES.STABLE,
  BUILDING_TYPES.ARTILLERY_YARD,
]);

export function isRecruitBuilding(type) {
  return RECRUIT_BUILDING_TYPES.has(type);
}

export const RECRUIT_COSTS = {
  [UNIT_TYPES.MUSKETEER]: { gold: 35, food: 12, wood: 0 },
  [UNIT_TYPES.PIKEMAN]: { gold: 28, food: 10, wood: 5 },
  [UNIT_TYPES.COSSACK]: { gold: 70, food: 25, wood: 0 },
  [UNIT_TYPES.CANNON]: { gold: 110, food: 0, wood: 35 },
  [UNIT_TYPES.PEASANT]: { gold: 18, food: 5, wood: 0 },
  [UNIT_TYPES.DRAGOON]: { gold: 72, food: 18, wood: 0 },
  [UNIT_TYPES.GRENADIER]: { gold: 52, food: 12, wood: 12 },
};

export const BUILD_COSTS = {
  [BUILDING_TYPES.BARRACKS]: { gold: 70, food: 0, wood: 35 },
  [BUILDING_TYPES.SMITHY]: { gold: 60, food: 0, wood: 30 },
  [BUILDING_TYPES.STABLE]: { gold: 95, food: 0, wood: 45 },
  [BUILDING_TYPES.ARTILLERY_YARD]: { gold: 130, food: 0, wood: 70 },
  [BUILDING_TYPES.FARM]: { gold: 35, food: 0, wood: 15 },
  [BUILDING_TYPES.LUMBER_MILL]: { gold: 45, food: 0, wood: 25 },
  [BUILDING_TYPES.GOLD_MINE]: { gold: 35, food: 0, wood: 25 },
  [BUILDING_TYPES.BRIDGE]: { gold: 22, food: 0, wood: 40 },
  [BUILDING_TYPES.WATCHTOWER]: { gold: 55, food: 0, wood: 40 },
  [BUILDING_TYPES.TOWN_CENTER]: { gold: 150, food: 0, wood: 80 },
};

export const ROAD_BUILD_COST = { gold: 2, food: 0, wood: 6 };
export const ROADS_PER_PEASANT_TURN = 2;
/** Стоимость шага по дороге (обычная клетка — 1, лес/холм — 2). */
export const ROAD_MOVE_COST = 0.5;

export const DEFEND_DAMAGE_TAKEN_MULT = 0.5;
export const DEFEND_DAMAGE_DEALT_MULT = 0.5;

export const COMBAT_UNIT_TYPES = new Set([
  UNIT_TYPES.MUSKETEER,
  UNIT_TYPES.PIKEMAN,
  UNIT_TYPES.COSSACK,
  UNIT_TYPES.CANNON,
  UNIT_TYPES.DRAGOON,
  UNIT_TYPES.GRENADIER,
]);

export function isCombatUnit(type) {
  return COMBAT_UNIT_TYPES.has(type);
}

export const UNIT_STATS = {
  [UNIT_TYPES.MUSKETEER]: {
    name: 'Мушкетёр',
    hp: 8,
    attack: 4,
    range: 3,
    move: 2,
    vision: 4,
    vsPikeman: 1.5,
  },
  [UNIT_TYPES.PIKEMAN]: {
    name: 'Пикинёр',
    hp: 11,
    attack: 3,
    range: 1,
    move: 2,
    vision: 3,
    vsCavalry: 2,
    vsMusketeer: 0.75,
  },
  [UNIT_TYPES.COSSACK]: {
    name: 'Казак',
    hp: 9,
    attack: 4,
    range: 1,
    move: 4,
    vision: 4,
    vsMusketeer: 1.5,
    vsPikeman: 0.6,
  },
  [UNIT_TYPES.CANNON]: {
    name: 'Пушка',
    hp: 6,
    attack: 7,
    range: 4,
    move: 1,
    vision: 4,
    splash: true,
  },
  [UNIT_TYPES.PEASANT]: {
    name: 'Крестьянин',
    hp: 4,
    attack: 1,
    range: 1,
    move: 2,
    vision: 3,
    gather: true,
  },
  [UNIT_TYPES.DRAGOON]: {
    name: 'Драгун',
    hp: 9,
    attack: 5,
    range: 2,
    move: 3,
    vision: 4,
    vsMusketeer: 1.4,
    cavalry: true,
  },
  [UNIT_TYPES.GRENADIER]: {
    name: 'Гренадёр',
    hp: 8,
    attack: 5,
    range: 1,
    move: 2,
    vision: 3,
    splash: true,
  },
};

export const BUILDING_STATS = {
  [BUILDING_TYPES.TOWN_CENTER]: { name: 'Ратуша', hp: 30, w: 3, h: 2, vision: 5 },
  [BUILDING_TYPES.BARRACKS]: { name: 'Казарма', hp: 20, w: 2, h: 2, vision: 3 },
  [BUILDING_TYPES.SMITHY]: { name: 'Кузница', hp: 18, w: 2, h: 2, vision: 3 },
  [BUILDING_TYPES.STABLE]: { name: 'Конюшня', hp: 18, w: 2, h: 2, vision: 3 },
  [BUILDING_TYPES.ARTILLERY_YARD]: { name: 'Артдвор', hp: 18, w: 2, h: 2, vision: 3 },
  [BUILDING_TYPES.FARM]: { name: 'Ферма', hp: 12, w: 2, h: 1, vision: 2 },
  [BUILDING_TYPES.LUMBER_MILL]: { name: 'Лесопилка', hp: 14, w: 2, h: 1, vision: 2 },
  [BUILDING_TYPES.GOLD_MINE]: { name: 'Золотая шахта', hp: 16, w: 1, h: 1, vision: 2 },
  [BUILDING_TYPES.BRIDGE]: { name: 'Мост', hp: 12, w: 1, h: 1, vision: 1 },
  [BUILDING_TYPES.WATCHTOWER]: { name: 'Башня', hp: 12, w: 1, h: 1, vision: 5, attack: 3, range: 3 },
};

/** @deprecated use per-building capacity via workerCapacity() */
export const MAX_WORKERS_PER_BUILDING = 5;

export const MAX_MINE_WORKERS = 5;
export const FARM_WORKERS_PER_PLOT = 2;

export const WORKER_BUILDING_TYPES = [
  BUILDING_TYPES.FARM,
  BUILDING_TYPES.LUMBER_MILL,
  BUILDING_TYPES.GOLD_MINE,
];

/** Доход за ход на одного крестьянина (1–5 работников). */
export const WORKER_YIELD = {
  [BUILDING_TYPES.FARM]: { food: 2 },
  [BUILDING_TYPES.LUMBER_MILL]: { wood: 2 },
  [BUILDING_TYPES.GOLD_MINE]: { gold: 4 },
};

export const STARTING_RESOURCES = { gold: 120, food: 60, wood: 85 };

export const TURN_INCOME = { gold: 8, food: 4, wood: 5 };

export const REPAIR_COST = { gold: 2, food: 0, wood: 5 };
export const REPAIR_HP_GAIN = 5;

export const MINE_COUNT_MIN = 2;
export const MINE_COUNT_MAX = 4;

/** Вокруг месторождения нельзя строить (кроме шахты на самой клетке). */
export const GOLD_MINE_CLEAR_RADIUS = 1;

export const MAX_FARM_FIELDS = 4;
export const FARM_FIELD_COST = { gold: 8, food: 0, wood: 12 };

export const TOWN_CENTER_VISION_BONUS = 2;

/** Базовый лимит юнитов + за каждую живую ратушу. */
export const POPULATION_BASE = 12;
export const POPULATION_PER_TOWN = 18;
