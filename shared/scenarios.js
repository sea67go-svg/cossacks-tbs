export const SCENARIO_IDS = {
  CLASSIC: 'classic',
  GOLD_RUSH: 'gold_rush',
  SURVIVAL: 'survival',
  BATTLE: 'battle',
};

export const SCENARIOS = {
  [SCENARIO_IDS.CLASSIC]: {
    id: SCENARIO_IDS.CLASSIC,
    name: 'Классика',
    description: 'Разрушьте вражескую ратушу.',
  },
  [SCENARIO_IDS.GOLD_RUSH]: {
    id: SCENARIO_IDS.GOLD_RUSH,
    name: 'Золотая лихорадка',
    description: 'Борьба за золотые месторождения. Победа — только разрушение вражеской ратуши.',
  },
  [SCENARIO_IDS.SURVIVAL]: {
    id: SCENARIO_IDS.SURVIVAL,
    name: 'Выживание',
    description:
      'Продержитесь 15 ходов против волн врага или разрушьте вражескую ратушу.',
    turnsToSurvive: 15,
    waveInterval: 3,
  },
  [SCENARIO_IDS.BATTLE]: {
    id: SCENARIO_IDS.BATTLE,
    name: 'Сражение',
    description:
      'Уничтожьте всю боевую армию противника. Старт с готовыми отрядами и башнями, без экономики.',
  },
};

export function scenarioList() {
  return Object.values(SCENARIOS);
}

export function getScenario(id) {
  const resolved = resolveScenarioId(id);
  return SCENARIOS[resolved || SCENARIO_IDS.CLASSIC];
}

/** Returns a known scenario id or null for invalid input. */
export function resolveScenarioId(raw) {
  const id = String(raw ?? '').trim();
  return SCENARIOS[id] ? id : null;
}
