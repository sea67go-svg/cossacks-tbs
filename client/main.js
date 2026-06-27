import { Renderer, UNIT_NAMES, BUILDING_NAMES } from './renderer.js';
import { initSprites } from './sprites.js';
import { sounds, resumeAudio } from './sounds.js';
import { Minimap } from './minimap.js';
import {
  buildingAt,
  countGoldMines,
  findPeasantAssignment,
  isWorkerBuilding,
} from '../shared/buildings.js';
import {
  RECRUIT_COSTS,
  BUILD_COSTS,
  BUILDING_STATS,
  BUILDING_TYPES,
  FARM_FIELD_COST,
  MAX_FARM_FIELDS,
  REPAIR_COST,
  UNIT_TYPES,
  UPGRADE_INFO,
  WORKER_YIELD,
} from '../shared/constants.js';
import { SCENARIOS } from '../shared/scenarios.js';
import { countActiveWorkers, workerCapacity } from '../shared/workers.js';

function recruitTypesForBuilding(buildingType, upgrades = {}) {
  if (buildingType === BUILDING_TYPES.TOWN_CENTER) {
    return [UNIT_TYPES.PEASANT];
  }
  if (buildingType === BUILDING_TYPES.BARRACKS) {
    const types = [UNIT_TYPES.MUSKETEER, UNIT_TYPES.PIKEMAN, UNIT_TYPES.PEASANT];
    if (upgrades.grenade_tech) types.push(UNIT_TYPES.GRENADIER);
    return types;
  }
  if (buildingType === BUILDING_TYPES.STABLE) {
    const types = [UNIT_TYPES.COSSACK];
    if (upgrades.stable_plus) types.push(UNIT_TYPES.DRAGOON);
    return types;
  }
  if (buildingType === BUILDING_TYPES.ARTILLERY_YARD) return [UNIT_TYPES.CANNON];
  return [];
}

const BUILD_OPTIONS = [
  { type: BUILDING_TYPES.GOLD_MINE, label: 'Шахта', hint: 'На месторождении в открытом поле; 1–5 крестьян → золото' },
  { type: BUILDING_TYPES.FARM, label: 'Ферма', hint: 'Расширяйте участки; работа на ферме или поле' },
  { type: BUILDING_TYPES.LUMBER_MILL, label: 'Лесопилка', hint: 'Рубка леса рядом с лесопилкой; 1–5 крестьян → древесина' },
  { type: BUILDING_TYPES.BRIDGE, label: 'Мост', hint: 'На воде между двумя берегами; для широкой реки — несколько мостов' },
  { type: BUILDING_TYPES.BARRACKS, label: 'Казарма' },
  { type: BUILDING_TYPES.STABLE, label: 'Конюшня' },
  { type: BUILDING_TYPES.ARTILLERY_YARD, label: 'Артдвор' },
];

let selectedBuildType = BUILDING_TYPES.FARM;

function resolveWsUrl() {
  const params = new URLSearchParams(location.search);
  const server = params.get('server');
  if (server) {
    const protocol = location.protocol === 'https:' ? 'wss' : 'ws';
    return `${protocol}://${server}`;
  }
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}`;
}

const wsUrl = resolveWsUrl();
let ws;
let playerId = null;
let gameState = null;
let selectedUnitId = null;
let selectedBuildingId = null;
let buildMode = false;
let rallyMode = false;
let farmExpandMode = false;
let ready = false;

function peasantCanAct(unit) {
  return (
    unit?.type === UNIT_TYPES.PEASANT &&
    unit.hp > 0 &&
    !unit.moved &&
    !unit.insideBuilding
  );
}

function canExpandFarm(buildingId) {
  const expansions = gameState?.legal?.farmExpansions?.[buildingId] || [];
  return expansions.length > 0 && canAfford(FARM_FIELD_COST);
}

function syncActionModes() {
  if (!gameState) return;
  const unit = selectedUnitId
    ? gameState.units.find((u) => u.id === selectedUnitId)
    : null;
  if (!peasantCanAct(unit) && buildMode) {
    buildMode = false;
    renderer.setBuildMode(false);
  }
  if (selectedBuildingId && farmExpandMode && !canExpandFarm(selectedBuildingId)) {
    farmExpandMode = false;
    renderer.setFarmExpandMode(false);
  }
}
let aiMode = false;
let aiThinking = false;
let lastStateVersion = 0;
let pendingRejoin = false;
let currentRoomCode = null;
let opponentDisconnected = false;
let opponentDisconnectMessage = '';

const SESSION_KEY = 'cossacks_tbs_session';

function saveSession(patch) {
  try {
    const prev = loadSession() || {};
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    /* ignore quota / private mode */
  }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

const renderer = new Renderer(document.getElementById('gameCanvas'));
const minimap = new Minimap(document.getElementById('minimapCanvas'));
const gameBoardEl = document.querySelector('.game-board');

const els = {
  connectionStatus: document.getElementById('connectionStatus'),
  lobby: document.getElementById('lobby'),
  game: document.getElementById('game'),
  lobbyInfo: document.getElementById('lobbyInfo'),
  readyBtn: document.getElementById('readyBtn'),
  turnInfo: document.getElementById('turnInfo'),
  resGold: document.getElementById('resGold'),
  resFood: document.getElementById('resFood'),
  resWood: document.getElementById('resWood'),
  resPopulation: document.getElementById('resPopulation'),
  lobbyActions: document.getElementById('lobbyActions'),
  copyRoomCodeBtn: document.getElementById('copyRoomCodeBtn'),
  inviteLinkWrap: document.getElementById('inviteLinkWrap'),
  inviteLink: document.getElementById('inviteLink'),
  copyInviteLinkBtn: document.getElementById('copyInviteLinkBtn'),
  gameOverOverlay: document.getElementById('gameOverOverlay'),
  gameOverTitle: document.getElementById('gameOverTitle'),
  gameOverMessage: document.getElementById('gameOverMessage'),
  rematchBtn: document.getElementById('rematchBtn'),
  gameOverLobbyBtn: document.getElementById('gameOverLobbyBtn'),
  unitList: document.getElementById('unitList'),
  gameLog: document.getElementById('gameLog'),
  selectionPanel: document.getElementById('selectionPanel'),
  selectionTitle: document.getElementById('selectionTitle'),
  selectionInfo: document.getElementById('selectionInfo'),
  selectionActions: document.getElementById('selectionActions'),
  clearSelectionBtn: document.getElementById('clearSelectionBtn'),
};

function connect() {
  ws = new WebSocket(wsUrl);

  ws.addEventListener('open', () => {
    els.connectionStatus.textContent = 'Подключено';
    const session = loadSession();
    if (session?.roomCode && session?.sessionToken) {
      pendingRejoin = true;
      send('rejoin_room', {
        code: session.roomCode,
        sessionToken: session.sessionToken,
      });
    }
  });

  ws.addEventListener('close', () => {
    els.connectionStatus.textContent = 'Отключено';
    setTimeout(connect, 1500);
  });

  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    handleMessage(msg);
  });
}

function send(type, payload = {}) {
  if (ws?.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, ...payload }));
  }
}

function handleMessage(msg) {
  switch (msg.type) {
    case 'joined':
      pendingRejoin = false;
      playerId = msg.playerId;
      aiMode = Boolean(msg.aiMode || msg.room?.aiMode);
      saveSession({
        roomCode: msg.room?.code,
        playerId: msg.playerId,
        sessionToken: msg.sessionToken,
        aiMode,
        started: Boolean(msg.room?.started),
      });
      updateLobby(msg.room);
      if (msg.reconnected && msg.room?.started) {
        els.lobby.classList.add('hidden');
        els.game.classList.remove('hidden');
        if (aiMode) els.readyBtn.classList.add('hidden');
        els.connectionStatus.textContent = 'Игра восстановлена';
      }
      break;
    case 'room':
      aiMode = Boolean(msg.room?.aiMode);
      saveSession({
        roomCode: msg.room?.code,
        started: Boolean(msg.room?.started),
        aiMode,
      });
      updateLobby(msg.room);
      break;
    case 'start':
      hideGameOver();
      opponentDisconnected = false;
      opponentDisconnectMessage = '';
      els.lobby.classList.add('hidden');
      els.game.classList.remove('hidden');
      if (aiMode) els.readyBtn.classList.add('hidden');
      saveSession({ started: true });
      if (msg.resumed) {
        els.connectionStatus.textContent = 'Игра восстановлена';
      }
      if (msg.rematch) {
        clearSelection();
        lastStateVersion = 0;
      }
      break;
    case 'ai_status':
      aiThinking = Boolean(msg.thinking);
      renderGame();
      break;
    case 'state':
      playSoundsForStateChange(gameState, msg.state);
      gameState = msg.state;
      renderGame();
      break;
    case 'opponent_disconnected':
      opponentDisconnected = true;
      opponentDisconnectMessage = msg.message || 'Соперник отключился';
      if (gameState) renderGame();
      else els.connectionStatus.textContent = opponentDisconnectMessage;
      break;
    case 'opponent_reconnected':
      opponentDisconnected = false;
      opponentDisconnectMessage = '';
      if (gameState) renderGame();
      else els.connectionStatus.textContent = 'Подключено';
      break;
    case 'left_room':
      returnToLobby({ notifyServer: false });
      break;
    case 'rejoin_failed':
      pendingRejoin = false;
      clearSession();
      els.connectionStatus.textContent = msg.message || 'Сессия не найдена';
      break;
    case 'rejected':
      alert(msg.reason || 'Действие отклонено');
      break;
    case 'error':
      alert(msg.message || 'Ошибка');
      break;
    default:
      break;
  }
}

function updateLobby(room) {
  if (!room) return;
  currentRoomCode = room.code || null;

  if (room.aiMode) {
    els.lobbyActions.classList.add('hidden');
    els.inviteLinkWrap.classList.add('hidden');
    els.lobbyInfo.textContent = `Режим: против компьютера\nВы: ${room.players[0]?.name || 'Синие'}\nПротивник: Компьютер (красные)`;
    els.lobbyInfo.classList.remove('hidden');
    els.readyBtn.classList.add('hidden');
    return;
  }

  const lines = room.players.map((p, i) => {
    const label = i === 0 ? 'Синие' : 'Красные';
    if (!p.name) return `${label}: ожидание...`;
    return `${p.name} ${p.ready ? '✓ готов' : '— не готов'}`;
  });
  els.lobbyInfo.textContent = `Комната ${room.code}\n${lines.join('\n')}`;
  els.lobbyInfo.classList.remove('hidden');
  els.readyBtn.classList.remove('hidden');

  if (room.code) {
    els.lobbyActions.classList.remove('hidden');
    els.inviteLinkWrap.classList.remove('hidden');
    const inviteUrl = `${location.origin}${location.pathname}?join=${encodeURIComponent(room.code)}`;
    els.inviteLink.value = inviteUrl;
  } else {
    els.lobbyActions.classList.add('hidden');
    els.inviteLinkWrap.classList.add('hidden');
  }
}

document.getElementById('scenarioSelect').addEventListener('change', (e) => {
  const s = SCENARIOS[e.target.value];
  document.getElementById('scenarioDesc').textContent = s?.description || '';
});
document.getElementById('scenarioSelect').dispatchEvent(new Event('change'));

document.getElementById('startAiBtn').addEventListener('click', () => {
  const name = document.getElementById('playerName').value.trim() || 'Полководец';
  const scenario = document.getElementById('scenarioSelect').value;
  resumeAudio();
  clearSession();
  send('start_vs_ai', { name, scenario });
});

document.getElementById('createRoomBtn').addEventListener('click', () => {
  const name = document.getElementById('playerName').value.trim() || 'Полководец';
  const scenario = document.getElementById('scenarioSelect').value;
  if (scenario === 'survival') {
    alert('Сценарий «Выживание» доступен только против ИИ.');
    return;
  }
  resumeAudio();
  clearSession();
  send('create_room', { name, scenario });
});

document.getElementById('joinRoomBtn').addEventListener('click', () => {
  const code = document.getElementById('roomCode').value.trim();
  const name = document.getElementById('playerName').value.trim() || 'Полководец';
  if (!code) {
    alert('Введите код комнаты');
    return;
  }
  resumeAudio();
  clearSession();
  send('join_room', { code, name });
});

els.readyBtn.addEventListener('click', () => {
  ready = !ready;
  els.readyBtn.textContent = ready ? 'Отменить готовность' : 'Готов к бою';
  send('ready', { ready });
});

document.getElementById('endTurnBtn').addEventListener('click', () => {
  sounds.endTurn();
  send('action', { action: { type: 'end_turn' } });
});

document.getElementById('resignBtn').addEventListener('click', () => {
  if (!confirm('Сдаться и признать поражение?')) return;
  send('resign');
});

els.rematchBtn.addEventListener('click', () => {
  send('rematch');
});

els.gameOverLobbyBtn.addEventListener('click', () => {
  returnToLobby();
});

els.copyRoomCodeBtn.addEventListener('click', () => {
  if (currentRoomCode) copyToClipboard(currentRoomCode, els.copyRoomCodeBtn, 'Код скопирован');
});

els.copyInviteLinkBtn.addEventListener('click', () => {
  copyToClipboard(els.inviteLink.value, els.copyInviteLinkBtn, 'Ссылка скопирована');
});

els.clearSelectionBtn.addEventListener('click', () => {
  clearSelection();
});

function clearSelection() {
  selectedUnitId = null;
  selectedBuildingId = null;
  buildMode = false;
  rallyMode = false;
  farmExpandMode = false;
  renderer.setSelection(null, null);
  renderer.setBuildMode(false);
  renderer.setRallyMode(false);
  renderer.setFarmExpandMode(false);
  renderer.draw();
  renderSelectionPanel();
  renderUnitList();
}

function hideGameOver() {
  els.gameOverOverlay.classList.add('hidden');
}

function updateGameOverOverlay() {
  if (!gameState?.winner) {
    hideGameOver();
    return;
  }
  const won = gameState.winner === playerId;
  els.gameOverTitle.textContent = won ? 'Победа!' : 'Поражение';
  const lastLog = (gameState.log || []).slice(-1)[0] || '';
  const winnerName = gameState.players[gameState.winner]?.name || '';
  els.gameOverMessage.textContent =
    lastLog || (won ? 'Вы одержали победу.' : `${winnerName} победил.`);
  els.gameOverOverlay.classList.remove('hidden');
}

async function copyToClipboard(text, btn, okLabel = 'Скопировано') {
  const prev = btn.textContent;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    btn.textContent = okLabel;
    setTimeout(() => {
      btn.textContent = prev;
    }, 1500);
  } catch {
    alert(`Скопируйте вручную:\n${text}`);
  }
}

function returnToLobby({ notifyServer = true } = {}) {
  if (
    !els.lobby.classList.contains('hidden') &&
    els.game.classList.contains('hidden') &&
    !gameState
  ) {
    hideGameOver();
    return;
  }

  if (notifyServer && loadSession()?.roomCode) {
    send('leave_room');
  }
  hideGameOver();
  opponentDisconnected = false;
  opponentDisconnectMessage = '';
  currentRoomCode = null;
  clearSession();
  clearSelection();
  gameState = null;
  buildMode = false;
  rallyMode = false;
  aiThinking = false;
  ready = false;
  lastStateVersion = 0;

  els.lobby.classList.remove('hidden');
  els.game.classList.add('hidden');
  els.lobbyInfo.classList.add('hidden');
  els.lobbyActions.classList.add('hidden');
  els.inviteLinkWrap.classList.add('hidden');
  els.readyBtn.classList.add('hidden');
  els.readyBtn.textContent = 'Готов к бою';
  els.selectionPanel.classList.add('hidden');
  els.turnInfo.textContent = '';
  els.gameLog.innerHTML = '';
  els.unitList.innerHTML = '';
  els.resGold.textContent = '0';
  els.resFood.textContent = '0';
  els.resWood.textContent = '0';
  els.resPopulation.textContent = '0 / 0';

  renderer.setState(null);
  renderer.setBuildMode(false);
  renderer.setRallyMode(false);
  renderer.draw();
  minimap.setState(null, playerId);
  minimap.draw();
}

function playSoundsForStateChange(prev, next) {
  if (!next || next.version === lastStateVersion) return;
  const log = next.log || [];
  const lastLine = log[log.length - 1] || '';
  if (lastLine.includes('переместился')) sounds.move();
  else if (lastLine.includes('уничтожил') || lastLine.includes('ранил') || lastLine.includes('повредил') || lastLine.includes('разрушил')) sounds.attack();
  else if (lastLine.includes('Построена')) sounds.build();
  else if (lastLine.includes('Нанят')) sounds.recruit();
  else if (lastLine.includes('улучшение')) sounds.upgrade();
  lastStateVersion = next.version;
}

function scrollToTile(x, y) {
  const pos = renderer.tileToScreen(x, y);
  const pad = 80;
  gameBoardEl.scrollLeft = Math.max(0, pos.x - gameBoardEl.clientWidth / 2 + pad);
  gameBoardEl.scrollTop = Math.max(0, pos.y - gameBoardEl.clientHeight / 2 + pad);
}

function selectUnitByIndex(index) {
  if (!gameState) return;
  const units = gameState.units.filter((u) => u.owner === playerId);
  const unit = units[index];
  if (!unit) return;
  selectedUnitId = unit.id;
  selectedBuildingId = null;
  buildMode = false;
  sounds.select();
  renderer.setSelection(selectedUnitId, selectedBuildingId);
  renderer.setBuildMode(buildMode);
  renderer.draw();
  renderUnitList();
  renderSelectionPanel();
  scrollToTile(unit.x, unit.y);
}

function formatCost(cost) {
  const parts = [];
  if (cost.gold) parts.push(`${cost.gold} з`);
  if (cost.food) parts.push(`${cost.food} пр`);
  if (cost.wood) parts.push(`${cost.wood} др`);
  return parts.join(' / ') || '—';
}

/** Стрелка на кнопке хода: направление от юнита к целевой клетке. */
function moveDirectionArrow(fromX, fromY, toX, toY) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  if (dx === 0 && dy === 0) return '•';
  const sx = dx === 0 ? 0 : dx > 0 ? 1 : -1;
  const sy = dy === 0 ? 0 : dy > 0 ? 1 : -1;
  if (sx > 0 && sy === 0) return '→';
  if (sx < 0 && sy === 0) return '←';
  if (sx === 0 && sy > 0) return '↓';
  if (sx === 0 && sy < 0) return '↑';
  if (sx > 0 && sy > 0) return '↘';
  if (sx > 0 && sy < 0) return '↗';
  if (sx < 0 && sy > 0) return '↙';
  return '↖';
}

function formatBuildingIncome(buildingType, workerCount = 0, maxWorkers = null) {
  const yieldPer = WORKER_YIELD[buildingType];
  if (!yieldPer) return null;
  const parts = [];
  if (yieldPer.food) parts.push(`+${yieldPer.food} провизии/крестьянин`);
  if (yieldPer.wood) parts.push(`+${yieldPer.wood} древесины/крестьянин`);
  if (yieldPer.gold) parts.push(`+${yieldPer.gold} золота/крестьянин`);
  const base = parts.join(', ');
  if (workerCount > 0) {
    const total = [];
    if (yieldPer.food) total.push(`+${yieldPer.food * workerCount} провизии`);
    if (yieldPer.wood) total.push(`+${yieldPer.wood * workerCount} древесины`);
    if (yieldPer.gold) total.push(`+${yieldPer.gold * workerCount} золота`);
    return `${base} (сейчас ${total.join(', ')} за ход)`;
  }
  const capHint = maxWorkers != null ? `до ${maxWorkers}` : 'крестьяне';
  return `${base} (нужны ${capHint})`;
}

function playerLabel(ownerId) {
  const p = gameState?.players[ownerId];
  if (!p) return ownerId;
  if (ownerId === playerId) return 'Вы';
  return p.name || ownerId;
}

function statusTag(done, doneLabel, readyLabel) {
  const cls = done ? 'done' : 'ready';
  const text = done ? doneLabel : readyLabel;
  return `<span class="status-tag ${cls}">${text}</span>`;
}

function attackTargetLabel(attack) {
  if (attack.kind === 'unit') {
    const u = gameState.units.find((x) => x.id === attack.targetId);
    if (!u) return 'цель';
    return `${UNIT_NAMES[u.type] || u.type} (${u.x},${u.y})`;
  }
  const b = gameState.buildings.find((x) => x.id === attack.targetId);
  if (!b) return 'здание';
  return `${BUILDING_NAMES[b.type] || b.type} (${b.x},${b.y})`;
}

function canAfford(cost) {
  const res = gameState?.players[playerId]?.resources;
  if (!res) return false;
  return res.gold >= (cost.gold || 0) && res.food >= (cost.food || 0) && res.wood >= (cost.wood || 0);
}

function renderSelectionPanel() {
  const hasSelection = selectedUnitId || selectedBuildingId;
  if (!hasSelection || !gameState) {
    els.selectionPanel.classList.add('hidden');
    return;
  }

  els.selectionPanel.classList.remove('hidden');
  const myTurn = gameState.currentPlayer === playerId && !gameState.winner;
  syncActionModes();

  if (selectedBuildingId && !selectedUnitId) {
    renderBuildingSelection(myTurn);
    return;
  }

  if (selectedUnitId) {
    renderUnitSelection(myTurn);
    if (selectedBuildingId) {
      renderBuildingRecruitSection(myTurn);
    }
  }
}

function renderUnitSelection(myTurn) {
  const unit = gameState.units.find((u) => u.id === selectedUnitId);
  if (!unit) {
    clearSelection();
    return;
  }

  els.selectionTitle.textContent = UNIT_NAMES[unit.type] || unit.type;
  const isMine = unit.owner === playerId;
  const assignment = isMine ? findPeasantAssignment(gameState, unit.id) : null;
  const workStatus = assignment
    ? `<dt>Работа</dt><dd>внутри ${BUILDING_NAMES[assignment.type] || assignment.type}</dd>`
    : '';

  els.selectionInfo.innerHTML = `
    <dl>
      <dt>Здоровье</dt><dd>${unit.hp} / ${unit.maxHp || unit.hp}</dd>
      <dt>Позиция</dt><dd>(${unit.x}, ${unit.y})</dd>
      <dt>Владелец</dt><dd>${playerLabel(unit.owner)}</dd>
      ${workStatus}
      <dt>Ход</dt><dd>${statusTag(unit.moved, 'сходил', 'может идти')}</dd>
      ${unit.rallyTarget ? `<dt>К точке сбора</dt><dd>(${unit.rallyTarget.x}, ${unit.rallyTarget.y})</dd>` : ''}
      <dt>Атака</dt><dd>${statusTag(unit.attacked, 'атаковал', 'может атаковать')}</dd>
    </dl>
  `;

  const actions = [];
  const moves = isMine && myTurn ? (gameState.legal?.moves?.[selectedUnitId] || []) : [];
  const attacks = isMine && myTurn ? (gameState.legal?.attacks?.[selectedUnitId] || []) : [];

  if (!isMine) {
    actions.push('<p class="action-hint">Чужой юнит — только просмотр.</p>');
  } else if (!myTurn) {
    actions.push('<p class="action-hint">Сейчас не ваш ход.</p>');
  } else {
    if (moves.length) {
      actions.push('<h3>Перемещение</h3>');
      const hasWorkMoves = moves.some((m) => m.work);
      actions.push(
        hasWorkMoves
          ? '<p class="action-hint">Синие клетки — ход, <strong>зелёные</strong> — пойти работать (крестьянин зайдёт внутрь здания).</p>'
          : '<p class="action-hint">Кликните синюю клетку на карте или кнопку:</p>',
      );
      actions.push(
        `<div class="action-grid">${moves
          .map((m) => {
            const arrow = moveDirectionArrow(unit.x, unit.y, m.x, m.y);
            return `<button type="button" class="action-btn move-btn" data-action="move" data-x="${m.x}" data-y="${m.y}">${arrow} (${m.x},${m.y})</button>`;
          })
          .join('')}</div>`,
      );
    } else if (!unit.moved) {
      actions.push('<p class="action-hint">Нет доступных ходов.</p>');
    }

    if (attacks.length) {
      actions.push('<h3>Атака</h3>');
      actions.push(
        `<div class="action-grid">${attacks
          .map(
            (a) =>
              `<button type="button" class="action-btn attack-btn" data-action="attack" data-target="${a.targetId}">⚔ ${escapeHtml(attackTargetLabel(a))}</button>`,
          )
          .join('')}</div>`,
      );
    }

    if (unit.rallyTarget && isMine) {
      const cancelRally = myTurn ? (gameState.legal?.cancelRallyMarch?.[selectedUnitId] || []) : [];
      actions.push('<h3>Точка сбора</h3>');
      if (cancelRally.length) {
        actions.push(
          `<button type="button" class="action-btn" data-action="cancel-rally-march" data-unit="${selectedUnitId}">✕ Отменить марш · (${unit.rallyTarget.x}, ${unit.rallyTarget.y})</button>`,
        );
      } else if (!myTurn) {
        actions.push('<p class="action-hint">Отменить марш можно в ваш ход.</p>');
      } else {
        actions.push('<p class="action-hint">Крестьянин уже на месте или занят.</p>');
      }
    }

    if (unit.type === UNIT_TYPES.PEASANT) {
      const repairs = isMine && myTurn ? (gameState.legal?.repairs?.[selectedUnitId] || []) : [];
      if (repairs.length) {
        actions.push('<h3>Ремонт</h3>');
        actions.push(
          `<div class="action-grid">${repairs
            .map((r) => {
              const b = gameState.buildings.find((x) => x.id === r.buildingId);
              const label = b
                ? `${BUILDING_NAMES[b.type] || b.type} · ${formatCost(REPAIR_COST)}`
                : `Здание · ${formatCost(REPAIR_COST)}`;
              return `<button type="button" class="action-btn repair-btn" data-action="repair" data-building="${r.buildingId}">🔧 Починить: ${escapeHtml(label)}</button>`;
            })
            .join('')}</div>`,
        );
      }

      const workerAssigns = gameState.legal?.workerAssigns?.[selectedUnitId] || [];
      const workerUnassigns = gameState.legal?.workerUnassigns?.[selectedUnitId] || [];
      if (workerAssigns.length || workerUnassigns.length) {
        actions.push('<h3>Работа</h3>');
        if (workerAssigns.length) {
          actions.push(
            `<div class="action-grid">${workerAssigns
              .map((a) => {
                const b = gameState.buildings.find((x) => x.id === a.buildingId);
                const label = b
                  ? `👷 ${BUILDING_NAMES[b.type] || b.type}`
                  : '👷 Назначить';
                return `<button type="button" class="action-btn" data-action="assign-worker" data-peasant="${selectedUnitId}" data-building="${a.buildingId}">${escapeHtml(label)}</button>`;
              })
              .join('')}</div>`,
          );
        }
        if (workerUnassigns.length) {
          actions.push(
            `<div class="action-grid">${workerUnassigns
              .map((a) => {
                const b = gameState.buildings.find((x) => x.id === a.buildingId);
                const label = b
                  ? `↩ Снять с ${BUILDING_NAMES[b.type] || b.type}`
                  : '↩ Снять';
                return `<button type="button" class="action-btn" data-action="unassign-worker" data-peasant="${selectedUnitId}" data-building="${a.buildingId}">${escapeHtml(label)}</button>`;
              })
              .join('')}</div>`,
          );
        }
      }

      actions.push('<h3>Стройка</h3>');
      const canBuild = peasantCanAct(unit);
      const buildActive = buildMode && canBuild ? ' active-mode' : '';
      actions.push(
        `<button type="button" class="action-btn build-btn${buildActive}" data-action="toggle-build"${canBuild ? '' : ' disabled'}>${buildMode && canBuild ? '✓ Режим стройки' : 'Включить стройку'}</button>`,
      );
      if (!canBuild) {
        actions.push('<p class="action-hint">Стройка недоступна: крестьянин уже действовал в этом ходу.</p>');
      } else if (buildMode) {
        actions.push('<p class="action-hint">Выберите здание, затем кликните клетку рядом с крестьянином (шахту — на месторождение ⛏):</p>');
        actions.push(
          `<div class="action-grid">${BUILD_OPTIONS.map(
            (opt) => {
              const active = selectedBuildType === opt.type ? ' active-mode' : '';
              const cost = formatCost(BUILD_COSTS[opt.type] || {});
              const affordable = canAfford(BUILD_COSTS[opt.type] || {});
              const hint = opt.hint ? `<br><small>${escapeHtml(opt.hint)}</small>` : '';
              return `<button type="button" class="action-btn build-btn${active}" data-action="pick-build" data-build="${opt.type}"${affordable ? '' : ' disabled'}>${escapeHtml(opt.label)} · ${cost}${hint}</button>`;
            },
          ).join('')}</div>`,
        );
      }
    }

    actions.push('<h3>Ход</h3>');
    actions.push(
      '<button type="button" class="action-btn" data-action="end-turn">Закончить ход</button>',
    );
  }

  els.selectionActions.innerHTML = actions.join('');
  wireSelectionActions();
}

function renderBuildingSelection(myTurn) {
  const building = gameState.buildings.find((b) => b.id === selectedBuildingId);
  if (!building) {
    clearSelection();
    return;
  }

  els.selectionTitle.textContent = BUILDING_NAMES[building.type] || building.type;
  const isMine = building.owner === playerId;
  const maxHp = BUILDING_STATS[building.type]?.hp || building.hp;
  const workers = building.workers || [];
  const workerInfoData = gameState.legal?.buildingWorkers?.[building.id];
  const activeWorkers = countActiveWorkers(gameState, building);
  const capacity =
    workerInfoData?.capacity ??
    (isWorkerBuilding(building.type) ? workerCapacity(gameState, building) : 0);
  const workerInfo = isWorkerBuilding(building.type)
    ? `<dt>Работники</dt><dd>${activeWorkers} / ${capacity} (внутри)</dd>`
    : '';
  const fieldInfo =
    building.type === BUILDING_TYPES.FARM
      ? `<dt>Участки</dt><dd>${(building.fields || []).length} / ${MAX_FARM_FIELDS}</dd>`
      : '';
  const rally = building.type === BUILDING_TYPES.TOWN_CENTER ? building.rally : null;
  const rallyInfo = rally
    ? `<dt>Точка сбора</dt><dd>(${rally.x}, ${rally.y})</dd>`
    : building.type === BUILDING_TYPES.TOWN_CENTER
      ? '<dt>Точка сбора</dt><dd>не установлена</dd>'
      : '';

  const incomeText = isWorkerBuilding(building.type)
    ? formatBuildingIncome(building.type, activeWorkers, capacity)
    : null;
  const recruitStatus =
    building.type === BUILDING_TYPES.TOWN_CENTER
      ? '<dt>Найм крестьян</dt><dd>можно нанимать несколько за ход</dd>'
      : `<dt>Найм</dt><dd>${statusTag(building.acted, 'нанял в этом ходу', 'может нанять')}</dd>`;

  els.selectionInfo.innerHTML = `
    <dl>
      <dt>Тип</dt><dd>${BUILDING_NAMES[building.type] || building.type}</dd>
      <dt>Здоровье</dt><dd>${building.hp} / ${maxHp}</dd>
      <dt>Позиция</dt><dd>(${building.x}, ${building.y})</dd>
      <dt>Владелец</dt><dd>${playerLabel(building.owner)}</dd>
      ${workerInfo}
      ${fieldInfo}
      ${rallyInfo}
      ${incomeText ? `<dt>Доход</dt><dd>${incomeText}</dd>` : ''}
      ${recruitStatus}
    </dl>
  `;

  const actions = [];
  if (!isMine) {
    actions.push('<p class="action-hint">Чужое здание — только просмотр.</p>');
  } else {
    const buildingRepairs =
      myTurn ? (gameState.legal?.buildingRepairs?.[building.id] || []) : [];
    if (buildingRepairs.length) {
      actions.push('<h3>Ремонт</h3>');
      const repair = buildingRepairs[0];
      actions.push(
        `<button type="button" class="action-btn repair-btn" data-action="repair" data-peasant="${repair.peasantId}" data-building="${repair.buildingId}">🔧 Починить (+5 HP) · ${formatCost(REPAIR_COST)}</button>`,
      );
    }
    if (isWorkerBuilding(building.type)) {
      renderWorkerHtml(building, myTurn, actions);
    }
    if (building.type === BUILDING_TYPES.FARM) {
      renderFarmExpandHtml(building, myTurn, actions);
    }
    renderBuildingRecruitHtml(building, myTurn, actions);
    if (building.type === BUILDING_TYPES.TOWN_CENTER) {
      renderRallyHtml(building, myTurn, actions);
      renderUpgradeHtml(building, myTurn, actions);
    }
  }

  els.selectionActions.innerHTML = actions.join('');
  wireSelectionActions();
}

function renderWorkerHtml(building, myTurn, actions) {
  const workerIds = building.workers || [];
  const workers = workerIds
    .map((id) => gameState.units.find((u) => u.id === id))
    .filter((u) => u && u.hp > 0 && u.insideBuilding === building.id);

  const info = myTurn ? gameState.legal?.buildingWorkers?.[building.id] : null;
  const assignable = info?.assignable || [];

  actions.push('<h3>Добыча</h3>');

  if (workers.length) {
    actions.push(
      `<div class="action-grid">${workers
        .map((p, index) => {
          const label = `↩ Крестьянин ${index + 1} · внутри`;
          const disabled = myTurn ? '' : ' disabled';
          return `<button type="button" class="action-btn" data-action="unassign-worker" data-peasant="${p.id}" data-building="${building.id}"${disabled}>${escapeHtml(label)}</button>`;
        })
        .join('')}</div>`,
    );
  } else {
    actions.push('<p class="action-hint">На добыче никого.</p>');
  }

  if (!myTurn) {
    if (workers.length) {
      actions.push('<p class="action-hint">Снять с добычи можно в ваш ход.</p>');
    }
    return;
  }

  if (assignable.length) {
    actions.push(
      `<div class="action-grid">${assignable
        .map((a) => {
          const p = gameState.units.find((u) => u.id === a.peasantId);
          const label = p ? `👷 Назначить · (${p.x},${p.y})` : '👷 Назначить';
          return `<button type="button" class="action-btn" data-action="assign-worker" data-peasant="${a.peasantId}" data-building="${building.id}">${escapeHtml(label)}</button>`;
        })
        .join('')}</div>`,
    );
  }

  if (!workers.length && !assignable.length) {
    actions.push(
      '<p class="action-hint">Подведите крестьянина и назначьте — он зайдёт внутрь. Лесопилка: на клетку леса рядом с пилой.</p>',
    );
  }
}

function renderFarmExpandHtml(building, myTurn, actions) {
  if (!myTurn) return;
  const expansions = gameState.legal?.farmExpansions?.[building.id] || [];
  if ((building.fields || []).length >= MAX_FARM_FIELDS) return;

  actions.push('<h3>Посевной участок</h3>');
  const canExpand = canExpandFarm(building.id);
  if (expansions.length) {
    const expandActive = farmExpandMode && canExpand ? ' active-mode' : '';
    actions.push(
      `<button type="button" class="action-btn${expandActive}" data-action="toggle-farm-expand"${canExpand ? '' : ' disabled'}>🌾 ${farmExpandMode && canExpand ? 'Указать клетку на карте' : 'Расширить участок'} · ${formatCost(FARM_FIELD_COST)}</button>`,
    );
    if (!canAfford(FARM_FIELD_COST)) {
      actions.push('<p class="action-hint">Недостаточно ресурсов для расширения.</p>');
    } else if (canExpand) {
      actions.push('<p class="action-hint">Кликните подсвеченную клетку на карте — крестьянин не нужен.</p>');
    }
  } else {
    actions.push('<p class="action-hint">Нет свободных клеток рядом для расширения.</p>');
  }
}

function renderRallyHtml(building, myTurn, actions) {
  if (!myTurn) return;

  actions.push('<h3>Точка сбора</h3>');
  actions.push(
    '<p class="action-hint">Крестьянин из ратуши: на свободной клетке рядом с ратушей появляется сразу; на ферме, лесопилке или шахте — идёт пешком и встаёт на добычу по прибытии.</p>',
  );

  const rallyActive = rallyMode ? ' active-mode' : '';
  actions.push(
    `<button type="button" class="action-btn rally-btn${rallyActive}" data-action="toggle-rally">${rallyMode ? '✓ Указать точку на карте' : 'Установить точку сбора'}</button>`,
  );

  if (building.rally) {
    actions.push(
      `<button type="button" class="action-btn" data-action="clear-rally" data-building="${building.id}">✕ Снять точку сбора</button>`,
    );
  }
}

function renderUpgradeHtml(building, myTurn, actions) {
  const upgrades = gameState.players[playerId]?.upgrades || {};
  const owned = Object.entries(upgrades).filter(([, v]) => v).map(([k]) => UPGRADE_INFO[k]?.name).filter(Boolean);
  if (owned.length) {
    actions.push(`<p class="action-hint">Куплено: ${owned.join(', ')}</p>`);
  }
  if (!myTurn) return;

  const options = gameState.legal?.upgrades?.[building.id] || [];
  if (!options.length) return;

  actions.push('<h3>Улучшения ратуши</h3>');
  actions.push(
    `<div class="action-grid">${options
      .map((opt) => {
        const label = `${opt.info.name} · ${formatCost(opt.cost)}`;
        return `<button type="button" class="action-btn" data-action="upgrade" data-building="${building.id}" data-upgrade="${opt.upgradeType}">⬆ ${escapeHtml(label)}</button>`;
      })
      .join('')}</div>`,
  );
  actions.push(`<p class="action-hint">${options.map((o) => o.info.description).join(' · ')}</p>`);
}

function renderBuildingRecruitSection(myTurn) {
  const building = gameState.buildings.find((b) => b.id === selectedBuildingId);
  if (!building || building.owner !== playerId) return;

  const section = [];
  renderBuildingRecruitHtml(building, myTurn, section);
  if (section.length) {
    els.selectionActions.insertAdjacentHTML('beforeend', section.join(''));
    wireSelectionActions();
  }
}

function getRecruitCostDisplay(unitType) {
  const cost = { ...RECRUIT_COSTS[unitType] };
  const upgrades = gameState?.players[playerId]?.upgrades || {};
  if (unitType === UNIT_TYPES.COSSACK && upgrades.stable_plus) {
    cost.gold = Math.max(0, cost.gold - 15);
  }
  return cost;
}

function renderBuildingRecruitHtml(building, myTurn, actions) {
  const upgrades = gameState.players[building.owner]?.upgrades || {};
  const types = recruitTypesForBuilding(building.type, upgrades);
  if (!types?.length) return;
  const townPeasantRecruit = building.type === BUILDING_TYPES.TOWN_CENTER;
  if (!myTurn) {
    actions.push('<p class="action-hint">Найм доступен в ваш ход.</p>');
    return;
  }
  if (building.acted && !townPeasantRecruit) {
    actions.push('<p class="action-hint">Здание уже действовало в этом ходу.</p>');
    return;
  }

  actions.push('<h3>Найм</h3>');
  if (townPeasantRecruit) {
    actions.push('<p class="action-hint">Крестьян из ратуши можно нанимать несколько раз за ход (улучшение — отдельно).</p>');
  }
  const pop = gameState.population;
  const popFull = pop && pop.current >= pop.max;
  if (popFull) {
    actions.push('<p class="action-hint">Достигнут лимит населения — нельзя нанять больше юнитов.</p>');
  }
  actions.push(
    `<div class="action-grid">${types
      .map((unitType) => {
        const cost = getRecruitCostDisplay(unitType);
        const affordable = canAfford(cost);
        const enabled = affordable && !popFull;
        const label = `${UNIT_NAMES[unitType] || unitType} · ${formatCost(cost)}`;
        return `<button type="button" class="action-btn recruit-btn" data-action="recruit" data-building="${building.id}" data-unit="${unitType}"${enabled ? '' : ' disabled'}>+ ${escapeHtml(label)}</button>`;
      })
      .join('')}</div>`,
  );
}

function wireSelectionActions() {
  /* обработчик один раз на контейнере — см. initSelectionActions() */
}

function handleSelectionAction(btn) {
  const action = btn.dataset.action;
  switch (action) {
    case 'move':
      send('action', {
        action: {
          type: 'move',
          unitId: selectedUnitId,
          x: Number(btn.dataset.x),
          y: Number(btn.dataset.y),
        },
      });
      break;
    case 'attack':
      send('action', {
        action: {
          type: 'attack',
          unitId: selectedUnitId,
          targetId: btn.dataset.target,
        },
      });
      break;
    case 'toggle-build': {
      const unit = gameState.units.find((u) => u.id === selectedUnitId);
      if (!peasantCanAct(unit)) break;
      buildMode = !buildMode;
      if (buildMode) {
        rallyMode = false;
        farmExpandMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    }
    case 'pick-build':
      selectedBuildType = btn.dataset.build;
      renderSelectionPanel();
      break;
    case 'recruit': {
      const buildingId = btn.dataset.building || selectedBuildingId;
      if (!buildingId) {
        alert('Сначала выберите здание для найма.');
        break;
      }
      send('action', {
        action: {
          type: 'recruit',
          buildingId,
          unitType: btn.dataset.unit,
        },
      });
      break;
    }
    case 'repair':
      send('action', {
        action: {
          type: 'repair',
          peasantId: btn.dataset.peasant || selectedUnitId,
          buildingId: btn.dataset.building,
        },
      });
      break;
    case 'upgrade':
      send('action', {
        action: {
          type: 'upgrade',
          buildingId: btn.dataset.building || selectedBuildingId,
          upgradeType: btn.dataset.upgrade,
        },
      });
      break;
    case 'assign-worker':
      send('action', {
        action: {
          type: 'assign_worker',
          peasantId: btn.dataset.peasant || selectedUnitId,
          buildingId: btn.dataset.building,
        },
      });
      break;
    case 'unassign-worker':
      send('action', {
        action: {
          type: 'unassign_worker',
          peasantId: btn.dataset.peasant || selectedUnitId,
          buildingId: btn.dataset.building,
        },
      });
      break;
    case 'toggle-farm-expand': {
      if (!canExpandFarm(selectedBuildingId)) {
        break;
      }
      farmExpandMode = !farmExpandMode;
      if (farmExpandMode) {
        buildMode = false;
        rallyMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    }
    case 'toggle-rally':
      rallyMode = !rallyMode;
      if (rallyMode) {
        buildMode = false;
        farmExpandMode = false;
      }
      renderer.setBuildMode(buildMode);
      renderer.setRallyMode(rallyMode);
      renderer.setFarmExpandMode(farmExpandMode);
      renderer.draw();
      renderSelectionPanel();
      break;
    case 'clear-rally':
      send('action', {
        action: {
          type: 'clear_rally',
          buildingId: btn.dataset.building || selectedBuildingId,
        },
      });
      rallyMode = false;
      renderer.setRallyMode(false);
      break;
    case 'cancel-rally-march':
      send('action', {
        action: {
          type: 'cancel_rally_march',
          unitId: btn.dataset.unit || selectedUnitId,
        },
      });
      break;
    case 'end-turn':
      sounds.endTurn();
      send('action', { action: { type: 'end_turn' } });
      break;
    default:
      break;
  }
}

function initSelectionActions() {
  els.selectionActions.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-action]');
    if (!btn || btn.disabled) return;
    handleSelectionAction(btn);
  });
}

const canvas = document.getElementById('gameCanvas');

canvas.addEventListener('mousemove', (e) => {
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const tile = renderer.screenToTile(
    (e.clientX - rect.left) * scaleX,
    (e.clientY - rect.top) * scaleY,
  );
  renderer.setHover(tile);
  renderer.draw();
});

canvas.addEventListener('mouseleave', () => {
  renderer.setHover(null);
  renderer.draw();
});

canvas.addEventListener('click', (e) => {
  if (!gameState) return;
  const rect = canvas.getBoundingClientRect();
  const scaleX = canvas.width / rect.width;
  const scaleY = canvas.height / rect.height;
  const tile = renderer.screenToTile(
    (e.clientX - rect.left) * scaleX,
    (e.clientY - rect.top) * scaleY,
  );
  if (!tile) return;
  handleTileClick(tile);
});

function handleTileClick(tile) {
  const myTurn = gameState.currentPlayer === playerId && !gameState.winner;

  const clickedUnit = gameState.units.find((u) => u.x === tile.x && u.y === tile.y);
  const clickedBuilding = buildingAt(gameState.buildings, tile.x, tile.y);

  if (farmExpandMode && selectedBuildingId && myTurn) {
    const expansions = gameState.legal?.farmExpansions?.[selectedBuildingId] || [];
    if (expansions.some((t) => t.x === tile.x && t.y === tile.y)) {
      send('action', {
        action: {
          type: 'expand_farm',
          farmId: selectedBuildingId,
          x: tile.x,
          y: tile.y,
        },
      });
      farmExpandMode = false;
      renderer.setFarmExpandMode(false);
      return;
    }
  }

  if (buildMode && selectedUnitId && myTurn) {
    const unit = gameState.units.find((u) => u.id === selectedUnitId);
    if (unit?.type === UNIT_TYPES.PEASANT && peasantCanAct(unit)) {
      send('action', {
        action: {
          type: 'build',
          peasantId: selectedUnitId,
          buildingType: selectedBuildType,
          x: tile.x,
          y: tile.y,
        },
      });
      buildMode = false;
      renderer.setBuildMode(false);
      return;
    }
  }

  if (rallyMode && selectedBuildingId && myTurn) {
    const town = gameState.buildings.find((b) => b.id === selectedBuildingId);
    if (town?.type === BUILDING_TYPES.TOWN_CENTER) {
      const targets = gameState.legal?.rallyTargets?.[selectedBuildingId] || [];
      if (targets.some((t) => t.x === tile.x && t.y === tile.y)) {
        send('action', {
          action: {
            type: 'set_rally',
            buildingId: selectedBuildingId,
            x: tile.x,
            y: tile.y,
          },
        });
        rallyMode = false;
        renderer.setRallyMode(false);
        return;
      }
    }
  }

  if (clickedUnit?.owner === playerId) {
    selectedUnitId = clickedUnit.id;
    selectedBuildingId = clickedBuilding?.owner === playerId ? clickedBuilding.id : null;
    buildMode = false;
    rallyMode = false;
    sounds.select();
    renderer.setSelection(selectedUnitId, selectedBuildingId);
    renderer.setBuildMode(buildMode);
    renderer.setRallyMode(rallyMode);
    renderer.draw();
    renderSelectionPanel();
    renderUnitList();
    return;
  }

  if (clickedBuilding?.owner === playerId) {
    const unit = selectedUnitId
      ? gameState.units.find((u) => u.id === selectedUnitId)
      : null;
    if (unit?.type === UNIT_TYPES.PEASANT && myTurn && isWorkerBuilding(clickedBuilding.type)) {
      const moves = gameState.legal?.moves?.[selectedUnitId] || [];
      if (moves.some((m) => m.x === tile.x && m.y === tile.y)) {
        send('action', {
          action: { type: 'move', unitId: selectedUnitId, x: tile.x, y: tile.y },
        });
        return;
      }
    }
    selectedBuildingId = clickedBuilding.id;
    selectedUnitId = null;
    buildMode = false;
    rallyMode = false;
    sounds.select();
    renderer.setSelection(selectedUnitId, selectedBuildingId);
    renderer.setBuildMode(buildMode);
    renderer.setRallyMode(rallyMode);
    renderer.draw();
    renderSelectionPanel();
    renderUnitList();
    return;
  }

  if (!clickedUnit && !clickedBuilding) {
    const moves = gameState.legal?.moves?.[selectedUnitId] || [];
    const onLegalMove = moves.some((m) => m.x === tile.x && m.y === tile.y);
    if (!myTurn || !selectedUnitId || !onLegalMove) {
      if (!buildMode && !rallyMode) {
        clearSelection();
      }
      return;
    }
  }

  const attacks = gameState.legal?.attacks?.[selectedUnitId] || [];
  if (clickedUnit && clickedUnit.owner !== playerId) {
    const target = attacks.find((a) => a.targetId === clickedUnit.id);
    if (target) {
      send('action', {
        action: { type: 'attack', unitId: selectedUnitId, targetId: clickedUnit.id },
      });
      return;
    }
  }

  if (clickedBuilding && clickedBuilding.owner !== playerId) {
    const target = attacks.find((a) => a.targetId === clickedBuilding.id);
    if (target) {
      send('action', {
        action: { type: 'attack', unitId: selectedUnitId, targetId: clickedBuilding.id },
      });
      return;
    }
  }

  const moves = gameState.legal?.moves?.[selectedUnitId] || [];
  if (myTurn && selectedUnitId && moves.some((m) => m.x === tile.x && m.y === tile.y)) {
    send('action', {
      action: { type: 'move', unitId: selectedUnitId, x: tile.x, y: tile.y },
    });
  }
}

function renderGame() {
  if (!gameState) return;

  syncActionModes();

  renderer.setState(gameState);
  renderer.setViewerId(playerId);
  renderer.setSelection(selectedUnitId, selectedBuildingId);
  renderer.setBuildMode(buildMode);
  renderer.setRallyMode(rallyMode);
  renderer.setFarmExpandMode(farmExpandMode);
  renderer.draw();

  minimap.setState(gameState, playerId);
  minimap.draw();

  const me = gameState.players[playerId];
  const resources = me?.resources || { gold: 0, food: 0, wood: 0 };
  els.resGold.textContent = resources.gold;
  els.resFood.textContent = resources.food;
  els.resWood.textContent = resources.wood;

  const pop = gameState.population || { current: 0, max: 0 };
  els.resPopulation.textContent = `${pop.current} / ${pop.max}`;

  const current = gameState.players[gameState.currentPlayer];
  const myTurn = gameState.currentPlayer === playerId;
  const scenarioName = gameState.scenarioInfo?.name || '';
  if (gameState.winner) {
    const won = gameState.winner === playerId;
    els.turnInfo.textContent = won ? 'Победа!' : 'Поражение';
  } else if (opponentDisconnected && opponentDisconnectMessage) {
    els.turnInfo.innerHTML = `<span class="disconnect-notice">${escapeHtml(opponentDisconnectMessage)}</span>${scenarioName ? ` · ${scenarioName}` : ''}`;
    document.getElementById('endTurnBtn').disabled = false;
  } else if (aiThinking) {
    els.turnInfo.innerHTML = `<span class="turn-p2">Компьютер думает…</span>${scenarioName ? ` · ${scenarioName}` : ''}`;
    document.getElementById('endTurnBtn').disabled = true;
  } else {
    document.getElementById('endTurnBtn').disabled = false;
    const extra =
      gameState.scenario === 'gold_rush' && me
        ? ` · шахты ${countGoldMines(gameState.buildings, playerId)}`
        : gameState.scenario === 'survival' && gameState.waveNumber
          ? ` · волна ${gameState.waveNumber}`
          : '';
    els.turnInfo.innerHTML = myTurn
      ? `<span class="turn-${playerId}">Ваш ход</span> · ход ${gameState.turn}${scenarioName ? ` · ${scenarioName}` : ''}${extra}`
      : `Ходит ${current.name} · ход ${gameState.turn}${scenarioName ? ` · ${scenarioName}` : ''}${extra}`;
  }

  els.gameLog.innerHTML = (gameState.log || [])
    .map((line) => `<p>${escapeHtml(line)}</p>`)
    .join('');

  renderUnitList();
  renderSelectionPanel();
  updateGameOverOverlay();
}

function renderUnitList() {
  const units = gameState.units.filter((u) => u.owner === playerId);
  els.unitList.innerHTML = units
    .map((unit, i) => {
      const active = unit.id === selectedUnitId ? 'active' : '';
      const hotkey = i < 9 ? `<kbd>${i + 1}</kbd> ` : '';
      const inside = unit.insideBuilding
        ? ` · внутри ${BUILDING_NAMES[gameState.buildings.find((b) => b.id === unit.insideBuilding)?.type] || 'здания'}`
        : '';
      return `<div class="unit-card ${active}" data-id="${unit.id}">
        <strong>${hotkey}${UNIT_NAMES[unit.type] || unit.type}</strong>
        <small>HP ${unit.hp}/${unit.maxHp}${inside || ` · (${unit.x},${unit.y})`}</small>
      </div>`;
    })
    .join('');

  els.unitList.querySelectorAll('.unit-card').forEach((card) => {
    card.addEventListener('click', () => {
      selectedUnitId = card.dataset.id;
      selectedBuildingId = null;
      buildMode = false;
      sounds.select();
      renderer.setSelection(selectedUnitId, selectedBuildingId);
      renderer.setBuildMode(buildMode);
      renderer.draw();
      renderUnitList();
      renderSelectionPanel();
    });
  });
}

function escapeHtml(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

const helpDialog = document.getElementById('helpDialog');

function openHelp() {
  if (typeof helpDialog.showModal === 'function') {
    helpDialog.showModal();
  }
}

document.getElementById('helpBtn')?.addEventListener('click', openHelp);
document.getElementById('helpBtnLobby')?.addEventListener('click', openHelp);

document.getElementById('minimapCanvas').addEventListener('click', (e) => {
  const rect = e.target.getBoundingClientRect();
  const tile = minimap.tileAt(e.clientX - rect.left, e.clientY - rect.top);
  if (tile) scrollToTile(tile.x, tile.y);
});

document.addEventListener('keydown', (e) => {
  if (!gameState || els.game.classList.contains('hidden')) return;
  if (e.target.matches('input, textarea, select')) return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (gameState.currentPlayer === playerId && !gameState.winner && !aiThinking) {
      sounds.endTurn();
      send('action', { action: { type: 'end_turn' } });
    }
    return;
  }

  if (e.code === 'Escape') {
    clearSelection();
    return;
  }

  if (e.code === 'KeyB') {
    const unit = gameState.units.find((u) => u.id === selectedUnitId);
    if (peasantCanAct(unit) && unit.owner === playerId) {
      buildMode = !buildMode;
      renderer.setBuildMode(buildMode);
      renderer.draw();
      renderSelectionPanel();
    }
    return;
  }

  const num = Number(e.key);
  if (num >= 1 && num <= 9) {
    selectUnitByIndex(num - 1);
  }
});

initSprites().then(() => {
  if (gameState) renderer.draw();
});

initSelectionActions();

const urlParams = new URLSearchParams(location.search);
const joinCode = urlParams.get('join');
if (joinCode) {
  const roomCodeInput = document.getElementById('roomCode');
  roomCodeInput.value = joinCode.trim().toUpperCase();
  roomCodeInput.focus();
}

connect();
