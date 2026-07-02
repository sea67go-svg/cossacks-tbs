const BASE = '/assets/cossacks-origin';

export function buildingIcon(type) {
  return `${BASE}/buildings/${type}.svg`;
}

export function unitIcon(type, owner = 'p1') {
  const team = owner === 'p2' ? 'p2' : 'p1';
  return `${BASE}/units/${team}/${type}.svg`;
}

export function actionIcon(name) {
  return `${BASE}/actions/${name}.svg`;
}

const UPGRADE_ICON_MAP = {
  improved_powder: 'powder',
  smithy: 'spear',
  stable_plus: 'stable',
  grenade_tech: 'grenade',
  sharp_steel: 'steel',
  cavalry_blades: 'cavalry',
  hardened_armor: 'armor',
  mining_picks: 'pickaxe',
  lumber_axes: 'axe',
  farm_tools: 'wheat',
};

export function upgradeIcon(upgradeType) {
  return actionIcon(UPGRADE_ICON_MAP[upgradeType] || 'upgrade');
}

export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeAttr(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

export function costBadge(cost) {
  if (!cost) return '';
  const gold = cost.gold || 0;
  const wood = cost.wood || 0;
  const food = cost.food || 0;
  if (gold) return String(gold);
  if (wood) return String(wood);
  if (food) return String(food);
  return '';
}

export function iconBtn({
  icon,
  alt = '',
  title = '',
  action,
  dataset = {},
  className = '',
  disabled = false,
  active = false,
  cost = null,
}) {
  const dataAttrs = [`data-action="${escapeAttr(action)}"`];
  for (const [key, value] of Object.entries(dataset)) {
    if (value == null) continue;
    const attr = key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
    dataAttrs.push(`data-${attr}="${escapeAttr(value)}"`);
  }

  const classes = ['cmd-icon-btn', className, active ? 'active-mode' : ''].filter(Boolean).join(' ');
  const badge = costBadge(cost);

  return `<button type="button" class="${classes}" ${dataAttrs.join(' ')} title="${escapeAttr(title)}" aria-label="${escapeAttr(title || alt)}"${disabled ? ' disabled' : ''}>
    <img class="cmd-icon-img" src="${icon}" alt="${escapeAttr(alt)}" loading="lazy" decoding="async">
    ${badge ? `<span class="cmd-icon-cost">${badge}</span>` : ''}
  </button>`;
}

export function iconGrid(buttons) {
  if (!buttons.length) return '';
  return `<div class="cmd-icon-grid">${buttons.join('')}</div>`;
}

export function flatIconGrid(buttons) {
  return iconGrid(buttons);
}

export function portraitHtml({ icon, name, hp, maxHp, subtitle = '' }) {
  return `<div class="cmd-portrait">
    <img class="cmd-portrait-img" src="${icon}" alt="${escapeAttr(name)}" loading="lazy" decoding="async">
    <div class="cmd-portrait-name">${escapeHtml(name)}</div>
    ${subtitle ? `<div class="cmd-portrait-sub">${escapeHtml(subtitle)}</div>` : ''}
    <div class="cmd-portrait-hp" role="meter" aria-valuenow="${hp}" aria-valuemax="${maxHp}">${hp}/${maxHp}</div>
  </div>`;
}

export function cmdSection(title, content) {
  if (!content) return '';
  return `<div class="cmd-section">${title ? `<div class="cmd-section-label">${escapeHtml(title)}</div>` : ''}${content}</div>`;
}
