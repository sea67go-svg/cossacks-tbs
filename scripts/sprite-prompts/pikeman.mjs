/** Промпты кадров пикинёра (p1 синий / p2 красный). */

const NEGATIVE =
  'No grass, no ground tile, no platform, no flowers, no shadow blob, no text, no watermark, no multiple characters, no blur, no 3D render, no photorealistic photo, no modern soldier.';

/** Для горизонтального листа walk: один персонаж, четыре позы в ряд. */
const NEGATIVE_SHEET =
  'No grass, no ground tile, no platform, no flowers, no shadow blob, no text, no watermark, no frame numbers, no grid lines, no borders around the sheet, no gaps or dividers between frames, no blur, no 3D render, no photorealistic photo, no modern soldier. Only the same single pikeman repeated four times in walk poses.';

/** Для полного листа: один персонаж, десять кадров анимаций в ряд. */
export const NEGATIVE_FULL_SHEET =
  'No grass, no ground tile, no platform, no flowers, no shadow blob, no text, no watermark, no frame numbers, no grid lines, no borders around the sheet, no gaps or dividers between frames, no blur, no 3D render, no photorealistic photo, no modern soldier, no different characters, no costume changes between frames. Only the same single pikeman repeated ten times in different poses.';

/** Ожидаемая нарезка листа walk (после генерации — вручную или скриптом). */
export const PIKEMAN_WALK_SHEET_SLICE = {
  frameCount: 4,
  layout: 'horizontal',
  frameWidth: 64,
  frameHeight: 64,
  sheetWidth: 256,
  sheetHeight: 64,
  outputFiles: [
    'pikeman_walk_01.png',
    'pikeman_walk_02.png',
    'pikeman_walk_03.png',
    'pikeman_walk_04.png',
  ],
};

const STYLE =
  'Small 2D game sprite, 17th century European pikeman, full polished steel plate armor, burgonet helmet with large wavy red plume, long wooden pike with steel head, classic Cossacks European Wars RTS pixel art, clean painted pixel shading on metal, isometric 3/4 view facing slightly right, transparent background only, feet near bottom of frame, 64x64 game asset, sharp readable silhouette.';

function teamColors(team) {
  return team === 'p2'
    ? 'Dark red tunic and tassets with bright gold trim (red team).'
    : 'Dark blue tunic and tassets with bright gold trim (blue team).';
}

function refLine(useReference) {
  return useReference
    ? 'Same character as the reference image. Keep identical armor, helmet, red plume, team trim colors, pike design, proportions, and camera angle. Only change pose. '
    : '';
}

export function buildPikemanFrames(team = 'p1') {
  const tc = teamColors(team);
  const suffix = team === 'p2' ? '_p2' : '_p1';
  const outDir = `pikeman/${team}`;

  const frames = [
    {
      id: `pikeman_idle_01${suffix}`,
      file: `${outDir}/pikeman_idle_01.png`,
      useReference: false,
      prompt: `${STYLE} ${tc} Idle standing pose, both hands holding pike vertically, feet shoulder-width apart. ${NEGATIVE}`,
    },
    {
      id: `pikeman_idle_02${suffix}`,
      file: `${outDir}/pikeman_idle_02.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Idle breathing frame, pike slightly tilted forward, minimal movement. ${NEGATIVE}`,
    },
    {
      id: `pikeman_walk_01${suffix}`,
      file: `${outDir}/pikeman_walk_01.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Walk cycle frame 1 of 4, left foot forward right foot back, slight body lean, pike angled diagonally at shoulder height. ${NEGATIVE}`,
    },
    {
      id: `pikeman_walk_02${suffix}`,
      file: `${outDir}/pikeman_walk_02.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Walk cycle frame 2 of 4, passing position, feet close together under body, pike more vertical. ${NEGATIVE}`,
    },
    {
      id: `pikeman_walk_03${suffix}`,
      file: `${outDir}/pikeman_walk_03.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Walk cycle frame 3 of 4, right foot forward left foot back, mirror of walk frame 1, pike diagonal at shoulder. ${NEGATIVE}`,
    },
    {
      id: `pikeman_walk_04${suffix}`,
      file: `${outDir}/pikeman_walk_04.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Walk cycle frame 4 of 4, passing position, feet together, pike near vertical, mirror of walk frame 2. ${NEGATIVE}`,
    },
    {
      id: `pikeman_attack_01${suffix}`,
      file: `${outDir}/pikeman_attack_01.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Attack frame 1 of 3, wind-up, pike pulled back over shoulder, torso twisted back, wide stance. ${NEGATIVE}`,
    },
    {
      id: `pikeman_attack_02${suffix}`,
      file: `${outDir}/pikeman_attack_02.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Attack frame 2 of 3, full thrust, pike extended horizontally to the right, front foot lunged forward, peak strike. ${NEGATIVE}`,
    },
    {
      id: `pikeman_attack_03${suffix}`,
      file: `${outDir}/pikeman_attack_03.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Attack frame 3 of 3, recovery, pike still forward but pulling back, torso straightening. ${NEGATIVE}`,
    },
    {
      id: `pikeman_defend_01${suffix}`,
      file: `${outDir}/pikeman_defend_01.png`,
      useReference: true,
      prompt: `${refLine(true)}${STYLE} ${tc} Defensive hold position, wide low stance knees bent, pike angled forward-down blocking path, braced guard. ${NEGATIVE}`,
    },
  ];

  return frames;
}

export function allPikemanFrameIds() {
  return [...buildPikemanFrames('p1'), ...buildPikemanFrames('p2')].map((f) => f.id);
}

/**
 * Эксперимент: один промпт → горизонтальный лист из 4 кадров ходьбы.
 * Не входит в buildPikemanFrames; рендерер пока ждёт отдельные PNG.
 */
export function buildPikemanWalkSheet(team = 'p1') {
  const tc = teamColors(team);
  const suffix = team === 'p2' ? '_p2' : '_p1';
  const outDir = `pikeman/${team}`;
  const s = PIKEMAN_WALK_SHEET_SLICE;

  return [
    {
      id: `pikeman_walk_sheet${suffix}`,
      file: `${outDir}/pikeman_walk_sheet.png`,
      useReference: true,
      experimental: true,
      spriteSheet: { ...s },
      prompt: `${refLine(true)}${STYLE} ${tc} Horizontal walk-cycle sprite sheet, exactly ${s.frameCount} frames in one row left to right, each frame ${s.frameWidth}x${s.frameHeight} pixels, total image ${s.sheetWidth}x${s.sheetHeight} pixels, equal cell width, no padding between cells, transparent background. Same isometric 3/4 camera on every frame. Frame 1: left foot forward right foot back, slight lean, pike diagonal at shoulder. Frame 2: passing, feet under body, pike more vertical. Frame 3: right foot forward left foot back, mirror of frame 1. Frame 4: passing, mirror of frame 2. ${NEGATIVE_SHEET}`,
    },
  ];
}

export function allPikemanWalkSheetIds() {
  return [...buildPikemanWalkSheet('p1'), ...buildPikemanWalkSheet('p2')].map((f) => f.id);
}

/** Ожидаемая нарезка полного листа (idle×2, walk×4, attack×3, defend×1). */
export const PIKEMAN_FULL_SHEET_SLICE = {
  frameCount: 10,
  layout: 'horizontal',
  frameWidth: 64,
  frameHeight: 64,
  sheetWidth: 640,
  sheetHeight: 64,
  outputFiles: [
    'pikeman_idle_01.png',
    'pikeman_idle_02.png',
    'pikeman_walk_01.png',
    'pikeman_walk_02.png',
    'pikeman_walk_03.png',
    'pikeman_walk_04.png',
    'pikeman_attack_01.png',
    'pikeman_attack_02.png',
    'pikeman_attack_03.png',
    'pikeman_defend_01.png',
  ],
};

/**
 * Один промпт → горизонтальный лист из 10 кадров (все анимации p1/p2).
 * Не входит в buildPikemanFrames; рендерер пока ждёт отдельные PNG.
 */
export function buildPikemanFullSheet(team = 'p1') {
  const tc = teamColors(team);
  const suffix = team === 'p2' ? '_p2' : '_p1';
  const outDir = `pikeman/${team}`;
  const s = PIKEMAN_FULL_SHEET_SLICE;

  const frameDesc =
    'Frame 1 idle: standing, pike vertical, feet shoulder-width. ' +
    'Frame 2 idle: breathing, pike slightly tilted forward. ' +
    'Frame 3 walk: left foot forward, slight lean, pike diagonal at shoulder. ' +
    'Frame 4 walk: passing, feet under body, pike more vertical. ' +
    'Frame 5 walk: right foot forward, mirror of frame 3. ' +
    'Frame 6 walk: passing, mirror of frame 4. ' +
    'Frame 7 attack: wind-up, pike pulled back over shoulder, torso twisted. ' +
    'Frame 8 attack: full thrust, pike extended horizontally right, front foot lunged. ' +
    'Frame 9 attack: recovery, pike forward but pulling back. ' +
    'Frame 10 defend: wide low stance, pike angled forward-down blocking.';

  const prompt =
    `${refLine(true)}${STYLE} ${tc} ` +
    `Complete pikeman animation sprite sheet, exactly ${s.frameCount} frames in one horizontal row left to right, ` +
    `each frame ${s.frameWidth}x${s.frameHeight} pixels, total image ${s.sheetWidth}x${s.sheetHeight} pixels, ` +
    'equal cell width, no padding between cells, transparent background. ' +
    'Same isometric 3/4 camera, same armor, helmet, plume, team colors, and pike on every frame. ' +
    `${frameDesc} ${NEGATIVE_FULL_SHEET}`;

  const promptRu =
    `Пикинёр CEW, ${team === 'p2' ? 'красная' : 'синяя'} команда: один горизонтальный лист ${s.sheetWidth}×${s.sheetHeight}, ` +
    `10 кадров по 64×64 без зазоров — idle (2), walk (4), attack (3), defend (1) слева направо. ` +
    'Один и тот же персонаж, изометрия 3/4, прозрачный фон.';

  return [
    {
      id: `pikeman_full_sheet${suffix}`,
      file: `${outDir}/pikeman_full_sheet.png`,
      useReference: true,
      experimental: true,
      spriteSheet: { ...s },
      negativePrompt: NEGATIVE_FULL_SHEET,
      promptRu,
      prompt,
    },
  ];
}

export function allPikemanFullSheetIds() {
  return [...buildPikemanFullSheet('p1'), ...buildPikemanFullSheet('p2')].map((f) => f.id);
}
